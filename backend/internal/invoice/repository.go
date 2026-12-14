package invoice

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
	"github.com/syabanf/bni-finance/backend/internal/scope"
)

const columns = `
	id, number, member_id, chapter_id, type, amount, currency,
	due_date, period_start, period_end, status,
	paper_id_invoice_id, paper_id_invoice_url, paper_id_payment_url, paper_id_sent_at,
	paper_id_reminder_count, tax_invoice_url, tax_invoice_at,
	payment_provider,
	paid_at, paid_amount, notes, created_by, cancelled_by, cancelled_at, cancel_reason,
	created_at, updated_at, rincian, renewal_submitted_at, renewal_submitted_by, billed_to, late_fee`

type Repository struct {
	db *pgxpool.Pool
}

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

type scannable interface {
	Scan(dest ...any) error
}

// salahMasukan menerjemahkan galat basis data yang SEBENARNYA kesalahan klien.
//
// Tanpa ini semuanya keluar sebagai 500 "terjadi kesalahan pada server", dan
// pesan itu menyuruh orang mencari kerusakan server yang tidak pernah ada.
// Dibuktikan dengan dua permintaan yang salahnya jelas di sisi pemanggil:
//
//	memberId yang tidak ada -> 500  (seharusnya 400)
//	amount di luar jangkauan -> 500  (seharusnya 400)
//
// Kelas yang sama pernah menipu pada blackbox, ketika 404 tercatat sebagai 500.
func salahMasukan(err error) error {
	msg := err.Error()
	switch {
	case strings.Contains(msg, "23503"): // foreign key violation
		switch {
		case strings.Contains(msg, "member_id"):
			return httpx.BadRequest("memberId tidak ditemukan")
		case strings.Contains(msg, "chapter_id"):
			return httpx.BadRequest("chapterId tidak ditemukan")
		}
		return httpx.BadRequest("data rujukan tidak ditemukan")
	case strings.Contains(msg, "23505"): // unique violation
		return httpx.Conflict("nomor invoice tersebut sudah dipakai")
	// Nominal di luar jangkauan kolom. Kolomnya sudah dilebarkan ke bigint,
	// jadi ini kini hanya tercapai oleh angka yang memang mustahil — tapi
	// jawabannya tetap harus 400, bukan 500.
	case strings.Contains(msg, "is greater than maximum value"),
		strings.Contains(msg, "is less than minimum value"),
		strings.Contains(msg, "22003"):
		return httpx.BadRequest("nominal di luar jangkauan yang bisa disimpan")
	}
	return nil
}

// scan maps a row onto the domain model. Date columns come back as time.Time
// and are wrapped so the JSON stays YYYY-MM-DD.
func scan(row scannable) (*domain.Invoice, error) {
	var inv domain.Invoice
	var due, periodStart, periodEnd time.Time

	err := row.Scan(
		&inv.ID, &inv.Number, &inv.MemberID, &inv.ChapterID, &inv.Type, &inv.Amount, &inv.Currency,
		&due, &periodStart, &periodEnd, &inv.Status,
		&inv.PaperIDInvoiceID, &inv.PaperIDInvoiceURL, &inv.PaperIDPaymentURL, &inv.PaperIDSentAt,
		&inv.PaperIDReminderCount, &inv.TaxInvoiceURL, &inv.TaxInvoiceAt,
		&inv.PaymentProvider,
		&inv.PaidAt, &inv.PaidAmount, &inv.Notes, &inv.CreatedBy, &inv.CancelledBy, &inv.CancelledAt, &inv.CancelReason,
		&inv.CreatedAt, &inv.UpdatedAt, &inv.Rincian, &inv.RenewalSubmittedAt, &inv.RenewalSubmittedBy, &inv.BilledTo, &inv.LateFee,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.ErrNotFound
		}
		if e := salahMasukan(err); e != nil {
			return nil, e
		}
		return nil, fmt.Errorf("scan invoice: %w", err)
	}

	inv.DueDate = domain.NewDate(due)
	inv.PeriodStart = domain.NewDate(periodStart)
	inv.PeriodEnd = domain.NewDate(periodEnd)
	return &inv, nil
}

