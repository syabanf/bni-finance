package paperid

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/blackbox"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

// dueDaysSettingKey mirrors the frontend: the due date is issue date + N days.
const dueDaysSettingKey = "invoice_due_days_after"
const defaultDueDays = 3

type Store interface {
	GetSendable(ctx context.Context, invoiceID string) (*Sendable, error)
	MarkSent(ctx context.Context, invoiceID string, res CreateResult, dueDate, sentAt time.Time, actor, kanal string) (*domain.Invoice, error)
	MarkReminded(ctx context.Context, invoiceID string, res CreateResult, at time.Time, actor, kanal string) (*domain.Invoice, error)
	ReserveReminder(ctx context.Context, invoiceID string) (int, error)
	SettleByRef(ctx context.Context, paperInvoiceID, number, method, status string, amount int64, paidAt time.Time) (bool, error)
	GetSetting(ctx context.Context, key string) (string, error)
	PaperInvoiceID(ctx context.Context, invoiceID string) (string, error)
	SimpanAtasNama(ctx context.Context, invoiceID, atasNama string) error
	TandaiVoid(ctx context.Context, invoiceID, actor, catatan string) (*domain.Invoice, error)
	SimpanTagihanDenda(ctx context.Context, invoiceID, dokumenLama string, res CreateResult, rincian []domain.BarisBiaya, at time.Time, actor, catatan string) (*domain.Invoice, error)
	CatatRiwayat(ctx context.Context, invoiceID, actor, catatan string) error
	MulaiKirim(ctx context.Context, invoiceID string) (belumPasti bool, err error)
	KirimDitolak(ctx context.Context, invoiceID string) error
	GantiNomor(ctx context.Context, invoiceID, nomorLama string) (string, error)
}

var _ Store = (*Repository)(nil)

// Gateway is the Paper.id API, kept an interface so the service can be tested
// without a live upstream.
type Gateway interface {
	CreateInvoice(ctx context.Context, in CreateInput) (*CreateResult, error)
	DeleteInvoice(ctx context.Context, paperInvoiceID string) error
}

var _ Gateway = (*Client)(nil)

type Service struct {
	repo    Store
	gateway Gateway
	baseURL string
	// companyID adalah kredensial webhook: isi header Paper-Company-Id yang
	// dikirim dashboard Paper.id bila opsi "Kirim paper company id" dicentang.
	// Kosong = setiap callback ditolak. Lihat periksaKredensial.
	companyID string
	// callbackTerbuka mematikan pemeriksaan kredensial pada webhook.
	// Lihat IzinkanCallbackTanpaToken.
	callbackTerbuka bool
	now             func() time.Time
	rec             *blackbox.Recorder
}

// NewService wires the integration. An empty clientID/secret leaves Paper.id
// unavailable rather than half-working: Send returns a clear 503.
//
// rec may be nil; recording is then disabled.
func NewService(repo Store, baseURL, clientID, clientSecret, companyID string, rec *blackbox.Recorder) *Service {
	var gw Gateway
	if clientID != "" && clientSecret != "" {
		gw = NewClient(baseURL, clientID, clientSecret).WithRecorder(rec)
	}
	if baseURL == "" {
		baseURL = DefaultBaseURL
	}
	return &Service{
		repo: repo, gateway: gw, baseURL: baseURL,
		companyID: companyID, now: time.Now, rec: rec,
	}
}

// IzinkanCallbackTanpaToken mematikan pemeriksaan kredensial pada webhook.
//
// Ada untuk satu keperluan: mendaftarkan dan menguji callback di dashboard
// Paper.id sebelum PAPER_ID_COMPANY_ID terisi. Selama menyala, SIAPA PUN
// yang tahu alamatnya bisa mengirim callback pembayaran dan menandai invoice
// lunas tanpa uang pernah masuk, karena endpoint ini memang duduk di luar
// middleware autentikasi.
//
// Dibuat sebagai sakelar terpisah, bukan dengan mengosongkan
// PAPER_ID_COMPANY_ID. Nilai kosong sudah punya arti sendiri di sini, yaitu
// "belum dikonfigurasi, tolak semuanya", dan arti itu yang menjaga instalasi
// baru. Memakai ulang nilai yang sama untuk dua maksud berlawanan membuat
// keadaan paling berbahaya tidak bisa dibedakan dari keadaan paling aman.
func (s *Service) IzinkanCallbackTanpaToken(izin bool) *Service {
	s.callbackTerbuka = izin
	return s
}

// recordInboundAt mencatat callback dengan alamat sebenarnya, sehingga halaman
// blackbox langsung memberi tahu jenis callback mana yang datang. Body disimpan
// apa adanya, bukan hasil parse: yang perlu dilihat saat mendiagnosis adalah
// yang Paper.id kirim, bukan yang kita pahami darinya.
func (s *Service) recordInboundAt(path string, raw []byte, status int, success bool, err error) {
	if s.rec == nil {
		return
	}
	notes := formatNotes(inspectPayload(raw))
	var resp []byte
	if notes != "" {
		resp, _ = json.Marshal(struct {
			Catatan string `json:"catatanFormat"`
		}{notes})
	}
	s.rec.Record(blackbox.Call{
		Integration: "paper_id", Direction: blackbox.Inbound,
		Method: http.MethodPost, URL: path,
		Request: raw, Response: resp, Status: status, Success: success, Err: err,
	})
}

// Keys controlling how a sent invoice reaches the member.
//
// Absent means ON. Delivering the invoice is the point of issuing one — an
// invoice the member never receives is not a milder outcome, it is a silent
// failure that still reports success. Only an explicit "false" turns a channel
// off, so switching one off is a decision someone made, never something that
// happened because a settings row was missing.
const (
	sendEmailSettingKey    = "paperid_send_email"
	sendWhatsAppSettingKey = "paperid_send_whatsapp"
)

