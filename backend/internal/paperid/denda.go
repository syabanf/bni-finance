package paperid

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/syabanf/bni-finance/backend/internal/auth"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

// KirimDenda menagih denda yang dicatat worker: dokumen Paper.id baru terbit
// dengan item denda, lalu dokumen lama dihapus supaya member tidak membayar
// nominal yang lama. Dipanggil admin, tidak pernah otomatis.
func (s *Service) KirimDenda(ctx context.Context, invoiceID string, opts SendOptions) (_ *domain.Invoice, err error) {
	started := s.now()
	defer func() { s.recordRemind("late-fee", invoiceID, opts, started, err) }()

	inv, err := s.muatTertagih(ctx, invoiceID)
	if err != nil {
		return nil, err
	}
	if inv.LateFee == nil || inv.LateFee.Nominal <= domain.DendaTertagih(inv.Rincian) {
		return nil, httpx.Conflict("tidak ada denda baru untuk ditagihkan pada invoice ini")
	}
	dokumenLama, err := s.repo.PaperInvoiceID(ctx, invoiceID)
	if err != nil {
		return nil, err
	}

	// Sejak dokumen baru terbit, pencatatannya harus selesai walau admin menutup
	// halaman di tengah jalan.
	ctx = context.WithoutCancel(ctx)

	totalLama := inv.Amount
	if len(inv.Rincian) == 0 {
		nama, _ := s.produk(ctx, inv.Type)
		inv.Rincian = []domain.BarisBiaya{{Kode: domain.BiayaLain, Nama: nama, Jumlah: inv.Amount}}
	}
	inv.Rincian = domain.DenganDenda(inv.Rincian, *inv.LateFee)
	inv.Amount = domain.JumlahBaris(inv.Rincian)

	res, kanal, err := s.terbitkanUlang(ctx, inv, opts, fmt.Sprintf(
		"Tagihan ini menggantikan invoice %s dan sudah termasuk denda keterlambatan %d hari.",
		inv.Number, inv.LateFee.HariTelat))
	if err != nil {
		return nil, err
	}

	catatan := fmt.Sprintf("Tagihan berdenda dikirim sebagai %s %s, total Rp %d menjadi Rp %d",
		res.Number, kanal, totalLama, inv.Amount)
	actor := "Admin"
	if u, ok := auth.UserFrom(ctx); ok {
		actor = u.Name
	}
	out, err := s.repo.SimpanTagihanDenda(ctx, invoiceID, dokumenLama, *res, inv.Rincian, s.now(), actor, catatan)
	if err != nil {
		// Invoice keburu lunas, admin lain mengirim lebih dulu, atau basis data
		// gagal: tagihan baru tidak boleh tertinggal hidup tanpa catatan di sini.
		return nil, errors.Join(err, s.hapusDokumen(ctx, res.PaperInvoiceID))
	}

	// Dokumen lama dihapus terakhir: kalau member keburu membayarnya, simpanan di
	// atas menolak dan dokumen yang lunas itu tetap ada.
	if err := s.hapusDokumen(ctx, dokumenLama); err != nil {
		slog.Warn("dokumen Paper.id lama gagal dihapus", "invoice", inv.Number, "error", err)
		if err := s.repo.CatatRiwayat(ctx, invoiceID, actor,
			"Dokumen Paper.id lama gagal dihapus, hapus manual di dashboard Paper.id"); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// hapusDokumen menghapus dokumen Paper.id; yang sudah tidak ada dianggap berhasil.
func (s *Service) hapusDokumen(ctx context.Context, paperID string) error {
	if paperID == "" {
		return nil
	}
	err := s.gateway.DeleteInvoice(ctx, paperID)
	var ae *apiError
	if errors.As(err, &ae) && ae.Status == http.StatusNotFound {
		return nil
	}
	return err
}
