// Package dashboard serves the aggregated KPI payload the dashboard and report
// pages render. It is read-only and computed entirely in SQL.
package dashboard

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/scope"
)

// PEMBATASAN CHAPTER UNTUK SELURUH ANGKA DI HALAMAN INI.
//
// Paket ini semula tidak membatasi apa pun, dan akibatnya sudah dibuktikan
// dengan pengguna ST sungguhan: daftar invoicenya benar — hanya chapter dia —
// tetapi dashboard, halaman PERTAMA setelah login, menampilkan setiap chapter
// lengkap dengan nama dan nominalnya, berikut total nasional.
//
// Itu membatalkan pembatasan yang justru jadi alasan peran ST ada. Dan bentuk
// kebocorannya adalah yang paling sulit disadari: tidak ada galat, tidak ada
// layar kosong — hanya angka yang lebih besar daripada yang berhak dilihat,
// yang tampak persis seperti data yang benar.
//
// syaratChapter mengembalikan ekspresi boolean yang SELALU bisa di-AND-kan,
// termasuk saat tidak ada pembatasan. Bentuk itu dipilih supaya tiap query
// hanya perlu satu sisipan, bukan dua cabang dengan SQL yang berbeda — dua
// cabang berarti versi tak berlingkup yang tetap hidup dan bisa terpanggil.
func syaratChapter(ctx context.Context, kolom string, n int) (string, []any) {
	switch lim := scope.Chapter(ctx); {
	case lim.Buntu:
		return "false", nil
	case lim.Terbatas:
		return fmt.Sprintf("%s = $%d", kolom, n), []any{lim.ChapterID}
	default:
		return "true", nil
	}
}

// Saring adalah saringan angka dashboard: tipe invoice dan periode renewal.
// Periode memakai awal masa keanggotaan invoice (period_start), sama dengan
// saringan periode di daftar invoice.
type Saring struct {
	Tipe   domain.InvoiceType
	Dari   string
	Sampai string
}

// syarat menggabungkan pembatasan chapter dengan saringan tipe dan periode
// menjadi satu ekspresi boolean, dengan nomor parameter berurut mulai dari n.
// awalan adalah alias tabel invoice ("i.") atau kosong.
//
// Tipe kosong berarti semua tipe. Saringan ini ada untuk dashboard dan
// laporan: harga renewal dan pendaftaran jauh berbeda, dan angka gabungannya
// tidak menjawab "berapa yang masuk dari pendaftaran bulan ini".
func syarat(ctx context.Context, sr Saring, awalan string, n int) (string, []any) {
	expr, arg := syaratChapter(ctx, awalan+"chapter_id", n)
	tambah := func(format string, v any) {
		expr = fmt.Sprintf("%s AND "+format, expr, n+len(arg))
		arg = append(arg, v)
	}
	if sr.Tipe != "" {
		tambah(awalan+"type = $%d", string(sr.Tipe))
	}
	if sr.Dari != "" {
		tambah(awalan+"period_start >= $%d::date", sr.Dari)
	}
	if sr.Sampai != "" {
		tambah(awalan+"period_start <= $%d::date", sr.Sampai)
	}
	return expr, arg
}

// TrendWindowDays is the length of the comparison window behind every trend
// figure: the last N days against the N days before them.
const TrendWindowDays = 30

type Repository struct {
	db *pgxpool.Pool
}

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

// totals is the flat shape the aggregate query returns before it is folded
// into the nested DashboardSummary.
type totals struct {
	totalCount, totalAmount             int64
	paidCount, paidAmount               int64
	outstandingCount, outstandingAmount int64
	overdueCount, overdueAmount         int64

	curTotal, prevTotal             int
	curPaid, prevPaid               int
	curOutstanding, prevOutstanding int
	curOverdue, prevOverdue         int
}

