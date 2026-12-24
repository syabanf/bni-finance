package paperid

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

type stubStore struct {
	sendable *Sendable
	// setting is the value returned for any key; settings overrides it per key
	// for the tests that care which key was read.
	setting        string
	settings       map[string]string
	paperInvoiceID string

	belumPasti   bool
	dilepas      bool
	gantiNomor   int
	sentWith     *CreateResult
	remindedWith *CreateResult
	reserved     int
	settleRef    struct {
		paperID, number, method, status string
		amount                          int64
		called                          bool
	}
	settleReturns bool
}

func (s *stubStore) GetSendable(context.Context, string) (*Sendable, error) {
	if s.sendable == nil {
		return nil, httpx.NotFound("invoice tidak ditemukan")
	}
	return s.sendable, nil
}

func (s *stubStore) MarkSent(_ context.Context, id string, res CreateResult, _, _ time.Time, _, _ string) (*domain.Invoice, error) {
	s.sentWith = &res
	return &domain.Invoice{ID: id, Status: domain.StatusSent}, nil
}

func (s *stubStore) ReserveReminder(context.Context, string) (int, error) {
	s.reserved++
	return s.reserved, nil
}

func (s *stubStore) MarkReminded(_ context.Context, id string, res CreateResult, _ time.Time, _, _ string) (*domain.Invoice, error) {
	s.remindedWith = &res
	return &domain.Invoice{ID: id, Status: domain.StatusSent, PaperIDReminderCount: 1}, nil
}

func (s *stubStore) SettleByRef(_ context.Context, paperID, number, method, status string, amount int64, _ time.Time) (bool, error) {
	s.settleRef.paperID = paperID
	s.settleRef.number = number
	s.settleRef.method = method
	s.settleRef.status = status
	s.settleRef.amount = amount
	s.settleRef.called = true
	return s.settleReturns, nil
}

func (s *stubStore) GetSetting(_ context.Context, key string) (string, error) {
	if v, ok := s.settings[key]; ok {
		return v, nil
	}
	return s.setting, nil
}

func (s *stubStore) PaperInvoiceID(context.Context, string) (string, error) {
	return s.paperInvoiceID, nil
}

type stubGateway struct {
	res    *CreateResult
	err    error
	gotIn  CreateInput
	called bool
}

func (g *stubGateway) CreateInvoice(_ context.Context, in CreateInput) (*CreateResult, error) {
	g.called = true
	g.gotIn = in
	if g.err != nil {
		return nil, g.err
	}
	return g.res, nil
}

func newService(store Store, gw Gateway, companyID string) *Service {
	return &Service{repo: store, gateway: gw, baseURL: DefaultBaseURL, companyID: companyID,
		now: func() time.Time {
			return time.Date(2026, 7, 27, 12, 0, 0, 0, time.UTC)
		}}
}

func draftSendable() *Sendable {
	return &Sendable{
		ID: "inv-1", Number: "INV-2026-001", Amount: 1_500_000,
		Type: domain.TypeRenewal, Status: domain.StatusDraft,
		MemberID: "mem-1", Name: "Budi", Email: "budi@example.com", Phone: "0812",
	}
}

func statusOf(err error) int {
	var he *httpx.Error
	if errors.As(err, &he) {
		return he.Status
	}
	return 0
}

func TestSendUnconfiguredIs503(t *testing.T) {
	svc := newService(&stubStore{sendable: draftSendable()}, nil, "tok")
	_, err := svc.Send(context.Background(), "inv-1", SendOptions{})
	if statusOf(err) != 503 {
		t.Fatalf("tanpa gateway harus 503, dapat %v", err)
	}
}

func TestSendRejectsNonDraft(t *testing.T) {
	s := draftSendable()
	s.Status = domain.StatusSent
	svc := newService(&stubStore{sendable: s}, &stubGateway{}, "tok")

	_, err := svc.Send(context.Background(), "inv-1", SendOptions{})
	if statusOf(err) != 409 {
		t.Fatalf("invoice non-draft harus 409, dapat %v", err)
	}
}

