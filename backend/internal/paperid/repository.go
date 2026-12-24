package paperid

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
	"github.com/syabanf/bni-finance/backend/internal/invoice"
	"github.com/syabanf/bni-finance/backend/internal/member"
)

type Repository struct {
	db *pgxpool.Pool
}

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

// Sendable is everything needed to push one invoice to Paper.id: the invoice
// itself plus the member's contact details (Paper.id requires a phone).
type Sendable struct {
	ID      string
	Number  string
	Amount  int64
	Type    domain.InvoiceType
	Status  domain.InvoiceStatus
	DueDate time.Time
	// PeriodStart adalah awal periode yang ditagih, yaitu jatuh tempo
	// membership yang dicetak di syarat dan ketentuan.
	PeriodStart time.Time
	MemberID    string
	Name        string
	Email       string
	Phone       string
	Company     string
	// BilledTo adalah pilihan atas nama yang tersimpan saat invoice dikirim.
	BilledTo string

	// ReminderCount menentukan sufiks nomor pengingat berikutnya.
	ReminderCount int

	// Rincian adalah komponen harga yang tersimpan bersama invoice. Kosong
	// berarti invoice dikirim sebagai satu baris.
	Rincian []domain.BarisBiaya
	// LateFee adalah denda yang dicatat worker, nil bila tidak ada.
	LateFee *domain.LateFee
}

// GetSendable loads the invoice + member for the send path.
func (r *Repository) GetSendable(ctx context.Context, invoiceID string) (*Sendable, error) {
	const q = `
		SELECT i.id, i.number, i.amount, i.type, i.status, i.due_date, i.period_start,
		       m.id, m.name, coalesce(m.email,''), coalesce(m.phone,''), coalesce(m.company,''),
		       i.billed_to, i.paper_id_reminder_count, i.rincian, i.late_fee
		FROM invoices i JOIN members m ON m.id = i.member_id
		WHERE i.id = $1`

	var s Sendable
	err := r.db.QueryRow(ctx, q, invoiceID).Scan(
		&s.ID, &s.Number, &s.Amount, &s.Type, &s.Status, &s.DueDate, &s.PeriodStart,
		&s.MemberID, &s.Name, &s.Email, &s.Phone, &s.Company, &s.BilledTo, &s.ReminderCount, &s.Rincian, &s.LateFee,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.NotFound("invoice tidak ditemukan")
		}
		return nil, fmt.Errorf("ambil invoice untuk Paper.id: %w", err)
	}
	return &s, nil
}

// MarkSent records the Paper.id result and moves the invoice to `sent`, all in
// one transaction with the row locked, so a status change and its audit row can
// never drift apart. It re-checks the transition under the lock: only a draft
// can be sent.
func (r *Repository) MarkSent(
	ctx context.Context, invoiceID string, res CreateResult, dueDate, sentAt time.Time, actor, kanal string,
) (*domain.Invoice, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	var status domain.InvoiceStatus
	if err := tx.QueryRow(ctx,
		"SELECT status FROM invoices WHERE id = $1 FOR UPDATE", invoiceID,
	).Scan(&status); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.NotFound("invoice tidak ditemukan")
		}
		return nil, fmt.Errorf("kunci invoice: %w", err)
	}
	if status != domain.StatusDraft {
		return nil, httpx.Conflict("hanya invoice draft yang bisa dikirim ke Paper.id")
	}

	const upd = `
		UPDATE invoices SET
		  status = 'sent',
		  due_date = $2,
		  payment_provider = 'paper_id',
		  paper_id_invoice_id = $3,
		  paper_id_invoice_url = $4,
		  paper_id_payment_url = $5,
		  paper_id_sent_at = $6,
		  updated_at = now()
		WHERE id = $1
		RETURNING ` + invoiceColumns

	inv, err := scanInvoice(tx.QueryRow(ctx, upd,
		invoiceID, dueDate, res.PaperInvoiceID, res.InvoicePDFURL, res.PaymentURL, sentAt))
	if err != nil {
		return nil, err
	}

	draft, sent := domain.StatusDraft, domain.StatusSent
	if _, err := tx.Exec(ctx, `
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_name, notes)
		VALUES ($1, 'sent', $2, $3, $4, $5)`,
		invoiceID, draft, sent, actor, strings.TrimSpace("Dikirim ke Paper.id "+kanal)); err != nil {
		return nil, fmt.Errorf("catat audit log: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("simpan hasil Paper.id: %w", err)
	}
	return inv, nil
}

