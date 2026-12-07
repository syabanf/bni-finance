package renewal

import (
	"context"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/auth"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
	"github.com/syabanf/bni-finance/backend/internal/invoice"
	"github.com/syabanf/bni-finance/backend/internal/mailer"
	"github.com/syabanf/bni-finance/backend/internal/paperid"
)

// Store adalah kontrak persistensi yang dibutuhkan service.
type Store interface {
	List(ctx context.Context, f domain.RenewalFilter) ([]domain.RenewalRequest, int, error)
	GetByID(ctx context.Context, id string) (*domain.RenewalRequest, error)
	// NamaPeriode mengembalikan nama periode di master data, atau
	// httpx.ErrNotFound bila periodenya tidak terdaftar.
	NamaPeriode(ctx context.Context, id string) (string, error)
	Create(ctx context.Context, memberIDs []string, period, requestedBy string, assignedMC *string) (*HasilCreate, error)
	PenerimaMC(ctx context.Context, chapterIDs []string) ([]Penerima, error)
	PenerimaST(ctx context.Context, chapterIDs []string) ([]Penerima, error)
	Ringkasan(ctx context.Context, kunci, period, chapterID, city string) ([]domain.RingkasanRenewal, error)
	Answer(ctx context.Context, id string, in domain.AnswerRenewalInput, answeredBy string) (*domain.RenewalRequest, error)
	Delete(ctx context.Context, id string) error
}

var _ Store = (*Repository)(nil)

// HasilCreate adalah hasil simpan satu permintaan massal.
type HasilCreate struct {
	Dibuat, Dilewati, Visitor int
	// BelumDijawab menghitung, per chapter, member yang permintaannya menunggu
	// jawaban MC dalam panggilan ini. Inilah yang diberitahukan lewat email.
	BelumDijawab map[string]int
}

// Penerima adalah akun MC atau ST yang menerima email.
type Penerima struct {
	ID, Email, Nama, ChapterID, NamaChapter string
}

// Surat adalah bagian mailer yang dipakai service.
type Surat interface {
	Siap() bool
	Kirim(ctx context.Context, p mailer.Pesan) error
}

// batasEmail membatasi seluruh pengiriman satu permintaan. Mailer mengulang
// tiap pesan sampai tiga kali, dan ST menunggu jawabannya.
const batasEmail = 30 * time.Second

type Service struct {
	repo    Store
	surat   Surat
	baseURL string
	tagih   Penagih
}

// HasilTagih melaporkan invoice yang terbit otomatis setelah MC menjawab
// Diterima. Kegagalannya tidak menggagalkan jawaban MC: jawaban sudah
// tersimpan, dan admin bisa menerbitkan atau mengirim invoicenya sendiri.
type HasilTagih struct {
	InvoiceID string `json:"invoiceId,omitempty"`
	Number    string `json:"number,omitempty"`
	Terkirim  bool   `json:"terkirim"`
	// Mode adalah pengaturan yang berlaku: "kirim" atau "draft".
	Mode  string `json:"mode"`
	Pesan string `json:"pesan,omitempty"`
}

// Penagih menerbitkan dan mengirim invoice renewal seorang member. Mode kosong
// mengikuti pengaturan invoice otomatis; hasil nil berarti pengaturan itu mati.
type Penagih func(ctx context.Context, memberID, mode string) *HasilTagih

// Pengaturan invoice otomatis saat MC menerima.
const (
	SetelanInvoiceOtomatis = "renewal_invoice_otomatis"
	OtomatisKirim          = "kirim" // bawaan: buat lalu kirim lewat Paper.id
	OtomatisDraft          = "draft" // buat draft saja, admin yang mengirim
	OtomatisMati           = "mati"  // tidak membuat apa pun
)

// batasTagih membatasi pembuatan dan pengiriman satu invoice ke Paper.id.
const batasTagih = 45 * time.Second