func TestSendRequiresPhone(t *testing.T) {
	s := draftSendable()
	s.Phone = "   "
	gw := &stubGateway{}
	svc := newService(&stubStore{sendable: s}, gw, "tok")

	_, err := svc.Send(context.Background(), "inv-1", SendOptions{})
	if statusOf(err) != 400 {
		t.Fatalf("tanpa telepon harus 400, dapat %v", err)
	}
	if gw.called {
		t.Error("Paper.id tidak boleh dipanggil kalau telepon kosong")
	}
}

func TestSendHappyPath(t *testing.T) {
	store := &stubStore{sendable: draftSendable(), setting: "45"}
	gw := &stubGateway{res: &CreateResult{
		PaperInvoiceID: "pp-1", PaymentURL: "https://stg-v2.paper.id/x", InvoicePDFURL: "https://x/INV.pdf",
	}}
	svc := newService(store, gw, "tok")

	on, off := true, false
	inv, err := svc.Send(context.Background(), "inv-1", SendOptions{Email: &on, WhatsApp: &off})
	if err != nil {
		t.Fatalf("Send: %v", err)
	}
	if inv.Status != domain.StatusSent {
		t.Errorf("status harus sent, dapat %s", inv.Status)
	}
	// Customer id carries the member id so the Paper.id dashboard ties back to
	// our record; the suffix is what lets changed contact details through — see
	// TestCustomerRefChangesWithContactDetails.
	if !strings.HasPrefix(gw.gotIn.CustomerID, "mem-1-") {
		t.Errorf("customer id harus diawali member id, dapat %q", gw.gotIn.CustomerID)
	}
	// Due date follows the app_settings value (45 days), not the default.
	wantDue := time.Date(2026, 9, 10, 12, 0, 0, 0, time.UTC)
	if !gw.gotIn.DueDate.Equal(wantDue) {
		t.Errorf("due date harus mengikuti setting 45 hari, dapat %v", gw.gotIn.DueDate)
	}
	// Both were passed explicitly, so both must arrive as given — the defaults
	// have their own tests.
	if !gw.gotIn.SendEmail || gw.gotIn.SendWhatsApp {
		t.Errorf("opsi kirim tidak diteruskan benar: %+v", gw.gotIn)
	}
	if store.sentWith == nil || store.sentWith.PaperInvoiceID != "pp-1" {
		t.Errorf("hasil Paper.id tidak diteruskan ke MarkSent: %+v", store.sentWith)
	}
}

func TestSendMapsUpstreamErrorTo502(t *testing.T) {
	gw := &stubGateway{err: &apiError{Status: 400, Message: "customer phone is required"}}
	svc := newService(&stubStore{sendable: draftSendable()}, gw, "tok")

	_, err := svc.Send(context.Background(), "inv-1", SendOptions{})
	if statusOf(err) != 502 {
		t.Fatalf("error upstream harus jadi 502, dapat %v", err)
	}
}

// nomorGateway menjawab tiap CreateInvoice dengan galat berurutan, lalu berhasil.
type nomorGateway struct {
	stubGateway
	galat []error
	nomor []string
}

func (g *nomorGateway) CreateInvoice(_ context.Context, in CreateInput) (*CreateResult, error) {
	g.nomor = append(g.nomor, in.Number)
	if len(g.nomor) <= len(g.galat) {
		return nil, g.galat[len(g.nomor)-1]
	}
	return &CreateResult{PaperInvoiceID: "pp-1", Number: in.Number}, nil
}

