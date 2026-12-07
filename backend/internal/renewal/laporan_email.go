package renewal

import (
	"context"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"net/url"
	"strings"

	"github.com/syabanf/bni-finance/backend/internal/auth"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
	"github.com/syabanf/bni-finance/backend/internal/mailer"
)

// HasilLaporanEmail menyebut apa yang terjadi pada laporan yang dikirim ke ST.
type HasilLaporanEmail struct {
	Terkirim           int      `json:"terkirim"`
	Gagal              int      `json:"gagal"`
	BelumDikonfigurasi bool     `json:"belumDikonfigurasi"`
	ChapterTanpaST     []string `json:"chapterTanpaSt"`
}

// labelTahap sama dengan TahapBadge di frontend.
var labelTahap = map[domain.RenewalStage]string{
	"pending":                "Menunggu jawaban MC",
	"unsure":                 "Belum pasti",
	"will_not":               "Tidak diperpanjang",
	"will_renew":             "Siap diminta invoice",
	domain.StageInvoiceDraft: "Invoice disiapkan",
	domain.StageInvoiced:     "Belum dibayar",
	domain.StageProofPending: "Bukti menunggu finance",
	domain.StagePaid:         "Lunas",
	domain.StageSubmitted:    "Diajukan ke BNI Global",
}

var labelJawaban = map[domain.RenewalAnswer]string{
	domain.RenewalPending:   "Belum dijawab",
	domain.RenewalWillRenew: "Diterima",
	domain.RenewalWillNot:   "Ditolak",
	domain.RenewalUnsure:    "Belum pasti",
}

// KirimLaporanST mengirim laporan renewal per member ke akun ST tiap chapter
// (masukan klien 7 Desember 2026). Admin mengirim untuk semua chapter atau
// satu chapter; ST mengirim untuk chapternya sendiri, karena daftar
// konfirmasinya sudah dibatasi lingkup chapter pemanggil.
func (s *Service) KirimLaporanST(ctx context.Context, period, chapterID string) (*HasilLaporanEmail, error) {
	user, ok := auth.UserFrom(ctx)
	if !ok {
		return nil, httpx.Unauthorized("token tidak disertakan")
	}
	if user.Role != domain.RoleAdmin && user.Role != domain.RoleST {
		return nil, httpx.Forbidden("hanya admin dan ST yang mengirim laporan renewal")
	}
	namaPeriode := "semua periode"
	if period != "" {
		nama, err := s.repo.NamaPeriode(ctx, period)
		if err != nil {
			if errors.Is(err, httpx.ErrNotFound) {
				return nil, httpx.BadRequest("periode tidak terdaftar")
			}
			return nil, err
		}
		namaPeriode = nama
	}
	baris, _, err := s.repo.List(ctx, domain.RenewalFilter{Period: period, ChapterID: chapterID, Limit: 5000})
	if err != nil {
		return nil, err
	}
	perChapter := map[string][]domain.RenewalRequest{}
	var urutan []string
	for _, r := range baris {
		if _, ada := perChapter[r.ChapterID]; !ada {
			urutan = append(urutan, r.ChapterID)
		}
		perChapter[r.ChapterID] = append(perChapter[r.ChapterID], r)
	}
	if len(urutan) == 0 {
		return nil, httpx.BadRequest("belum ada konfirmasi renewal untuk dilaporkan pada saringan ini")
	}
	hasil := &HasilLaporanEmail{ChapterTanpaST: []string{}}
	if !s.surat.Siap() {
		hasil.BelumDikonfigurasi = true
		return hasil, nil
	}
	penerima, err := s.repo.PenerimaST(ctx, urutan)
	if err != nil {
		return nil, err
	}
	ctxKirim, batal := context.WithTimeout(context.WithoutCancel(ctx), batasEmail)
	defer batal()
	for _, ch := range urutan {
		adaST := false
		for _, p := range penerima {
			if p.ChapterID != ch {
				continue
			}
			adaST = true
			if err := s.surat.Kirim(ctxKirim, s.pesanLaporanST(p, perChapter[ch], period, namaPeriode)); err != nil {
				slog.Warn("email laporan renewal ke ST gagal", "chapter", ch, "error", err)
				hasil.Gagal++
				continue
			}
			hasil.Terkirim++
		}
		if !adaST {
			hasil.ChapterTanpaST = append(hasil.ChapterTanpaST, ch)
		}
	}
	return hasil, nil
}

