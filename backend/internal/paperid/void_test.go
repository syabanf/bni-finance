package paperid

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"github.com/syabanf/bni-finance/backend/internal/domain"
)

// voidStore adalah Store untuk void: satu invoice terkirim dengan dokumen
// Paper.id, dan catatan apakah TandaiVoid dipanggil.
type voidStore struct {
	sendStub
	paperID string
	divoid  bool
	catatan string
}

func (s *voidStore) GetSendable(context.Context, string) (*Sendable, error) {
	return &Sendable{ID: "inv-1", Number: "INV-1", Status: domain.StatusSent}, nil
}
func (s *voidStore) PaperInvoiceID(context.Context, string) (string, error) { return s.paperID, nil }
func (s *voidStore) TandaiVoid(_ context.Context, id, _, catatan string) (*domain.Invoice, error) {
	s.divoid, s.catatan = true, catatan
	return &domain.Invoice{ID: id, Number: "INV-1", Status: domain.StatusCancelled}, nil
}

type hapusGateway struct {
	stubGateway
	err     error
	dihapus string
}

func (g *hapusGateway) DeleteInvoice(_ context.Context, id string) error {
	g.dihapus = id
	return g.err
}

func TestVoidMenghapusDiPaperID(t *testing.T) {
	for _, k := range []struct {
		nama       string
		paperID    string
		gw         *hapusGateway
		mauVoid    bool
		mauDihapus string
		mauCatatan string
		tanpaPaper bool
	}{
		{"terhapus", "pp-1", &hapusGateway{}, true, "pp-1", "Dihapus, dokumen Paper.id dihapus", false},
		{"sudah tidak ada", "pp-1", &hapusGateway{err: &apiError{Status: http.StatusNotFound}}, true, "pp-1",
			"Dihapus, dokumen Paper.id sudah tidak ada", false},
		{"Paper.id menolak", "pp-1", &hapusGateway{err: &apiError{Status: http.StatusBadRequest, Message: "sudah dibayar"}},
			false, "pp-1", "", false},
		{"belum pernah dikirim", "", &hapusGateway{err: errors.New("tidak boleh dipanggil")}, true, "", "Dihapus", false},
		// Setelah Paper.id menolak, admin menghapus di sistem saja: Paper.id
		// tidak dihubungi lagi, dan riwayat menyuruh menghapus manual.
		{"hapus di sistem saja", "pp-1", &hapusGateway{err: errors.New("tidak boleh dipanggil")}, true, "",
			"Dihapus di sistem saja; dokumen Paper.id belum dihapus, hapus manual di dashboard Paper.id", true},
	} {
		t.Run(k.nama, func(t *testing.T) {
			store := &voidStore{paperID: k.paperID}
			svc := &Service{repo: store, gateway: k.gw}
			nomor, err := svc.void(context.Background(), "inv-1", k.tanpaPaper)
			if nomor != "INV-1" {
				t.Errorf("nomor = %q, mau INV-1 juga saat gagal", nomor)
			}
			if store.divoid != k.mauVoid || k.gw.dihapus != k.mauDihapus || store.catatan != k.mauCatatan {
				t.Fatalf("void=%v (mau %v), dihapus=%q (mau %q), catatan=%q (mau %q), err=%v",
					store.divoid, k.mauVoid, k.gw.dihapus, k.mauDihapus, store.catatan, k.mauCatatan, err)
			}
			if !k.mauVoid && err == nil {
				t.Fatal("penolakan Paper.id harus dilaporkan sebagai galat")
			}
		})
	}
}

func TestVoidTanpaGatewayTidakMembatalkan(t *testing.T) {
	store := &voidStore{paperID: "pp-1"}
	if _, err := (&Service{repo: store}).void(context.Background(), "inv-1", false); err == nil || store.divoid {
		t.Fatalf("invoice dengan dokumen Paper.id di-void tanpa gateway: err=%v", err)
	}
}

func TestNamaTagihan(t *testing.T) {
	inv := &Sendable{Name: "Budi", Company: " PT Maju "}
	for _, k := range []struct{ atasNama, mau string }{{"", "Budi"}, {"personal", "Budi"}, {"company", "PT Maju"}} {
		if got, err := namaTagihan(inv, k.atasNama); err != nil || got != k.mau {
			t.Errorf("%q: dapat %q, %v; mau %q", k.atasNama, got, err, k.mau)
		}
	}
	if _, err := namaTagihan(&Sendable{Name: "Budi"}, "company"); err == nil {
		t.Error("atas nama perusahaan tanpa nama perusahaan harus ditolak")
	}
	if _, err := namaTagihan(inv, "ngawur"); err == nil {
		t.Error("pilihan atas nama yang tidak dikenal harus ditolak")
	}
}