func TestSendGantiNomor(t *testing.T) {
	dipakai := &apiError{Status: 403, Message: "invoice number sudah dipakai"}
	kasus := []struct {
		nama       string
		galat      []error
		belumPasti bool
		status     int
		percobaan  int
		dilepas    bool
	}{
		{"dua nomor terpakai lalu berhasil", []error{dipakai, dipakai}, false, 0, 3, false},
		{"berhenti di batas", []error{dipakai, dipakai, dipakai, dipakai, dipakai, dipakai, dipakai}, false, 409, maksGantiNomor + 1, true},
		{"timeout tidak diulang", []error{errors.New("timeout")}, false, 502, 1, false},
		{"5xx tidak diulang", []error{&apiError{Status: 500, Message: "Internal Server Error"}}, false, 502, 1, false},
		{"penolakan lain tidak diulang", []error{&apiError{Status: 400, Message: "phone"}}, false, 502, 1, true},
		{"percobaan sebelumnya belum pasti", []error{dipakai}, true, 409, 1, false},
	}
	for _, k := range kasus {
		t.Run(k.nama, func(t *testing.T) {
			gw := &nomorGateway{galat: k.galat}
			store := &stubStore{sendable: draftSendable(), belumPasti: k.belumPasti}
			_, err := newService(store, gw, "tok").Send(context.Background(), "inv-1", SendOptions{})
			if (k.status == 0) != (err == nil) || (err != nil && statusOf(err) != k.status) {
				t.Fatalf("galat = %v, mau status %d", err, k.status)
			}
			if len(gw.nomor) != k.percobaan {
				t.Errorf("nomor dicoba %v, mau %d percobaan", gw.nomor, k.percobaan)
			}
			if store.dilepas != k.dilepas {
				t.Errorf("tanda kirim dilepas = %v, mau %v", store.dilepas, k.dilepas)
			}
			if k.status == 0 && (store.sentWith == nil || store.sentWith.Number != "nomor-2") {
				t.Errorf("tersimpan %+v, mau nomor-2", store.sentWith)
			}
		})
	}
}

// --- webhook ----------------------------------------------------------------

// mustJSONBytes menyalurkan payload lewat encoding JSON, sama seperti callback
// sungguhan — menyuntikkan struct langsung akan melewati satu-satunya langkah
// yang bisa gagal karena perbedaan format.
func mustJSONBytes(in WebhookInput) []byte {
	b, err := json.Marshal(in)
	if err != nil {
		panic(err)
	}
	return b
}

// paymentInfoJSON menyusun payment_info dengan bentuk BERSARANG yang sebenarnya
// dipakai Paper.id — objeknya dinamai menurut metode pembayaran.
func paymentInfoJSON(method, channel, status string, amount float64, paidAt string) json.RawMessage {
	detail := map[string]any{"amount": amount, "paid_amount": amount, "status": status}
	if paidAt != "" {
		detail["paid_at"] = paidAt
	}
	b, _ := json.Marshal(map[string]any{
		"channel": channel, "method": method, "status": status, method: detail,
	})
	return b
}

func paidWebhook() WebhookInput {
	var in WebhookInput
	in.PaymentInfo = paymentInfoJSON("bank_transfer", "bni", "PAID", 1_500_000, "2026-07-27 10:00:00")
	in.AdditionalInfo.Invoices = []struct {
		UUID   string `json:"uuid"`
		Number string `json:"number"`
	}{{UUID: "pp-1", Number: "INV-2026-001"}}
	return in
}

func TestWebhookRejectsBadToken(t *testing.T) {
	store := &stubStore{}
	svc := newService(store, &stubGateway{}, "rahasia")

	if _, err := svc.HandleWebhook(context.Background(), "/api/v1/webhooks/paperid", "salah", mustJSONBytes(paidWebhook())); statusOf(err) != 401 {
		t.Fatalf("token salah harus 401, dapat %v", err)
	}
	if store.settleRef.called {
		t.Error("settle tidak boleh dipanggil dengan token salah")
	}
}

func TestWebhookUnconfiguredRejects(t *testing.T) {
	svc := newService(&stubStore{}, &stubGateway{}, "")
	if _, err := svc.HandleWebhook(context.Background(), "/api/v1/webhooks/paperid", "apa pun", mustJSONBytes(paidWebhook())); statusOf(err) != 401 {
		t.Fatalf("token belum dikonfigurasi harus menolak, dapat %v", err)
	}
}

func TestWebhookIgnoresNonPaid(t *testing.T) {
	store := &stubStore{}
	svc := newService(store, &stubGateway{}, "rahasia")

	in := paidWebhook()
	in.PaymentInfo = paymentInfoJSON("bank_transfer", "bni", "PENDING", 1_500_000, "")
	settled, err := svc.HandleWebhook(context.Background(), "/api/v1/webhooks/paperid", "rahasia", mustJSONBytes(in))
	if err != nil || settled {
		t.Fatalf("event non-PAID harus diabaikan, dapat settled=%v err=%v", settled, err)
	}
	if store.settleRef.called {
		t.Error("settle tidak boleh dipanggil untuk event non-PAID")
	}
}

