// Package member implements CRUD over the `members` table, plus the
// renewal-due query the dashboard and reminder flows rely on.
package member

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

// Members are always read with their chapter joined — every list view in the
// UI shows the chapter name, so a second query would be pure overhead.
const columns = `
	m.id, m.chapter_id, m.name, m.email, m.phone, m.company, m.business_field,
	m.status, m.joined_date, m.renewal_date, m.synced_at,
	CASE WHEN m.extension_submitted_for = m.renewal_date THEN m.extension_submitted_at END,
	CASE WHEN m.extension_submitted_for = m.renewal_date THEN m.extension_submitted_by END,
	m.archived_at, m.archived_by,
	c.id, c.name, c.display_name, c.area_name, c.city_name, c.synced_at`

const from = `FROM members m LEFT JOIN chapters c ON c.id = m.chapter_id`

type Repository struct {
	db *pgxpool.Pool
}

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

type scannable interface {
	Scan(dest ...any) error
}

// scan reads a member row plus the LEFT JOIN-ed chapter. Chapter columns are
// nullable here even though chapter_id is NOT NULL, so they're scanned into
// pointers and only assembled when present.
func scan(row scannable, extra ...any) (*domain.Member, error) {
	var m domain.Member
	var joined, renewal, diajukan domain.Date

	var (
		chID, chName, chDisplay *string
		chArea, chCity          *string
		chSynced                *time.Time
	)

	dest := []any{
		&m.ID, &m.ChapterID, &m.Name, &m.Email, &m.Phone, &m.Company, &m.BusinessField,
		&m.Status, &joined, &renewal, &m.SyncedAt,
		&diajukan, &m.ExtensionSubmittedBy,
		&m.ArchivedAt, &m.ArchivedBy,
		&chID, &chName, &chDisplay, &chArea, &chCity, &chSynced,
	}
	dest = append(dest, extra...)

	if err := row.Scan(dest...); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.ErrNotFound
		}
		return nil, fmt.Errorf("scan member: %w", err)
	}

	if !joined.IsZero() {
		m.JoinedDate = &joined
	}
	if !renewal.IsZero() {
		m.RenewalDate = &renewal
	}
	if !diajukan.IsZero() {
		m.ExtensionSubmittedAt = &diajukan
	}
	if chID != nil && chName != nil && chDisplay != nil && chSynced != nil {
		m.Chapter = &domain.Chapter{
			ID:          *chID,
			Name:        *chName,
			DisplayName: *chDisplay,
			AreaName:    chArea,
			CityName:    chCity,
			SyncedAt:    *chSynced,
		}
	}
	return &m, nil
}

// klausaMember merakit WHERE untuk MemberFilter.
//
// denganStatus=false membuang saringan status. Ringkasan per status
// membutuhkannya: dengan saringan status menyala, semua status lain selalu
// terhitung nol dan kartu ringkasan tidak lagi bisa dipakai berpindah status.
func klausaMember(ctx context.Context, f domain.MemberFilter, denganStatus bool) (string, []any) {
	where := []string{"m.archived_at IS NULL"}
	if f.Arsip {
		where[0] = "m.archived_at IS NOT NULL"
	}
	args := []any{}
	add := func(clause string, value any) {
		args = append(args, value)
		where = append(where, fmt.Sprintf(clause, len(args)))
	}

	if f.ChapterID != "" {
		add("m.chapter_id = $%d", f.ChapterID)
	}
	if f.City != "" {
		add(domain.KlausaKota("m.chapter_id"), f.City)
	}
	// Batas chapter pemanggil, di atas filter apa pun yang ia kirim. Klausa
	// terpisah, bukan menimpa f.ChapterID — lihat alasannya di invoice.
	if klausa, arg, pakai := scope.Chapter(ctx).SQL("m.chapter_id", len(args)+1); klausa != "" {
		if pakai {
			args = append(args, arg)
		}
		where = append(where, klausa)
	}
	if denganStatus && f.Status != "" {
		add("m.status = $%d", domain.MemberStatus(f.Status))
	}
	if len(f.IDs) > 0 {
		add("m.id = ANY($%d)", f.IDs)
	}
	switch f.Kelompok {
	case "visitor":
		where = append(where, "m.status IN ('pending','visitor')")
	case "member":
		where = append(where, "m.status NOT IN ('pending','visitor')")
	}
	// Kelengkapan kontak. Spasi saja dihitung kosong, sama dengan cara
	// penerbitan invoice menilainya.
	const tanpaHP = "coalesce(btrim(m.phone), '') = ''"
	const tanpaEmail = "coalesce(btrim(m.email), '') = ''"
	switch f.Kontak {
	case "no-phone":
		where = append(where, tanpaHP)
	case "no-email":
		where = append(where, tanpaEmail)
	case "no-contact":
		where = append(where, tanpaHP, tanpaEmail)
	}
	if f.PunyaJatuhTempo {
		where = append(where, "m.renewal_date IS NOT NULL")
	}
	if f.Search != "" {
		args = append(args, "%"+f.Search+"%")
		n := len(args)
		where = append(where, fmt.Sprintf(
			"(m.name ILIKE $%d OR m.id ILIKE $%d OR coalesce(m.email,'') ILIKE $%d OR coalesce(m.company,'') ILIKE $%d)",
			n, n, n, n))
	}
	switch f.Pengajuan {
	case "pending":
		where = append(where,
			"m.status IN ('active','new_member')",
			"m.renewal_date <= CURRENT_DATE + interval '"+domain.JendelaPengajuan+"'",
			"m.extension_submitted_for IS DISTINCT FROM m.renewal_date")
	case "done":
		where = append(where, "m.extension_submitted_for = m.renewal_date")
	}
	if f.RenewalFrom != "" {
		add("m.renewal_date >= $%d", f.RenewalFrom)
	}
	if f.RenewalTo != "" {
		add("m.renewal_date <= $%d", f.RenewalTo)
	}

	return strings.Join(where, " AND "), args
}

