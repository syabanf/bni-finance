package businessfield

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

type Repository struct{ db *pgxpool.Pool }

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

const kolom = `b.id, b.name,
	(SELECT count(*) FROM members m WHERE lower(trim(m.business_field)) = lower(b.name) AND m.archived_at IS NULL)::int,
	b.created_at`

func scan(row pgx.Row) (*domain.BusinessField, error) {
	var b domain.BusinessField
	err := row.Scan(&b.ID, &b.Name, &b.MemberCount, &b.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, httpx.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("baca bidang usaha: %w", err)
	}
	return &b, nil
}

// List mengembalikan semua bidang usaha, urut nama.
func (r *Repository) List(ctx context.Context) ([]domain.BusinessField, error) {
	rows, err := r.db.Query(ctx, "SELECT "+kolom+" FROM business_fields b ORDER BY lower(b.name)")
	if err != nil {
		return nil, fmt.Errorf("ambil bidang usaha: %w", err)
	}
	defer rows.Close()
	out := []domain.BusinessField{}
	for rows.Next() {
		b, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *b)
	}
	return out, rows.Err()
}

func namaGanda(err error) error {
	if err != nil && strings.Contains(err.Error(), "23505") {
		return httpx.Conflict("bidang usaha dengan nama itu sudah ada")
	}
	return err
}

func (r *Repository) Create(ctx context.Context, nama string) (*domain.BusinessField, error) {
	var id int64
	if err := r.db.QueryRow(ctx,
		"INSERT INTO business_fields (name) VALUES ($1) RETURNING id", nama).Scan(&id); err != nil {
		if e := namaGanda(err); e != err {
			return nil, e
		}
		return nil, fmt.Errorf("simpan bidang usaha: %w", err)
	}
	return r.get(ctx, id)
}

func (r *Repository) get(ctx context.Context, id int64) (*domain.BusinessField, error) {
	return scan(r.db.QueryRow(ctx, "SELECT "+kolom+" FROM business_fields b WHERE b.id = $1", id))
}

// Rename mengganti nama dan ikut mengganti bidang usaha member yang memakai
// nama lama, dalam satu transaksi, supaya hitungan pemakainya tidak hilang.
func (r *Repository) Rename(ctx context.Context, id int64, nama string) (*domain.BusinessField, error) {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("mulai transaksi: %w", err)
	}
	defer tx.Rollback(ctx)

	var lama string
	switch err := tx.QueryRow(ctx, "SELECT name FROM business_fields WHERE id = $1 FOR UPDATE", id).Scan(&lama); {
	case errors.Is(err, pgx.ErrNoRows):
		return nil, httpx.ErrNotFound
	case err != nil:
		return nil, fmt.Errorf("kunci bidang usaha: %w", err)
	}
	if _, err := tx.Exec(ctx, "UPDATE business_fields SET name = $2 WHERE id = $1", id, nama); err != nil {
		if e := namaGanda(err); e != err {
			return nil, e
		}
		return nil, fmt.Errorf("ubah bidang usaha: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE members SET business_field = $2
		WHERE lower(trim(business_field)) = lower($1)`, lama, nama); err != nil {
		return nil, fmt.Errorf("ubah bidang usaha member: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("simpan bidang usaha: %w", err)
	}
	return r.get(ctx, id)
}

// Delete menghapus pilihan dari master data. Member yang sudah memakainya
// tetap menyimpan namanya.
func (r *Repository) Delete(ctx context.Context, id int64) error {
	tag, err := r.db.Exec(ctx, "DELETE FROM business_fields WHERE id = $1", id)
	if err != nil {
		return fmt.Errorf("hapus bidang usaha: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return httpx.ErrNotFound
	}
	return nil
}
