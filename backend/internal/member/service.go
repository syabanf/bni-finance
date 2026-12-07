package member

import (
	"context"
	"strings"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/auth"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

type Store interface {
	List(ctx context.Context, f domain.MemberFilter) ([]domain.Member, int, error)
	GetByID(ctx context.Context, id string) (*domain.Member, error)
	Summary(ctx context.Context, f domain.MemberFilter) (map[string]int, error)
	RenewalDue(ctx context.Context, days, limit int) ([]domain.RenewalDueMember, error)
	Create(ctx context.Context, in domain.CreateMemberInput) (*domain.Member, error)
	Update(ctx context.Context, id string, in domain.UpdateMemberInput) (*domain.Member, error)
	Arsipkan(ctx context.Context, id, oleh string) error
	Pulihkan(ctx context.Context, id string) error
	AjukanPerpanjangan(ctx context.Context, ids []string, tanggal, oleh string) (int, error)
	BatalkanPerpanjangan(ctx context.Context, id string) error
}

var _ Store = (*Repository)(nil)

type Service struct {
	repo Store
}

func NewService(repo Store) *Service { return &Service{repo: repo} }

func (s *Service) List(ctx context.Context, f domain.MemberFilter) ([]domain.Member, int, error) {
	if err := validasiFilter(f); err != nil {
		return nil, 0, err
	}
	return s.repo.List(ctx, f)
}

// Summary menghitung member per status untuk seluruh hasil filter.
func (s *Service) Summary(ctx context.Context, f domain.MemberFilter) (map[string]int, error) {
	if err := validasiFilter(f); err != nil {
		return nil, err
	}
	return s.repo.Summary(ctx, f)
}

func validasiFilter(f domain.MemberFilter) error {
	if f.Status != "" && !domain.MemberStatus(f.Status).Valid() {
		return httpx.BadRequest("status harus 'active', 'inactive', atau 'pending'")
	}
	if !domain.KelompokMemberValid(f.Kelompok) {
		return httpx.BadRequest("kelompok harus 'member' atau 'visitor'")
	}
	if !domain.KontakMemberValid(f.Kontak) {
		return httpx.BadRequest("kontak harus 'no-phone', 'no-email', atau 'no-contact'")
	}
	if f.Pengajuan != "" && f.Pengajuan != "pending" && f.Pengajuan != "done" {
		return httpx.BadRequest("pengajuan harus 'pending' atau 'done'")
	}
	return nil
}

// AjukanPerpanjangan menandai member sebagai sudah diajukan perpanjangannya.
// Tanggal kosong berarti hari ini; tanggal di masa depan ditolak.
func (s *Service) AjukanPerpanjangan(ctx context.Context, ids []string, tanggal, oleh string) (*domain.HasilPengajuan, error) {
	ids = unik(ids)
	if len(ids) == 0 || len(ids) > 500 {
		return nil, httpx.BadRequest("pilih 1 sampai 500 member")
	}
	hariIni := time.Now().Format("2006-01-02")
	if tanggal == "" {
		tanggal = hariIni
	}
	if !domain.TanggalSah(tanggal) || tanggal > hariIni {
		return nil, httpx.BadRequest("tanggal pengajuan harus YYYY-MM-DD dan tidak di masa depan")
	}
	n, err := s.repo.AjukanPerpanjangan(ctx, ids, tanggal, oleh)
	if err != nil {
		return nil, err
	}
	return &domain.HasilPengajuan{Ditandai: n, Dilewati: len(ids) - n}, nil
}

func (s *Service) BatalkanPerpanjangan(ctx context.Context, id string) error {
	return s.repo.BatalkanPerpanjangan(ctx, id)
}

func unik(ids []string) []string {
	lihat := map[string]bool{}
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if id = strings.TrimSpace(id); id != "" && !lihat[id] {
			lihat[id] = true
			out = append(out, id)
		}
	}
	return out
}

func (s *Service) Get(ctx context.Context, id string) (*domain.Member, error) {
	return s.repo.GetByID(ctx, id)
}

func (s *Service) RenewalDue(ctx context.Context, days, limit int) ([]domain.RenewalDueMember, error) {
	return s.repo.RenewalDue(ctx, days, limit)
}

func (s *Service) Create(ctx context.Context, in domain.CreateMemberInput) (*domain.Member, error) {
	if err := in.Validate(); err != nil {
		return nil, httpx.BadRequest(err.Error())
	}
	return s.repo.Create(ctx, in)
}

func (s *Service) Update(ctx context.Context, id string, in domain.UpdateMemberInput) (*domain.Member, error) {
	if err := in.Validate(); err != nil {
		return nil, httpx.BadRequest(err.Error())
	}
	return s.repo.Update(ctx, id, in)
}

// Delete mengarsipkan member, bukan menghapus barisnya (masukan klien
// 7 Desember 2026). Invoice dan pembayarannya tetap utuh, member hilang dari
// daftar dan pilihan, dan Pulihkan mengembalikannya.
func (s *Service) Delete(ctx context.Context, id string) error {
	if _, err := s.repo.GetByID(ctx, id); err != nil {
		return err
	}
	oleh := "Admin"
	if u, ok := auth.UserFrom(ctx); ok {
		oleh = u.Name
	}
	return s.repo.Arsipkan(ctx, id, oleh)
}

// Pulihkan mengembalikan member arsip ke daftar.
func (s *Service) Pulihkan(ctx context.Context, id string) (*domain.Member, error) {
	if err := s.repo.Pulihkan(ctx, id); err != nil {
		return nil, err
	}
	return s.repo.GetByID(ctx, id)
}