// PenagihDari menerbitkan invoice renewal lalu mengirimnya lewat Paper.id atas
// nama pribadi member. Invoice yang gagal dikirim tetap tersimpan sebagai
// draft, dan alasannya sampai ke MC.
func PenagihDari(inv *invoice.Service, paper *paperid.Service) Penagih {
	return func(ctx context.Context, memberID, mode string) *HasilTagih {
		if mode == "" {
			mode = paper.Setelan(ctx, SetelanInvoiceOtomatis)
		}
		switch mode {
		case OtomatisMati:
			return nil
		case OtomatisDraft:
		default:
			mode = OtomatisKirim
		}
		baru, err := inv.TerbitkanRenewal(ctx, memberID)
		if err != nil {
			return &HasilTagih{Mode: mode, Pesan: "invoice tidak dibuat: " + err.Error()}
		}
		h := &HasilTagih{InvoiceID: baru.ID, Number: baru.Number, Mode: mode}
		if mode == OtomatisDraft {
			h.Pesan = "invoice " + baru.Number + " dibuat sebagai draft; admin yang mengirimnya"
			return h
		}
		// Atas nama mengikuti pengaturan bawaan.
		if _, err := paper.Send(ctx, baru.ID, paperid.SendOptions{}); err != nil {
			h.Pesan = "invoice " + baru.Number + " tersimpan sebagai draft, belum terkirim: " + err.Error()
			return h
		}
		h.Terkirim = true
		return h
	}
}

// SetelahDiterima memasang penagih yang dijalankan setiap kali MC menjawab
// Diterima (masukan klien 30 November 2026).
func (s *Service) SetelahDiterima(fn Penagih) *Service {
	s.tagih = fn
	return s
}

// HasilJawab adalah jawaban MC beserta invoice yang terbit karenanya.
type HasilJawab struct {
	*domain.RenewalRequest
	Tagihan *HasilTagih `json:"tagihan,omitempty"`
}

func NewService(repo Store, surat Surat, baseURL string) *Service {
	return &Service{repo: repo, surat: surat, baseURL: strings.TrimRight(baseURL, "/")}
}

func (s *Service) List(ctx context.Context, f domain.RenewalFilter) ([]domain.RenewalRequest, int, error) {
	if f.Stage != "" && !domain.RenewalStage(f.Stage).Valid() {
		return nil, 0, httpx.BadRequest(fmt.Sprintf("stage %q tidak dikenal", f.Stage))
	}
	return s.repo.List(ctx, f)
}

// HasilMinta merangkum satu permintaan massal.
type HasilMinta struct {
	Dibuat   int `json:"dibuat"`
	Dilewati int `json:"dilewati"`
	// Visitor dihitung terpisah dari Dilewati.
	//
	// "Dilewati" berarti permintaannya memang sudah ada — pekerjaan yang sudah
	// beres. Tamu yang terlewat bukan itu: ia perlu dilihat orang, karena
	// mungkin memang salah pilih, atau memang statusnya yang belum diperbarui
	// setelah ia mendaftar.
	Visitor int `json:"visitor"`
	Total   int `json:"total"`
	// Email melaporkan pemberitahuan ke MC. Permintaannya tetap tersimpan bila
	// email gagal, jadi kegagalan itu dilaporkan di sini, bukan sebagai galat.
	Email HasilEmail `json:"email"`
}

// HasilEmail menyebut apa yang terjadi pada pemberitahuan ke MC.
type HasilEmail struct {
	Terkirim           int      `json:"terkirim"`
	Gagal              int      `json:"gagal"`
	BelumDikonfigurasi bool     `json:"belumDikonfigurasi"`
	ChapterTanpaMC     []string `json:"chapterTanpaMc"`
}

// Minta membuat permintaan konfirmasi untuk sekumpulan member.
func (s *Service) Minta(ctx context.Context, in domain.CreateRenewalRequestInput) (*HasilMinta, error) {
	if err := in.Validate(); err != nil {
		return nil, httpx.BadRequest(err.Error())
	}
	user, ok := auth.UserFrom(ctx)
	if !ok {
		return nil, httpx.Unauthorized("token tidak disertakan")
	}

	period := strings.TrimSpace(in.Period)
	nama, err := s.repo.NamaPeriode(ctx, period)
	if errors.Is(err, httpx.ErrNotFound) {
		return nil, httpx.BadRequest(fmt.Sprintf("periode %q belum terdaftar, tambahkan dulu di Kelola Periode", period))
	}
	if err != nil {
		return nil, err
	}
	h, err := s.repo.Create(ctx, dedup(in.MemberIDs), period, user.ID, in.AssignedMC)
	if err != nil {
		return nil, err
	}
	out := &HasilMinta{
		Dibuat: h.Dibuat, Dilewati: h.Dilewati, Visitor: h.Visitor,
		Total: h.Dibuat + h.Dilewati + h.Visitor,
		Email: HasilEmail{ChapterTanpaMC: []string{}},
	}
	// MC yang menyusun daftarnya sendiri tidak perlu diberi tahu lewat email.
	if user.Role != domain.RoleMC {
		out.Email = s.beritahuMC(ctx, h.BelumDijawab, period, nama, in.AssignedMC)
	}
	return out, nil
}

