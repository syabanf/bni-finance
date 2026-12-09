package dashboard

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/syabanf/bni-finance/backend/internal/cache"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
	"github.com/syabanf/bni-finance/backend/internal/scope"
)

type Store interface {
	Summary(ctx context.Context, months int, sr Saring) (*domain.DashboardSummary, error)
}

var _ Store = (*Repository)(nil)

type Service struct {
	repo  Store
	cache *cache.Redis
	// serentak menggabungkan permintaan dengan kunci yang sama yang datang
	// bersamaan menjadi satu query (uji beban 8 Desember 2026: ringkasan
	// dashboard adalah satu-satunya endpoint yang habis waktu pada 10.000
	// pengguna serentak di satu instance).
	serentak singleflight.Group
	// lokal menyimpan ringkasan sebentar di memori saat Redis tidak dipakai.
	lokal    sync.Map // kunci -> simpananLokal
	genLokal atomic.Int64
}

type simpananLokal struct {
	nilai  *domain.DashboardSummary
	sampai time.Time
}

// ttlLokal lebih pendek dari ttlRingkasan: simpanan di memori hanya gugur oleh
// tulisan lewat instance yang sama, jadi replika lain bisa tertinggal sampai
// selama ini.
const ttlLokal = 5 * time.Second

func NewService(repo Store) *Service { return &Service{repo: repo} }

// PakaiCache memasang Redis untuk ringkasan dashboard. nil berarti tanpa cache.
func (s *Service) PakaiCache(c *cache.Redis) *Service {
	s.cache = c
	return s
}

// kunciGenerasi menamai penghitung versi ringkasan. Menaikkannya menggugurkan
// seluruh variasinya (per lingkup, tipe, dan rentang bulan) sekaligus.
const kunciGenerasi = "dashboard:gen"

// ttlRingkasan adalah batas atas angka basi.
//
// Pendek dengan sengaja. Invoice dan pembayaran yang ditulis lewat layanannya
// menggugurkan cache saat itu juga, tetapi beberapa penulis lain tidak:
// callback Paper.id, worker pengingat yang menandai overdue, dan impor. Untuk
// mereka, angka di dashboard tertinggal paling lama selama ini.
const ttlRingkasan = 15 * time.Second

// Summary menghitung ringkasan dashboard, lewat cache bila ada.
//
// Lima query agregat di baliknya adalah permintaan terberat di API ini: diukur
// dengan 30 pengguna bersamaan atas 15.000 invoice, p95-nya 1,5 detik dan ia
// yang paling lama menahan koneksi pool.
//
// Kuncinya memuat lingkup pengguna. Tanpa itu angka nasional milik admin yang
// tersimpan lebih dulu akan disajikan ke ST.
func (s *Service) Summary(ctx context.Context, months int, sr Saring) (*domain.DashboardSummary, error) {
	lim := scope.Chapter(ctx)
	if lim.Buntu {
		return s.repo.Summary(ctx, months, sr)
	}
	lingkup := "semua"
	if lim.Terbatas {
		lingkup = "chapter=" + lim.ChapterID
	}
	gen := s.genLokal.Load()
	if s.cache != nil {
		gen = s.cache.Generasi(ctx, kunciGenerasi)
	}
	key := fmt.Sprintf("dashboard:%d:%s:%d:%q:%s:%s", gen, lingkup, months, sr.Tipe, sr.Dari, sr.Sampai)

	// Satu query untuk semua yang menunggu kunci ini. Context-nya dilepas dari
	// pembatalan peminta pertama, supaya penunggu lain tidak ikut gagal saat
	// peminta itu menutup halamannya; lingkup tetap terbawa di nilai context.
	hitung := func() (*domain.DashboardSummary, error) {
		v, err, _ := s.serentak.Do(key, func() (any, error) {
			return s.repo.Summary(context.WithoutCancel(ctx), months, sr)
		})
		if err != nil {
			return nil, err
		}
		return v.(*domain.DashboardSummary), nil
	}
	if s.cache != nil {
		return cache.Ingat(ctx, s.cache, key, ttlRingkasan, hitung)
	}

	sekarang := time.Now()
	if v, ok := s.lokal.Load(key); ok && sekarang.Before(v.(simpananLokal).sampai) {
		return v.(simpananLokal).nilai, nil
	}
	nilai, err := hitung()
	if err != nil {
		return nil, err
	}
	s.lokal.Range(func(k, v any) bool {
		if !sekarang.Before(v.(simpananLokal).sampai) {
			s.lokal.Delete(k)
		}
		return true
	})
	s.lokal.Store(key, simpananLokal{nilai: nilai, sampai: sekarang.Add(ttlLokal)})
	return nilai, nil
}

// Kedaluwarsakan menggugurkan cache ringkasan, di Redis maupun di memori.
// Dipanggil setelah invoice atau pembayaran ditulis.
func (s *Service) Kedaluwarsakan(ctx context.Context) {
	s.genLokal.Add(1)
	s.cache.NaikkanGenerasi(ctx, kunciGenerasi)
}

type Handler struct {
	svc *Service
}

func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/dashboard/summary", h.summary)
}

func (h *Handler) summary(w http.ResponseWriter, r *http.Request) {
	months := httpx.QueryInt(r, "months", 6, 1, 24)
	// ?type=renewal|registration menyaring seluruh angka invoice; kosong = semua.
	tipe := domain.InvoiceType(httpx.Query(r, "type"))
	if tipe != "" && !tipe.Valid() {
		httpx.Fail(w, httpx.BadRequest("type harus renewal atau registration"))
		return
	}

	sr := Saring{Tipe: tipe, Dari: httpx.Query(r, "periodFrom"), Sampai: httpx.Query(r, "periodTo")}
	if !domain.TanggalSah(sr.Dari, sr.Sampai) {
		httpx.Fail(w, httpx.BadRequest("periodFrom dan periodTo harus berformat YYYY-MM-DD"))
		return
	}
	sum, err := h.svc.Summary(r.Context(), months, sr)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, sum)
}