// One pass over `invoices` produces both the absolute figures and the two
// comparison windows — cheaper and more consistent than eight separate queries.
//
// Windows use make_interval(days => $1::int) rather than ($1 || ' days')::interval:
// the concatenated form makes Postgres infer $1 as TEXT, which then rejects the
// int the driver sends.
// FILTER attaches to the aggregate itself — coalesce(sum(x),0) FILTER (...) is
// a syntax error, so the coalesce has to wrap the filtered aggregate instead.
const totalsQuery = `
SELECT
  count(*) FILTER (WHERE status <> 'cancelled'),
  coalesce(sum(amount) FILTER (WHERE status <> 'cancelled'), 0),
  count(*) FILTER (WHERE status = 'paid'),
  coalesce(sum(coalesce(paid_amount, amount)) FILTER (WHERE status = 'paid'), 0),
  count(*) FILTER (WHERE status IN ('sent','overdue')),
  coalesce(sum(amount) FILTER (WHERE status IN ('sent','overdue')), 0),
  count(*) FILTER (WHERE status = 'overdue'),
  coalesce(sum(amount) FILTER (WHERE status = 'overdue'), 0),

  count(*) FILTER (WHERE status <> 'cancelled' AND created_at >= now() - make_interval(days => $1::int)),
  count(*) FILTER (WHERE status <> 'cancelled' AND created_at >= now() - make_interval(days => 2 * $1::int)
                                              AND created_at <  now() - make_interval(days => $1::int)),
  count(*) FILTER (WHERE status = 'paid' AND paid_at >= now() - make_interval(days => $1::int)),
  count(*) FILTER (WHERE status = 'paid' AND paid_at >= now() - make_interval(days => 2 * $1::int)
                                        AND paid_at <  now() - make_interval(days => $1::int)),
  count(*) FILTER (WHERE status IN ('sent','overdue') AND created_at >= now() - make_interval(days => $1::int)),
  count(*) FILTER (WHERE status IN ('sent','overdue') AND created_at >= now() - make_interval(days => 2 * $1::int)
                                                     AND created_at <  now() - make_interval(days => $1::int)),
  count(*) FILTER (WHERE status = 'overdue' AND created_at >= now() - make_interval(days => $1::int)),
  count(*) FILTER (WHERE status = 'overdue' AND created_at >= now() - make_interval(days => 2 * $1::int)
                                           AND created_at <  now() - make_interval(days => $1::int))
FROM invoices`

func (r *Repository) totals(ctx context.Context, sr Saring) (*totals, error) {
	expr, arg := syarat(ctx, sr, "", 2)
	var t totals
	err := r.db.QueryRow(ctx, totalsQuery+" WHERE "+expr,
		append([]any{TrendWindowDays}, arg...)...).Scan(
		&t.totalCount, &t.totalAmount,
		&t.paidCount, &t.paidAmount,
		&t.outstandingCount, &t.outstandingAmount,
		&t.overdueCount, &t.overdueAmount,
		&t.curTotal, &t.prevTotal,
		&t.curPaid, &t.prevPaid,
		&t.curOutstanding, &t.prevOutstanding,
		&t.curOverdue, &t.prevOverdue,
	)
	if err != nil {
		return nil, fmt.Errorf("hitung ringkasan invoice: %w", err)
	}
	return &t, nil
}

// renewalDue counts memberships lapsing in the coming window, compared against
// how many lapsed in the window just gone.
func (r *Repository) renewalDue(ctx context.Context) (current, previous int, err error) {
	const q = `
	SELECT
	  count(*) FILTER (WHERE renewal_date >= CURRENT_DATE
	                     AND renewal_date <= CURRENT_DATE + $1::int),
	  count(*) FILTER (WHERE renewal_date >= CURRENT_DATE - $1::int
	                     AND renewal_date <  CURRENT_DATE)
	FROM members
	WHERE status IN ('active', 'new_member') AND archived_at IS NULL AND renewal_date IS NOT NULL AND %s`

	syarat, arg := syaratChapter(ctx, "chapter_id", 2)
	if err = r.db.QueryRow(ctx, fmt.Sprintf(q, syarat),
		append([]any{TrendWindowDays}, arg...)...).Scan(&current, &previous); err != nil {
		return 0, 0, fmt.Errorf("hitung jatuh tempo keanggotaan: %w", err)
	}
	return current, previous, nil
}

