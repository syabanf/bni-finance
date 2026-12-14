package domain

import (
	"fmt"
	"time"
)

type InvoiceType string

const (
	TypeRegistration InvoiceType = "registration"
	TypeRenewal      InvoiceType = "renewal"
)

func (t InvoiceType) Valid() bool {
	return t == TypeRegistration || t == TypeRenewal
}

type InvoiceStatus string

const (
	StatusDraft     InvoiceStatus = "draft"
	StatusSent      InvoiceStatus = "sent"
	StatusPaid      InvoiceStatus = "paid"
	StatusOverdue   InvoiceStatus = "overdue"
	StatusCancelled InvoiceStatus = "cancelled"
	// StatusTerminated — pembayarannya dibatalkan dan keanggotaannya diputus.
	//
	// Berbeda dari StatusCancelled, dan bedanya bukan kosmetik: `cancelled`
	// adalah pembatalan biasa — salah terbit, member menunda, tagihan ditarik
	// kembali. `terminated` menandai tagihan yang gugur karena hubungannya
	// berakhir. Menyatukan keduanya membuat laporan tidak bisa lagi membedakan
	// tagihan yang batal dari keanggotaan yang putus.
	StatusTerminated InvoiceStatus = "terminated"
)

func (s InvoiceStatus) Valid() bool {
	switch s {
	case StatusDraft, StatusSent, StatusPaid, StatusOverdue, StatusCancelled, StatusTerminated:
		return true
	}
	return false
}

// allowedTransitions mirrors the lifecycle the UI enforces: draft → sent →
// paid, cancellable until paid. Paid and cancelled are terminal.
// StatusTerminated bisa dicapai dari mana pun kecuali `paid`, dan sifatnya
// terminal. Tidak dari `paid` karena uangnya sudah masuk: memutus keanggotaan
// tidak membatalkan pembayaran yang sudah diterima, dan menandai tagihan lunas
// sebagai terminated akan menghilangkannya dari laporan pendapatan.
var allowedTransitions = map[InvoiceStatus][]InvoiceStatus{
	StatusDraft:      {StatusSent, StatusCancelled, StatusTerminated},
	StatusSent:       {StatusPaid, StatusOverdue, StatusCancelled, StatusTerminated},
	StatusOverdue:    {StatusPaid, StatusCancelled, StatusTerminated},
	StatusCancelled:  {StatusTerminated},
	StatusPaid:       {},
	StatusTerminated: {},
}

// CanTransitionTo reports whether a status change is legal. Staying on the same
// status is always allowed (a no-op update).
func (s InvoiceStatus) CanTransitionTo(next InvoiceStatus) bool {
	if s == next {
		return true
	}
	for _, allowed := range allowedTransitions[s] {
		if allowed == next {
			return true
		}
	}
	return false
}

