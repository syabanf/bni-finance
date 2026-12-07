package invoice

import (
	"context"
	"strings"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/auth"
	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
	"github.com/syabanf/bni-finance/backend/internal/upload"
)

// Store is the persistence contract the service depends on. Keeping it an
// interface (rather than *Repository) lets the HTTP layer be unit- and
// load-tested without a live Postgres.
type Store interface {
	List(ctx context.Context, f domain.InvoiceFilter) ([]domain.Invoice, int, error)
	GetByID(ctx context.Context, id string) (*domain.Invoice, error)
	Create(ctx context.Context, in domain.CreateInvoiceInput, number, currency string) (*domain.Invoice, error)
	Update(ctx context.Context, id string, in domain.UpdateInvoiceInput) (*domain.Invoice, error)
	Delete(ctx context.Context, id string) error
	CountPayments(ctx context.Context, invoiceID string) (int, error)
	NextNumber(ctx context.Context, year int) (string, error)
	LateFeeRule(ctx context.Context) (domain.LateFeeRule, error)
	Summary(ctx context.Context, f domain.InvoiceFilter) (*domain.InvoiceSummary, error)
	AttachTaxInvoice(ctx context.Context, id, url string, actorID, actorName *string) (*domain.Invoice, error)
	AjukanRenewal(ctx context.Context, ids []string, tanggal time.Time, actorID, actorName *string) (int, error)
	BatalkanPengajuan(ctx context.Context, id string, actorID, actorName *string) (*domain.Invoice, error)
	DataRenewal(ctx context.Context, memberID string) (chapterID string, nominal int64, mulai time.Time, terbuka string, err error)
}

// compile-time check that the Postgres repository satisfies the contract.
var _ Store = (*Repository)(nil)

type Service struct {
	repo         Store
	setelahTulis func(context.Context)
}

func NewService(repo Store) *Service { return &Service{repo: repo} }

// SetelahTulis mendaftarkan fungsi yang dipanggil setiap kali layanan ini
// berhasil menulis. Dipakai untuk menggugurkan cache ringkasan dashboard.
func (s *Service) SetelahTulis(fn func(context.Context)) *Service {
	s.setelahTulis = fn
	return s
}

func (s *Service) kabari(ctx context.Context, err error) {
	if err == nil && s.setelahTulis != nil {
		s.setelahTulis(ctx)
	}
}

func (s *Service) List(ctx context.Context, f domain.InvoiceFilter) ([]domain.Invoice, int, error) {
	if !domain.TanggalSah(f.PeriodFrom, f.PeriodTo) {
		return nil, 0, httpx.BadRequest("periodFrom dan periodTo harus berformat YYYY-MM-DD")
	}
	items, total, err := s.repo.List(ctx, f)
	if err != nil {
		return nil, 0, err
	}
	s.tempelkanDenda(ctx, items)
	return items, total, nil
}

// Summary mengagregasi seluruh hasil filter, untuk kartu ringkasan dan hitungan
// per tab status.
func (s *Service) Summary(ctx context.Context, f domain.InvoiceFilter) (*domain.InvoiceSummary, error) {
	return s.repo.Summary(ctx, f)
}

func (s *Service) Get(ctx context.Context, id string) (*domain.Invoice, error) {
	inv, err := s.repo.GetByID(ctx, id)
	if err != nil {
		return nil, err
	}
	satu := []domain.Invoice{*inv}
	s.tempelkanDenda(ctx, satu)
	return &satu[0], nil
}

// tempelkanDenda mengisi field LateFee yang terhitung.
//
// Aturannya dibaca SEKALI untuk seluruh halaman, bukan per invoice — daftar 200
// baris tidak boleh berarti 200 kali membaca app_settings.
//
// Kegagalan membacanya TIDAK menggagalkan permintaan. Denda hanya keterangan
// tambahan; menolak menampilkan seluruh daftar invoice karena satu baris
// pengaturan tidak terbaca akan menukar informasi tambahan dengan halaman yang
// sama sekali kosong.
func (s *Service) tempelkanDenda(ctx context.Context, items []domain.Invoice) {
	rule, err := s.repo.LateFeeRule(ctx)
	if err != nil || !rule.Aktif {
		return
	}
	now := time.Now()
	for i := range items {
		if f := rule.Hitung(items[i], now); f.Nominal > 0 {
			items[i].LateFee = &f
		}
	}
}

func (s *Service) Create(ctx context.Context, in domain.CreateInvoiceInput) (*domain.Invoice, error) {
	if err := in.Validate(); err != nil {
		return nil, httpx.BadRequest(err.Error())
	}

	currency := "IDR"
	if in.Currency != nil && *in.Currency != "" {
		currency = *in.Currency
	}

	// Nomor kosong berarti "bangkitkan". Sengaja TIDAK dibangkitkan di sini:
	// membaca nomor berikutnya lalu menulisnya lewat panggilan terpisah adalah
	// balapan — dua pembuatan serentak membaca hitungan yang sama. Repository
	// membangkitkannya di dalam transaksi Create, di bawah advisory lock.
	number := ""
	if in.Number != nil {
		number = *in.Number
	}

	inv, err := s.repo.Create(ctx, in, number, currency)
	s.kabari(ctx, err)
	return inv, err
}

