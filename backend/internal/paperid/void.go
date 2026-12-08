package paperid

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/syabanf/bni-finance/backend/internal/auth"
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
	// TanpaPaperID menghapus di sistem saja, tanpa menghubungi Paper.id.
	// Dipakai admin setelah Paper.id menolak menghapus dokumennya (masukan
	// klien 8 Desember 2026); riwayat mencatat bahwa dokumen Paper.id perlu
	// dihapus manual dari dashboard Paper.id.
	TanpaPaperID bool `json:"skipPaperId"`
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
		nomor, err := s.void(ctx, id, in.TanpaPaperID)
		// Nomor ikut dilaporkan saat gagal, supaya pesannya menyebut
		// INV-2026-004 dan bukan id basis datanya.
		baris.Number = nomor
		if err != nil {
			baris.Alasan, baris.Status = err.Error(), httpx.StatusOf(err)
			hasil.Gagal++
		} else {
			baris.Berhasil = true
			hasil.Berhasil++
		}
		hasil.Baris = append(hasil.Baris, baris)
	}
	return hasil, nil
}

// void menghapus dokumen Paper.id lebih dulu, baru membatalkan di sistem.
// Urutan ini disengaja: bila Paper.id menolak, invoice tetap aktif dan tidak
// ada tagihan batal yang tautan bayarnya masih hidup.
func (s *Service) void(ctx context.Context, invoiceID string, tanpaPaperID bool) (string, error) {
	inv, err := s.repo.GetSendable(ctx, invoiceID)
	if err != nil {
		return "", err
	}
	if !bolehVoid(inv.Status) {
		return inv.Number, httpx.Conflict("invoice berstatus " + string(inv.Status) + " tidak bisa dihapus")
	}

	catatan := "Dihapus"
	paperID, err := s.repo.PaperInvoiceID(ctx, invoiceID)
	if err != nil {
		return inv.Number, err
	}
	switch {
	case paperID != "" && tanpaPaperID:
		catatan = "Dihapus di sistem saja; dokumen Paper.id belum dihapus, hapus manual di dashboard Paper.id"
	case paperID != "" && s.Setelan(ctx, SetelanVoidPaperID) == "false":
		catatan = "Dihapus, dokumen Paper.id tidak dihapus (dimatikan di Pengaturan)"
	case paperID != "":
		if s.gateway == nil {
			return inv.Number, httpx.NewError(http.StatusServiceUnavailable,
				"Paper.id belum dikonfigurasi; invoice tidak dihapus supaya tautan bayarnya tidak tertinggal hidup", nil)
		}
		err := s.gateway.DeleteInvoice(ctx, paperID)
		var ae *apiError
		switch {
		// Paper.id tidak mengenal dokumennya: sudah terhapus lebih dulu.
		case errors.As(err, &ae) && ae.Status == http.StatusNotFound:
			catatan = "Dihapus, dokumen Paper.id sudah tidak ada"
		case err != nil:
			return inv.Number, gatewayError(fmt.Errorf("hapus di Paper.id: %w", err))
		default:
			catatan = "Dihapus, dokumen Paper.id dihapus"
		}
	}

	actor := "Admin"
	if u, ok := auth.UserFrom(ctx); ok {
		actor = u.Name
	}
	_, err = s.repo.TandaiVoid(ctx, invoiceID, actor, catatan)
	return inv.Number, err
}