// SendOptions controls which Paper.id delivery channels fire.
//
// Both are *bool, and nil means "use the operational setting". That default
// matters: issuing invoices happens in bulk, and if each caller had to pass the
// flags, one path that forgot would silently stop delivering to members while
// still reporting success. The policy lives in app_settings so it is decided
// once, not re-decided at every call site.
type SendOptions struct {
	Email    *bool `json:"sendEmail"`
	WhatsApp *bool `json:"sendWhatsApp"`
	// BilledTo memilih nama di invoice: "personal" (bawaan) memakai nama
	// member, "company" memakai nama perusahaannya.
	BilledTo string `json:"billedTo"`
}

const (
	AtasNamaPribadi    = "personal"
	AtasNamaPerusahaan = "company"
)

// Kunci app_settings untuk alur renewal dan invoice (masukan klien
// 30 November 2026). Nilai yang kosong atau tidak dikenal memakai bawaannya.
const (
	// SetelanAtasNama: "personal" (bawaan) atau "company".
	SetelanAtasNama = "invoice_atas_nama_bawaan"
	// SetelanVoidPaperID: "true" (bawaan) menghapus dokumen Paper.id saat void.
	SetelanVoidPaperID = "void_hapus_paperid"
)

// Setelan membaca satu app_settings. Gagal membaca berarti kosong, sehingga
// pemanggil memakai nilai bawaannya.
func (s *Service) Setelan(ctx context.Context, kunci string) string {
	v, err := s.repo.GetSetting(ctx, kunci)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(v)
}

// AtasNamaBawaan adalah pilihan atas nama bila pengirim tidak memilih.
func (s *Service) AtasNamaBawaan(ctx context.Context) string {
	if s.Setelan(ctx, SetelanAtasNama) == AtasNamaPerusahaan {
		return AtasNamaPerusahaan
	}
	return AtasNamaPribadi
}

// namaTagihan mengembalikan nama pelanggan di Paper.id untuk pilihan atas nama.
func namaTagihan(inv *Sendable, atasNama string) (string, error) {
	switch atasNama {
	case "", AtasNamaPribadi:
		return inv.Name, nil
	case AtasNamaPerusahaan:
		if strings.TrimSpace(inv.Company) == "" {
			return "", httpx.BadRequest("member belum punya nama perusahaan; isi di data member atau kirim atas nama pribadi")
		}
		return strings.TrimSpace(inv.Company), nil
	}
	return "", httpx.BadRequest("billedTo harus 'personal' atau 'company'")
}

// resolve fills the unset channels from app_settings.
func (s *Service) resolve(ctx context.Context, opts SendOptions) (email, whatsapp bool) {
	// Only a literal "false" disables a channel. A missing row, an empty value,
	// or a failed read all mean "nobody turned this off", and the invoice still
	// has to reach the member.
	enabled := func(key string) bool {
		v, err := s.repo.GetSetting(ctx, key)
		if err != nil {
			return true
		}
		return strings.TrimSpace(v) != "false"
	}
	if opts.Email != nil {
		email = *opts.Email
	} else {
		email = enabled(sendEmailSettingKey)
	}
	if opts.WhatsApp != nil {
		whatsapp = *opts.WhatsApp
	} else {
		whatsapp = enabled(sendWhatsAppSettingKey)
	}
	return email, whatsapp
}

// recordSend mencatat HASIL OPERASI pengiriman — bukan panggilan HTTP-nya.
//
// Keduanya perlu, dan bedanya penting. client.go merekam percakapan dengan
// Paper.id; entri ini merekam apa yang terjadi pada permintaan bisnisnya. Tanpa
// entri ini, setiap kegagalan yang terjadi SEBELUM panggilan keluar tidak
// meninggalkan jejak apa pun di blackbox:
//
//   - gateway belum dikonfigurasi          -> 503, tidak pernah menyentuh HTTP
//   - invoice tidak ditemukan / galat DB   -> tidak pernah menyentuh HTTP
//   - invoice bukan draft                  -> 409, tidak pernah menyentuh HTTP
//
// Dari dashboard, ketiganya tampak sebagai "kirim gagal" tetapi halaman
// blackbox kosong — persis keluhan yang membuat perbaikan ini ada. Blackbox
// dipakai untuk menjawab "tadi kenapa gagal", jadi diam bukan jawaban.
func (s *Service) recordSend(invoiceID string, opts SendOptions, started time.Time,
	out *domain.Invoice, err error) {
	if s.rec == nil {
		return
	}
	req, _ := json.Marshal(struct {
		InvoiceID string `json:"invoiceId"`
		Email     *bool  `json:"sendEmail"`
		WhatsApp  *bool  `json:"sendWhatsApp"`
	}{invoiceID, opts.Email, opts.WhatsApp})

	// Entri tanpa response setengah berguna: halaman blackbox menampilkan
	// permintaannya lalu berhenti, dan pertanyaan "hasilnya apa" tetap tak
	// terjawab — padahal itu justru alasan orang membukanya.
	//
	// Pada kegagalan, isinya pesan yang benar-benar diterima pemanggil. Pada
	// keberhasilan, ringkasan hasil yang bisa ditindaklanjuti: nomor, status,
	// dan tautan Paper.id — bukan seluruh invoice, karena entri ini tentang
	// operasinya, bukan salinan basis data.
	var resp []byte
	switch {
	case err != nil:
		resp, _ = json.Marshal(struct {
			Error string `json:"error"`
		}{err.Error()})
	case out != nil:
		resp, _ = json.Marshal(struct {
			ID         string               `json:"id"`
			Number     string               `json:"number"`
			Status     domain.InvoiceStatus `json:"status"`
			PaperID    *string              `json:"paperIdInvoiceId,omitempty"`
			PaymentURL *string              `json:"paperIdPaymentUrl,omitempty"`
		}{out.ID, out.Number, out.Status, out.PaperIDInvoiceID, out.PaperIDPaymentURL})
	}

	s.rec.Record(blackbox.Call{
		Integration: "paper_id", Direction: blackbox.Outbound,
		Method: http.MethodPost, URL: "/api/v1/invoices/" + invoiceID + "/send",
		Request: req, Response: resp, Status: httpx.StatusOf(err), Success: err == nil,
		Duration: time.Since(started), Err: err,
	})
}