// SettleByRef is the webhook path: find the invoice by its Paper.id id or
// number, record the payment, and mark it paid — in one transaction.
//
// Returns false (without error) when the invoice is already paid or cancelled,
// so a duplicate callback is a no-op. Paper.id retries, so this must be
// idempotent.
func (r *Repository) SettleByRef(
	ctx context.Context, paperInvoiceID, number, method, status string, amount int64, paidAt time.Time,
) (settled bool, err error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	// Match on the Paper.id id first (exact), then fall back to our number.
	//
	// Nomornya dicocokkan dua kali: apa adanya, dan setelah sufiks pengingat
	// dilepas. Dokumen pengingat di Paper.id bernomor INV-2026-023-R1 sementara
	// baris di tabel ini bernomor INV-2026-023, dan callback atas pengingat
	// membawa nomor dokumennya. Satu bentuk saja berarti setiap pembayaran
	// lewat pengingat jatuh ke "tidak ditemukan".
	var invoiceID string
	var current domain.InvoiceStatus
	err = tx.QueryRow(ctx, `
		SELECT id, status FROM invoices
		WHERE ($1 <> '' AND paper_id_invoice_id = $1)
		   OR ($2 <> '' AND number IN ($2, $3))
		ORDER BY (paper_id_invoice_id = $1) DESC
		LIMIT 1
		FOR UPDATE`, paperInvoiceID, number, nomorKanonik(number)).Scan(&invoiceID, &current)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, httpx.NotFound("invoice untuk callback tersebut tidak ditemukan")
		}
		return false, fmt.Errorf("cari invoice: %w", err)
	}

	if current == domain.StatusPaid || current == domain.StatusCancelled {
		return false, nil
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO payments (invoice_id, amount, paid_at, payment_method, paper_id_payment_id, paper_id_status)
		VALUES ($1,$2,$3,$4,$5,$6)`,
		invoiceID, amount, paidAt, method, paperInvoiceID, status); err != nil {
		return false, fmt.Errorf("simpan pembayaran: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		UPDATE invoices SET status = 'paid', paid_at = $2,
		  paid_amount = COALESCE(paid_amount, $3), updated_at = now()
		WHERE id = $1`, invoiceID, paidAt, amount); err != nil {
		return false, fmt.Errorf("tandai invoice lunas: %w", err)
	}
	if err := member.NaikkanStatusSetelahLunas(ctx, tx, invoiceID); err != nil {
		return false, err
	}

	paid := domain.StatusPaid
	if _, err := tx.Exec(ctx, `
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_name, notes)
		VALUES ($1,'paid',$2,$3,'Paper.id','pembayaran otomatis via callback Paper.id')`,
		invoiceID, current, paid); err != nil {
		return false, fmt.Errorf("catat audit log: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("commit pelunasan: %w", err)
	}
	return true, nil
}

// PaperInvoiceID returns the Paper.id id stored on one of our invoices, empty
// when it was never pushed. Used by the test console to build a callback that
// matches the way the real one arrives.
func (r *Repository) PaperInvoiceID(ctx context.Context, invoiceID string) (string, error) {
	var id *string
	err := r.db.QueryRow(ctx,
		"SELECT paper_id_invoice_id FROM invoices WHERE id = $1", invoiceID).Scan(&id)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", httpx.NotFound("invoice tidak ditemukan")
		}
		return "", fmt.Errorf("ambil paper_id_invoice_id: %w", err)
	}
	if id == nil {
		return "", nil
	}
	return *id, nil
}

func (r *Repository) GetSetting(ctx context.Context, key string) (string, error) {
	var v string
	err := r.db.QueryRow(ctx, "SELECT value FROM app_settings WHERE key = $1", key).Scan(&v)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", nil
		}
		return "", fmt.Errorf("ambil setting %s: %w", key, err)
	}
	return v, nil
}

// invoiceColumns / scanInvoice mirror the invoice package so MarkSent can return
// a fully-populated domain.Invoice without importing it.
const invoiceColumns = `
	id, number, member_id, chapter_id, type, amount, currency,
	due_date, period_start, period_end, status,
	paper_id_invoice_id, paper_id_invoice_url, paper_id_payment_url, paper_id_sent_at,
	paper_id_reminder_count,
	payment_provider,
	paid_at, paid_amount, notes, created_by, cancelled_by, cancelled_at, cancel_reason,
	created_at, updated_at, rincian`

type scannable interface{ Scan(dest ...any) error }