// Summary menghitung member per status untuk SELURUH hasil filter, tanpa
// saringan statusnya. Lihat klausaMember.
func (r *Repository) Summary(ctx context.Context, f domain.MemberFilter) (map[string]int, error) {
	clause, args := klausaMember(ctx, f, false)
	rows, err := r.db.Query(ctx, "SELECT m.status, COUNT(*) "+from+" WHERE "+clause+" GROUP BY m.status", args...)
	if err != nil {
		return nil, fmt.Errorf("ringkas member: %w", err)
	}
	defer rows.Close()

	out := map[string]int{}
	for rows.Next() {
		var status string
		var n int
		if err := rows.Scan(&status, &n); err != nil {
			return nil, fmt.Errorf("scan ringkasan member: %w", err)
		}
		out[status] = n
	}
	return out, rows.Err()
}

func (r *Repository) List(ctx context.Context, f domain.MemberFilter) ([]domain.Member, int, error) {
	clause, args := klausaMember(ctx, f, true)

	var total int
	if err := r.db.QueryRow(ctx, "SELECT COUNT(*) "+from+" WHERE "+clause, args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("hitung member: %w", err)
	}

	args = append(args, f.Limit, f.Offset)
	query := fmt.Sprintf("SELECT %s %s WHERE %s ORDER BY m.name ASC LIMIT $%d OFFSET $%d",
		columns, from, clause, len(args)-1, len(args))

	rows, err := r.db.Query(ctx, query, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("ambil member: %w", err)
	}
	defer rows.Close()

	items := make([]domain.Member, 0, f.Limit)
	for rows.Next() {
		m, err := scan(rows)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, *m)
	}
	return items, total, rows.Err()
}

// GetByID membaca satu member, dibatasi chapter pemanggil.
//
// Batasnya di klausa WHERE, sehingga member chapter lain berakhir 404 dan bukan
// 403 — yang kedua membocorkan bahwa membernya memang ada.
func (r *Repository) GetByID(ctx context.Context, id string) (*domain.Member, error) {
	lim := scope.Chapter(ctx)
	switch {
	case lim.Buntu:
		return nil, httpx.ErrNotFound
	case lim.Terbatas:
		return scan(r.db.QueryRow(ctx,
			"SELECT "+columns+" "+from+" WHERE m.id = $1 AND m.chapter_id = $2", id, lim.ChapterID))
	}
	return scan(r.db.QueryRow(ctx, "SELECT "+columns+" "+from+" WHERE m.id = $1", id))
}

// RenewalDue lists active and new members whose membership lapses within the next
// `days` days, soonest first — the input for renewal invoices and reminders.
func (r *Repository) RenewalDue(ctx context.Context, days, limit int) ([]domain.RenewalDueMember, error) {
	query := fmt.Sprintf(`
		SELECT %s, (m.renewal_date - CURRENT_DATE)::int
		%s
		WHERE m.status IN ('active', 'new_member')
		  AND m.archived_at IS NULL
		  AND m.renewal_date IS NOT NULL
		  AND m.renewal_date >= CURRENT_DATE
		  -- date + int stays typed. Building the interval by concatenating
		  -- ($1 || ' days') makes Postgres infer $1 as TEXT, which then rejects
		  -- the int the driver sends.
		  AND m.renewal_date <= CURRENT_DATE + $1::int
		ORDER BY m.renewal_date ASC
		LIMIT $2`, columns, from)

	rows, err := r.db.Query(ctx, query, days, limit)
	if err != nil {
		return nil, fmt.Errorf("ambil member jatuh tempo: %w", err)
	}
	defer rows.Close()

	items := make([]domain.RenewalDueMember, 0, limit)
	for rows.Next() {
		var daysUntil int
		m, err := scan(rows, &daysUntil)
		if err != nil {
			return nil, err
		}
		items = append(items, domain.RenewalDueMember{Member: *m, DaysUntilDue: daysUntil})
	}
	return items, rows.Err()
}