// Send pushes a draft invoice to Paper.id and records the result.
//
// Nilai balik diberi nama supaya defer di bawah melihat error dari JALUR MANA
// PUN — termasuk return awal yang tidak pernah mencapai gateway. Menaruh
// pemanggilan Record di setiap titik return akan bekerja hari ini dan bocor
// lagi pada return berikutnya yang ditambahkan orang.
func (s *Service) Send(ctx context.Context, invoiceID string, opts SendOptions) (out *domain.Invoice, err error) {
	started := s.now()
	defer func() { s.recordSend(invoiceID, opts, started, out, err) }()

	if s.gateway == nil {
		return nil, httpx.NewError(http.StatusServiceUnavailable,
			"Paper.id belum dikonfigurasi — isi PAPER_ID_CLIENT_ID & PAPER_ID_CLIENT_SECRET", nil)
	}

	inv, err := s.repo.GetSendable(ctx, invoiceID)
	if err != nil {
		return nil, err
	}
	if inv.Status != domain.StatusDraft {
		return nil, httpx.Conflict("hanya invoice draft yang bisa dikirim ke Paper.id")
	}
	// Paper.id requires a phone on the customer; fail early with a clear reason
	// rather than letting the upstream reject it opaquely.
	if strings.TrimSpace(inv.Phone) == "" {
		return nil, httpx.BadRequest("member belum punya nomor telepon — Paper.id mewajibkannya")
	}

	atasNama := opts.BilledTo
	if atasNama == "" {
		atasNama = s.AtasNamaBawaan(ctx)
	}
	nama, err := namaTagihan(inv, atasNama)
	if err != nil {
		return nil, err
	}
	if err := s.repo.SimpanAtasNama(ctx, invoiceID, atasNama); err != nil {
		return nil, err
	}
	inv.Name = nama

	now := s.now()
	dueDate := now.AddDate(0, 0, s.dueDays(ctx))

	sendEmail, sendWhatsApp := s.resolve(ctx, opts)
	// Asking Paper.id to email a customer with no address is a guaranteed
	// upstream failure, and it would abort a send that is otherwise fine —
	// WhatsApp still reaches them. Drop the channel we cannot use instead.
	if strings.TrimSpace(inv.Email) == "" {
		sendEmail = false
	}

	namaProduk, descProduk := s.produk(ctx, inv.Type)
	catatan, syarat := s.catatan(ctx, inv.PeriodStart)
	res, err := s.terbitkanDraft(ctx, invoiceID, CreateInput{
		Number:        inv.Number,
		InvoiceDate:   now,
		DueDate:       dueDate,
		Amount:        inv.Amount,
		ItemName:      namaProduk,
		ItemDesc:      descProduk,
		Items:         barisItem(inv, descProduk),
		CustomerID:    customerRef(inv),
		CustomerName:  inv.Name,
		CustomerEmail: inv.Email,
		CustomerPhone: normalizePhone(inv.Phone),
		SendEmail:     sendEmail,
		SendWhatsApp:  sendWhatsApp,
		Notes:         catatan,
		Terms:         syarat,
	})
	if err != nil {
		return nil, err
	}
	// Gateway adalah interface, dan (nil, nil) dari implementasi mana pun akan
	// membuat baris di bawah men-dereference nil — panic yang mematikan SELURUH
	// proses, bukan hanya permintaan ini.
	//
	// Klien Paper.id yang sekarang tidak pernah melakukannya: ia selalu
	// mengembalikan galat atau hasil yang terisi. Pemeriksaan ini untuk
	// implementasi lain — dan ketahuan justru saat pengiriman massal menemukan
	// jalur itu lewat sebuah stub.
	if res == nil {
		return nil, gatewayError(fmt.Errorf("Paper.id tidak mengembalikan hasil"))
	}

	return s.repo.MarkSent(ctx, invoiceID, *res, dueDate, now, "Admin",
		kanalKirim(sendEmail, sendWhatsApp, inv.Email, inv.Phone))
}

func (s *Service) dueDays(ctx context.Context) int {
	v, err := s.repo.GetSetting(ctx, dueDaysSettingKey)
	if err != nil || v == "" {
		return defaultDueDays
	}
	var n int
	if _, err := fmt.Sscanf(v, "%d", &n); err != nil || n <= 0 {
		return defaultDueDays
	}
	return n
}

// --- webhook ----------------------------------------------------------------

// WebhookInput matches the documented Paper.id payment callback.
// WebhookInput pindah ke webhookpayload.go — bentuk sebenarnya jauh lebih
// rumit daripada tebakan awal, dan tempatnya sendiri membuatnya bisa dibaca.