func scanInvoice(row scannable) (*domain.Invoice, error) {
	var inv domain.Invoice
	var due, periodStart, periodEnd time.Time
	err := row.Scan(
		&inv.ID, &inv.Number, &inv.MemberID, &inv.ChapterID, &inv.Type, &inv.Amount, &inv.Currency,
		&due, &periodStart, &periodEnd, &inv.Status,
		&inv.PaperIDInvoiceID, &inv.PaperIDInvoiceURL, &inv.PaperIDPaymentURL, &inv.PaperIDSentAt,
		&inv.PaperIDReminderCount,
		&inv.PaymentProvider,
		&inv.PaidAt, &inv.PaidAmount, &inv.Notes, &inv.CreatedBy, &inv.CancelledBy, &inv.CancelledAt, &inv.CancelReason,
		&inv.CreatedAt, &inv.UpdatedAt, &inv.Rincian,
	)
	if err != nil {
		return nil, fmt.Errorf("scan invoice: %w", err)
	}
	inv.DueDate = domain.NewDate(due)
	inv.PeriodStart = domain.NewDate(periodStart)
	inv.PeriodEnd = domain.NewDate(periodEnd)
	return &inv, nil
}

// MarkReminded menyimpan hasil pengiriman ulang.
//
// Berbeda dari MarkSent, status TIDAK diubah: invoice yang diingatkan tetap
// sent atau overdue — pengingat bukan penerbitan baru, dan menaikkannya kembali
// ke sent akan menghapus fakta bahwa invoice itu sudah lewat jatuh tempo.
//
// Tautan Paper.id DIPERBARUI ke dokumen terbaru: dokumen lama tetap ada di
// Paper.id, tetapi yang harus dibagikan adalah yang paling akhir dikirim ke
// member, supaya admin dan member melihat halaman yang sama.
func (r *Repository) MarkReminded(ctx context.Context, invoiceID string,
	res CreateResult, at time.Time, actor, kanal string) (*domain.Invoice, error) {

	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi pengingat: %w", err)
	}
	defer tx.Rollback(ctx)

	const upd = `
		UPDATE invoices SET
		  paper_id_invoice_id = $2,
		  paper_id_invoice_url = $3,
		  paper_id_payment_url = $4,
		  paper_id_sent_at = $5,
		  updated_at = now()
		WHERE id = $1
		RETURNING ` + invoiceColumns

	inv, err := scanInvoice(tx.QueryRow(ctx, upd,
		invoiceID, res.PaperInvoiceID, res.InvoicePDFURL, res.PaymentURL, at))
	if err != nil {
		return nil, err
	}

	// Jejak audit: tanpa ini, tidak ada cara mengetahui berapa kali dan kapan
	// seorang member diingatkan — dan itu pertanyaan pertama saat ada keluhan
	// "saya diteror invoice".
	if _, err := tx.Exec(ctx, `
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_name, notes)
		VALUES ($1, 'reminded', $2, $2, $3, $4)`,
		invoiceID, inv.Status, actor,
		strings.TrimSpace(fmt.Sprintf("pengingat ke-%d dikirim ulang ke Paper.id sebagai %s %s",
			inv.PaperIDReminderCount, res.Number, kanal))); err != nil {
		return nil, fmt.Errorf("catat audit pengingat: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit pengingat: %w", err)
	}
	return inv, nil
}