// klausaFilter menyusun WHERE dan argumennya dari sebuah filter.
//
// SATU tempat, dipakai List maupun Summary. Menyusunnya dua kali berarti
// ringkasan dan daftarnya bisa menghitung himpunan yang berbeda — dan orang
// akan membaca kartu "12 outstanding" di atas tabel berisi delapan baris tanpa
// tahu mana yang benar.
func klausaFilter(ctx context.Context, f domain.InvoiceFilter) (string, []any) {
	// Invoice yang dihapus (pembatalan beralasan 'Void', paperid.VoidBulk)
	// tidak tampil di daftar mana pun (masukan klien 8 Desember 2026). Barisnya
	// tetap ada untuk jejak audit dan masih bisa dibuka lewat alamatnya.
	where := []string{"cancel_reason IS DISTINCT FROM 'Void'"}
	args := []any{}
	add := func(clause string, value any) {
		args = append(args, value)
		where = append(where, fmt.Sprintf(clause, len(args)))
	}

	if f.Status != "" {
		switch f.Status {
		case "outstanding":
			// Sama seperti UI: outstanding = sent + overdue.
			where = append(where, "status IN ('sent','overdue')")
		case "void":
			// Tab Dihapus sudah tidak ada; tautan lama ke ?status=void kosong.
			where = append(where, "false")
		default:
			add("status = $%d", domain.InvoiceStatus(f.Status))
		}
	}
	if f.Type != "" {
		add("type = $%d", domain.InvoiceType(f.Type))
	}
	if f.ChapterID != "" {
		add("chapter_id = $%d", f.ChapterID)
	}
	if f.City != "" {
		add(domain.KlausaKota("chapter_id"), f.City)
	}
	// Batas chapter pemanggil, DI ATAS filter apa pun yang ia kirim.
	//
	// Ditambahkan sebagai klausa terpisah, bukan dengan menimpa f.ChapterID:
	// menimpanya akan membuat ST yang menyaring chapter lain diam-diam melihat
	// chapternya sendiri — jawaban yang salah tanpa ada yang menyadari. Sebagai
	// klausa kedua, permintaan itu mengembalikan nol baris, yang memang benar.
	if klausa, arg, pakai := scope.Chapter(ctx).SQL("chapter_id", len(args)+1); klausa != "" {
		if pakai {
			args = append(args, arg)
		}
		where = append(where, klausa)
	}
	if f.MemberID != "" {
		add("member_id = $%d", f.MemberID)
	}
	if len(f.IDs) > 0 {
		add("id = ANY($%d::uuid[])", f.IDs)
	}
	if len(f.MemberIDs) > 0 {
		add("member_id = ANY($%d)", f.MemberIDs)
	}
	if f.SentFrom != "" {
		add("paper_id_sent_at >= $%d", f.SentFrom)
	}
	if f.SentTo != "" {
		add("paper_id_sent_at < ($%d::date + interval '1 day')", f.SentTo)
	}
	if f.Search != "" {
		// Mencakup NOMOR dan NAMA MEMBER. Sebelumnya server hanya mencari nomor,
		// dan klien menyaring nama sendiri setelah menarik seluruh baris —
		// begitu paginasi pindah ke server, pencarian nama hanya akan berlaku
		// pada halaman yang kebetulan sedang tampil, dan orang akan menyimpulkan
		// membernya tidak ada.
		//
		// EXISTS, bukan JOIN: join menggandakan baris bila suatu saat relasinya
		// berubah, dan penggandaan itu akan mengacaukan hitungan maupun jumlah
		// pada ringkasan.
		add(`(number ILIKE $%[1]d OR EXISTS (
			SELECT 1 FROM members m WHERE m.id = invoices.member_id AND m.name ILIKE $%[1]d))`,
			"%"+f.Search+"%")
	}
	if f.PeriodFrom != "" {
		add("period_start >= $%d::date", f.PeriodFrom)
	}
	if f.PeriodTo != "" {
		add("period_start <= $%d::date", f.PeriodTo)
	}
	if f.DueFrom != "" {
		add("due_date >= $%d", f.DueFrom)
	}
	if f.DueTo != "" {
		add("due_date <= $%d", f.DueTo)
	}
	if f.IssuedFrom != "" {
		add("created_at >= $%d", f.IssuedFrom)
	}
	if f.IssuedTo != "" {
		// inclusive: cover the whole end day
		add("created_at < ($%d::date + interval '1 day')", f.IssuedTo)
	}
	// Umur tunggakan dihitung dari due_date terhadap HARI INI di basis data,
	// bukan dari tanggal yang dikirim klien: jam peramban bisa salah, dan umur
	// tunggakan yang bergeser sehari mengubah invoice mana yang masuk laporan.
	//
	// Hanya sent dan overdue yang punya umur — yang lain sudah selesai urusannya.
	// Pengajuan renewal ke BNI Global hanya berlaku untuk invoice renewal yang
	// lunas, jadi kedua nilainya sekaligus membatasi tipe dan status.
	switch f.Submission {
	case "pending":
		where = append(where, "type = 'renewal' AND status = 'paid' AND renewal_submitted_at IS NULL")
	case "done":
		where = append(where, "type = 'renewal' AND status = 'paid' AND renewal_submitted_at IS NOT NULL")
	}
	switch f.Aging {
	case "1-30":
		where = append(where, "status IN ('sent','overdue') AND due_date BETWEEN current_date - 30 AND current_date - 1")
	case "31-60":
		where = append(where, "status IN ('sent','overdue') AND due_date BETWEEN current_date - 60 AND current_date - 31")
	case "60+":
		where = append(where, "status IN ('sent','overdue') AND due_date < current_date - 60")
	}

	return strings.Join(where, " AND "), args
}