// HandleWebhook memverifikasi asal callback lalu melunasi invoice.
//
// Dokumentasi Paper.id tidak mendefinisikan tanda tangan. Yang dibawa callback
// hanyalah header Paper-Company-Id dari dashboard, dan itulah yang dibandingkan
// di sini. Company id yang belum dikonfigurasi menolak setiap callback, bukan
// menerima semuanya.
func (s *Service) HandleWebhook(ctx context.Context, path, kredensial string, raw []byte) (settled bool, err error) {
	if err := s.periksaKredensial(path, kredensial, raw); err != nil {
		return false, err
	}

	var in WebhookInput
	if err := json.Unmarshal(raw, &in); err != nil {
		e := httpx.BadRequest("payload callback bukan JSON yang sah")
		s.recordInboundAt(path, raw, http.StatusBadRequest, false, e)
		return false, e
	}

	// Uang KELUAR tidak pernah melunasi apa pun, di URL mana pun ia mendarat.
	//
	// Disbursement dan pembayaran ke supplier punya endpoint acknowledge
	// sendiri, tapi dashboard Paper.id membiarkan satu URL didaftarkan untuk
	// beberapa jenis, dan di produksi keluarga ini memang sampai ke endpoint
	// pembayaran masuk. Status "SUCCESS" pada pembayaran ke vendor yang
	// kebetulan menyebut nomor invoice kita tidak boleh menandai tagihan
	// member lunas. Dikenali dari bentuknya, bukan dari alamatnya.
	if Pencairan(raw) {
		s.recordInboundAt(path, raw, http.StatusOK, true, nil)
		return false, nil
	}

	// Only a completed payment settles; other events are acknowledged (200) but
	// change nothing.
	//
	// FULLY_RECONCILED ikut melunasi: itu status Reconciliation Callback saat
	// pembayaran sudah dicocokkan penuh dengan invoicenya. PARTIALLY_RECONCILED
	// sengaja TIDAK — tagihannya belum lunas, dan menandainya lunas akan
	// menghentikan penagihan atas sisa yang masih terutang.
	status := in.settlementStatus()
	if status != "PAID" && status != "SETTLED" && status != "SUCCESS" &&
		status != "SUCCEEDED" && status != "FULLY_RECONCILED" {
		// Acknowledged but not acted on — still worth recording.
		s.recordInboundAt(path, raw, http.StatusOK, true, nil)
		return false, nil
	}

	uuid, number := in.invoiceRef()
	if uuid == "" && number == "" {
		// Bentuk yang sah tapi belum menunjuk invoice — Static VA yang baru
		// memberi tahu uang masuk ke virtual account partner. Direkam dan
		// diakui 200; pelunasannya menyusul lewat callback rekonsiliasi.
		if in.punyaSasaranLain() {
			s.recordInboundAt(path, raw, http.StatusOK, true, nil)
			return false, nil
		}
		// Tanpa identitas apa pun: diakui 200, direkam, tidak melunasi apa-apa.
		//
		// Sebelumnya dijawab 400. Setiap bentuk callback yang didokumentasikan
		// Paper.id (Payment In/Out, Invoice, Reconciliation) membawa identitas
		// invoice, jadi payload tanpa satu pun identitas bukan pembayaran yang
		// bisa dicocokkan, dan mengulanginya tidak akan pernah berhasil. 400
		// hanya membuat Paper.id mengirim ulang tanpa henti dan menandai URL
		// callback kita gagal saat diuji dari dashboard mereka. Terjadi
		// sungguhan di produksi: satu callback tanpa payment_info maupun
		// identitas tercatat sebagai galat, padahal tidak ada yang bisa
		// dilakukan atasnya selain menyimpannya untuk dibaca.
		//
		// Yang tidak hilang: catatan formatnya tetap tersimpan di blackbox,
		// jadi bentuk payload yang belum kita kenal tetap terlihat di sana.
		s.recordInboundAt(path, raw, http.StatusOK, true, nil)
		return false, nil
	}

	pay := summarizePayment(in.paymentInfo())
	amount := int64(pay.Detail.PaidAmount)
	if amount <= 0 {
		amount = int64(pay.Detail.Amount)
	}
	// Reconciliation membawa nilainya di reconciled_amount, dan Invoice
	// Callback di data.invoice.total_amount — keduanya di luar payment_info.
	if amount <= 0 {
		amount = int64(in.ReconciledAmount)
	}
	if amount <= 0 {
		amount = int64(in.invoice().totalAmount())
	}
	if amount <= 0 {
		e := httpx.BadRequest("amount pada callback tidak valid")
		s.recordInboundAt(path, raw, http.StatusBadRequest, false, e)
		return false, e
	}

	method := strings.TrimSpace(pay.Method)
	if pay.Channel != "" {
		method = strings.TrimSpace(method + ":" + pay.Channel)
	}
	if method == "" {
		method = "paper_id"
	}

	settled, err = s.repo.SettleByRef(ctx, uuid, number, method, status, amount, s.paidAt(in))
	if err != nil {
		// httpx.StatusOf, bukan 500 mati: invoice yang tidak ditemukan diterima
		// klien sebagai 404, dan rekaman yang menyebut 500 membuat orang
		// mencari kerusakan server yang tidak pernah ada.
		s.recordInboundAt(path, raw, httpx.StatusOf(err), false, err)
		return false, err
	}
	s.recordInboundAt(path, raw, http.StatusOK, true, nil)
	return settled, nil
}

// paidAt prefers payment_info.paid_at, then payment_date, then now.
func (s *Service) paidAt(in WebhookInput) time.Time {
	pay := summarizePayment(in.paymentInfo())
	for _, raw := range []string{
		pay.Detail.PaidAt, pay.Detail.CreatedAt, in.PaymentDate, in.Data.PaymentDate,
		in.ReconciliationDate, in.invoice().UpdatedAt,
	} {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05", "2006-01-02"} {
			if t, err := time.Parse(layout, raw); err == nil {
				return t
			}
		}
	}
	return s.now()
}

// Nama dan deskripsi produk yang dikirim ke Paper.id.
//
// BISA DIATUR, dengan nilai di bawah sebagai cadangan. Teks inilah yang dibaca
// member di invoice yang mereka terima — bukan istilah internal kita — dan
// mengubahnya seharusnya tidak menuntut deploy.
//
// Cadangannya bukan string kosong: pengaturan yang belum diisi atau gagal
// terbaca menghasilkan invoice tanpa nama produk, dan Paper.id menerimanya apa
// adanya. Baris kosong di invoice orang lebih buruk daripada teks bawaan yang
// masih masuk akal.
const (
	produkPendaftaranBawaan    = "Biaya Pendaftaran Member Business Network International"
	deskripsiPendaftaranBawaan = "Pendaftaran anggota baru (berlaku 1 tahun)"
	produkRenewalBawaan        = "Perpanjangan Keanggotaan Business Network International"
	deskripsiRenewalBawaan     = "Perpanjangan keanggotaan tahunan"
)

