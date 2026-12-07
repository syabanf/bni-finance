package renewal

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
	"github.com/syabanf/bni-finance/backend/internal/scope"
)

const columns = `
	r.id, r.member_id, r.chapter_id, r.period,
	r.requested_by, r.requested_at, r.assigned_mc,
	r.answer, r.answered_by, r.answered_at, r.note,
	r.created_at, r.updated_at,
	m.name, c.display_name, m.renewal_date, mc.name,
	` + tahap + `,
	inv.id::text, inv.number, inv.status`

// tahap menurunkan posisi member dalam alur renewal. Urutannya dari yang
// paling jauh: invoice yang sudah ada menentukan tahap, apa pun jawaban MC.
const tahap = `CASE
		WHEN inv.status = 'paid' AND inv.renewal_submitted_at IS NOT NULL THEN 'submitted'
		WHEN inv.status = 'paid' THEN 'paid'
		WHEN inv.bukti_menunggu THEN 'proof_pending'
		WHEN inv.status IN ('sent', 'overdue') THEN 'invoiced'
		WHEN inv.status = 'draft' THEN 'invoice_draft'
		ELSE r.answer::text
	END`

// from menyertakan invoice renewal untuk konfirmasi ini, dengan aturan yang
// sama dengan penjaga di invoice.periksaKonfirmasiRenewal: invoice renewal
// member itu yang dibuat setelah konfirmasinya diminta dan tidak dibatalkan.
const from = `
	FROM renewal_requests r
	JOIN members m  ON m.id = r.member_id
	JOIN chapters c ON c.id = r.chapter_id
	LEFT JOIN users mc ON mc.id = r.assigned_mc
	LEFT JOIN LATERAL (
		SELECT i.id, i.number, i.status, i.amount, i.renewal_submitted_at,
		       EXISTS (SELECT 1 FROM payment_proofs pp
		                WHERE pp.invoice_id = i.id AND pp.status = 'pending') AS bukti_menunggu
		  FROM invoices i
		 WHERE i.member_id = r.member_id AND i.type = 'renewal'
		   AND i.status NOT IN ('cancelled', 'terminated')
		   AND i.created_at >= r.requested_at
		 ORDER BY i.created_at DESC
		 LIMIT 1
	) inv ON true`

type Repository struct{ db *pgxpool.Pool }

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

type scannable interface{ Scan(dest ...any) error }

func scan(row scannable) (*domain.RenewalRequest, error) {
	var r domain.RenewalRequest
	// renewal_date boleh null (member berstatus pending belum punya tanggal
	// perpanjangan), jadi dibaca sebagai pointer lalu dibungkus.
	var renewalDate *time.Time
	err := row.Scan(
		&r.ID, &r.MemberID, &r.ChapterID, &r.Period,
		&r.RequestedBy, &r.RequestedAt, &r.AssignedMC,
		&r.Answer, &r.AnsweredBy, &r.AnsweredAt, &r.Note,
		&r.CreatedAt, &r.UpdatedAt,
		&r.MemberName, &r.ChapterName, &renewalDate, &r.AssignedMCName,
		&r.Stage,
		&r.InvoiceID, &r.InvoiceNumber, &r.InvoiceStatus,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.ErrNotFound
		}
		return nil, fmt.Errorf("scan permintaan renewal: %w", err)
	}
	if renewalDate != nil {
		d := domain.NewDate(*renewalDate)
		r.RenewalDate = &d
	}
	return &r, nil
}

// List mengembalikan permintaan, dibatasi chapter pemanggil.
func (r *Repository) List(ctx context.Context, f domain.RenewalFilter) ([]domain.RenewalRequest, int, error) {
	// Konfirmasi member yang dihapus (diarsipkan) ikut tersembunyi.
	where := []string{"m.archived_at IS NULL"}
	args := []any{}
	add := func(clause string, value any) {
		args = append(args, value)
		where = append(where, fmt.Sprintf(clause, len(args)))
	}

	if f.ChapterID != "" {
		add("r.chapter_id = $%d", f.ChapterID)
	}
	// Batas chapter pemanggil, di atas filter apa pun yang ia kirim.
	if klausa, arg, pakai := scope.Chapter(ctx).SQL("r.chapter_id", len(args)+1); klausa != "" {
		if pakai {
			args = append(args, arg)
		}
		where = append(where, klausa)
	}
	if f.Answer != "" {
		add("r.answer = $%d", domain.RenewalAnswer(f.Answer))
	}
	if f.Period != "" {
		add("r.period = $%d", f.Period)
	}
	if f.Stage != "" {
		add("("+tahap+") = $%d", f.Stage)
	}

	clause := strings.Join(where, " AND ")

	var total int
	if err := r.db.QueryRow(ctx, "SELECT COUNT(*) "+from+" WHERE "+clause, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("hitung permintaan renewal: %w", err)
	}

	args = append(args, f.Limit, f.Offset)
	q := fmt.Sprintf("SELECT %s %s WHERE %s ORDER BY r.answer = 'pending' DESC, m.renewal_date NULLS LAST, m.name LIMIT $%d OFFSET $%d",
		columns, from, clause, len(args)-1, len(args))

	rows, err := r.db.Query(ctx, q, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("ambil permintaan renewal: %w", err)
	}
	defer rows.Close()

	out := make([]domain.RenewalRequest, 0, f.Limit)
	for rows.Next() {
		item, err := scan(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *item)
	}
	return out, total, rows.Err()
}