// SimpanTagihanDenda mengganti item, nominal, dan tautan Paper.id invoice
// dengan tagihan berdenda yang baru terbit, beserta riwayatnya. Ditolak bila
// invoicenya sudah tidak menunjuk dokumenLama: ada kiriman lain yang mendahului.
func (r *Repository) SimpanTagihanDenda(ctx context.Context, invoiceID, dokumenLama string, res CreateResult,
	rincian []domain.BarisBiaya, at time.Time, actor, catatan string) (*domain.Invoice, error) {

	item, err := json.Marshal(rincian)
	if err != nil {
		return nil, fmt.Errorf("susun item denda: %w", err)
	}
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	inv, err := scanInvoice(tx.QueryRow(ctx, `
		UPDATE invoices SET rincian = $2, amount = $3,
		       paper_id_invoice_id = $4, paper_id_invoice_url = $5, paper_id_payment_url = $6,
		       paper_id_sent_at = $7, updated_at = now()
		WHERE id = $1 AND status IN ('sent', 'overdue') AND coalesce(paper_id_invoice_id, '') = $8
		RETURNING `+invoiceColumns,
		invoiceID, item, domain.JumlahBaris(rincian), res.PaperInvoiceID, res.InvoicePDFURL, res.PaymentURL, at, dokumenLama))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, httpx.Conflict("invoice sudah berubah (dibayar, dibatalkan, atau dikirim ulang); muat ulang halamannya")
	}
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_name, notes)
		VALUES ($1, 'updated', $2, $2, $3, $4)`, invoiceID, inv.Status, actor, catatan); err != nil {
		return nil, fmt.Errorf("catat audit denda: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("simpan tagihan berdenda: %w", err)
	}
	return inv, nil
}

// CatatRiwayat menambah satu baris riwayat tanpa mengubah invoicenya.
func (r *Repository) CatatRiwayat(ctx context.Context, invoiceID, actor, catatan string) error {
	if _, err := r.db.Exec(ctx, `
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_name, notes)
		SELECT id, 'updated', status, status, $2, $3 FROM invoices WHERE id = $1`,
		invoiceID, actor, catatan); err != nil {
		return fmt.Errorf("catat riwayat: %w", err)
	}
	return nil
}

// ReserveReminder menaikkan penghitung pengingat dan MENGIKATNYA, lalu
// mengembalikan nomor urut yang baru.
//
// Dipanggil SEBELUM Paper.id dihubungi, dan urutan itu disengaja.
//
// Kalau penghitung dinaikkan sesudahnya — di transaksi yang sama dengan
// pencatatan hasil — maka setiap kegagalan setelah Paper.id menjawab akan
// membatalkan kenaikannya, sementara dokumen di Paper.id sudah terlanjur ada.
// Percobaan berikutnya memakai sufiks yang sama, ditolak "nomor sudah dipakai",
// dan sufiks itu MATI PERMANEN untuk invoice tersebut. Terbukti terjadi: satu
// bug SQL membuat INV-2026-001-R1 terbakar tanpa tercatat, dan pengingat sah
// berikutnya tidak akan pernah bisa memakainya lagi.
//
// Dengan urutan ini, kegagalan hanya membuang satu angka pada penghitung kita
// sendiri — murah, dan percobaan berikutnya memakai sufiks berikutnya yang
// masih bersih. Nomor di Paper.id yang langka, bukan nomor di sisi kita.
func (r *Repository) ReserveReminder(ctx context.Context, invoiceID string) (int, error) {
	var n int
	err := r.db.QueryRow(ctx, `
		UPDATE invoices
		SET paper_id_reminder_count = paper_id_reminder_count + 1, updated_at = now()
		WHERE id = $1
		RETURNING paper_id_reminder_count`, invoiceID).Scan(&n)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, httpx.NotFound("invoice tidak ditemukan")
		}
		return 0, fmt.Errorf("pesan nomor pengingat: %w", err)
	}
	return n, nil
}

// jedaKirim lebih panjang dari batas waktu satu panggilan Paper.id (60 detik).
const jedaKirim = 2 * time.Minute

// MulaiKirim menandai draft sedang dikirim dan menolak pengiriman kedua yang
// berjalan bersamaan. belumPasti berarti percobaan sebelumnya tidak pernah
// mendapat jawaban jelas, jadi nomornya mungkin sudah terbit di Paper.id.
func (r *Repository) MulaiKirim(ctx context.Context, invoiceID string) (belumPasti bool, err error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	var status domain.InvoiceStatus
	var berjalan bool
	err = tx.QueryRow(ctx, `
		SELECT status, paper_id_attempt_at IS NOT NULL,
		       coalesce(paper_id_attempt_at > now() - $2::interval, false)
		FROM invoices WHERE id = $1 FOR UPDATE`, invoiceID, jedaKirim).Scan(&status, &belumPasti, &berjalan)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return false, httpx.NotFound("invoice tidak ditemukan")
	case err != nil:
		return false, fmt.Errorf("kunci invoice: %w", err)
	case status != domain.StatusDraft:
		return false, httpx.Conflict("hanya invoice draft yang bisa dikirim ke Paper.id")
	case berjalan:
		return false, httpx.Conflict("invoice ini baru saja dikirim dan jawaban Paper.id belum pasti; tunggu 2 menit lalu coba lagi")
	}
	if _, err := tx.Exec(ctx, "UPDATE invoices SET paper_id_attempt_at = now() WHERE id = $1", invoiceID); err != nil {
		return false, fmt.Errorf("tandai pengiriman: %w", err)
	}
	return belumPasti, tx.Commit(ctx)
}

// KirimDitolak melepas tanda MulaiKirim setelah Paper.id jelas menolak.
func (r *Repository) KirimDitolak(ctx context.Context, invoiceID string) error {
	_, err := r.db.Exec(ctx, "UPDATE invoices SET paper_id_attempt_at = NULL WHERE id = $1", invoiceID)
	return err
}

// GantiNomor memberi draft nomor berikutnya setelah Paper.id menolak yang lama,
// dan memperpanjang tanda MulaiKirim untuk percobaan berikutnya.
func (r *Repository) GantiNomor(ctx context.Context, invoiceID, nomorLama string) (string, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return "", fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	nomor, err := invoice.NomorBerikutnya(ctx, tx, time.Now())
	if err != nil {
		return "", err
	}
	tag, err := tx.Exec(ctx, `
		UPDATE invoices SET number = $3, paper_id_attempt_at = now(), updated_at = now()
		WHERE id = $1 AND number = $2 AND status = 'draft'`, invoiceID, nomorLama, nomor)
	if err != nil {
		return "", fmt.Errorf("ganti nomor invoice: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return "", httpx.Conflict("invoice berubah saat dikirim; muat ulang lalu coba lagi")
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_name, notes)
		VALUES ($1, 'updated', 'draft', 'draft', 'sistem', $2)`, invoiceID,
		fmt.Sprintf("Nomor %s sudah dipakai di Paper.id, diganti menjadi %s", nomorLama, nomor)); err != nil {
		return "", fmt.Errorf("catat ganti nomor: %w", err)
	}
	return nomor, tx.Commit(ctx)
}

