package dashboard

import (
	"context"
	"io"
	"log/slog"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/cache"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/scope"
)

// storePalsu menjawab menurut lingkup, seperti Repository: angka nasional
// untuk admin, angka satu chapter untuk ST. Ia juga menghitung berapa kali
// benar-benar ditanya.
type storePalsu struct {
	tanya int
}

func (s *storePalsu) Summary(ctx context.Context, _ int, _ Saring) (*domain.DashboardSummary, error) {
	s.tanya++
	jumlah := 100
	if scope.Chapter(ctx).Terbatas {
		jumlah = 7
	}
	return &domain.DashboardSummary{Total: domain.AmountBucket{Count: jumlah}}, nil
}

func layananLive(t *testing.T) (*Service, *storePalsu) {
	t.Helper()
	url := os.Getenv("TEST_REDIS_URL")
	if url == "" {
		t.Skip("set TEST_REDIS_URL untuk menjalankan tes ini")
	}
	r, err := cache.Buka(context.Background(), url, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = r.Close() })
	store := &storePalsu{}
	svc := NewService(store).PakaiCache(r)
	svc.Kedaluwarsakan(context.Background()) // sisa tes sebelumnya
	return svc, store
}

// Angka nasional milik admin yang tersimpan lebih dulu TIDAK boleh disajikan
// ke ST. Kunci cache yang lupa memuat lingkup membocorkan jumlah uang seluruh
// chapter ke setiap pengguna berlingkup.
func TestCacheRingkasanDipisahPerLingkup(t *testing.T) {
	svc, store := layananLive(t)
	admin := scope.WithoutLimit(context.Background())
	st := scope.WithChapter(context.Background(), "ch-b")

	if s, err := svc.Summary(admin, 6, Saring{}); err != nil || s.Total.Count != 100 {
		t.Fatalf("admin: %v, jumlah %d", err, s.Total.Count)
	}
	if s, err := svc.Summary(st, 6, Saring{}); err != nil || s.Total.Count != 7 {
		t.Fatalf("ST mendapat jumlah %d, ingin 7 (angka chapternya sendiri)", s.Total.Count)
	}
	// Panggilan kedua dari masing-masing dijawab cache.
	_, _ = svc.Summary(admin, 6, Saring{})
	_, _ = svc.Summary(st, 6, Saring{})
	if store.tanya != 2 {
		t.Errorf("repository ditanya %d kali, ingin 2", store.tanya)
	}
}

// Tipe dan rentang bulan ikut membedakan kunci, dan pengguguran berlaku untuk
// semua variasinya.
func TestCacheRingkasanGugurSetelahTulis(t *testing.T) {
	svc, store := layananLive(t)
	admin := scope.WithoutLimit(context.Background())

	_, _ = svc.Summary(admin, 6, Saring{})
	_, _ = svc.Summary(admin, 6, Saring{Tipe: domain.TypeRenewal})
	_, _ = svc.Summary(admin, 12, Saring{})
	if store.tanya != 3 {
		t.Fatalf("tiga variasi seharusnya tiga kali bertanya, dapat %d", store.tanya)
	}

	svc.Kedaluwarsakan(admin)
	_, _ = svc.Summary(admin, 6, Saring{})
	_, _ = svc.Summary(admin, 6, Saring{Tipe: domain.TypeRenewal})
	if store.tanya != 5 {
		t.Errorf("setelah digugurkan repository ditanya %d kali, ingin 5", store.tanya)
	}
}

// Tanpa Redis, ringkasan disimpan sebentar di memori: dibaca ulang dari
// simpanan, dipisah per lingkup, dan gugur setelah invoice atau pembayaran
// ditulis lewat layanan ini.
func TestRingkasanTanpaRedisDisimpanSebentar(t *testing.T) {
	store := &storePalsu{}
	svc := NewService(store)
	admin := scope.WithoutLimit(context.Background())
	for i := 0; i < 2; i++ {
		if _, err := svc.Summary(admin, 6, Saring{}); err != nil {
			t.Fatal(err)
		}
	}
	if store.tanya != 1 {
		t.Fatalf("dua kali dibaca, repository ditanya %d kali, ingin 1", store.tanya)
	}
	st, err := svc.Summary(scope.WithChapter(context.Background(), "ch-a"), 6, Saring{})
	if err != nil || st.Total.Count != 7 {
		t.Fatalf("ST mendapat angka admin dari simpanan: %+v, %v", st, err)
	}
	svc.Kedaluwarsakan(context.Background())
	if _, err := svc.Summary(admin, 6, Saring{}); err != nil {
		t.Fatal(err)
	}
	if store.tanya != 3 {
		t.Errorf("setelah ditulis repository ditanya %d kali, ingin 3", store.tanya)
	}
}

// storeLambat menahan setiap query sebentar dan menghitung dengan aman dari
// banyak goroutine.
type storeLambat struct{ tanya atomic.Int32 }

func (s *storeLambat) Summary(context.Context, int, Saring) (*domain.DashboardSummary, error) {
	s.tanya.Add(1)
	time.Sleep(50 * time.Millisecond)
	return &domain.DashboardSummary{}, nil
}

// Permintaan serentak dengan kunci yang sama menjadi satu query (uji beban
// 8 Desember 2026), juga saat Redis tidak dipakai dan simpanannya kosong.
func TestRingkasanSerentakSatuQuery(t *testing.T) {
	store := &storeLambat{}
	svc := NewService(store)
	var wg sync.WaitGroup
	for i := 0; i < 200; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := svc.Summary(scope.WithoutLimit(context.Background()), 6, Saring{}); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if n := store.tanya.Load(); n != 1 {
		t.Errorf("200 permintaan serentak menjadi %d query, ingin 1", n)
	}
}