func itemName(t domain.InvoiceType) string {
	if t == domain.TypeRegistration {
		return produkPendaftaranBawaan
	}
	return produkRenewalBawaan
}

func itemDesc(t domain.InvoiceType) string {
	if t == domain.TypeRegistration {
		return deskripsiPendaftaranBawaan
	}
	return deskripsiRenewalBawaan
}

// produk membaca nama dan deskripsi dari app_settings, jatuh ke bawaan bila
// kosong. Galat pembacaan sengaja diabaikan: mengirim invoice dengan teks
// bawaan jauh lebih baik daripada menggagalkan pengirimannya karena satu baris
// pengaturan tidak terbaca.
func (s *Service) produk(ctx context.Context, t domain.InvoiceType) (nama, desc string) {
	kunciNama, kunciDesc := "paper_produk_renewal", "paper_deskripsi_renewal"
	if t == domain.TypeRegistration {
		kunciNama, kunciDesc = "paper_produk_pendaftaran", "paper_deskripsi_pendaftaran"
	}
	nama, desc = itemName(t), itemDesc(t)
	if v, err := s.repo.GetSetting(ctx, kunciNama); err == nil && strings.TrimSpace(v) != "" {
		nama = strings.TrimSpace(v)
	}
	if v, err := s.repo.GetSetting(ctx, kunciDesc); err == nil && strings.TrimSpace(v) != "" {
		desc = strings.TrimSpace(v)
	}
	return nama, desc
}

// barisItem mengubah rincian yang tersimpan di invoice menjadi baris Paper.id,
// satu per komponen. Tiap baris memakai deskripsi produk tipe invoicenya,
// karena Paper.id mewajibkan deskripsi dan nama barisnya sudah menyebut
// komponennya.
//
// Mengembalikan nil, yang berarti satu baris berisi total, bila invoice tidak
// punya rincian atau rinciannya tidak berjumlah sama dengan nominalnya.
// Pemeriksaan kedua seharusnya tidak pernah kena: rincian ditulis bersama
// nominalnya. Tetapi baris yang tidak berjumlah sama akan membuat Paper.id
// menagih angka yang berbeda dari yang tercatat di sini, dan itu lebih mahal
// daripada satu perbandingan.
func barisItem(inv *Sendable, deskripsi string) []ItemInput {
	if len(inv.Rincian) == 0 || domain.JumlahBaris(inv.Rincian) != inv.Amount {
		return nil
	}
	items := make([]ItemInput, len(inv.Rincian))
	for i, b := range inv.Rincian {
		items[i] = ItemInput{Name: b.Nama, Desc: deskripsi, Price: b.Jumlah}
	}
	return items
}

// Teks bawaan catatan serta syarat dan ketentuan, disalin dari invoice yang
// klien terbitkan sendiri di dashboard Paper.id (masukan 11 Desember 2026).
// Harus sama dengan TEKS_BAWAAN di src/features/invoices/lib/teksInvoice.ts.
const (
	catatanBawaan = "Bank Account :\n" +
		"Account name : PT Inapola Tata Niaga Nusantara\n" +
		"SWIFT code : CENAIDJA\n" +
		"Bank name : BCA (Bank Central Asia)\n" +
		"Account Number : 2880577886"
	syaratBawaan = "Membership Due Date : {jatuh_tempo}.\n" +
		"Denda akan dikenakan sebesar Rp 100,000/ hari bilamana pembayaran diterima setelah tanggal due date membership, maksimal 14 hari.\n" +
		"Jika pembayaran diterima lebih dari 14 hari, maka akan dikenakan registration fee dan member tidak bisa mengakses BNIC s.d member melakukan pembayaran."
	// tandaSembunyi di pengaturan menghilangkan bagiannya dari invoice.
	tandaSembunyi = "-"
)

// catatan menyusun dua teks yang dicetak Paper.id di invoice: catatan
// (detail rekening untuk member yang ingin transfer) serta syarat dan
// ketentuan.
//
// Pengaturan kosong memakai teks bawaan, dan "-" menyembunyikan bagiannya.
// {jatuh_tempo} diganti dengan jatuh tempo membership invoice ini, karena
// tanggal itu berbeda untuk setiap member. Syarat ditulis satu butir per baris
// dan dikirim sebagai daftar HTML: Paper.id mencetaknya sebagai butir
// bertitik, sama dengan invoice yang dibuat dari dashboard mereka.
//
// Galat pembacaan diabaikan dengan alasan yang sama seperti produk().
func (s *Service) catatan(ctx context.Context, jatuhTempo time.Time) (notes, terms string) {
	baca := func(kunci, bawaan string) string {
		v, err := s.repo.GetSetting(ctx, kunci)
		v = strings.TrimSpace(v)
		switch {
		case err != nil || v == "":
			v = bawaan
		case v == tandaSembunyi:
			return ""
		}
		return strings.ReplaceAll(v, "{jatuh_tempo}", tanggalPanjang(jatuhTempo))
	}
	return baca("paper_catatan", catatanBawaan), daftarHTML(baca("paper_syarat", syaratBawaan))
}

var namaBulan = [...]string{"Januari", "Februari", "Maret", "April", "Mei", "Juni",
	"Juli", "Agustus", "September", "Oktober", "November", "Desember"}

// tanggalPanjang menulis tanggal seperti di invoice klien: "1 Januari 2027".
func tanggalPanjang(t time.Time) string {
	if t.IsZero() {
		return "-"
	}
	return fmt.Sprintf("%d %s %d", t.Day(), namaBulan[t.Month()-1], t.Year())
}

