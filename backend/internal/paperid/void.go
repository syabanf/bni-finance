package paperid

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/syabanf/bni-finance/backend/internal/auth"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

// Void massal: invoice yang belum dibayar dibatalkan tanpa alasan, dan
// dokumennya di Paper.id ikut dihapus supaya tautan bayarnya mati.
//
// Barisnya TIDAK dihapus dari sistem. Bila member tetap membayar lewat tautan
// lama yang belum sempat mati, callback-nya masih menemukan invoice yang bisa
// dicocokkan.

// VoidInput adalah permintaan void massal.
type VoidInput struct {
	InvoiceIDs []string `json:"invoiceIds"`
}

// VoidBulk membatalkan banyak invoice, satu per satu. Seperti SendBulk, satu
// kegagalan tidak menghentikan sisanya dan setiap hasil dilaporkan per baris.
func (s *Service) VoidBulk(ctx context.Context, in VoidInput) (*BulkHasil, error) {
	if err := (BulkInput{InvoiceIDs: in.InvoiceIDs}).Validate(); err != nil {
		return nil, httpx.BadRequest(err.Error())
	}
	ids := dedupIDs(in.InvoiceIDs)
	hasil := &BulkHasil{Total: len(ids), Baris: make([]BulkBaris, 0, len(ids))}
	for _, id := range ids {
		if ctx.Err() != nil {
			break
		}
		baris := BulkBaris{InvoiceID: id}
		inv, err := s.void(ctx, id)
		if err != nil {
			baris.Alasan, baris.Status = err.Error(), httpx.StatusOf(err)
			hasil.Gagal++
		} else {
			baris.Berhasil, baris.Number = true, inv.Number
			hasil.Berhasil++
		}
		hasil.Baris = append(hasil.Baris, baris)
	}
	return hasil, nil
}

// void menghapus dokumen Paper.id lebih dulu, baru membatalkan di sistem.
// Urutan ini disengaja: bila Paper.id menolak, invoice tetap aktif dan tidak
// ada tagihan batal yang tautan bayarnya masih hidup.
func (s *Service) void(ctx context.Context, invoiceID string) (*domain.Invoice, error) {
	inv, err := s.repo.GetSendable(ctx, invoiceID)
	if err != nil {
		return nil, err
	}
	if !bolehVoid(inv.Status) {
		return nil, httpx.Conflict("invoice berstatus " + string(inv.Status) + " tidak bisa dihapus")
	}

	catatan := "Dihapus"
	paperID, err := s.repo.PaperInvoiceID(ctx, invoiceID)
	if err != nil {
		return nil, err
	}
	switch {
	case paperID != "" && s.Setelan(ctx, SetelanVoidPaperID) == "false":
		catatan = "Dihapus, dokumen Paper.id tidak dihapus (dimatikan di Pengaturan)"
	case paperID != "":
		if s.gateway == nil {
			return nil, httpx.NewError(http.StatusServiceUnavailable,
				"Paper.id belum dikonfigurasi; invoice tidak dihapus supaya tautan bayarnya tidak tertinggal hidup", nil)
		}
		err := s.gateway.DeleteInvoice(ctx, paperID)
		var ae *apiError
		switch {
		// Paper.id tidak mengenal dokumennya: sudah terhapus lebih dulu.
		case errors.As(err, &ae) && ae.Status == http.StatusNotFound:
			catatan = "Dihapus, dokumen Paper.id sudah tidak ada"
		case err != nil:
			return nil, gatewayError(fmt.Errorf("hapus di Paper.id: %w", err))
		default:
			catatan = "Dihapus, dokumen Paper.id dihapus"
		}
	}

	actor := "Admin"
	if u, ok := auth.UserFrom(ctx); ok {
		actor = u.Name
	}
	return s.repo.TandaiVoid(ctx, invoiceID, actor, catatan)
}
