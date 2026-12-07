package renewal

import (
	"strings"
	"testing"

	"github.com/syabanf/bni-finance/backend/internal/domain"
)

// Isi email laporan ke ST: ringkasan sudah dan belum bayar, satu baris per
// member, dan nama yang di-escape di HTML.
func TestPesanLaporanST(t *testing.T) {
	nama := func(s string) *string { return &s }
	baris := []domain.RenewalRequest{
		{MemberName: nama("Laras"), Answer: domain.RenewalWillRenew, Stage: domain.StageInvoiced, InvoiceNumber: nama("INV-1")},
		{MemberName: nama("Budi <B>"), Answer: domain.RenewalWillRenew, Stage: domain.StagePaid, InvoiceNumber: nama("INV-2")},
		{MemberName: nama("Siti"), Answer: domain.RenewalPending, Stage: domain.RenewalStage(domain.RenewalPending)},
	}
	st := Penerima{Email: "st@uji.test", Nama: "ST A", NamaChapter: "BNI A"}
	p := NewService(nil, nil, "https://contoh.test").pesanLaporanST(st, baris, "2027-S2", "2027 · Jul–Des")

	if p.Ke != "st@uji.test" || !strings.Contains(p.Subjek, "1 sudah bayar, 1 belum bayar") {
		t.Fatalf("penerima atau subjek: %q %q", p.Ke, p.Subjek)
	}
	for _, mau := range []string{"Laras", "Belum dibayar", "INV-1", "Lunas", "Belum dijawab", "periode=2027-S2"} {
		if !strings.Contains(p.Teks, mau) {
			t.Errorf("teks tidak memuat %q", mau)
		}
	}
	if !strings.Contains(p.HTML, "Budi &lt;B&gt;") || strings.Contains(p.HTML, "Budi <B>") {
		t.Error("nama member tidak di-escape di HTML")
	}
}