// daftarHTML mengubah teks satu butir per baris menjadi <ul>. Isinya di-escape:
// teks pengaturan adalah teks biasa, bukan markup.
func daftarHTML(teks string) string {
	var butir []string
	for _, baris := range strings.Split(teks, "\n") {
		baris = strings.TrimSpace(baris)
		for _, tanda := range []string{"•", "- ", "* "} {
			baris = strings.TrimSpace(strings.TrimPrefix(baris, tanda))
		}
		if baris != "" {
			butir = append(butir, "<li>"+html.EscapeString(baris)+"</li>")
		}
	}
	if len(butir) == 0 {
		return ""
	}
	return "<ul>" + strings.Join(butir, "") + "</ul>"
}

// maksGantiNomor membatasi berapa kali satu pengiriman boleh berganti nomor.
const maksGantiNomor = 5

// terbitkanDraft menerbitkan draft di Paper.id. Bila nomornya sudah dipakai,
// invoice mendapat nomor berikutnya lalu dicoba lagi.
//
// Hanya penolakan nomor yang diulang. Timeout dan 5xx tidak: Paper.id mungkin
// sudah menerbitkan invoicenya, dan nomor baru berarti member ditagih dua kali.
// Karena alasan yang sama, nomor tidak diganti bila percobaan sebelumnya
// berakhir tanpa kepastian.
func (s *Service) terbitkanDraft(ctx context.Context, invoiceID string, in CreateInput) (*CreateResult, error) {
	belumPasti, err := s.repo.MulaiKirim(ctx, invoiceID)
	if err != nil {
		return nil, err
	}
	for ganti := 0; ; ganti++ {
		res, err := s.gateway.CreateInvoice(ctx, in)
		if err == nil {
			return res, nil
		}
		var ae *apiError
		if belumPasti || !errors.As(err, &ae) || (ae.Status >= 500 && !isDuplicateNumber(ae)) {
			return nil, gatewayError(err)
		}
		if !isDuplicateNumber(ae) || ganti == maksGantiNomor {
			if e := s.repo.KirimDitolak(context.WithoutCancel(ctx), invoiceID); e != nil {
				slog.Warn("tanda kirim Paper.id gagal dilepas", "invoice", invoiceID, "err", e)
			}
			return nil, gatewayError(err)
		}
		if in.Number, err = s.repo.GantiNomor(ctx, invoiceID, in.Number); err != nil {
			return nil, err
		}
	}
}

// gatewayError maps an upstream failure to a status code, keeping Paper.id's
// own message so a rejection isn't mistaken for a bug on our side.
//
// A duplicate invoice number is called out specifically: it means the invoice
// already exists on Paper.id — usually because a previous attempt succeeded
// upstream but timed out before we could persist it — so it's a 409 the operator
// can act on, not a generic gateway failure.
func gatewayError(err error) error {
	var ae *apiError
	if errors.As(err, &ae) {
		if isDuplicateNumber(ae) {
			return httpx.Conflict(
				"invoice ini sudah pernah dibuat di Paper.id (nomor sudah dipakai) — " +
					"periksa dashboard Paper.id sebelum mengirim ulang")
		}
		if isPartnerMismatch(ae) {
			// Should be unreachable now that customerRef changes with the
			// details, but the message is worth keeping: on its own the
			// upstream text gives no hint that contact data is the cause.
			return httpx.Conflict(
				"Paper.id sudah menyimpan member ini dengan nama/email/telepon yang berbeda — " +
					"samakan datanya, atau hubungi Paper.id untuk memperbarui kontaknya")
		}
		return httpx.NewError(http.StatusBadGateway, "Paper.id menolak: "+ae.Message, err)
	}
	return httpx.NewError(http.StatusBadGateway, "tidak bisa menghubungi Paper.id", err)
}

// isPartnerMismatch spots Paper.id refusing a customer.id whose stored details
// differ from the ones we just sent.
func isPartnerMismatch(ae *apiError) bool {
	return strings.Contains(strings.ToLower(ae.Message), "partner doesn't match")
}

func isDuplicateNumber(ae *apiError) bool {
	m := strings.ToLower(ae.Message)
	return strings.Contains(m, "number sudah dipakai") ||
		strings.Contains(m, "number already") ||
		strings.Contains(m, "already used") ||
		strings.Contains(m, "duplicate")
}

// customerRef builds the `customer.id` Paper.id stores the member under.
//
// Paper.id binds that id to the customer's details the first time it sees it.
// Sending the SAME id later with a different name, email, or phone is rejected
// with "Failed partner doesn't match" — a 400 that says nothing about contact
// details being the cause.
//
// The member id alone therefore cannot be the reference: BNI VM sync updates
// names and phone numbers routinely, and the first such update would break
// every future invoice for that member, permanently and opaquely. Proven
// against staging: the same member id succeeds with its original phone and
// fails with a new one.
//
// So the reference is the member id plus a short digest of the details Paper.id
// binds. Unchanged details reuse the existing customer, exactly as before; the
// moment they change, the id changes too and Paper.id registers a new customer
// instead of refusing the invoice. A member who changes phone ends up with a
// second contact upstream — cheaper than an invoice that can never be sent.
func customerRef(inv *Sendable) string {
	sum := sha256.Sum256([]byte(strings.ToLower(strings.TrimSpace(inv.Name)) + "\x00" +
		strings.ToLower(strings.TrimSpace(inv.Email)) + "\x00" +
		strings.TrimSpace(inv.Phone)))
	return inv.MemberID + "-" + hex.EncodeToString(sum[:4])
}

// --- pengingat ----------------------------------------------------------------