func (r *Repository) Create(ctx context.Context, in domain.CreateMemberInput) (*domain.Member, error) {
	id := ""
	if in.ID != nil {
		id = *in.ID
	}
	status := domain.MemberActive
	if in.Status != nil {
		status = *in.Status
	}

	const insert = `
		INSERT INTO members (id, chapter_id, name, email, phone, company, business_field,
		                     status, joined_date, renewal_date)
		VALUES (coalesce(nullif($1,''), gen_random_uuid()::text), $2,$3,$4,$5,$6,$7,$8,$9,$10)
		RETURNING id`

	var newID string
	err := r.db.QueryRow(ctx, insert,
		id, in.ChapterID, in.Name, in.Email, in.Phone, in.Company, in.BusinessField,
		status, in.JoinedDate, in.RenewalDate,
	).Scan(&newID)
	if err != nil {
		switch {
		case strings.Contains(err.Error(), "23505"):
			return nil, httpx.Conflict("member dengan id tersebut sudah ada")
		case strings.Contains(err.Error(), "23503"):
			return nil, httpx.BadRequest("chapterId tidak ditemukan")
		}
		return nil, fmt.Errorf("simpan member: %w", err)
	}

	// Re-read so the response carries the joined chapter like every other read.
	return r.GetByID(ctx, newID)
}

func (r *Repository) Update(ctx context.Context, id string, in domain.UpdateMemberInput) (*domain.Member, error) {
	sets := []string{"synced_at = now()"}
	args := []any{}
	set := func(col string, value any) {
		args = append(args, value)
		sets = append(sets, fmt.Sprintf("%s = $%d", col, len(args)))
	}

	if in.ChapterID != nil {
		set("chapter_id", *in.ChapterID)
	}
	if in.Name != nil {
		set("name", *in.Name)
	}
	if in.Email != nil {
		set("email", nullBilaKosong(*in.Email))
	}
	if in.Phone != nil {
		set("phone", nullBilaKosong(*in.Phone))
	}
	if in.Company != nil {
		set("company", nullBilaKosong(*in.Company))
	}
	if in.BusinessField != nil {
		set("business_field", nullBilaKosong(*in.BusinessField))
	}
	if in.Status != nil {
		set("status", *in.Status)
	}
	if in.JoinedDate != nil {
		set("joined_date", *in.JoinedDate)
	}
	if in.RenewalDate != nil {
		set("renewal_date", *in.RenewalDate)
	}

	args = append(args, id)
	q := fmt.Sprintf("UPDATE members SET %s WHERE id = $%d RETURNING id",
		strings.Join(sets, ", "), len(args))

	var updatedID string
	if err := r.db.QueryRow(ctx, q, args...).Scan(&updatedID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.ErrNotFound
		}
		if strings.Contains(err.Error(), "23503") {
			return nil, httpx.BadRequest("chapterId tidak ditemukan")
		}
		return nil, fmt.Errorf("ubah member: %w", err)
	}
	return r.GetByID(ctx, updatedID)
}

// Arsipkan menyembunyikan member dari daftar dan pilihan (masukan klien
// 7 Desember 2026). Member yang masih punya invoice draft atau belum dibayar
// ditolak: tagihan yang hidup untuk member yang tidak tampil di mana pun
// hanya membingungkan, dan tautan bayarnya di Paper.id tetap aktif.
func (r *Repository) Arsipkan(ctx context.Context, id, oleh string) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	var terbuka string
	err = tx.QueryRow(ctx, `
		SELECT COALESCE((SELECT string_agg(i.number, ', ' ORDER BY i.created_at) FROM invoices i
		                  WHERE i.member_id = m.id AND i.status IN ('draft', 'sent', 'overdue')), '')
		  FROM members m WHERE m.id = $1 AND m.archived_at IS NULL FOR UPDATE`, id).Scan(&terbuka)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return httpx.ErrNotFound
	case err != nil:
		return fmt.Errorf("periksa invoice member: %w", err)
	case terbuka != "":
		return httpx.Conflict("member masih punya invoice yang belum selesai (" + terbuka + "); hapus atau tagih invoice itu dulu")
	}
	if _, err := tx.Exec(ctx,
		"UPDATE members SET archived_at = now(), archived_by = $2 WHERE id = $1", id, oleh); err != nil {
		return fmt.Errorf("arsipkan member: %w", err)
	}
	return tx.Commit(ctx)
}

