package paperid

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/blackbox"
	"github.com/syabanf/bni-finance/backend/internal/domain"
)

const (
	rekening = "Transfer ke BCA 1234567890 a.n. Contoh Organisasi"
	syarat   = "Pembayaran paling lambat pada tanggal jatuh tempo."
)

// Detail rekening serta syarat dan ketentuan diatur dari Pengaturan, lalu ikut
// terkirim di kolom notes dan terms_condition invoice Paper.id.
func TestSendMembawaCatatanDanSyarat(t *testing.T) {
	store := &stubStore{
		sendable: draftSendable(),
		settings: map[string]string{"paper_catatan": "  " + rekening + "\n", "paper_syarat": syarat},
	}
	gw := &stubGateway{res: &CreateResult{PaperInvoiceID: "pp-1", PaymentURL: "https://bayar/x"}}

	if _, err := newService(store, gw, "tok").Send(context.Background(), "inv-1", SendOptions{}); err != nil {
		t.Fatalf("Send: %v", err)
	}
	if gw.gotIn.Notes != rekening {
		t.Errorf("notes = %q, ingin detail rekening tanpa spasi tepi", gw.gotIn.Notes)
	}
	if ingin := "<ul><li>" + syarat + "</li></ul>"; gw.gotIn.Terms != ingin {
		t.Errorf("terms = %q, ingin %q", gw.gotIn.Terms, ingin)
	}
}

// Tanpa pengaturan, invoice membawa teks yang klien pakai di invoice buatan
// dashboard Paper.id (masukan 11 Desember 2026): rekening BCA dan tiga butir
// syarat, dengan jatuh tempo membership milik invoice ini.
func TestTanpaPengaturanMemakaiTeksBawaan(t *testing.T) {
	inv := draftSendable()
	inv.PeriodStart = time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC)
	store := &stubStore{sendable: inv}
	gw := &stubGateway{res: &CreateResult{PaperInvoiceID: "pp-1", PaymentURL: "https://bayar/x"}}

	if _, err := newService(store, gw, "tok").Send(context.Background(), "inv-1", SendOptions{}); err != nil {
		t.Fatalf("Send: %v", err)
	}
	if gw.gotIn.Notes != catatanBawaan {
		t.Errorf("notes = %q, ingin rekening bawaan", gw.gotIn.Notes)
	}
	if !strings.HasPrefix(gw.gotIn.Terms, "<ul><li>Membership Due Date : 1 Januari 2027.</li><li>Denda") ||
		strings.Count(gw.gotIn.Terms, "<li>") != 3 {
		t.Errorf("terms = %q, ingin tiga butir dengan jatuh tempo 1 Januari 2027", gw.gotIn.Terms)
	}
}

// Isi "-" menyembunyikan bagiannya: kolom tidak dikirim sama sekali. Kolom
// kosong yang ikut terkirim mencetak judul "Syarat & Ketentuan" tanpa isi.
func TestCatatanStripKolomnyaTidakDikirim(t *testing.T) {
	store := &stubStore{sendable: draftSendable(), settings: map[string]string{"paper_catatan": "-", "paper_syarat": " - "}}
	gw := &stubGateway{res: &CreateResult{PaperInvoiceID: "pp-1", PaymentURL: "https://bayar/x"}}

	if _, err := newService(store, gw, "tok").Send(context.Background(), "inv-1", SendOptions{}); err != nil {
		t.Fatalf("Send: %v", err)
	}
	badan, err := json.Marshal(buildCreateRequest(gw.gotIn))
	if err != nil {
		t.Fatal(err)
	}
	for _, kolom := range []string{`"notes"`, `"terms_condition"`} {
		if strings.Contains(string(badan), kolom) {
			t.Errorf("kolom %s ikut terkirim walau kosong: %s", kolom, badan)
		}
	}
}

// Pengingat menyebut invoice yang diingatkan, lalu membawa detail rekening dan
// syarat yang sama: member yang membayar dari pesan pengingat membutuhkannya.
func TestPengingatMembawaCatatanDanSyarat(t *testing.T) {
	var payload map[string]any
	hulu := huluPenangkap(t, &payload)
	defer hulu.Close()

	store := &stubStore{
		sendable: remindableAt(domain.StatusSent, 0),
		settings: map[string]string{"paper_catatan": rekening, "paper_syarat": syarat},
	}
	svc := NewService(store, hulu.URL, "id", "secret", "tok", blackbox.New(20))
	if _, err := svc.Remind(context.Background(), "inv-1", SendOptions{}); err != nil {
		t.Fatalf("Remind: %v", err)
	}

	ingin := "Pengingat pembayaran untuk invoice INV-2026-001\n\n" + rekening
	if payload["notes"] != ingin {
		t.Errorf("notes = %q, ingin %q", payload["notes"], ingin)
	}
	if payload["terms_condition"] != "<ul><li>"+syarat+"</li></ul>" {
		t.Errorf("terms_condition = %v, ingin syarat dari pengaturan", payload["terms_condition"])
	}
}

// Syarat ditulis satu butir per baris; tanda butir yang diketik admin dibuang
// dan isinya di-escape, karena Paper.id mencetak terms_condition sebagai HTML.
func TestDaftarHTML(t *testing.T) {
	got := daftarHTML("• Satu\n\n- Dua <b>\n  * Tiga & empat  ")
	ingin := "<ul><li>Satu</li><li>Dua &lt;b&gt;</li><li>Tiga &amp; empat</li></ul>"
	if got != ingin {
		t.Errorf("daftarHTML = %q, ingin %q", got, ingin)
	}
	if daftarHTML(" \n ") != "" {
		t.Error("teks kosong harus menghasilkan string kosong")
	}
}