func TestWebhookSettlesPaid(t *testing.T) {
	store := &stubStore{settleReturns: true}
	svc := newService(store, &stubGateway{}, "rahasia")

	settled, err := svc.HandleWebhook(context.Background(), "/api/v1/webhooks/paperid", "rahasia", mustJSONBytes(paidWebhook()))
	if err != nil || !settled {
		t.Fatalf("PAID harus melunasi, dapat settled=%v err=%v", settled, err)
	}
	r := store.settleRef
	if !r.called || r.paperID != "pp-1" || r.number != "INV-2026-001" {
		t.Errorf("SettleByRef dapat argumen salah: %+v", r)
	}
	if r.amount != 1_500_000 {
		t.Errorf("amount harus dari paid_amount, dapat %d", r.amount)
	}
	if r.method != "bank_transfer:bni" {
		t.Errorf("method harus gabung method:channel, dapat %q", r.method)
	}
}

// --- delivery channels ------------------------------------------------------

// The operational default: issuing an invoice must actually reach the member.
// Before this, Send always passed false/false, so Paper.id created the invoice
// and delivered nothing — the member never heard about their bill.
func TestSendUsesDeliverySettings(t *testing.T) {
	store := &stubStore{
		sendable: draftSendable(),
		settings: map[string]string{
			sendEmailSettingKey:    "true",
			sendWhatsAppSettingKey: "true",
		},
	}
	gw := &stubGateway{res: &CreateResult{PaperInvoiceID: "pp-1"}}
	svc := newService(store, gw, "tok")

	if _, err := svc.Send(context.Background(), "inv-1", SendOptions{}); err != nil {
		t.Fatalf("Send: %v", err)
	}
	if !gw.gotIn.SendEmail || !gw.gotIn.SendWhatsApp {
		t.Errorf("kanal pengiriman harus mengikuti app_settings: %+v", gw.gotIn)
	}
}

// Delivering is the default. An invoice the member never receives is not a
// milder outcome than a noisy one — it is a silent failure that still reports
// success, so a missing settings row must not be what causes it.
func TestSendDeliversWhenNothingIsConfigured(t *testing.T) {
	gw := &stubGateway{res: &CreateResult{PaperInvoiceID: "pp-1"}}
	svc := newService(&stubStore{sendable: draftSendable()}, gw, "tok")

	if _, err := svc.Send(context.Background(), "inv-1", SendOptions{}); err != nil {
		t.Fatalf("Send: %v", err)
	}
	if !gw.gotIn.SendEmail || !gw.gotIn.SendWhatsApp {
		t.Errorf("tanpa setting harus tetap mengantar: %+v", gw.gotIn)
	}
}

// Turning a channel off must be a decision, and only an explicit "false"
// counts as one.
func TestSendHonoursExplicitFalseSetting(t *testing.T) {
	store := &stubStore{
		sendable: draftSendable(),
		settings: map[string]string{
			sendEmailSettingKey:    "false",
			sendWhatsAppSettingKey: "false",
		},
	}
	gw := &stubGateway{res: &CreateResult{PaperInvoiceID: "pp-1"}}
	svc := newService(store, gw, "tok")

	if _, err := svc.Send(context.Background(), "inv-1", SendOptions{}); err != nil {
		t.Fatalf("Send: %v", err)
	}
	if gw.gotIn.SendEmail || gw.gotIn.SendWhatsApp {
		t.Errorf("setting false harus mematikan kanal: %+v", gw.gotIn)
	}
}

// An explicit flag beats the setting, so a one-off resend can stay quiet even
// when delivery is switched on globally.
func TestSendExplicitOptionsOverrideSettings(t *testing.T) {
	store := &stubStore{
		sendable: draftSendable(),
		settings: map[string]string{
			sendEmailSettingKey:    "true",
			sendWhatsAppSettingKey: "true",
		},
	}
	gw := &stubGateway{res: &CreateResult{PaperInvoiceID: "pp-1"}}
	svc := newService(store, gw, "tok")

	off := false
	_, err := svc.Send(context.Background(), "inv-1", SendOptions{Email: &off, WhatsApp: &off})
	if err != nil {
		t.Fatalf("Send: %v", err)
	}
	if gw.gotIn.SendEmail || gw.gotIn.SendWhatsApp {
		t.Errorf("flag eksplisit harus menang atas setting: %+v", gw.gotIn)
	}
}