// Pulihkan mengembalikan member arsip ke daftar.
func (r *Repository) Pulihkan(ctx context.Context, id string) error {
	tag, err := r.db.Exec(ctx,
		"UPDATE members SET archived_at = NULL, archived_by = NULL WHERE id = $1 AND archived_at IS NOT NULL", id)
	if err != nil {
		return fmt.Errorf("pulihkan member: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return httpx.ErrNotFound
	}
	return nil
}

// nullBilaKosong menyimpan isian yang dikosongkan sebagai NULL, sama seperti
// member yang dibuat tanpa kolom itu.
func nullBilaKosong(v string) *string {
	if v = strings.TrimSpace(v); v != "" {
		return &v
	}
	return nil
}

// NaikkanStatusSetelahLunas memajukan status dan masa keanggotaan member saat
// invoicenya lunas, dalam transaksi pelunasan itu.
//
//	pendaftaran lunas  visitor, pending       ->  new_member
//	renewal lunas      new_member, inactive   ->  active
//
// Pendaftaran lunas juga mengisi joined_date dari awal periode bila masih
// kosong, supaya Lama Keanggotaan mulai terhitung tanpa diisi tangan.
//
// Kedua tipe memajukan renewal_date ke akhir periode invoice, tanpa pernah
// memundurkannya (sinkron BNI VM atau impor laporan Dues bisa lebih dulu
// mengisi tanggal yang lebih jauh). Tanpa itu, member yang sudah membayar
// renewal tetap tercatat jatuh tempo di tanggal lama: tahun berikutnya ia
// tidak muncul di daftar jatuh tempo pada waktunya, sementara daftar tahun
// ini terus menyebutnya terlambat.
//
// Dijalankan oleh kedua jalur pelunasan (callback Paper.id dan pencatatan
// manual) supaya status member tidak bergantung pada dari mana uangnya datang.
func NaikkanStatusSetelahLunas(ctx context.Context, tx pgx.Tx, invoiceID string) error {
	_, err := tx.Exec(ctx, `
		UPDATE members m
		   SET status = CASE
		         WHEN i.type = 'registration' AND m.status IN ('visitor', 'pending') THEN 'new_member'::member_status
		         WHEN i.type = 'renewal' AND m.status IN ('new_member', 'inactive') THEN 'active'::member_status
		         ELSE m.status END,
		       joined_date = CASE WHEN i.type = 'registration'
		         THEN COALESCE(m.joined_date, i.period_start) ELSE m.joined_date END,
		       renewal_date = GREATEST(COALESCE(m.renewal_date, i.period_end), i.period_end)
		  FROM invoices i
		 WHERE i.id = $1 AND m.id = i.member_id
		   AND (i.type = 'renewal' OR m.status IN ('visitor', 'pending', 'new_member'))`, invoiceID)
	if err != nil {
		return fmt.Errorf("naikkan status member setelah lunas: %w", err)
	}
	return nil
}

// AjukanPerpanjangan menandai member sebagai sudah diajukan perpanjangannya
// untuk jatuh tempo yang sekarang. Member tanpa jatuh tempo, atau yang sudah
// ditandai untuk jatuh tempo itu, dilewati.
func (r *Repository) AjukanPerpanjangan(ctx context.Context, ids []string, tanggal, oleh string) (int, error) {
	tag, err := r.db.Exec(ctx, `
		UPDATE members
		   SET extension_submitted_for = renewal_date,
		       extension_submitted_at = $2::date,
		       extension_submitted_by = $3
		 WHERE id = ANY($1) AND renewal_date IS NOT NULL
		   AND extension_submitted_for IS DISTINCT FROM renewal_date`, ids, tanggal, oleh)
	if err != nil {
		return 0, fmt.Errorf("tandai pengajuan perpanjangan: %w", err)
	}
	return int(tag.RowsAffected()), nil
}

// BatalkanPerpanjangan mengosongkan tanda pengajuan yang salah pasang.
func (r *Repository) BatalkanPerpanjangan(ctx context.Context, id string) error {
	tag, err := r.db.Exec(ctx, `
		UPDATE members
		   SET extension_submitted_for = NULL, extension_submitted_at = NULL, extension_submitted_by = NULL
		 WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("batalkan pengajuan perpanjangan: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return httpx.ErrNotFound
	}
	return nil
}
