package paperid

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

type dendaStore struct {
	sendStub
	simpanErr error
	rincian   []domain.BarisBiaya
	catatan   string
}

func (s *dendaStore) PaperInvoiceID(context.Context, string) (string, error) { return "pp-lama", nil }
func (s *dendaStore) SimpanTagihanDenda(_ context.Context, id, lama string, _ CreateResult, r []domain.BarisBiaya, _ time.Time, _, catatan string) (*domain.Invoice, error) {
	if s.simpanErr != nil || lama != "pp-lama" {
		return nil, s.simpanErr
	}
	s.rincian, s.catatan = r, catatan
	return &domain.Invoice{ID: id}, nil
}

func (s *dendaStore) CatatRiwayat(_ context.Context, _, _, catatan string) error {
	s.catatan += "; " + catatan
	return nil
}

type dendaGateway struct {
	stubGateway
	hapusErr error
	dihapus  []string
}

func (g *dendaGateway) DeleteInvoice(_ context.Context, id string) error {
	g.dihapus = append(g.dihapus, id)
	return g.hapusErr
}

// Tagihan berdenda memuat item lama plus denda, menggantikan denda yang sudah
// ditagih sebelumnya, dan dokumen lamanya dihapus.
func TestKirimDenda(t *testing.T) {
	denda := &domain.LateFee{HariTelat: 5, Nominal: 500_000}
	iuran := domain.BarisBiaya{Kode: domain.BiayaKeanggotaan, Nama: "Membership Fee", Jumlah: 1_000_000}
	dendaLama := domain.BarisBiaya{Kode: domain.BiayaDenda, Nama: "Denda keterlambatan (2 hari)", Jumlah: 200_000}
	for _, k := range []struct {
		nama      string
		rincian   []domain.BarisBiaya
		denda     *domain.LateFee
		status    domain.InvoiceStatus
		hapusErr  error
		simpanErr error
		mauStatus int
		mauHapus  string
		mauTotal  int64
	}{
		{"satu baris", nil, denda, domain.StatusOverdue, nil, nil, http.StatusOK, "pp-lama", 1_700_000},
		{"denda bertambah", []domain.BarisBiaya{iuran, dendaLama}, denda, domain.StatusOverdue, nil, nil, http.StatusOK, "pp-lama", 1_500_000},
		{"dokumen lama gagal dihapus", []domain.BarisBiaya{iuran, dendaLama}, denda, domain.StatusSent, errors.New("500"), nil, http.StatusOK, "pp-lama", 1_500_000},
		{"denda sudah ditagih", []domain.BarisBiaya{iuran, dendaLama}, &domain.LateFee{HariTelat: 2, Nominal: 200_000}, domain.StatusOverdue, nil, nil, http.StatusConflict, "", 0},
		{"tanpa denda", nil, nil, domain.StatusOverdue, nil, nil, http.StatusConflict, "", 0},
		{"lunas", nil, denda, domain.StatusPaid, nil, nil, http.StatusConflict, "", 0},
		{"keburu lunas saat disimpan", nil, denda, domain.StatusOverdue, nil, httpx.Conflict("berubah"), http.StatusConflict, "pp-baru", 0},
	} {
		t.Run(k.nama, func(t *testing.T) {
			inv := remindableAt(k.status, 0)
			inv.Amount, inv.Rincian, inv.LateFee = 1_200_000, k.rincian, k.denda
			store := &dendaStore{sendStub: sendStub{sendable: inv}, simpanErr: k.simpanErr}
			gw := &dendaGateway{stubGateway: stubGateway{res: &CreateResult{PaperInvoiceID: "pp-baru", Number: "INV-2026-001-R1"}}, hapusErr: k.hapusErr}

			_, err := newService(store, gw, "").KirimDenda(context.Background(), "inv-1", SendOptions{})
			if got := httpx.StatusOf(err); got != k.mauStatus {
				t.Fatalf("status %d (%v), mau %d", got, err, k.mauStatus)
			}
			if got := strings.Join(gw.dihapus, ","); got != k.mauHapus {
				t.Errorf("dokumen dihapus %q, mau %q", got, k.mauHapus)
			}
			if k.mauTotal == 0 {
				return
			}
			if gw.gotIn.Amount != k.mauTotal || domain.JumlahBaris(store.rincian) != k.mauTotal || len(gw.gotIn.Items) != 2 {
				t.Errorf("ditagih %d dengan %d item, tersimpan %+v, mau total %d", gw.gotIn.Amount, len(gw.gotIn.Items), store.rincian, k.mauTotal)
			}
			if strings.Contains(store.catatan, "hapus manual") != (k.hapusErr != nil) {
				t.Errorf("catatan riwayat: %q", store.catatan)
			}
		})
	}
}