func (r *Repository) GetByID(ctx context.Context, id string) (*domain.RenewalRequest, error) {
	lim := scope.Chapter(ctx)
	switch {
	case lim.Buntu:
		return nil, httpx.ErrNotFound
	case lim.Terbatas:
		return scan(r.db.QueryRow(ctx,
			"SELECT "+columns+from+" WHERE r.id = $1 AND r.chapter_id = $2", id, lim.ChapterID))
	}
	return scan(r.db.QueryRow(ctx, "SELECT "+columns+from+" WHERE r.id = $1", id))
}

func (r *Repository) NamaPeriode(ctx context.Context, id string) (string, error) {
	var nama string
	err := r.db.QueryRow(ctx, "SELECT name FROM renewal_periods WHERE id = $1", id).Scan(&nama)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", httpx.ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("baca periode: %w", err)
	}
	return nama, nil
}

// Create membuat permintaan untuk sekumpulan member, dalam SATU transaksi.
//
// Mengembalikan jumlah yang benar-benar dibuat dan jumlah yang dilewati karena
// sudah ada. Membedakan keduanya penting: ST yang menekan tombolnya dua kali
// harus melihat "0 baru, 12 sudah ada", bukan "12 dibuat" yang membuatnya
// mengira permintaan pertamanya hilang.
func (r *Repository) Create(ctx context.Context, memberIDs []string, period string,
	requestedBy string, assignedMC *string) (*HasilCreate, error) {

	lim := scope.Chapter(ctx)
	if lim.Buntu {
		return nil, httpx.Forbidden("tidak ada lingkup chapter pada permintaan ini")
	}
	hasil := &HasilCreate{BelumDijawab: map[string]int{}}

	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	for _, id := range memberIDs {
		// chapter_id diambil dari MEMBERNYA, bukan dari klien. Klien yang
		// menentukan chapter berarti ST bisa membuat permintaan atas nama
		// chapter lain hanya dengan mengirim id yang berbeda.
		var chapterID string
		var status domain.MemberStatus
		var diarsipkan bool
		switch err := tx.QueryRow(ctx,
			"SELECT chapter_id, status, archived_at IS NOT NULL FROM members WHERE id = $1", id).Scan(&chapterID, &status, &diarsipkan); {
		case errors.Is(err, pgx.ErrNoRows):
			return nil, httpx.BadRequest(fmt.Sprintf("member %q tidak ditemukan", id))
		case err != nil:
			return nil, fmt.Errorf("baca chapter member: %w", err)
		case diarsipkan:
			return nil, httpx.BadRequest(fmt.Sprintf("member %q sudah dihapus; pulihkan dulu dari halaman Member", id))
		}
		if lim.Terbatas && chapterID != lim.ChapterID {
			return nil, httpx.Forbidden(fmt.Sprintf(
				"member %q ada di chapter lain (%s)", id, chapterID))
		}

		// VISITOR DILEWATI. Di sinilah satu-satunya jalan tagihan keanggotaan
		// bisa sampai ke orang yang belum menjadi anggota: daftar id-nya
		// dipilih operator, bukan dipanen query yang menyaring status. Memilih
		// "semua di chapter ini" lalu menekan kirim sudah cukup.
		//
		// Dihitung terpisah dari `dilewati`, bukan disatukan: "dilewati" pada
		// alur ini berarti permintaannya memang sudah ada, dan menyatukan
		// keduanya membuat tamu yang terlewat tidak bisa dibedakan dari
		// pekerjaan yang sudah beres. Yang satu wajar, yang satu perlu dilihat.
		if !status.BolehDitagih(domain.TypeRenewal) {
			hasil.Visitor++
			continue
		}

		// ON CONFLICT DO NOTHING mengandalkan indeks unik (member_id, period).
		// Tanpa itu, ST yang menekan tombolnya dua kali menghasilkan dua
		// permintaan untuk orang yang sama, dan MC melihat pekerjaan ganda yang
		// tidak bisa ia bedakan.
		tag, err := tx.Exec(ctx, `
			INSERT INTO renewal_requests (member_id, chapter_id, period, requested_by, assigned_mc)
			VALUES ($1,$2,$3,$4,$5)
			ON CONFLICT (member_id, period) DO NOTHING`,
			id, chapterID, period, requestedBy, assignedMC)
		if err != nil {
			return nil, fmt.Errorf("simpan permintaan renewal: %w", err)
		}
		if tag.RowsAffected() == 1 {
			hasil.Dibuat++
			hasil.BelumDijawab[chapterID]++
			continue
		}
		hasil.Dilewati++
		// Permintaan lama yang masih menunggu ikut dihitung: ST yang mencentangnya
		// lagi sedang mengingatkan MC, atau mengulang email yang dulu gagal.
		var jawaban domain.RenewalAnswer
		if err := tx.QueryRow(ctx,
			"SELECT answer FROM renewal_requests WHERE member_id = $1 AND period = $2", id, period,
		).Scan(&jawaban); err != nil {
			return nil, fmt.Errorf("baca permintaan renewal: %w", err)
		}
		if jawaban == domain.RenewalPending {
			hasil.BelumDijawab[chapterID]++
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("simpan permintaan renewal: %w", err)
	}
	return hasil, nil
}

// Delete menghapus satu permintaan yang masih pending, di dalam lingkup chapter
// pemanggil. Permintaan chapter lain dijawab 404, sama seperti Answer.
func (r *Repository) Delete(ctx context.Context, id string) error {
	lim := scope.Chapter(ctx)
	if lim.Buntu {
		return httpx.ErrNotFound
	}
	klausa, args := "id = $1", []any{id}
	if lim.Terbatas {
		klausa, args = "id = $1 AND chapter_id = $2", append(args, lim.ChapterID)
	}
	var jawaban domain.RenewalAnswer
	err := r.db.QueryRow(ctx, `
		WITH target AS (SELECT id, answer FROM renewal_requests WHERE `+klausa+` FOR UPDATE),
		     hapus AS (DELETE FROM renewal_requests r USING target t
		               WHERE r.id = t.id AND t.answer = 'pending')
		SELECT answer FROM target`, args...).Scan(&jawaban)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return httpx.ErrNotFound
	case err != nil:
		return fmt.Errorf("batalkan permintaan renewal: %w", err)
	case jawaban != domain.RenewalPending:
		return httpx.Conflict("permintaan yang sudah dijawab MC tidak bisa dibatalkan")
	}
	return nil
}