// TandaiOverdue mengubah invoice `sent` yang lewat jatuh tempo menjadi
// `overdue` dan mencatat tiap perubahan di audit log, dalam satu pernyataan.
//
// "Hari ini" adalah current_date basis data, sama dengan yang dipakai saringan
// umur tunggakan dan worker pengingat. Tiga tempat dengan tiga pengertian hari
// ini akan membuat invoice yang sama terhitung telat di satu layar dan belum
// di layar lain.
//
// Pernyataannya aman dijalankan bersamaan dengan pelunasan: UPDATE menunggu
// kunci barisnya, lalu memeriksa ulang status = 'sent' sebelum menulis.
func (r *Repository) TandaiOverdue(ctx context.Context) (int, error) {
	tag, err := r.db.Exec(ctx, `
		WITH telat AS (
			UPDATE invoices SET status = 'overdue', updated_at = now()
			WHERE status = 'sent' AND due_date < current_date
			RETURNING id)
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_name, notes)
		SELECT id, 'overdue', 'sent', 'overdue', 'Sistem', 'Lewat jatuh tempo' FROM telat`)
	if err != nil {
		return 0, fmt.Errorf("tandai overdue: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// CatatDenda menghitung ulang denda seluruh invoice yang belum dibayar dan
// menyimpan yang berubah. Nominal tagihan tidak disentuh. Bila dendanya
// dimatikan di Pengaturan, catatan pada invoice yang belum dibayar dikosongkan.
func (r *Repository) CatatDenda(ctx context.Context) (int, error) {
	rule, err := r.LateFeeRule(ctx)
	if err != nil {
		return 0, err
	}
	rows, err := r.db.Query(ctx, "SELECT "+columns+` FROM invoices
		WHERE status IN ('sent', 'overdue')
		  AND (late_fee IS NOT NULL OR least(period_start, due_date) < current_date)`)
	if err != nil {
		return 0, fmt.Errorf("ambil invoice untuk denda: %w", err)
	}
	defer rows.Close()

	now := time.Now()
	var tulis pgx.Batch
	for rows.Next() {
		inv, err := scan(rows)
		if err != nil {
			return 0, err
		}
		var baru *domain.LateFee
		if f := rule.Hitung(*inv, now); f.Nominal > 0 {
			baru = &f
		}
		if (baru == nil) == (inv.LateFee == nil) && (baru == nil || *baru == *inv.LateFee) {
			continue
		}
		// Status diperiksa lagi: invoice bisa lunas sejak dibaca, dan denda pada
		// invoice lunas tidak boleh berubah.
		tulis.Queue("UPDATE invoices SET late_fee = $2 WHERE id = $1 AND status IN ('sent', 'overdue')", inv.ID, baru)
	}
	if err := rows.Err(); err != nil {
		return 0, fmt.Errorf("baca invoice untuk denda: %w", err)
	}
	if tulis.Len() == 0 {
		return 0, nil
	}
	if err := r.db.SendBatch(ctx, &tulis).Close(); err != nil {
		return 0, fmt.Errorf("simpan denda: %w", err)
	}
	return tulis.Len(), nil
}

// rincianUntuk mengembalikan rincian harga yang disimpan bersama invoice,
// sebagai JSON, atau nil bila invoicenya satu baris.
//
// Rincian hanya disimpan bila pengaturan rincian aktif DAN nominal invoice
// sama dengan harga yang berlaku untuk tipenya. Nominal yang diketik sendiri
// tidak punya rincian yang sah: memaksakan baris pengaturan ke nominal lain
// menghasilkan invoice yang barisnya tidak berjumlah sama dengan totalnya.
//
// Dibaca di dalam transaksi pembuatnya, supaya harga yang dicocokkan adalah
// harga pada saat invoice itu ditulis.
func rincianUntuk(ctx context.Context, tx pgx.Tx, t domain.InvoiceType, amount int64) ([]byte, error) {
	var r domain.RincianBiaya
	var kurs int64
	err := tx.QueryRow(ctx, `
		SELECT usd_rate, rincian_aktif, komponen_pendaftaran_usd, komponen_keanggotaan_usd,
		       ppn_persen, biaya_training
		FROM fee_settings WHERE id = 'default'`).Scan(
		&kurs, &r.Aktif, &r.PendaftaranUSD, &r.KeanggotaanUSD, &r.PPNPersen, &r.Training)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("baca rincian biaya: %w", err)
	}
	if !r.Aktif {
		return nil, nil
	}
	baris := r.Baris(t, kurs)
	if len(baris) == 0 || domain.JumlahBaris(baris) != amount {
		return nil, nil
	}
	return json.Marshal(baris)
}

// List returns a filtered page plus the total row count for that filter.
func (r *Repository) List(ctx context.Context, f domain.InvoiceFilter) ([]domain.Invoice, int, error) {
	clause, args := klausaFilter(ctx, f)

	var total int
	if err := r.db.QueryRow(ctx, "SELECT COUNT(*) FROM invoices WHERE "+clause, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("hitung invoice: %w", err)
	}

	// Nilai urutan dipilih dari daftar tetap, tidak pernah dirakit dari masukan.
	urutan := "created_at DESC"
	if f.Sort == "sent" {
		urutan = "paper_id_sent_at DESC NULLS LAST, created_at DESC"
	}

	args = append(args, f.Limit, f.Offset)
	query := fmt.Sprintf(
		"SELECT %s FROM invoices WHERE %s ORDER BY "+urutan+" LIMIT $%d OFFSET $%d",
		columns, clause, len(args)-1, len(args),
	)

	rows, err := r.db.Query(ctx, query, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("ambil invoice: %w", err)
	}
	defer rows.Close()

	items := make([]domain.Invoice, 0, f.Limit)
	for rows.Next() {
		inv, err := scan(rows)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, *inv)
	}
	return items, total, rows.Err()
}

// GetByID membaca satu invoice, dibatasi chapter pemanggil.
//
// Batasnya masuk ke KLAUSA WHERE, bukan diperiksa setelah barisnya terbaca.
// Bedanya terlihat pada jawabannya: invoice chapter lain berakhir sebagai 404
// "tidak ditemukan", bukan 403 "tidak boleh". Yang kedua membocorkan bahwa
// invoice itu ADA — dan bagi ST yang menebak-nebak nomor invoice, itu sudah
// informasi yang tidak berhak ia miliki.
func (r *Repository) GetByID(ctx context.Context, id string) (*domain.Invoice, error) {
	lim := scope.Chapter(ctx)
	switch {
	case lim.Buntu:
		return nil, httpx.ErrNotFound
	case lim.Terbatas:
		return scan(r.db.QueryRow(ctx,
			"SELECT "+columns+" FROM invoices WHERE id = $1 AND chapter_id = $2", id, lim.ChapterID))
	}
	return scan(r.db.QueryRow(ctx, "SELECT "+columns+" FROM invoices WHERE id = $1", id))
}

// Create inserts the invoice and its first audit entry in one transaction, so
// no invoice can exist without a timeline.
// Create menulis invoice beserta baris audit pertamanya dalam satu transaksi.
//
// Bila number kosong, nomornya dibangkitkan DI DALAM transaksi ini, setelah
// mengambil advisory lock per tahun. Itu bukan kehati-hatian berlebihan:
// penomoran menghitung baris yang sudah ada, jadi dua pemanggil yang membaca
// sebelum salah satunya menulis akan menghitung nomor yang sama. Indeks unik
// menolak yang kedua, dan pemanggil menerima 500 tanpa penjelasan.
//
// Terukur sebelum diperbaiki: 24 pembuatan serentak → 20 gagal. Aksi massal
// "buat invoice renewal" menembakkan satu batch dari satu klik, jadi ini bukan
// kasus teoretis.
//
// Lock-nya per tahun dan dilepas saat transaksi selesai, jadi yang terserialkan
// hanya penomoran — bukan seluruh penulisan invoice.
func (r *Repository) Create(ctx context.Context, in domain.CreateInvoiceInput, number, currency string) (*domain.Invoice, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	if number == "" {
		year := in.DueDate.Time.Year()
		// hashtext memetakan prefix ke satu int64; lock-nya transaction-scoped.
		if _, err := tx.Exec(ctx,
			"SELECT pg_advisory_xact_lock(hashtext($1))", numberPrefix(year)); err != nil {
			return nil, fmt.Errorf("kunci penomoran: %w", err)
		}
		number, err = nextNumberTx(ctx, tx, year)
		if err != nil {
			return nil, err
		}
	}

	// Chapter invoice HARUS chapter membernya. Keduanya datang terpisah dari
	// klien, dan tanpa pemeriksaan ini keduanya boleh berbeda: pengujian
	// membuat invoice untuk mem-003 (BNI Nusantara) dengan chapterId ch-garuda
	// dan dijawab 201. Tidak ada yang merah, tapi pendapatan chapter jadi salah
	// hitung selamanya — dan salahnya tidak terlihat dari invoice itu sendiri.
	//
	// Diperiksa di sini, bukan di service: hanya di dalam transaksi ini
	// jawabannya masih berlaku saat barisnya benar-benar ditulis.
	// ST hanya boleh menerbitkan di chapternya sendiri.
	//
	// Membaca ini SEBELUM menyentuh basis data: menolak lebih awal berarti tidak
	// ada nomor invoice yang terbakar untuk permintaan yang memang akan ditolak,
	// dan nomor Paper.id tidak bisa dikembalikan setelah terpakai.
	if lim := scope.Chapter(ctx); lim.Buntu || (lim.Terbatas && in.ChapterID != lim.ChapterID) {
		return nil, httpx.Forbidden("tidak boleh menerbitkan invoice untuk chapter lain")
	}

	// Baris member dikunci sampai transaksi selesai. Penjaga renewal per
	// konfirmasi dan pendaftaran ganda di bawah membaca invoice yang sudah ada,
	// dan tanpa kunci ini dua pembuatan serentak sama-sama tidak melihat yang
	// lain lalu sama-sama lolos. Advisory lock penomoran tidak menutupnya: nomor
	// dari klien melewatinya, dan kuncinya per tahun due date. NO KEY UPDATE,
	// bukan UPDATE, supaya penulisan lain yang hanya merujuk member ini lewat
	// foreign key tidak ikut tertahan.
	var chapterMember string
	var statusMember domain.MemberStatus
	var diarsipkan bool
	switch err := tx.QueryRow(ctx,
		"SELECT chapter_id, status, archived_at IS NOT NULL FROM members WHERE id = $1 FOR NO KEY UPDATE", in.MemberID,
	).Scan(&chapterMember, &statusMember, &diarsipkan); {
	case errors.Is(err, pgx.ErrNoRows):
		return nil, httpx.BadRequest("memberId tidak ditemukan")
	case err != nil:
		return nil, fmt.Errorf("periksa chapter member: %w", err)
	case diarsipkan:
		return nil, httpx.BadRequest("member ini sudah dihapus; pulihkan dulu dari halaman Member sebelum menagihnya")
	case chapterMember != in.ChapterID:
		return nil, httpx.BadRequest(fmt.Sprintf(
			"chapterId %q bukan chapter member tersebut (%q)", in.ChapterID, chapterMember))
	// Tipe mengikuti status: pendaftaran untuk yang belum anggota (visitor,
	// pending), renewal untuk yang sudah (active, inactive). Pesannya menunjuk
	// tipe yang seharusnya, supaya yang menolak sekaligus memberi jalan.
	case !statusMember.BolehDitagih(in.Type):
		return nil, httpx.BadRequest(pesanTipeSalah(statusMember, in.Type))
	}
	if in.Type == domain.TypeRenewal {
		if err := periksaKonfirmasiRenewal(ctx, tx, in.MemberID); err != nil {
			return nil, err
		}
	}
	// Pendaftaran hanya sekali. New member boleh ditagih pendaftaran (yang
	// dibuat lewat Tambah Member belum membayar biaya bergabung), dan aturan
	// itu yang membuat pendaftaran kedua harus dicegah di sini: visitor yang
	// sudah melunasi pendaftaran juga berstatus new_member.
	if in.Type == domain.TypeRegistration {
		var ada bool
		if err := tx.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM invoices WHERE member_id = $1 AND type = 'registration'
			                AND status NOT IN ('cancelled', 'terminated'))`, in.MemberID).Scan(&ada); err != nil {
			return nil, fmt.Errorf("periksa pendaftaran ganda: %w", err)
		}
		if ada {
			return nil, httpx.BadRequest("member ini sudah punya invoice pendaftaran; batalkan yang lama dulu bila memang perlu diterbitkan ulang")
		}
	}

	rincian, err := rincianUntuk(ctx, tx, in.Type, in.Amount)
	if err != nil {
		return nil, err
	}

	const q = `
		INSERT INTO invoices (number, member_id, chapter_id, type, amount, currency,
		                      due_date, period_start, period_end, status, notes, created_by, rincian)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft',$10,$11,$12)
		RETURNING ` + columns

	inv, err := scan(tx.QueryRow(ctx, q,
		number, in.MemberID, in.ChapterID, in.Type, in.Amount, currency,
		in.DueDate.Time, in.PeriodStart.Time, in.PeriodEnd.Time, in.Notes, in.CreatedBy, rincian,
	))
	if err != nil {
		return nil, err
	}

	if err := recordAudit(ctx, tx, auditRow{
		InvoiceID: inv.ID,
		Action:    domain.AuditCreated,
		NewStatus: &inv.Status,
		ActorID:   in.CreatedBy,
	}); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("simpan invoice: %w", err)
	}
	return inv, nil
}

// Update writes only the fields present in the patch, and appends an audit row
// describing the change. The row is locked FOR UPDATE first so two concurrent
// patches can't record contradictory before-states.
func (r *Repository) Update(ctx context.Context, id string, in domain.UpdateInvoiceInput) (*domain.Invoice, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	lama, err := scan(tx.QueryRow(ctx, "SELECT "+columns+" FROM invoices WHERE id = $1 FOR UPDATE", id))
	if err != nil {
		return nil, err
	}
	oldStatus := lama.Status

	// Pemeriksaan yang mengikat, di bawah lock baris. Service sudah memeriksa
	// hal yang sama sebelum transaksi, tetapi status bisa berubah di antaranya.
	if err := oldStatus.ValidateUpdateFrom(in); err != nil {
		return nil, httpx.Conflict(err.Error())
	}
	// Permintaan yang diulang, misalnya klik ganda pada Batalkan, tidak
	// menulis apa pun: tidak ada baris yang berubah, dan riwayat tidak
	// bertambah satu entri "diubah" untuk setiap klik.
	if !berubah(lama, in) {
		return lama, nil
	}

	sets := []string{"updated_at = now()"}
	args := []any{}
	set := func(col string, value any) {
		args = append(args, value)
		sets = append(sets, fmt.Sprintf("%s = $%d", col, len(args)))
	}

	if in.Rincian != nil {
		rincian, err := json.Marshal(in.Rincian)
		if err != nil {
			return nil, fmt.Errorf("susun item invoice: %w", err)
		}
		set("rincian", rincian)
		set("amount", domain.JumlahBaris(in.Rincian))
	}
	if in.Amount != nil {
		// Nominal baru, rincian baru: baris lama tidak lagi berjumlah sama.
		rincian, err := rincianUntuk(ctx, tx, lama.Type, *in.Amount)
		if err != nil {
			return nil, err
		}
		set("rincian", rincian)
		set("amount", *in.Amount)
	}
	if in.DueDate != nil {
		set("due_date", in.DueDate.Time)
	}
	if in.PeriodStart != nil {
		set("period_start", in.PeriodStart.Time)
	}
	if in.PeriodEnd != nil {
		set("period_end", in.PeriodEnd.Time)
	}
	if in.Notes != nil {
		set("notes", *in.Notes)
	}
	if in.Status != nil {
		set("status", *in.Status)
		switch *in.Status {
		case domain.StatusPaid:
			sets = append(sets, "paid_at = COALESCE(paid_at, now())", "paid_amount = COALESCE(paid_amount, amount)")
		case domain.StatusCancelled:
			sets = append(sets, "cancelled_at = COALESCE(cancelled_at, now())")
		}
	}
	if in.CancelReason != nil {
		set("cancel_reason", *in.CancelReason)
	}
	if in.CancelledBy != nil {
		set("cancelled_by", *in.CancelledBy)
	}
	if in.PaperIDInvoiceID != nil {
		set("paper_id_invoice_id", *in.PaperIDInvoiceID)
	}
	if in.PaperIDInvoiceURL != nil {
		set("paper_id_invoice_url", *in.PaperIDInvoiceURL)
	}
	if in.PaperIDPaymentURL != nil {
		set("paper_id_payment_url", *in.PaperIDPaymentURL)
	}
	if in.PaperIDSentAt != nil {
		set("paper_id_sent_at", *in.PaperIDSentAt)
	}

	args = append(args, id)
	q := fmt.Sprintf("UPDATE invoices SET %s WHERE id = $%d RETURNING %s",
		strings.Join(sets, ", "), len(args), columns)

	inv, err := scan(tx.QueryRow(ctx, q, args...))
	if err != nil {
		return nil, err
	}

	entry := auditRow{
		InvoiceID: inv.ID,
		Action:    domain.AuditUpdated,
		ActorID:   in.ActorID,
		ActorName: in.ActorName,
		Notes:     in.CancelReason,
	}
	if in.Rincian != nil && !slices.Equal(in.Rincian, lama.Rincian) {
		catatan := fmt.Sprintf("Item diubah, total Rp %d menjadi Rp %d", lama.Amount, inv.Amount)
		entry.Notes = &catatan
	}
	if in.Status != nil && *in.Status != oldStatus {
		entry.Action = domain.ActionForStatus(*in.Status)
		entry.OldStatus = &oldStatus
		entry.NewStatus = in.Status
	}
	if err := recordAudit(ctx, tx, entry); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("simpan perubahan invoice: %w", err)
	}
	return inv, nil
}

// auditRow is the payload of one invoice_audit_log insert.
// AttachTaxInvoice melampirkan (atau mengganti) faktur pajak invoice lunas.
//
// Faktur pajak terbit atas pembayaran yang sudah diterima, jadi invoice yang
// belum lunas ditolak. Baris dikunci lebih dulu supaya pelunasan dan
// pembatalan yang berjalan bersamaan tidak lolos di antara pemeriksaan dan
// penulisan. Setiap lampiran meninggalkan baris audit.
func (r *Repository) AttachTaxInvoice(ctx context.Context, id, url string, actorID, actorName *string) (*domain.Invoice, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	q := "SELECT status, tax_invoice_url FROM invoices WHERE id = $1"
	args := []any{id}
	if klausa, arg, pakai := scope.Chapter(ctx).SQL("chapter_id", 2); klausa != "" {
		q += " AND " + klausa
		if pakai {
			args = append(args, arg)
		}
	}
	var status domain.InvoiceStatus
	var lama *string
	if err := tx.QueryRow(ctx, q+" FOR UPDATE", args...).Scan(&status, &lama); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.ErrNotFound
		}
		return nil, fmt.Errorf("kunci invoice: %w", err)
	}
	if status != domain.StatusPaid {
		return nil, httpx.BadRequest("faktur pajak hanya bisa dilampirkan pada invoice yang sudah lunas")
	}

	inv, err := scan(tx.QueryRow(ctx, `
		UPDATE invoices SET tax_invoice_url = $2, tax_invoice_at = now(), updated_at = now()
		WHERE id = $1 RETURNING `+columns, id, url))
	if err != nil {
		return nil, err
	}

	catatan := "faktur pajak dilampirkan"
	if lama != nil && *lama != "" {
		catatan = "faktur pajak diganti"
	}
	if err := recordAudit(ctx, tx, auditRow{
		InvoiceID: id, Action: domain.AuditTaxInvoice,
		ActorID: actorID, ActorName: actorName, Notes: &catatan,
	}); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("simpan faktur pajak: %w", err)
	}
	return inv, nil
}

type auditRow struct {
	InvoiceID string
	Action    domain.AuditAction
	OldStatus *domain.InvoiceStatus
	NewStatus *domain.InvoiceStatus
	ActorID   *string
	ActorName *string
	Notes     *string
}

// recordAudit appends to the timeline inside the caller's transaction, so the
// log can never drift from the invoice it describes.
func recordAudit(ctx context.Context, tx pgx.Tx, e auditRow) error {
	const q = `
		INSERT INTO invoice_audit_log (invoice_id, action, old_status, new_status, actor_id, actor_name, notes)
		VALUES ($1,$2,$3,$4,$5,$6,$7)`
	if _, err := tx.Exec(ctx, q, e.InvoiceID, e.Action, e.OldStatus, e.NewStatus,
		e.ActorID, e.ActorName, e.Notes); err != nil {
		return fmt.Errorf("catat audit log: %w", err)
	}
	return nil
}

// Delete membuang invoice beserta jejak auditnya, dalam satu transaksi.
//
// Versi sebelumnya hanya menghapus barisnya sendiri, dan itu TIDAK PERNAH
// berhasil sekali pun: setiap invoice punya baris invoice_audit_log sejak
// detik ia dibuat — recordAudit menulisnya di dalam transaksi Create — dan
// FK-nya tidak punya klausa on delete. Jadi setiap penghapusan menabrak
//
//	violates foreign key constraint "invoice_audit_log_invoice_id_fkey"
//
// dan keluar sebagai 500. Bukan sebagian: SETIAP invoice, termasuk yang dari
// data contoh, karena semuanya punya jejak audit.
//
// Jejaknya ikut dihapus, bukan disisakan: ia menggambarkan invoice yang sudah
// tidak ada, dan penghapusan hanya diizinkan saat belum ada pembayaran sama
// sekali — dijaga di service lewat CountPayments.
func (r *Repository) Delete(ctx context.Context, id string) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	var status domain.InvoiceStatus
	switch err := tx.QueryRow(ctx, "SELECT status FROM invoices WHERE id = $1 FOR UPDATE", id).Scan(&status); {
	case errors.Is(err, pgx.ErrNoRows):
		return httpx.ErrNotFound
	case err != nil:
		return fmt.Errorf("baca invoice: %w", err)
	case status != domain.StatusDraft:
		return httpx.Conflict(errBukanDraft)
	}

	if _, err := tx.Exec(ctx, "DELETE FROM invoice_audit_log WHERE invoice_id = $1", id); err != nil {
		return fmt.Errorf("hapus jejak audit: %w", err)
	}
	tag, err := tx.Exec(ctx, "DELETE FROM invoices WHERE id = $1", id)
	if err != nil {
		if e := salahMasukan(err); e != nil {
			return e
		}
		return fmt.Errorf("hapus invoice: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return httpx.ErrNotFound
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("hapus invoice: %w", err)
	}
	return nil
}

// berubah melaporkan apakah patch mengubah setidaknya satu kolom tersimpan.
func berubah(lama *domain.Invoice, in domain.UpdateInvoiceInput) bool {
	beda := func(baru, sekarang *string) bool { return baru != nil && (sekarang == nil || *baru != *sekarang) }
	tanggal := func(baru *domain.Date, sekarang domain.Date) bool {
		return baru != nil && baru.String() != sekarang.String()
	}
	return (in.Amount != nil && *in.Amount != lama.Amount) ||
		(in.Rincian != nil && !slices.Equal(in.Rincian, lama.Rincian)) ||
		tanggal(in.DueDate, lama.DueDate) || tanggal(in.PeriodStart, lama.PeriodStart) || tanggal(in.PeriodEnd, lama.PeriodEnd) ||
		(in.Status != nil && *in.Status != lama.Status) ||
		beda(in.Notes, lama.Notes) || beda(in.CancelReason, lama.CancelReason) || beda(in.CancelledBy, lama.CancelledBy) ||
		beda(in.PaperIDInvoiceID, lama.PaperIDInvoiceID) || beda(in.PaperIDInvoiceURL, lama.PaperIDInvoiceURL) ||
		beda(in.PaperIDPaymentURL, lama.PaperIDPaymentURL) ||
		(in.PaperIDSentAt != nil && (lama.PaperIDSentAt == nil || !in.PaperIDSentAt.Equal(*lama.PaperIDSentAt)))
}

// CountPayments reports how many payments reference an invoice — used to block
// deletes that would orphan payment rows.
func (r *Repository) CountPayments(ctx context.Context, invoiceID string) (int, error) {
	var n int
	err := r.db.QueryRow(ctx, "SELECT COUNT(*) FROM payments WHERE invoice_id = $1", invoiceID).Scan(&n)
	return n, err
}

func numberPrefix(year int) string { return fmt.Sprintf("INV-%d-", year) }

// NextNumber memperkirakan nomor berikutnya untuk ditampilkan di form.
//
// HANYA untuk pratinjau. Nomor yang benar-benar dipakai dibangkitkan ulang di
// dalam transaksi Create, di bawah advisory lock — nilai dari sini bisa basi
// begitu invoice lain dibuat, dan memakainya sebagai nomor final adalah balapan
// yang sudah pernah menjatuhkan 20 dari 24 permintaan serentak.
func (r *Repository) NextNumber(ctx context.Context, year int) (string, error) {
	return nextNumberTx(ctx, r.db, year)
}

// querier mencakup pool maupun transaksi, supaya penomoran bisa dipanggil dari
// dalam Create tanpa menyalin SQL-nya.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func nextNumberTx(ctx context.Context, q querier, year int) (string, error) {
	prefix := numberPrefix(year)
	var count int
	if err := q.QueryRow(ctx,
		"SELECT COUNT(*) FROM invoices WHERE number LIKE $1", prefix+"%").Scan(&count); err != nil {
		return "", fmt.Errorf("hitung nomor invoice: %w", err)
	}
	return fmt.Sprintf("%s%03d", prefix, count+1), nil
}

// LateFeeRule membaca pengaturan denda dari app_settings.
//
// Pengaturan yang hilang atau tidak terbaca berarti denda MATI, bukan denda
// dengan nilai bawaan. Arahnya disengaja: fitur uang yang menyala sendiri
// karena sebuah baris gagal dibaca akan menampilkan tagihan yang tidak pernah
// diminta siapa pun.
func (r *Repository) LateFeeRule(ctx context.Context) (domain.LateFeeRule, error) {
	rows, err := r.db.Query(ctx,
		`SELECT key, value FROM app_settings
		 WHERE key IN ('denda_aktif','denda_per_hari','denda_maks_hari',
		               'denda_jenis','denda_satuan','denda_persen')`)
	if err != nil {
		return domain.LateFeeRule{}, fmt.Errorf("baca pengaturan denda: %w", err)
	}
	defer rows.Close()

	// Bawaannya rupiah per hari — bentuk yang berlaku sebelum jenis dan satuan
	// ada. Pengaturan lama yang hanya menyimpan denda_per_hari karena itu tetap
	// menghasilkan denda yang sama persis, bukan nol dan bukan angka lain.
	out := domain.LateFeeRule{Jenis: domain.DendaRupiah, Satuan: domain.SatuanHari}
	for rows.Next() {
		var k, v string
		if err := rows.Scan(&k, &v); err != nil {
			return domain.LateFeeRule{}, fmt.Errorf("scan pengaturan denda: %w", err)
		}
		v = strings.TrimSpace(v)
		switch k {
		case "denda_aktif":
			out.Aktif = v == "true"
		case "denda_per_hari":
			n, err := strconv.ParseInt(v, 10, 64)
			if err != nil {
				// Nilai rusak diperlakukan sebagai nol, yang mematikan dendanya.
				// Menebak angka lain berarti menagih jumlah yang tidak pernah
				// ditetapkan siapa pun.
				n = 0
			}
			out.PerSatuan = n
		case "denda_maks_hari":
			n, _ := strconv.Atoi(v)
			out.MaksHari = n
		case "denda_jenis":
			// Nilai yang tidak dikenal jatuh ke rupiah, bukan ke persen.
			// Salah baca yang menghasilkan persentase dari nominal invoice jauh
			// lebih besar akibatnya daripada salah baca yang menghasilkan
			// nominal tetap.
			if domain.JenisDenda(v) == domain.DendaPersen {
				out.Jenis = domain.DendaPersen
			}
		case "denda_satuan":
			switch domain.SatuanDenda(v) {
			case domain.SatuanMinggu:
				out.Satuan = domain.SatuanMinggu
			case domain.SatuanBulan:
				out.Satuan = domain.SatuanBulan
			}
		case "denda_persen":
			f, err := strconv.ParseFloat(v, 64)
			if err != nil || f < 0 {
				f = 0
			}
			out.PersenPerSatuan = f
		}
	}
	return out, rows.Err()
}

// Summary mengagregasi SELURUH hasil filter, bukan halaman yang ditampilkan.
//
// Satu query, dikelompokkan per status. Menghitungnya di klien dari halaman yang
// sedang tampil akan menampilkan angka yang jauh lebih kecil daripada
// kenyataannya — dan tidak ada satu pun tanda bahwa itu keliru.
// cocokStatus melaporkan satu baris masuk ke filter status yang diminta.
//
// Aturannya SENGAJA meniru klausaFilter, termasuk arti "outstanding" sebagai
// sent + overdue. Keduanya menjawab pertanyaan yang sama pada dua tempat: SQL
// menyaring baris yang dikirim, ini menyaring baris yang dijumlahkan ke ByType.
// Kalau keduanya berbeda, kartu ringkasan akan menghitung invoice yang tidak
// ada di tabel di bawahnya — dan selisihnya tidak akan terlihat sebagai galat,
// hanya sebagai angka yang tidak seorang pun bisa jelaskan.
func cocokStatus(diminta, status string) bool {
	switch diminta {
	case "":
		return true
	case "outstanding":
		return status == string(domain.StatusSent) || status == string(domain.StatusOverdue)
	default:
		return status == diminta
	}
}

func (r *Repository) Summary(ctx context.Context, f domain.InvoiceFilter) (*domain.InvoiceSummary, error) {
	// Status dikosongkan: tab status menampilkan rincian PER status, jadi
	// menyaring ke satu status lebih dulu membuat sisanya selalu nol. Filter
	// lainnya tetap berlaku.
	tanpaStatus := f
	tanpaStatus.Status = ""
	clause, args := klausaFilter(ctx, tanpaStatus)

	// SATU query untuk dua rincian, dikelompokkan status DAN tipe sekaligus.
	//
	// Dua query terpisah — satu per status, satu per tipe — akan membaca tabel
	// yang sama dua kali dengan filter yang sedikit berbeda, dan perbedaan itu
	// adalah tempat keduanya perlahan tidak lagi cocok. Matriksnya dijumlahkan
	// di sini, jadi angka tab dan angka kartu berasal dari baris yang sama.
	rows, err := r.db.Query(ctx,
		"SELECT status::text, type::text, COUNT(*), COALESCE(SUM(amount),0) FROM invoices WHERE "+
			clause+" GROUP BY 1, 2", args...)
	if err != nil {
		return nil, fmt.Errorf("ringkas invoice: %w", err)
	}
	defer rows.Close()

	out := &domain.InvoiceSummary{
		ByStatus: map[string]domain.InvoiceBucket{},
		ByType:   map[string]domain.InvoiceBucket{},
	}
	tambah := func(m map[string]domain.InvoiceBucket, kunci string, b domain.InvoiceBucket) {
		lama := m[kunci]
		lama.Count += b.Count
		lama.Amount += b.Amount
		m[kunci] = lama
	}

	for rows.Next() {
		var status, tipe string
		var b domain.InvoiceBucket
		if err := rows.Scan(&status, &tipe, &b.Count, &b.Amount); err != nil {
			return nil, fmt.Errorf("scan ringkasan: %w", err)
		}

		tambah(out.ByStatus, status, b)

		// ByType MENGIKUTI status yang diminta, ByStatus tidak. Perbandingannya
		// memakai f.Status — permintaan aslinya — bukan tanpaStatus.
		if cocokStatus(f.Status, status) {
			tambah(out.ByType, tipe, b)
		}

		// cancelled dan terminated TIDAK masuk total: tagihan yang ditarik
		// kembali atau gugur karena keanggotaan diputus bukan pendapatan, dan
		// memasukkannya menggelembungkan angka yang dibaca sebagai total
		// tertagih.
		//
		// Dijumlahkan dari bucket BARIS INI, bukan dari agregat berjalan di
		// ByStatus — satu status muncul sekali per tipe, jadi memakai agregatnya
		// akan menghitung status bertipe ganda dua kali.
		if status != string(domain.StatusCancelled) && status != string(domain.StatusTerminated) {
			out.Total.Count += b.Count
			out.Total.Amount += b.Amount
		}
	}
	return out, rows.Err()
}

// pesanTipeSalah menyusun alasan penolakan tipe invoice yang tidak cocok dengan
// status member, berikut tipe yang seharusnya dipakai.
func pesanTipeSalah(status domain.MemberStatus, tipe domain.InvoiceType) string {
	if tipe == domain.TypeRenewal {
		return fmt.Sprintf("member berstatus %s belum menjadi anggota, jadi tidak bisa ditagih renewal; terbitkan invoice pendaftaran", status)
	}
	return fmt.Sprintf("member berstatus %s sudah menjadi anggota, jadi tidak bisa ditagih pendaftaran; terbitkan invoice renewal", status)
}

// periksaKonfirmasiRenewal menahan invoice renewal sampai MC menjawab
// "Diterima" pada permintaan konfirmasi renewal terakhir member itu.
//
// Alurnya Member, lalu Konfirmasi Renewal, baru Invoice. Tagihan yang
// terbit sebelum MC memastikan member akan memperpanjang adalah tagihan yang
// mungkin harus dibatalkan, dan nomor Paper.id yang sudah terpakai tidak bisa
// dikembalikan. Yang dibaca permintaan TERAKHIR, supaya jawaban "Diterima"
// tahun lalu tidak membuka tagihan tahun ini.
//
// Satu jawaban "Diterima" membuka SATU invoice renewal. Tanpa batas ini
// invoice yang sama bisa terbit dua kali, dari Buat Invoice lalu dari Perlu
// Tindakan, dan member tertagih ganda. Invoice yang dibatalkan atau
// diterminasi tidak dihitung, jadi tagihan yang salah tetap bisa diganti.
func periksaKonfirmasiRenewal(ctx context.Context, tx pgx.Tx, memberID string) error {
	var jawaban domain.RenewalAnswer
	var sudahAda bool
	err := tx.QueryRow(ctx, `
		SELECT r.answer,
		       EXISTS (SELECT 1 FROM invoices i
		                WHERE i.member_id = r.member_id AND i.type = 'renewal'
		                  AND i.status NOT IN ('cancelled', 'terminated')
		                  AND i.created_at >= r.requested_at)
		  FROM renewal_requests r
		 WHERE r.member_id = $1
		 ORDER BY r.requested_at DESC
		 LIMIT 1`, memberID).Scan(&jawaban, &sudahAda)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return httpx.BadRequest("member ini belum dimintai konfirmasi renewal; minta konfirmasi di halaman Konfirmasi Renewal dulu")
	case err != nil:
		return fmt.Errorf("periksa konfirmasi renewal: %w", err)
	}
	switch jawaban {
	case domain.RenewalWillRenew:
		if sudahAda {
			return httpx.BadRequest("member ini sudah punya invoice renewal untuk konfirmasi terakhirnya; batalkan invoice itu dulu bila perlu diterbitkan ulang")
		}
		return nil
	case domain.RenewalPending:
		return httpx.BadRequest("konfirmasi renewal member ini belum dijawab MC")
	case domain.RenewalWillNot:
		return httpx.BadRequest("MC menjawab member ini tidak memperpanjang; invoice renewal tidak diterbitkan")
	default:
		return httpx.BadRequest("jawaban MC atas konfirmasi renewal member ini masih belum pasti")
	}
}

// AjukanRenewal menandai invoice renewal yang lunas sudah diajukan finance ke
// BNI Global, lalu mengembalikan jumlah yang benar-benar ditandai.
//
// Invoice yang belum lunas, bukan renewal, atau sudah diajukan dilewati oleh
// klausa WHERE-nya, jadi menekan tombolnya dua kali tidak menggeser tanggal
// pengajuan pertama.
func (r *Repository) AjukanRenewal(ctx context.Context, ids []string, tanggal time.Time,
	actorID, actorName *string) (int, error) {

	tx, err := r.db.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	rows, err := tx.Query(ctx, `
		UPDATE invoices
		   SET renewal_submitted_at = $2, renewal_submitted_by = $3, updated_at = now()
		 WHERE id = ANY($1::uuid[]) AND type = 'renewal' AND status = 'paid'
		   AND renewal_submitted_at IS NULL
		RETURNING id::text`, ids, tanggal, actorName)
	if err != nil {
		return 0, fmt.Errorf("tandai pengajuan renewal: %w", err)
	}
	ditandai, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, fmt.Errorf("baca invoice yang ditandai: %w", err)
	}

	catatan := "renewal diajukan ke BNI Global, tanggal " + tanggal.Format("2006-01-02")
	for _, id := range ditandai {
		if err := recordAudit(ctx, tx, auditRow{
			InvoiceID: id, Action: domain.AuditRenewalSubmitted,
			ActorID: actorID, ActorName: actorName, Notes: &catatan,
		}); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("simpan pengajuan renewal: %w", err)
	}
	return len(ditandai), nil
}

// BatalkanPengajuan mengosongkan tanda pengajuan yang terpasang pada invoice
// yang salah. Jejak auditnya tetap ada, ditambah satu baris pembatalan.
func (r *Repository) BatalkanPengajuan(ctx context.Context, id string,
	actorID, actorName *string) (*domain.Invoice, error) {

	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	var diajukan *time.Time
	switch err := tx.QueryRow(ctx,
		"SELECT renewal_submitted_at FROM invoices WHERE id = $1 FOR UPDATE", id).Scan(&diajukan); {
	case errors.Is(err, pgx.ErrNoRows):
		return nil, httpx.ErrNotFound
	case err != nil:
		return nil, fmt.Errorf("kunci invoice: %w", err)
	case diajukan == nil:
		return nil, httpx.Conflict("invoice ini belum ditandai diajukan ke BNI Global")
	}

	inv, err := scan(tx.QueryRow(ctx, `
		UPDATE invoices SET renewal_submitted_at = NULL, renewal_submitted_by = NULL, updated_at = now()
		WHERE id = $1 RETURNING `+columns, id))
	if err != nil {
		return nil, err
	}
	catatan := "tanda pengajuan renewal ke BNI Global dibatalkan"
	if err := recordAudit(ctx, tx, auditRow{
		InvoiceID: id, Action: domain.AuditUpdated,
		ActorID: actorID, ActorName: actorName, Notes: &catatan,
	}); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("batalkan pengajuan renewal: %w", err)
	}
	return inv, nil
}

// DataRenewal menyusun bahan invoice renewal berikutnya untuk seorang member:
// chapternya, nominal renewal yang berlaku, dan awal masa keanggotaannya.
//
// Awal masa sama dengan aturan halaman Buat Invoice (mulaiRenewal di
// InvoiceNewPage.tsx): sehari setelah invoice terakhir yang tidak batal, atau
// tanggal jatuh tempo member bila belum pernah ditagih, atau hari ini.
//
// terbuka berisi nomor invoice renewal member itu yang belum dibayar, bila ada.
func (r *Repository) DataRenewal(ctx context.Context, memberID string) (chapterID string, nominal int64, mulai time.Time, terbuka string, err error) {
	err = r.db.QueryRow(ctx, `
		SELECT m.chapter_id,
		       (SELECT renewal_fee FROM fee_settings WHERE id = 'default'),
		       COALESCE(
		         (SELECT max(i.period_end) + 1 FROM invoices i
		           WHERE i.member_id = m.id AND i.status NOT IN ('cancelled', 'terminated')),
		         m.renewal_date,
		         current_date),
		       COALESCE((SELECT string_agg(i.number, ', ' ORDER BY i.created_at) FROM invoices i
		                  WHERE i.member_id = m.id AND i.type = 'renewal'
		                    AND i.status IN ('draft', 'sent', 'overdue')), '')
		  FROM members m WHERE m.id = $1 AND m.archived_at IS NULL`, memberID).Scan(&chapterID, &nominal, &mulai, &terbuka)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", 0, time.Time{}, "", httpx.NotFound("member tidak ditemukan atau sudah dihapus")
	}
	if err != nil {
		return "", 0, time.Time{}, "", fmt.Errorf("baca bahan invoice renewal: %w", err)
	}
	return chapterID, nominal, mulai, terbuka, nil
}