func (r *Repository) statusBreakdown(ctx context.Context, sr Saring) ([]domain.StatusCount, error) {
	expr, arg := syarat(ctx, sr, "", 1)
	rows, err := r.db.Query(ctx,
		"SELECT status, count(*) FROM invoices WHERE "+expr+" GROUP BY status ORDER BY status", arg...)
	if err != nil {
		return nil, fmt.Errorf("hitung sebaran status: %w", err)
	}
	defer rows.Close()

	items := make([]domain.StatusCount, 0, 5)
	for rows.Next() {
		var s domain.StatusCount
		if err := rows.Scan(&s.Status, &s.Count); err != nil {
			return nil, fmt.Errorf("scan sebaran status: %w", err)
		}
		items = append(items, s)
	}
	return items, rows.Err()
}

// monthly returns the last `months` calendar months, including empty ones —
// generate_series keeps gaps in the chart from silently disappearing.
//
// Bulan dicocokkan sebagai rentang [awal bulan, awal bulan berikutnya), bukan
// date_trunc(kolom) = bulan. Membungkus kolom dengan date_trunc menutup jalan
// ke idx_invoices_created_at dan idx_payments_paid_at, sehingga setiap bulan
// memindai seluruh tabel: diukur pada 15.000 invoice, kueri 12 bulan butuh
// 37–53 ms dan menjadi kueri terlambat dashboard (uji beban 9 Desember 2026).
func (r *Repository) monthly(ctx context.Context, months int, sr Saring) ([]domain.MonthlyPoint, error) {
	const q = `
	WITH bulan AS (
	  SELECT date_trunc('month', now()) - make_interval(months => n) AS m
	  FROM generate_series($1::int - 1, 0, -1) AS n
	)
	SELECT to_char(m, 'YYYY-MM'),
	  coalesce((SELECT sum(i.amount) FROM invoices i
	             WHERE i.status <> 'cancelled'
	               AND i.created_at >= bulan.m AND i.created_at < bulan.m + interval '1 month'
	               AND %[1]s), 0),
	  coalesce((SELECT sum(p.amount) FROM payments p
	             WHERE p.paid_at >= bulan.m AND p.paid_at < bulan.m + interval '1 month'
	               AND %[2]s), 0)
	FROM bulan
	ORDER BY m`

	// payments tidak punya chapter_id maupun type sendiri; keduanya diwarisi
	// dari invoice induknya. Parameternya sama persis dengan syaratInv, jadi
	// argumennya cukup sekali.
	syaratInv, arg := syarat(ctx, sr, "i.", 2)
	syaratBayar := "true"
	if dalam, _ := syarat(ctx, sr, "", 2); dalam != "true" {
		syaratBayar = "p.invoice_id IN (SELECT id FROM invoices WHERE " + dalam + ")"
	}
	rows, err := r.db.Query(ctx, fmt.Sprintf(q, syaratInv, syaratBayar),
		append([]any{months}, arg...)...)
	if err != nil {
		return nil, fmt.Errorf("hitung tren bulanan: %w", err)
	}
	defer rows.Close()

	items := make([]domain.MonthlyPoint, 0, months)
	for rows.Next() {
		var p domain.MonthlyPoint
		if err := rows.Scan(&p.Month, &p.Issued, &p.Paid); err != nil {
			return nil, fmt.Errorf("scan tren bulanan: %w", err)
		}
		items = append(items, p)
	}
	return items, rows.Err()
}