// PenerimaMC mengambil akun MC di chapter-chapter ini.
func (r *Repository) PenerimaMC(ctx context.Context, chapterIDs []string) ([]Penerima, error) {
	return r.penerima(ctx, domain.RoleMC, chapterIDs)
}

// PenerimaST mengambil akun ST di chapter-chapter ini.
func (r *Repository) PenerimaST(ctx context.Context, chapterIDs []string) ([]Penerima, error) {
	return r.penerima(ctx, domain.RoleST, chapterIDs)
}

func (r *Repository) penerima(ctx context.Context, peran domain.UserRole, chapterIDs []string) ([]Penerima, error) {
	rows, err := r.db.Query(ctx, `
		SELECT u.id::text, u.email, u.name, u.chapter_id, c.display_name
		FROM users u JOIN chapters c ON c.id = u.chapter_id
		WHERE u.role = $1 AND u.chapter_id = ANY($2)`, peran, chapterIDs)
	if err != nil {
		return nil, fmt.Errorf("ambil akun %s: %w", peran, err)
	}
	defer rows.Close()

	var out []Penerima
	for rows.Next() {
		var p Penerima
		if err := rows.Scan(&p.ID, &p.Email, &p.Nama, &p.ChapterID, &p.NamaChapter); err != nil {
			return nil, fmt.Errorf("baca akun %s: %w", peran, err)
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Answer mencatat jawaban MC.
func (r *Repository) Answer(ctx context.Context, id string, in domain.AnswerRenewalInput,
	answeredBy string) (*domain.RenewalRequest, error) {

	lim := scope.Chapter(ctx)
	if lim.Buntu {
		return nil, httpx.ErrNotFound
	}

	// Batas chapter masuk ke klausa WHERE pada UPDATE-nya, bukan diperiksa
	// lebih dulu lewat pembacaan terpisah. Membaca lalu menulis adalah dua
	// langkah, dan di antara keduanya barisnya bisa berubah.
	klausa, args := "id = $4", []any{in.Answer, in.Note, answeredBy, id}
	if lim.Terbatas {
		klausa = "id = $4 AND chapter_id = $5"
		args = append(args, lim.ChapterID)
	}

	var kena bool
	if err := r.db.QueryRow(ctx, `
		UPDATE renewal_requests
		SET answer = $1, note = $2, answered_by = $3, answered_at = now(), updated_at = now()
		WHERE `+klausa+`
		RETURNING true`, args...).Scan(&kena); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.ErrNotFound
		}
		return nil, fmt.Errorf("simpan jawaban renewal: %w", err)
	}
	return r.GetByID(ctx, id)
}

// Ringkasan menghitung konfirmasi dan tagihannya per kelompok, di dalam lingkup
// chapter pemanggil. kunci menentukan kelompoknya: "periode" atau "chapter".
// period yang terisi membatasi ke satu periode.
func (r *Repository) Ringkasan(ctx context.Context, kunci, period, chapterID, city string) ([]domain.RingkasanRenewal, error) {
	kelompok := map[string]struct{ kolom, gabung, urut string }{
		"periode": {"r.period, p.name, p.start_date", "JOIN renewal_periods p ON p.id = r.period", "p.start_date DESC"},
		"chapter": {"r.chapter_id, c.display_name, NULL::date", "", "c.display_name"},
	}[kunci]
	where := []string{"m.archived_at IS NULL"}
	args := []any{}
	if klausa, arg, pakai := scope.Chapter(ctx).SQL("r.chapter_id", 1); klausa != "" {
		if pakai {
			args = append(args, arg)
		}
		where = append(where, klausa)
	}
	if period != "" {
		args = append(args, period)
		where = append(where, fmt.Sprintf("r.period = $%d", len(args)))
	}
	if chapterID != "" {
		args = append(args, chapterID)
		where = append(where, fmt.Sprintf("r.chapter_id = $%d", len(args)))
	}
	if city != "" {
		args = append(args, city)
		where = append(where, fmt.Sprintf(domain.KlausaKota("r.chapter_id"), len(args)))
	}
	q := `SELECT ` + kelompok.kolom + `,
		count(*)::int,
		(count(*) FILTER (WHERE r.answer = 'pending'))::int,
		(count(*) FILTER (WHERE r.answer = 'will_renew'))::int,
		(count(*) FILTER (WHERE r.answer = 'will_not'))::int,
		(count(*) FILTER (WHERE r.answer = 'unsure'))::int,
		(count(*) FILTER (WHERE inv.id IS NOT NULL))::int,
		(count(*) FILTER (WHERE inv.status = 'paid'))::int,
		(count(*) FILTER (WHERE inv.status IN ('draft', 'sent', 'overdue')))::int,
		coalesce(sum(inv.amount) FILTER (WHERE inv.status = 'paid'), 0)::bigint,
		coalesce(sum(inv.amount) FILTER (WHERE inv.status IN ('draft', 'sent', 'overdue')), 0)::bigint
		` + from + ` ` + kelompok.gabung + `
		WHERE ` + strings.Join(where, " AND ") + `
		GROUP BY ` + kelompok.kolom + `
		ORDER BY ` + kelompok.urut
	rows, err := r.db.Query(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("hitung ringkasan renewal: %w", err)
	}
	defer rows.Close()
	out := []domain.RingkasanRenewal{}
	for rows.Next() {
		var x domain.RingkasanRenewal
		var mulai *time.Time
		if err := rows.Scan(&x.Kunci, &x.Nama, &mulai, &x.Diminta, &x.BelumDijawab, &x.Diterima, &x.Ditolak,
			&x.BelumPasti, &x.Ditagih, &x.Lunas, &x.BelumBayar, &x.NominalLunas, &x.NominalBelum); err != nil {
			return nil, fmt.Errorf("baca ringkasan renewal: %w", err)
		}
		if mulai != nil {
			d := domain.NewDate(*mulai)
			x.Mulai = &d
		}
		out = append(out, x)
	}
	return out, rows.Err()
}