// Update applies a patch, rejecting illegal status transitions so an invoice
// can't jump straight from draft to paid or move off a terminal state.
func (s *Service) Update(ctx context.Context, id string, in domain.UpdateInvoiceInput) (*domain.Invoice, error) {
	if err := in.Validate(); err != nil {
		return nil, httpx.BadRequest(err.Error())
	}

	current, err := s.repo.GetByID(ctx, id)
	if err != nil {
		return nil, err
	}

	// Penolakan cepat dengan pesan yang jelas. Pemeriksaan yang MENGIKAT ada di
	// dalam transaksi repository, setelah barisnya dikunci — status di sini
	// sudah bisa basi sebelum penulisan terjadi.
	if err := current.Status.ValidateUpdateFrom(in); err != nil {
		return nil, httpx.Conflict(err.Error())
	}

	inv, err := s.repo.Update(ctx, id, in)
	s.kabari(ctx, err)
	return inv, err
}

const errBukanDraft = "hanya invoice draft yang bisa dihapus; batalkan invoice yang sudah dikirim"

// Delete hanya untuk draft yang belum punya pembayaran. Invoice yang sudah
// dikirim punya tautan Paper.id yang tetap hidup; menghapusnya membuat
// pembayaran lewat tautan itu jatuh ke "invoice tidak ditemukan". Repository
// memeriksa ulang status draft di dalam transaksinya.
func (s *Service) Delete(ctx context.Context, id string) error {
	current, err := s.repo.GetByID(ctx, id)
	if err != nil {
		return err
	}
	if current.Status != domain.StatusDraft {
		return httpx.Conflict(errBukanDraft)
	}
	n, err := s.repo.CountPayments(ctx, id)
	if err != nil {
		return err
	}
	if n > 0 {
		return httpx.Conflict("invoice masih punya data pembayaran — batalkan invoice alih-alih menghapusnya")
	}
	err = s.repo.Delete(ctx, id)
	s.kabari(ctx, err)
	return err
}

// MarkOverdue is a helper the caller can schedule: any sent invoice past its
// due date becomes overdue.
func (s *Service) NextNumberFor(ctx context.Context, t time.Time) (string, error) {
	return s.repo.NextNumber(ctx, t.Year())
}

// AttachTaxInvoice menerima path berkas hasil POST /api/v1/uploads saja.
//
// Tautan luar ditolak: faktur pajak memuat NPWP dan nominal, dan tautan yang
// menunjuk ke luar sistem bisa berubah isinya atau hilang tanpa jejak di sini.
func (s *Service) AttachTaxInvoice(ctx context.Context, id, url string) (*domain.Invoice, error) {
	url = strings.TrimSpace(url)
	if !strings.HasPrefix(url, upload.URLPrefix) || strings.Contains(url, "..") {
		return nil, httpx.BadRequest("url faktur pajak harus berkas yang diunggah lewat /api/v1/uploads")
	}
	actorID, actorName := pelaku(ctx)
	return s.repo.AttachTaxInvoice(ctx, id, url, actorID, actorName)
}

func pelaku(ctx context.Context) (id, nama *string) {
	if u, ok := auth.UserFrom(ctx); ok {
		return &u.ID, &u.Name
	}
	return nil, nil
}

// AjukanRenewal mencatat bahwa finance sudah mengajukan renewal member ke BNI
// Global. Langkah ini yang terakhir dalam alur renewal: sesudahnya tidak ada
// lagi yang perlu dikerjakan di sistem ini untuk invoice itu.
func (s *Service) AjukanRenewal(ctx context.Context, in domain.AjukanRenewalInput) (int, error) {
	sekarang := time.Now()
	if err := in.Validate(sekarang); err != nil {
		return 0, httpx.BadRequest(err.Error())
	}
	ids := hanyaUUID(in.IDs)
	if len(ids) == 0 {
		return 0, httpx.BadRequest("ids tidak memuat id invoice yang sah")
	}
	tanggal := sekarang
	if in.SubmittedAt != nil {
		tanggal = in.SubmittedAt.Time
	}
	actorID, actorName := pelaku(ctx)
	n, err := s.repo.AjukanRenewal(ctx, ids, tanggal, actorID, actorName)
	s.kabari(ctx, err)
	return n, err
}

func (s *Service) BatalkanPengajuan(ctx context.Context, id string) (*domain.Invoice, error) {
	actorID, actorName := pelaku(ctx)
	inv, err := s.repo.BatalkanPengajuan(ctx, id, actorID, actorName)
	s.kabari(ctx, err)
	return inv, err
}

// TerbitkanRenewal membuat draft invoice renewal untuk member yang konfirmasi
// terakhirnya Diterima MC, kecuali member itu masih punya invoice renewal yang
// belum dibayar. Nominal dan masa keanggotaan dihitung server;
// penjaga di repository menolak bila konfirmasinya belum Diterima atau
// invoicenya sudah ada.
func (s *Service) TerbitkanRenewal(ctx context.Context, memberID string) (*domain.Invoice, error) {
	chapterID, nominal, mulai, terbuka, err := s.repo.DataRenewal(ctx, memberID)
	if err != nil {
		return nil, err
	}
	// Invoice renewal yang belum dibayar, termasuk yang diterbitkan sebelum
	// konfirmasinya diminta, sudah menagih member ini. Invoice kedua berarti
	// tagihan ganda untuk tahun berikutnya.
	if terbuka != "" {
		return nil, httpx.Conflict("member ini masih punya invoice renewal yang belum dibayar (" + terbuka + "); kirim atau hapus invoice itu")
	}
	_, oleh := pelaku(ctx)
	return s.Create(ctx, domain.CreateInvoiceInput{
		MemberID:    memberID,
		ChapterID:   chapterID,
		Type:        domain.TypeRenewal,
		Amount:      nominal,
		DueDate:     domain.NewDate(time.Now()),
		PeriodStart: domain.NewDate(mulai),
		PeriodEnd:   domain.NewDate(mulai.AddDate(0, 0, 365)),
		CreatedBy:   oleh,
	})
}