// chapterStats keeps chapters with no invoices in the result (LEFT JOIN) so the
// table shows every chapter, not just the billed ones.
func (r *Repository) chapterStats(ctx context.Context, sr Saring) ([]domain.ChapterStat, error) {
	// Saringan tipe menempel di ON, bukan di WHERE: chapter tanpa invoice
	// bertipe itu harus tetap muncul dengan angka nol.
	const q = `
	SELECT c.id, c.display_name,
	  count(i.id) FILTER (WHERE i.status <> 'cancelled'),
	  count(i.id) FILTER (WHERE i.status = 'paid'),
	  count(i.id) FILTER (WHERE i.status IN ('sent','overdue')),
	  count(i.id) FILTER (WHERE i.status = 'overdue'),
	  coalesce(sum(i.amount) FILTER (WHERE i.status <> 'cancelled'), 0),
	  count(i.id) FILTER (WHERE i.type = 'renewal' AND i.status <> 'cancelled'),
	  coalesce(sum(i.amount) FILTER (WHERE i.type = 'renewal' AND i.status <> 'cancelled'), 0),
	  count(i.id) FILTER (WHERE i.type = 'registration' AND i.status <> 'cancelled'),
	  coalesce(sum(i.amount) FILTER (WHERE i.type = 'registration' AND i.status <> 'cancelled'), 0)
	FROM chapters c
	LEFT JOIN invoices i ON i.chapter_id = c.id%s
	WHERE %s
	GROUP BY c.id, c.display_name
	ORDER BY 7 DESC, c.display_name ASC`

	// Membatasi CHAPTER-nya, bukan hanya invoicenya. Membatasi invoice saja
	// tetap menampilkan setiap chapter dengan nominal nol — yang masih
	// membocorkan nama dan keberadaan seluruh chapter.
	expr, arg := syaratChapter(ctx, "c.id", 1)
	saring := ""
	for _, k := range []struct {
		format string
		nilai  string
	}{{" AND i.type = $%d", string(sr.Tipe)}, {" AND i.period_start >= $%d::date", sr.Dari}, {" AND i.period_start <= $%d::date", sr.Sampai}} {
		if k.nilai != "" {
			arg = append(arg, k.nilai)
			saring += fmt.Sprintf(k.format, len(arg))
		}
	}
	rows, err := r.db.Query(ctx, fmt.Sprintf(q, saring, expr), arg...)
	if err != nil {
		return nil, fmt.Errorf("hitung statistik chapter: %w", err)
	}
	defer rows.Close()

	items := make([]domain.ChapterStat, 0, 16)
	for rows.Next() {
		var s domain.ChapterStat
		if err := rows.Scan(&s.ChapterID, &s.ChapterName, &s.Total, &s.Paid,
			&s.Outstanding, &s.Overdue, &s.TotalAmount,
			&s.Renewal, &s.RenewalAmount, &s.Registration, &s.RegistrationAmount); err != nil {
			return nil, fmt.Errorf("scan statistik chapter: %w", err)
		}
		items = append(items, s)
	}
	return items, rows.Err()
}

// Summary assembles the whole payload. tipe kosong berarti semua tipe;
// renewalDue tidak ikut disaring karena ia menghitung keanggotaan, bukan invoice.
func (r *Repository) Summary(ctx context.Context, months int, sr Saring) (*domain.DashboardSummary, error) {
	t, err := r.totals(ctx, sr)
	if err != nil {
		return nil, err
	}
	renewalCur, renewalPrev, err := r.renewalDue(ctx)
	if err != nil {
		return nil, err
	}
	breakdown, err := r.statusBreakdown(ctx, sr)
	if err != nil {
		return nil, err
	}
	trend, err := r.monthly(ctx, months, sr)
	if err != nil {
		return nil, err
	}
	chapters, err := r.chapterStats(ctx, sr)
	if err != nil {
		return nil, err
	}

	return &domain.DashboardSummary{
		Total: domain.AmountBucket{
			Count: int(t.totalCount), Amount: t.totalAmount,
			Trend: domain.PercentChange(t.curTotal, t.prevTotal),
		},
		Paid: domain.AmountBucket{
			Count: int(t.paidCount), Amount: t.paidAmount,
			Trend: domain.PercentChange(t.curPaid, t.prevPaid),
		},
		Outstanding: domain.AmountBucket{
			Count: int(t.outstandingCount), Amount: t.outstandingAmount,
			Trend: domain.PercentChange(t.curOutstanding, t.prevOutstanding),
		},
		Overdue: domain.AmountBucket{
			Count: int(t.overdueCount), Amount: t.overdueAmount,
			Trend: domain.PercentChange(t.curOverdue, t.prevOverdue),
		},
		RenewalDue: domain.CountBucket{
			Count: renewalCur,
			Trend: domain.PercentChange(renewalCur, renewalPrev),
		},
		StatusBreakdown: breakdown,
		Monthly:         trend,
		ChapterStats:    chapters,
	}, nil
}