// beritahuMC mengirim satu email per MC, berisi jumlah member di chapternya.
//
// Tiap chapter diberi tahu ke MC-nya sendiri. MC yang ditugaskan menjadi
// satu-satunya penerima di chapternya; chapter lain dalam permintaan yang sama
// tetap diberi tahu ke seluruh MC-nya.
func (s *Service) beritahuMC(ctx context.Context, belumDijawab map[string]int, period, nama string, assignedMC *string) HasilEmail {
	hasil := HasilEmail{ChapterTanpaMC: []string{}}
	if len(belumDijawab) == 0 {
		return hasil
	}
	ids := make([]string, 0, len(belumDijawab))
	for id := range belumDijawab {
		ids = append(ids, id)
	}
	slices.Sort(ids)

	semua, err := s.repo.PenerimaMC(ctx, ids)
	if err != nil {
		slog.Error("akun MC tidak terbaca, email konfirmasi renewal tidak dikirim", "error", err)
		hasil.Gagal = len(ids)
		return hasil
	}
	penerima := saringPenerima(semua, assignedMC)

	for _, id := range ids {
		if !slices.ContainsFunc(penerima, func(p Penerima) bool { return p.ChapterID == id }) {
			hasil.ChapterTanpaMC = append(hasil.ChapterTanpaMC, id)
		}
	}
	if !s.surat.Siap() {
		hasil.BelumDikonfigurasi = true
		return hasil
	}

	// Permintaannya sudah tersimpan, jadi ST yang menutup halaman tidak boleh
	// membatalkan email yang tersisa.
	ctxKirim, batal := context.WithTimeout(context.WithoutCancel(ctx), batasEmail)
	defer batal()
	for _, p := range penerima {
		if err := s.surat.Kirim(ctxKirim, s.pesanMC(p, belumDijawab[p.ChapterID], period, nama)); err != nil {
			slog.Warn("email konfirmasi renewal gagal", "chapter", p.ChapterID, "error", err)
			hasil.Gagal++
			continue
		}
		hasil.Terkirim++
	}
	return hasil
}

// saringPenerima menyisakan MC yang ditugaskan di chapternya. MC yang tidak ada
// di daftar diabaikan, supaya chapter itu tetap diberi tahu ke seluruh MC-nya.
func saringPenerima(semua []Penerima, assignedMC *string) []Penerima {
	if assignedMC == nil {
		return semua
	}
	i := slices.IndexFunc(semua, func(p Penerima) bool { return p.ID == *assignedMC })
	if i < 0 {
		return semua
	}
	chapter := semua[i].ChapterID
	return slices.DeleteFunc(slices.Clone(semua), func(p Penerima) bool {
		return p.ChapterID == chapter && p.ID != *assignedMC
	})
}

// pesanMC menyusun email ke satu MC. label adalah nama periode di master data,
// dan period adalah id-nya, yang dibawa tautan supaya halaman membuka periode itu.
func (s *Service) pesanMC(p Penerima, jumlah int, period, label string) mailer.Pesan {
	tautan := s.baseURL + "/renewal?periode=" + url.QueryEscape(period)
	ringkas := fmt.Sprintf("%d member %s menunggu jawaban Anda untuk periode %s.", jumlah, p.NamaChapter, label)
	return mailer.Pesan{
		Ke:     p.Email,
		Jenis:  "konfirmasi-renewal",
		Subjek: fmt.Sprintf("Konfirmasi renewal %s: %d member menunggu jawaban", label, jumlah),
		Teks: "Halo " + p.Nama + ",\r\n\r\n" + ringkas + "\r\n\r\n" +
			"Buka halaman Konfirmasi Renewal untuk menjawab:\r\n" + tautan + "\r\n",
		HTML: `<div style="font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1a1a1a">` +
			`<p>Halo ` + html.EscapeString(p.Nama) + `,</p>` +
			`<p>` + html.EscapeString(ringkas) + `</p>` +
			`<p><a href="` + html.EscapeString(tautan) + `" style="color:#c8102e">Buka Konfirmasi Renewal</a></p></div>`,
	}
}