// SimpanAtasNama mencatat pilihan atas nama sebelum invoice dikirim.
func (r *Repository) SimpanAtasNama(ctx context.Context, invoiceID, atasNama string) error {
	if _, err := r.db.Exec(ctx,
		"UPDATE invoices SET billed_to = $2 WHERE id = $1 AND status = 'draft'", invoiceID, atasNama); err != nil {
		return fmt.Errorf("simpan atas nama: %w", err)
	}
	return nil
}

// TandaiVoid membatalkan invoice yang belum dibayar tanpa alasan dari
// pengguna, beserta baris auditnya, dalam satu transaksi.
func (r *Repository) TandaiVoid(ctx context.Context, invoiceID, actor, catatan string) (*domain.Invoice, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	var status domain.InvoiceStatus
	var alasan string
	switch err := tx.QueryRow(ctx,
		"SELECT status, COALESCE(cancel_reason, '') FROM invoices WHERE id = $1 FOR UPDATE", invoiceID).Scan(&status, &alasan); {
	case errors.Is(err, pgx.ErrNoRows):
		return nil, httpx.NotFound("invoice tidak ditemukan")
	case err != nil:
		return nil, fmt.Errorf("kunci invoice: %w", err)
	case !bolehVoid(status):
		return nil, httpx.Conflict("invoice berstatus " + string(status) + " tidak bisa dihapus")
	case status == domain.StatusCancelled && alasan == "Void":
		return nil, httpx.Conflict("invoice ini sudah dihapus")
	}
	// Invoice Dibatalkan yang dihapus (masukan klien 8 Desember 2026): alasan
	// pembatalan lamanya tetap tercatat di riwayat.
	if status == domain.StatusCancelled && alasan != "" {
		catatan += " (sebelumnya dibatalkan: " + alasan + ")"
	}

	inv, err := scanInvoice(tx.QueryRow(ctx, `
		UPDATE invoices SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2,
		       cancel_reason = 'Void', updated_at = now()
		WHERE id = $1
		RETURNING `+invoiceColumns, invoiceID, actor))
	if err != nil {
		return nil, err
	}
	batal := domain.StatusCancelled
	if _, err := tx.Exec(ctx, `
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_name, notes)
		VALUES ($1, 'cancelled', $2, $3, $4, $5)`, invoiceID, status, batal, actor, catatan); err != nil {
		return nil, fmt.Errorf("catat audit log: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("simpan void: %w", err)
	}
	return inv, nil
}

// bolehVoid: invoice yang belum dibayar, dan sejak 8 Desember 2026 juga yang
// Dibatalkan. Yang sudah dihapus ditolak TandaiVoid lewat cancel_reason.
func bolehVoid(s domain.InvoiceStatus) bool {
	return s == domain.StatusDraft || s == domain.StatusSent || s == domain.StatusOverdue || s == domain.StatusCancelled
}