// pesanLaporanST menyusun email laporan untuk satu ST: ringkasan sudah dan
// belum bayar, lalu satu baris per member.
func (s *Service) pesanLaporanST(p Penerima, baris []domain.RenewalRequest, period, namaPeriode string) mailer.Pesan {
	var lunas, belum int
	var teks, sel strings.Builder
	for _, r := range baris {
		switch r.Stage {
		case domain.StagePaid, domain.StageSubmitted:
			lunas++
		case domain.StageInvoiceDraft, domain.StageInvoiced, domain.StageProofPending:
			belum++
		}
		nama, jatuh, invoice := "-", "-", "-"
		if r.MemberName != nil {
			nama = *r.MemberName
		}
		if r.RenewalDate != nil {
			jatuh = r.RenewalDate.Format("02 Jan 2006")
		}
		if r.InvoiceNumber != nil {
			invoice = *r.InvoiceNumber
		}
		fmt.Fprintf(&teks, "- %s | jatuh tempo %s | %s | %s | %s\r\n", nama, jatuh, labelJawaban[r.Answer], labelTahap[r.Stage], invoice)
		fmt.Fprintf(&sel, `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">%s</td><td style="padding:6px 8px;border-bottom:1px solid #eee">%s</td><td style="padding:6px 8px;border-bottom:1px solid #eee">%s</td><td style="padding:6px 8px;border-bottom:1px solid #eee">%s</td><td style="padding:6px 8px;border-bottom:1px solid #eee">%s</td></tr>`,
			html.EscapeString(nama), jatuh, labelJawaban[r.Answer], labelTahap[r.Stage], html.EscapeString(invoice))
	}
	ringkas := fmt.Sprintf("%d member %s, periode %s: %d sudah bayar, %d belum bayar.", len(baris), p.NamaChapter, namaPeriode, lunas, belum)
	tautan := s.baseURL + "/reports?tab=renewal"
	if period != "" {
		tautan += "&periode=" + url.QueryEscape(period)
	}
	return mailer.Pesan{
		Ke:     p.Email,
		Jenis:  "laporan-renewal",
		Subjek: fmt.Sprintf("Laporan renewal %s, %s: %d sudah bayar, %d belum bayar", p.NamaChapter, namaPeriode, lunas, belum),
		Teks: "Halo " + p.Nama + ",\r\n\r\n" + ringkas + "\r\n\r\n" + teks.String() +
			"\r\nLihat laporan lengkapnya:\r\n" + tautan + "\r\n",
		HTML: `<div style="font:14px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1a1a1a">` +
			`<p>Halo ` + html.EscapeString(p.Nama) + `,</p><p>` + html.EscapeString(ringkas) + `</p>` +
			`<table style="border-collapse:collapse;font-size:13px"><tr style="background:#f4f4f5;text-align:left">` +
			`<th style="padding:6px 8px">Member</th><th style="padding:6px 8px">Jatuh tempo</th><th style="padding:6px 8px">Jawaban MC</th>` +
			`<th style="padding:6px 8px">Status</th><th style="padding:6px 8px">Invoice</th></tr>` + sel.String() + `</table>` +
			`<p><a href="` + html.EscapeString(tautan) + `" style="color:#c8102e">Buka Laporan Renewal</a></p></div>`,
	}
}

func (h *Handler) kirimLaporan(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Period    string `json:"period"`
		ChapterID string `json:"chapterId"`
	}
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Fail(w, err)
		return
	}
	out, err := h.svc.KirimLaporanST(r.Context(), in.Period, in.ChapterID)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, out)
}