// Jawab mencatat jawaban MC.
//
// SIAPA yang boleh menjawab dijaga di sini, bukan di middleware: middleware
// hanya tahu peran, sedangkan aturan ini juga menyangkut keadaan barisnya.
func (s *Service) Jawab(ctx context.Context, id string, in domain.AnswerRenewalInput) (*HasilJawab, error) {
	if err := in.Validate(); err != nil {
		return nil, httpx.BadRequest(err.Error())
	}
	user, ok := auth.UserFrom(ctx)
	if !ok {
		return nil, httpx.Unauthorized("token tidak disertakan")
	}
	// MC dan admin yang menjawab. ST TIDAK, dan itu inti alurnya: ST yang
	// menanyakan, jadi membiarkannya menjawab sendiri membuat konfirmasinya
	// tidak berarti apa-apa — ia hanya mencatat dugaannya sendiri sebagai
	// jawaban orang lain.
	if user.Role != domain.RoleMC && user.Role != domain.RoleAdmin {
		return nil, httpx.Forbidden("hanya MC yang menjawab konfirmasi renewal")
	}
	r, err := s.repo.Answer(ctx, id, in, user.ID)
	if err != nil || in.Answer != domain.RenewalWillRenew || s.tagih == nil {
		return &HasilJawab{RenewalRequest: r}, err
	}
	// Invoice yang telanjur dibuat di Paper.id harus tercatat walau MC menutup
	// halamannya di tengah jalan, jadi pembatalan permintaan tidak diteruskan.
	ctxTagih, batal := context.WithTimeout(context.WithoutCancel(ctx), batasTagih)
	defer batal()
	tagihan := s.tagih(ctxTagih, r.MemberID, "")
	if r2, err := s.repo.GetByID(ctx, id); err == nil {
		r = r2
	}
	return &HasilJawab{RenewalRequest: r, Tagihan: tagihan}, nil
}

// BuatInvoice menerbitkan invoice renewal untuk konfirmasi yang sudah
// Diterima lalu mengirimnya lewat Paper.id, langsung dari barisnya (masukan
// klien 3 Desember 2026: admin tidak perlu pindah ke formulir lalu kembali).
// Admin yang menekan tombolnya, jadi pengaturan invoice otomatis tidak
// berlaku di sini.
func (s *Service) BuatInvoice(ctx context.Context, id string) (*HasilJawab, error) {
	user, ok := auth.UserFrom(ctx)
	if !ok {
		return nil, httpx.Unauthorized("token tidak disertakan")
	}
	if user.Role != domain.RoleAdmin {
		return nil, httpx.Forbidden("hanya admin yang membuat invoice")
	}
	r, err := s.repo.GetByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if r.Answer != domain.RenewalWillRenew {
		return nil, httpx.BadRequest("hanya konfirmasi yang dijawab Diterima yang bisa dibuatkan invoice")
	}
	if r.Stage != domain.RenewalStage(domain.RenewalWillRenew) {
		nomor := "lain"
		if r.InvoiceNumber != nil {
			nomor = *r.InvoiceNumber
		}
		return nil, httpx.Conflict("konfirmasi ini sudah punya invoice " + nomor)
	}
	if s.tagih == nil {
		return nil, httpx.NewError(http.StatusServiceUnavailable, "penerbit invoice renewal belum terpasang", nil)
	}
	ctxTagih, batal := context.WithTimeout(context.WithoutCancel(ctx), batasTagih)
	defer batal()
	tagihan := s.tagih(ctxTagih, r.MemberID, OtomatisKirim)
	if r2, err := s.repo.GetByID(ctx, id); err == nil {
		r = r2
	}
	return &HasilJawab{RenewalRequest: r, Tagihan: tagihan}, nil
}