// Invoice mirrors the `invoices` table. JSON uses camelCase so the existing
// TypeScript client can consume it without a mapping layer.
type Invoice struct {
	ID        string      `json:"id"`
	Number    string      `json:"number"`
	MemberID  string      `json:"memberId"`
	ChapterID string      `json:"chapterId"`
	Type      InvoiceType `json:"type"`
	Amount    int64       `json:"amount"`
	Currency  string      `json:"currency"`

	DueDate     Date `json:"dueDate"`
	PeriodStart Date `json:"periodStart"`
	PeriodEnd   Date `json:"periodEnd"`

	Status InvoiceStatus `json:"status"`

	// Paper.id
	PaperIDInvoiceID  *string    `json:"paperIdInvoiceId,omitempty"`
	PaperIDInvoiceURL *string    `json:"paperIdInvoiceUrl,omitempty"`
	PaperIDPaymentURL *string    `json:"paperIdPaymentUrl,omitempty"`
	PaperIDSentAt     *time.Time `json:"paperIdSentAt,omitempty"`

	// PaperIDReminderCount = berapa kali invoice ini dikirim ulang sebagai
	// pengingat. Menentukan sufiks nomor berikutnya, karena Paper.id membakar
	// nomor secara permanen dan menolak pengiriman kedua dengan nomor sama.
	PaperIDReminderCount int `json:"paperIdReminderCount"`

	// Faktur pajak yang dilampirkan setelah invoice lunas: path berkas di
	// /uploads/ dan kapan terakhir dilampirkan.
	TaxInvoiceURL *string    `json:"taxInvoiceUrl,omitempty"`
	TaxInvoiceAt  *time.Time `json:"taxInvoiceAt,omitempty"`

	// Rincian adalah komponen harga yang berlaku SAAT invoice dibuat, dan
	// jumlahnya selalu sama dengan Amount. Kosong berarti invoice satu baris.
	Rincian []BarisBiaya `json:"rincian,omitempty"`

	// PaymentProvider selalu "paper_id" sejak pembayaran mandiri (Xendit)
	// dihapus. Kolom xendit_* masih ada di basis data, sengaja: membuangnya
	// berarti migrasi destruktif atas data yang sudah tersimpan. Tidak ada kode
	// yang membacanya lagi.
	PaymentProvider *string `json:"paymentProvider,omitempty"`

	PaidAt     *time.Time `json:"paidAt,omitempty"`
	PaidAmount *int64     `json:"paidAmount,omitempty"`

	Notes        *string    `json:"notes,omitempty"`
	CreatedBy    *string    `json:"createdBy,omitempty"`
	CancelledBy  *string    `json:"cancelledBy,omitempty"`
	CancelledAt  *time.Time `json:"cancelledAt,omitempty"`
	CancelReason *string    `json:"cancelReason,omitempty"`

	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`

	// RenewalSubmittedAt: kapan finance mengajukan renewal member ini ke BNI
	// Global. Hanya terisi pada invoice renewal yang lunas.
	RenewalSubmittedAt *time.Time `json:"renewalSubmittedAt,omitempty"`
	RenewalSubmittedBy *string    `json:"renewalSubmittedBy,omitempty"`

	// BilledTo: invoice dikirim atas nama pribadi ("personal") atau
	// perusahaan member ("company"). Bawaannya pribadi.
	BilledTo string `json:"billedTo"`

	// LateFee DIHITUNG saat dibaca, tidak pernah tersimpan. Nil bila fiturnya
	// dimatikan atau tagihannya belum telat — lihat latefee.go.
	//
	// omitempty pada pointer: klien lama yang tidak mengenal field ini tidak
	// melihat perubahan apa pun, dan klien baru bisa membedakan "belum telat"
	// dari "fitur mati" lewat pengaturannya, bukan lewat nilai nol yang ambigu.
	LateFee *LateFee `json:"lateFee,omitempty"`
}

// CreateInvoiceInput is the POST body. Number is generated server-side when
// omitted so callers can't create duplicates by accident.
type CreateInvoiceInput struct {
	Number      *string     `json:"number"`
	MemberID    string      `json:"memberId"`
	ChapterID   string      `json:"chapterId"`
	Type        InvoiceType `json:"type"`
	Amount      int64       `json:"amount"`
	Currency    *string     `json:"currency"`
	DueDate     Date        `json:"dueDate"`
	PeriodStart Date        `json:"periodStart"`
	PeriodEnd   Date        `json:"periodEnd"`
	Notes       *string     `json:"notes"`
	CreatedBy   *string     `json:"createdBy"`
}

// MaxInvoiceAmount adalah pagar salah ketik, BUKAN aturan bisnis.
//
// Nilainya seratus miliar rupiah — sekitar 60.000 kali iuran yang sebenarnya,
// jadi tidak mungkin menghalangi invoice yang sah. Yang dihalangi adalah angka
// yang jelas kecelakaan: sebelum kolomnya dilebarkan ke bigint, nominal di atas
// 2,1 miliar dijawab 500 "terjadi kesalahan pada server"; sesudah dilebarkan,
// 9.223.372.036.854.775.807 rupiah diterima dengan 201 tanpa keluhan apa pun.
// Keduanya salah, dan yang kedua lebih berbahaya karena tersimpan.
//
// Ubah bila memang ada tagihan yang melampauinya.
const MaxInvoiceAmount int64 = 100_000_000_000

func (in CreateInvoiceInput) Validate() error {
	switch {
	case in.MemberID == "":
		return fmt.Errorf("memberId wajib diisi")
	case in.ChapterID == "":
		return fmt.Errorf("chapterId wajib diisi")
	case !in.Type.Valid():
		return fmt.Errorf("type harus 'registration' atau 'renewal'")
	case in.Amount <= 0:
		return fmt.Errorf("amount harus lebih besar dari 0")
	case in.Amount > MaxInvoiceAmount:
		return fmt.Errorf("amount %d melampaui batas wajar (%d) — periksa jumlah nolnya",
			in.Amount, MaxInvoiceAmount)
	case in.DueDate.IsZero():
		return fmt.Errorf("dueDate wajib diisi")
	case in.PeriodStart.IsZero() || in.PeriodEnd.IsZero():
		return fmt.Errorf("periodStart dan periodEnd wajib diisi")
	case in.PeriodEnd.Before(in.PeriodStart.Time):
		return fmt.Errorf("periodEnd tidak boleh lebih awal dari periodStart")
	}
	return nil
}

// UpdateInvoiceInput is a PATCH body — every field is optional; only the ones
// present are written.
type UpdateInvoiceInput struct {
	// Rincian mengganti seluruh item invoice draft. Nominal invoice dihitung
	// dari jumlahnya, jadi tidak boleh dikirim bersama Amount.
	Rincian      []BarisBiaya   `json:"rincian"`
	Amount       *int64         `json:"amount"`
	DueDate      *Date          `json:"dueDate"`
	PeriodStart  *Date          `json:"periodStart"`
	PeriodEnd    *Date          `json:"periodEnd"`
	Status       *InvoiceStatus `json:"status"`
	Notes        *string        `json:"notes"`
	CancelReason *string        `json:"cancelReason"`
	CancelledBy  *string        `json:"cancelledBy"`

	// Paper.id link, written when an invoice is issued through that provider.
	PaperIDInvoiceID  *string    `json:"paperIdInvoiceId"`
	PaperIDInvoiceURL *string    `json:"paperIdInvoiceUrl"`
	PaperIDPaymentURL *string    `json:"paperIdPaymentUrl"`
	PaperIDSentAt     *time.Time `json:"paperIdSentAt"`

	// Who made the change. Not stored on the invoice — these only label the
	// audit-log row written alongside the update.
	ActorID   *string `json:"actorId"`
	ActorName *string `json:"actorName"`
}

func (in UpdateInvoiceInput) Validate() error {
	if in.Rincian != nil {
		if in.Amount != nil {
			return fmt.Errorf("kirim rincian atau amount, jangan keduanya: nominal dihitung dari jumlah item")
		}
		if err := ValidasiBaris(in.Rincian); err != nil {
			return err
		}
	}
	if in.Amount != nil && *in.Amount <= 0 {
		return fmt.Errorf("amount harus lebih besar dari 0")
	}
	// Pagar yang sama seperti pada pembuatan — PATCH bisa menaruh nominal
	// mustahil ke invoice yang sudah ada persis seperti POST bisa.
	if in.Amount != nil && *in.Amount > MaxInvoiceAmount {
		return fmt.Errorf("amount %d melampaui batas wajar (%d) — periksa jumlah nolnya",
			*in.Amount, MaxInvoiceAmount)
	}
	if in.Status != nil && !in.Status.Valid() {
		return fmt.Errorf("status tidak dikenal")
	}
	if in.PeriodStart != nil && in.PeriodEnd != nil && in.PeriodEnd.Before(in.PeriodStart.Time) {
		return fmt.Errorf("periodEnd tidak boleh lebih awal dari periodStart")
	}
	return nil
}

// InvoiceFilter drives GET /invoices.
type InvoiceFilter struct {
	Status    string
	Type      string
	ChapterID string
	// City menyaring ke chapter di satu kota (chapters.city_name).
	City       string
	MemberID   string
	Search     string
	DueFrom    string
	DueTo      string
	IssuedFrom string
	IssuedTo   string
	// Aging menyaring berdasarkan UMUR TUNGGAKAN: "1-30", "31-60", "60+".
	//
	// Hanya invoice yang belum dibayar punya umur, jadi filter ini otomatis
	// membatasi ke sent dan overdue. Dihitung dari due_date terhadap hari ini,
	// bukan disimpan — umur yang tersimpan basi keesokan harinya.
	Aging string
	// Submission menyaring invoice renewal lunas menurut pengajuannya ke BNI
	// Global: "pending" belum diajukan, "done" sudah.
	Submission string
	// PeriodFrom dan PeriodTo menyaring menurut awal masa keanggotaan
	// (period_start), untuk saringan periode renewal.
	PeriodFrom string
	PeriodTo   string
	// IDs dan MemberIDs membatasi ke invoice atau member tertentu, untuk
	// halaman yang hanya butuh invoice milik baris yang sedang tampil.
	IDs       []string
	MemberIDs []string
	// SentFrom dan SentTo menyaring tanggal invoice dikirim ke Paper.id.
	// Mengisi salah satunya membuang invoice yang belum pernah dikirim.
	SentFrom string
	SentTo   string
	// Sort "sent" mengurutkan menurut tanggal kirim, terbaru dulu. Selain itu
	// urutannya tanggal terbit, terbaru dulu.
	Sort   string
	Limit  int
	Offset int
}

// InvoiceSummary adalah agregat untuk SELURUH hasil filter, bukan halaman yang
// sedang ditampilkan.
//
// Ada karena halaman daftar menampilkan kartu ringkasan dan hitungan per tab
// status. Dengan paginasi di server, klien hanya memegang satu halaman — dan
// menghitung ringkasan dari situ akan menampilkan angka yang jauh lebih kecil
// daripada kenyataannya, tanpa satu pun tanda bahwa itu keliru.
type InvoiceSummary struct {
	ByStatus map[string]InvoiceBucket `json:"byStatus"`
	// ByType memecah hasilnya menjadi pendaftaran dan renewal.
	//
	// Berbeda dari ByStatus, ini MENGIKUTI filter status yang sedang dipilih.
	// Kartu ringkasan dan tab status menjawab dua pertanyaan yang berbeda: tab
	// bertanya "ada berapa di tiap status" — jadi menyaring ke satu status
	// membuat sisanya nol — sedangkan kartu bertanya "dari yang sedang saya
	// lihat, berapa pendaftaran dan berapa renewal".
	ByType map[string]InvoiceBucket `json:"byType"`
	// Total mencakup semua KECUALI cancelled dan terminated: tagihan yang
	// ditarik kembali atau gugur tidak boleh menggelembungkan total tertagih.
	Total InvoiceBucket `json:"total"`
}

type InvoiceBucket struct {
	Count  int   `json:"count"`
	Amount int64 `json:"amount"`
}

// ValidateUpdateFrom memeriksa apakah patch boleh diterapkan pada invoice yang
// sedang berstatus current.
//
// Dipanggil DUA kali dengan sengaja: sekali di service supaya permintaan yang
// jelas salah ditolak cepat dengan pesan yang jelas, dan sekali lagi di dalam
// transaksi repository setelah barisnya dikunci. Yang kedua itu yang mengikat.
//
// Sebelumnya hanya ada pemeriksaan pertama, dan itu memvalidasi status yang
// dibaca SEBELUM transaksi dimulai. Dua permintaan bersamaan pada invoice
// `sent` — satu melunasi, satu membatalkan — sama-sama lolos, dan status
// akhirnya sekadar siapa yang menulis belakangan: invoice lunas bisa berakhir
// dibatalkan. Terukur: 11 dari 12 ronde.
func (s InvoiceStatus) ValidateUpdateFrom(in UpdateInvoiceInput) error {
	if in.Status != nil && !s.CanTransitionTo(*in.Status) {
		return fmt.Errorf("transisi status tidak diizinkan: %s → %s", s, *in.Status)
	}
	// Item yang sudah dikirim tercetak di dokumen Paper.id, dan dokumen itu
	// tidak bisa diubah. Mengubahnya di sini saja membuat kedua tagihan berbeda.
	if in.Rincian != nil && s != StatusDraft {
		return fmt.Errorf("item hanya bisa diubah selama invoice masih draft")
	}
	// Invoice lunas atau batal adalah catatan tertutup — nominal dan periodenya
	// tidak boleh ditulis ulang setelah fakta.
	if s == StatusPaid || s == StatusCancelled {
		if in.Amount != nil || in.DueDate != nil || in.PeriodStart != nil || in.PeriodEnd != nil {
			return fmt.Errorf("invoice berstatus %s tidak bisa diubah nominal/periodenya", s)
		}
	}
	return nil
}

// AjukanRenewalInput adalah body POST /invoices/renewal-submissions: invoice
// renewal lunas yang sudah diajukan finance ke BNI Global.
type AjukanRenewalInput struct {
	IDs []string `json:"ids"`
	// SubmittedAt kosong berarti hari ini. Diisi bila finance mencatat
	// pengajuan yang dilakukan pada hari sebelumnya.
	SubmittedAt *Date `json:"submittedAt"`
}

// MaxAjukanRenewal membatasi satu permintaan, sama seperti kiriman massal.
const MaxAjukanRenewal = 200

func (in AjukanRenewalInput) Validate(hariIni time.Time) error {
	switch {
	case len(in.IDs) == 0:
		return fmt.Errorf("ids wajib diisi")
	case len(in.IDs) > MaxAjukanRenewal:
		return fmt.Errorf("terlalu banyak invoice dalam satu permintaan (maksimal %d)", MaxAjukanRenewal)
	case in.SubmittedAt != nil && in.SubmittedAt.After(hariIni):
		return fmt.Errorf("tanggal pengajuan tidak boleh di masa depan")
	}
	return nil
}