// Remind mengirim ULANG invoice yang sudah diterbitkan sebagai pengingat.
//
// Paper.id tidak punya endpoint pengingat. Diperiksa langsung terhadap API
// staging, dengan probe yang dikalibrasi lebih dulu (store-invoice menjawab 400
// karena validasi, path ngawur menjawab 404): kedelapan kandidat nama endpoint
// pengingat menjawab 404. Jadi satu-satunya cara membuat Paper.id mengantar
// pesan lagi adalah menerbitkan dokumen lain.
//
// Nomornya harus berbeda. Paper.id membakar nomor secara permanen; mengirim
// ulang dengan nomor yang sama ditolak "nomor sudah dipakai". Pengingat karena
// itu memakai nomor turunan — INV-2026-001-R1, -R2 — sementara nomor kanonik di
// sistem kita tidak berubah, sehingga rekonsiliasi tetap menunjuk satu tagihan.
//
// KONSEKUENSI YANG HARUS DISADARI: setiap pengingat membuat DOKUMEN BARU di
// Paper.id untuk tagihan yang sama. Member akan melihat beberapa invoice dengan
// nominal identik di riwayat Paper.id mereka. Itu harga dari "pengingat lewat
// Paper.id" selama endpoint pengingatnya belum ada, dan bukan sesuatu yang bisa
// disembunyikan di sisi kita.
func (s *Service) Remind(ctx context.Context, invoiceID string, opts SendOptions) (_ *domain.Invoice, err error) {
	started := s.now()
	defer func() { s.recordRemind("remind", invoiceID, opts, started, err) }()

	inv, err := s.muatTertagih(ctx, invoiceID)
	if err != nil {
		return nil, err
	}
	res, kanal, err := s.terbitkanUlang(ctx, inv, opts, "Pengingat pembayaran untuk invoice "+inv.Number)
	if err != nil {
		return nil, err
	}
	return s.repo.MarkReminded(ctx, invoiceID, *res, s.now(), "sistem", kanal)
}

// muatTertagih mengambil invoice yang sudah dikirim dan belum dibayar.
func (s *Service) muatTertagih(ctx context.Context, invoiceID string) (*Sendable, error) {
	if s.gateway == nil {
		return nil, httpx.NewError(http.StatusServiceUnavailable,
			"Paper.id belum dikonfigurasi — isi PAPER_ID_CLIENT_ID & PAPER_ID_CLIENT_SECRET", nil)
	}

	inv, err := s.repo.GetSendable(ctx, invoiceID)
	if err != nil {
		return nil, err
	}

	// Pengingat hanya masuk akal untuk tagihan yang sudah dikirim dan belum
	// dibayar. Draft belum pernah sampai ke member — itu Send, bukan pengingat.
	// Lunas dan batal adalah catatan tertutup; mengingatkannya berarti menagih
	// orang atas sesuatu yang tidak mereka hutangi.
	switch inv.Status {
	case domain.StatusSent, domain.StatusOverdue:
	case domain.StatusDraft:
		return nil, httpx.Conflict("invoice belum pernah dikirim — pakai Kirim, bukan Pengingat")
	default:
		return nil, httpx.Conflict(
			"invoice berstatus " + string(inv.Status) + " tidak bisa diingatkan")
	}
	return inv, nil
}

// terbitkanUlang menerbitkan dokumen Paper.id baru untuk invoice yang sudah
// dikirim, bernomor turunan, dan mengembalikan keterangan kanal kirimnya.
func (s *Service) terbitkanUlang(ctx context.Context, inv *Sendable, opts SendOptions, pembuka string) (_ *CreateResult, kanal string, err error) {
	if strings.TrimSpace(inv.Phone) == "" {
		return nil, "", httpx.BadRequest("member belum punya nomor telepon — Paper.id mewajibkannya")
	}
	// Pengingat memakai nama yang sama dengan invoicenya.
	if inv.Name, err = namaTagihan(inv, inv.BilledTo); err != nil {
		return nil, "", err
	}

	sendEmail, sendWhatsApp := s.resolve(ctx, opts)
	if strings.TrimSpace(inv.Email) == "" {
		sendEmail = false
	}

	// Nomor urut DIPESAN dan diikat sebelum Paper.id dihubungi. Lihat
	// ReserveReminder: menaikkannya sesudah membuat setiap kegagalan meracuni
	// sufiksnya secara permanen.
	seq, err := s.repo.ReserveReminder(ctx, inv.ID)
	if err != nil {
		return nil, "", err
	}

	// Jatuh tempo TIDAK dihitung ulang dari hari ini. Pengingat atas tagihan
	// yang sudah lewat jatuh tempo harus tetap menampilkan tanggal aslinya —
	// memundurkannya akan membuat tunggakan tampak belum jatuh tempo.
	namaProduk, descProduk := s.produk(ctx, inv.Type)
	// Pengingat membawa catatan dan syarat yang sama dengan invoicenya: member
	// yang membayar dari pesan pengingat butuh detail rekening yang sama.
	catatan, syarat := s.catatan(ctx, inv.PeriodStart)
	if catatan != "" {
		pembuka += "\n\n" + catatan
	}
	res, err := s.gateway.CreateInvoice(ctx, CreateInput{
		Number:        reminderNumber(inv.Number, seq),
		InvoiceDate:   s.now(),
		DueDate:       inv.DueDate,
		Amount:        inv.Amount,
		ItemName:      namaProduk,
		ItemDesc:      descProduk,
		Items:         barisItem(inv, descProduk),
		CustomerID:    customerRef(inv),
		CustomerName:  inv.Name,
		CustomerEmail: inv.Email,
		CustomerPhone: normalizePhone(inv.Phone),
		SendEmail:     sendEmail,
		SendWhatsApp:  sendWhatsApp,
		Notes:         pembuka,
		Terms:         syarat,
	})
	if err != nil {
		return nil, "", gatewayError(err)
	}
	return res, kanalKirim(sendEmail, sendWhatsApp, inv.Email, inv.Phone), nil
}