// A member with no email address must not abort the send — WhatsApp still
// reaches them, and Paper.id would reject the empty address outright.
func TestSendDropsEmailChannelWhenMemberHasNoEmail(t *testing.T) {
	sendable := draftSendable()
	sendable.Email = ""
	store := &stubStore{
		sendable: sendable,
		settings: map[string]string{
			sendEmailSettingKey:    "true",
			sendWhatsAppSettingKey: "true",
		},
	}
	gw := &stubGateway{res: &CreateResult{PaperInvoiceID: "pp-1"}}
	svc := newService(store, gw, "tok")

	if _, err := svc.Send(context.Background(), "inv-1", SendOptions{}); err != nil {
		t.Fatalf("Send tidak boleh gagal hanya karena email kosong: %v", err)
	}
	if gw.gotIn.SendEmail {
		t.Error("email tidak boleh dinyalakan untuk member tanpa alamat")
	}
	if !gw.gotIn.SendWhatsApp {
		t.Error("WhatsApp harus tetap jalan")
	}
}

// --- customer reference ------------------------------------------------------

// Paper.id binds customer.id to the customer's details on first use and refuses
// the same id later with different ones ("Failed partner doesn't match", a 400
// that never mentions contact data). BNI VM sync changes phones and names
// routinely, so a bare member id would break every future invoice for that
// member the first time their number changed — proven against staging.
func TestCustomerRefChangesWithContactDetails(t *testing.T) {
	base := draftSendable()
	ref := customerRef(base)

	same := draftSendable()
	if customerRef(same) != ref {
		t.Error("detail sama harus menghasilkan referensi sama — pelanggan lama dipakai ulang")
	}

	for _, mutate := range []struct {
		what string
		fn   func(*Sendable)
	}{
		{"telepon", func(s *Sendable) { s.Phone = "082240274833" }},
		{"email", func(s *Sendable) { s.Email = "lain@example.com" }},
		{"nama", func(s *Sendable) { s.Name = "Budi Santoso" }},
	} {
		changed := draftSendable()
		mutate.fn(changed)
		if customerRef(changed) == ref {
			t.Errorf("%s berubah tapi referensi tetap — Paper.id akan menolak invoicenya", mutate.what)
		}
	}

	// The member id must stay recognisable: it is what ties the Paper.id
	// customer back to our record when someone reads the dashboard.
	if !strings.HasPrefix(ref, base.MemberID+"-") {
		t.Errorf("referensi harus diawali member id, dapat %q", ref)
	}
}

// A 400 whose text says nothing about contact details must not reach the
// operator as-is.
func TestPartnerMismatchBecomesActionableConflict(t *testing.T) {
	gw := &stubGateway{err: &apiError{Status: 400, Message: "Failed partner doesn't match"}}
	svc := newService(&stubStore{sendable: draftSendable()}, gw, "tok")

	_, err := svc.Send(context.Background(), "inv-1", SendOptions{})
	if statusOf(err) != 409 {
		t.Fatalf("partner mismatch harus 409, dapat %v", err)
	}
	if !strings.Contains(err.Error(), "telepon") {
		t.Errorf("pesan harus menyebut penyebabnya: %v", err)
	}
}

func (s *stubStore) SimpanAtasNama(context.Context, string, string) error { return nil }
func (s *stubStore) TandaiVoid(_ context.Context, id, _, _ string) (*domain.Invoice, error) {
	return &domain.Invoice{ID: id, Status: domain.StatusCancelled}, nil
}
func (g *stubGateway) DeleteInvoice(context.Context, string) error { return nil }

func (s *stubStore) SimpanTagihanDenda(context.Context, string, string, CreateResult, []domain.BarisBiaya, time.Time, string, string) (*domain.Invoice, error) {
	return nil, nil
}

func (s *stubStore) CatatRiwayat(context.Context, string, string, string) error { return nil }

func (s *stubStore) MulaiKirim(context.Context, string) (bool, error) { return s.belumPasti, nil }
func (s *stubStore) KirimDitolak(context.Context, string) error {
	s.dilepas = true
	return nil
}
func (s *stubStore) GantiNomor(context.Context, string, string) (string, error) {
	s.gantiNomor++
	return fmt.Sprintf("nomor-%d", s.gantiNomor), nil
}
