package businessfield

import (
	"context"
	"strconv"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

type Store interface {
	List(ctx context.Context) ([]domain.BusinessField, error)
	Create(ctx context.Context, nama string) (*domain.BusinessField, error)
	Rename(ctx context.Context, id int64, nama string) (*domain.BusinessField, error)
	Delete(ctx context.Context, id int64) error
}

var _ Store = (*Repository)(nil)

// Service mengelola master data bidang usaha, pilihan di formulir member
// (masukan klien 30 November 2026).
type Service struct{ repo Store }

func NewService(repo Store) *Service { return &Service{repo: repo} }

func (s *Service) List(ctx context.Context) ([]domain.BusinessField, error) {
	return s.repo.List(ctx)
}

func (s *Service) Create(ctx context.Context, in domain.SaveBusinessFieldInput) (*domain.BusinessField, error) {
	nama, err := in.Bersih()
	if err != nil {
		return nil, httpx.BadRequest(err.Error())
	}
	return s.repo.Create(ctx, nama)
}

func (s *Service) Rename(ctx context.Context, idTeks string, in domain.SaveBusinessFieldInput) (*domain.BusinessField, error) {
	id, err := parseID(idTeks)
	if err != nil {
		return nil, err
	}
	nama, err := in.Bersih()
	if err != nil {
		return nil, httpx.BadRequest(err.Error())
	}
	return s.repo.Rename(ctx, id, nama)
}

func (s *Service) Delete(ctx context.Context, idTeks string) error {
	id, err := parseID(idTeks)
	if err != nil {
		return err
	}
	return s.repo.Delete(ctx, id)
}

func parseID(s string) (int64, error) {
	id, err := strconv.ParseInt(s, 10, 64)
	if err != nil || id <= 0 {
		return 0, httpx.ErrNotFound
	}
	return id, nil
}