// kanalKirim menyusun keterangan ke mana Paper.id diminta mengirim invoice,
// untuk dicatat di riwayat.
//
// Paper.id tidak melaporkan apakah invoice sudah dibaca: callback-nya hanya
// soal pembayaran, dan respons pembuatan invoice tidak memuat status kirim per
// kanal. Yang bisa dipastikan dari sisi kita adalah kanal dan tujuan yang
// diminta. Mencatatnya membuat "member tidak menerima invoice" bisa ditelusuri:
// nomor yang salah, atau email yang kosong sehingga kanal itu dilewati.
func kanalKirim(sendEmail, sendWhatsApp bool, email, phone string) string {
	var kanal []string
	if sendWhatsApp {
		kanal = append(kanal, "WhatsApp "+normalizePhone(phone))
	}
	if sendEmail {
		kanal = append(kanal, "email "+strings.TrimSpace(email))
	}
	out := "tanpa notifikasi (email dan WhatsApp dimatikan di pengaturan)"
	if len(kanal) > 0 {
		out = "lewat " + strings.Join(kanal, " dan ")
	}
	if strings.TrimSpace(email) == "" {
		out += "; email dilewati karena member belum punya alamat email"
	}
	return out
}

// reminderNumber menurunkan nomor dokumen pengingat dari nomor kanonik.
func reminderNumber(base string, n int) string {
	return fmt.Sprintf("%s-R%d", base, n)
}

// nomorKanonik membalikkan reminderNumber: INV-2026-023-R1 kembali menjadi
// INV-2026-023. Nomor tanpa sufiks pengingat dikembalikan apa adanya.
//
// Dipakai saat callback datang. Pembayaran atas dokumen pengingat membawa
// nomor turunannya, sedangkan tabel invoices hanya menyimpan nomor kanonik.
// Tanpa pembalikan ini, pelunasan dari pengingat jatuh ke "invoice tidak
// ditemukan" dan member yang sudah membayar tetap tercatat menunggak.
// Terjadi sungguhan pada INV-2026-023-R1.
func nomorKanonik(number string) string {
	i := strings.LastIndex(number, "-R")
	if i < 0 || i+2 >= len(number) {
		return number
	}
	for _, c := range number[i+2:] {
		if c < '0' || c > '9' {
			return number
		}
	}
	return number[:i]
}

// recordRemind mencerminkan recordSend: setiap hasil, berhasil maupun gagal,
// meninggalkan satu entri di blackbox lengkap dengan request dan response.
func (s *Service) recordRemind(aksi, invoiceID string, opts SendOptions, started time.Time, err error) {
	if s.rec == nil {
		return
	}
	req, _ := json.Marshal(struct {
		InvoiceID string `json:"invoiceId"`
		Email     *bool  `json:"sendEmail"`
		WhatsApp  *bool  `json:"sendWhatsApp"`
	}{invoiceID, opts.Email, opts.WhatsApp})

	var resp []byte
	if err != nil {
		resp, _ = json.Marshal(struct {
			Error string `json:"error"`
		}{err.Error()})
	} else {
		resp, _ = json.Marshal(struct {
			Status string `json:"status"`
		}{"dikirim ulang ke Paper.id"})
	}

	s.rec.Record(blackbox.Call{
		Integration: "paper_id", Direction: blackbox.Outbound,
		Method: http.MethodPost, URL: "/api/v1/invoices/" + invoiceID + "/" + aksi,
		Request: req, Response: resp, Status: httpx.StatusOf(err), Success: err == nil,
		Duration: time.Since(started), Err: err,
	})
}

// AcknowledgeWebhook merekam callback yang tidak menyentuh penagihan lalu
// mengakuinya, tanpa mengubah apa pun.
//
// Tokennya tetap diperiksa: endpoint terbuka yang menerima apa saja adalah
// tempat menumpuknya sampah, dan rekaman yang tidak bisa dipercaya asalnya
// tidak berguna saat dipakai menelusuri masalah.
func (s *Service) AcknowledgeWebhook(_ context.Context, path, kredensial string, raw []byte) error {
	if err := s.periksaKredensial(path, kredensial, raw); err != nil {
		return err
	}
	s.recordAcknowledged(path, raw)
	return nil
}

// periksaKredensial memutuskan apakah sebuah callback boleh dipercaya asalnya.
//
// kredensial adalah isi header Paper-Company-Id yang dikirim dashboard Paper.id
// (centang "Kirim paper company id"). Ia sah bila cocok dengan
// PAPER_ID_COMPANY_ID, dibandingkan constant-time. Id itu tampil di dashboard
// dan ikut di setiap panggilan API, jadi bukan rahasia sekelas token, tapi
// tetap harus diketahui, bukan ditebak.
//
// Dua string kosong dianggap COCOK oleh subtle.ConstantTimeCompare, jadi
// konfigurasi kosong harus ditolak dulu sebelum dibandingkan. Tanpa itu,
// instalasi yang belum mengisi apa pun menerima callback tanpa kredensial.
func (s *Service) periksaKredensial(path, kredensial string, raw []byte) error {
	if s.callbackTerbuka {
		return nil
	}
	if s.companyID == "" {
		err := httpx.Unauthorized("callback Paper.id belum dikonfigurasi")
		s.recordInboundAt(path, raw, http.StatusUnauthorized, false, err)
		return err
	}
	if subtle.ConstantTimeCompare([]byte(kredensial), []byte(s.companyID)) == 1 {
		return nil
	}
	err := httpx.Unauthorized("kredensial callback tidak valid")
	s.recordInboundAt(path, raw, http.StatusUnauthorized, false, err)
	return err
}

// recordAcknowledged mencatat callback yang memang tidak menyentuh invoice.
//
// Inspeksi formatnya dilewati dengan sengaja. Kejadian seperti disbursement dan
// paylater tidak pernah memuat identitas invoice, jadi mengeluhkan
// ketiadaannya bukan temuan melainkan kebisingan — dan catatan yang selalu
// berbunyi adalah catatan yang berhenti dibaca tepat saat ia penting.
func (s *Service) recordAcknowledged(path string, raw []byte) {
	if s.rec == nil {
		return
	}
	s.rec.Record(blackbox.Call{
		Integration: "paper_id", Direction: blackbox.Inbound,
		Method: http.MethodPost, URL: path,
		Request: raw, Status: http.StatusOK, Success: true,
	})
}