// Laporan merangkum konfirmasi renewal per periode (semua periode) dan per
// chapter (periode terpilih, atau semua bila kosong), dalam lingkup chapter
// pemanggil.
func (s *Service) Laporan(ctx context.Context, period, chapterID, city string) (*domain.LaporanRenewal, error) {
	perPeriode, err := s.repo.Ringkasan(ctx, "periode", "", chapterID, city)
	if err != nil {
		return nil, err
	}
	perChapter, err := s.repo.Ringkasan(ctx, "chapter", period, chapterID, city)
	if err != nil {
		return nil, err
	}
	return &domain.LaporanRenewal{PerPeriode: perPeriode, PerChapter: perChapter}, nil
}

// Batalkan menghapus permintaan yang belum dijawab MC. Jawaban yang sudah ada
// menjadi dasar invoice renewal, jadi tidak ikut terhapus.
func (s *Service) Batalkan(ctx context.Context, id string) error {
	return s.repo.Delete(ctx, id)
}

func dedup(ids []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

// --- HTTP -------------------------------------------------------------------

type Handler struct{ svc *Service }

func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/renewal-requests", h.list)
	// MC menyusun daftarnya sendiri dari laporan BNI Connect, lalu menjawab;
	// ST hanya memantau (masukan klien 30 November 2026). Admin tetap boleh.
	mux.HandleFunc("POST /api/v1/renewal-requests", penyusunDaftar(h.minta))
	// Menjawab TIDAK memakai RequireWrite: MC hanya boleh membaca di tempat
	// lain, tapi harus boleh menjawab di sini. Perannya diperiksa di service.
	mux.HandleFunc("PATCH /api/v1/renewal-requests/{id}", h.jawab)
	mux.HandleFunc("POST /api/v1/renewal-requests/{id}/invoice", h.buatInvoice)
	mux.HandleFunc("DELETE /api/v1/renewal-requests/{id}", penyusunDaftar(h.batalkan))
	mux.HandleFunc("GET /api/v1/reports/renewal", h.laporan)
	mux.HandleFunc("POST /api/v1/reports/renewal/email", h.kirimLaporan)
}

func (h *Handler) laporan(w http.ResponseWriter, r *http.Request) {
	out, err := h.svc.Laporan(r.Context(), httpx.Query(r, "period"), httpx.Query(r, "chapterId"), httpx.Query(r, "city"))
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, out)
}

// penyusunDaftar mengizinkan MC dan admin membuat atau membatalkan permintaan
// konfirmasi. Lingkup chapter MC tetap dijaga repository.
func penyusunDaftar(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user, ok := auth.UserFrom(r.Context())
		if !ok {
			httpx.Fail(w, httpx.Unauthorized("token tidak disertakan"))
			return
		}
		if user.Role != domain.RoleMC && user.Role != domain.RoleAdmin {
			httpx.Fail(w, httpx.Forbidden("hanya MC yang menyusun daftar konfirmasi renewal"))
			return
		}
		next(w, r)
	}
}

func (h *Handler) batalkan(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Batalkan(r.Context(), r.PathValue("id")); err != nil {
		httpx.Fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	f := domain.RenewalFilter{
		ChapterID: httpx.Query(r, "chapterId"),
		Answer:    httpx.Query(r, "answer"),
		Period:    httpx.Query(r, "period"),
		Stage:     httpx.Query(r, "stage"),
		Limit:     httpx.QueryInt(r, "limit", 50, 1, 200),
		Offset:    httpx.QueryInt(r, "offset", 0, 0, 1_000_000),
	}
	items, total, err := h.svc.List(r.Context(), f)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, httpx.List(items, total, f.Limit, f.Offset))
}

func (h *Handler) minta(w http.ResponseWriter, r *http.Request) {
	var in domain.CreateRenewalRequestInput
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Fail(w, err)
		return
	}
	out, err := h.svc.Minta(r.Context(), in)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusCreated, out)
}

func (h *Handler) buatInvoice(w http.ResponseWriter, r *http.Request) {
	out, err := h.svc.BuatInvoice(r.Context(), r.PathValue("id"))
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, out)
}

func (h *Handler) jawab(w http.ResponseWriter, r *http.Request) {
	var in domain.AnswerRenewalInput
	if err := httpx.Decode(r, &in); err != nil {
		httpx.Fail(w, err)
		return
	}
	out, err := h.svc.Jawab(r.Context(), r.PathValue("id"), in)
	if err != nil {
		httpx.Fail(w, err)
		return
	}
	httpx.JSON(w, http.StatusOK, out)
}
