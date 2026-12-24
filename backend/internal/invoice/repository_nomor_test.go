package invoice

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// Nomor tidak boleh mundur saat invoice dihapus: Paper.id menolak nomor yang
// pernah dipakai. Tanggal jauh di masa depan supaya tidak menyentuh hari ini.
func TestNomorInvoiceHarian(t *testing.T) {
	pool := livePool(t)
	ctx := context.Background()
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)

	ambil := func(waktu time.Time, mau string) {
		t.Helper()
		got, err := NomorBerikutnya(ctx, tx, waktu)
		if err != nil {
			t.Fatal(err)
		}
		if got != mau {
			t.Fatalf("nomor = %q, mau %q", got, mau)
		}
	}
	jalankan := func(sql string) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}

	// 18.00 UTC sudah tanggal 6 di WIB.
	malam := time.Date(2099, 3, 5, 18, 0, 0, 0, time.UTC)
	ambil(malam, "06-03-2099-001")
	ambil(malam, "06-03-2099-002")

	jalankan(`INSERT INTO chapters (id, name, display_name) VALUES ('ch-nomor', 'Nomor', 'Chapter Nomor')`)
	jalankan(`INSERT INTO members (id, name, chapter_id, status) VALUES ('mem-nomor', 'Member Nomor', 'ch-nomor', 'active')`)
	jalankan(`INSERT INTO invoices (number, member_id, chapter_id, type, amount, due_date, period_start, period_end)
		VALUES ('06-03-2099-003', 'mem-nomor', 'ch-nomor', 'renewal', 1000, '2099-03-06', '2099-03-06', '2100-03-06')`)
	ambil(malam, "06-03-2099-004")

	jalankan(`DELETE FROM invoices WHERE number = '06-03-2099-003'`)
	ambil(malam, "06-03-2099-005")

	ambil(malam.AddDate(0, 0, 1), "07-03-2099-001")
}
