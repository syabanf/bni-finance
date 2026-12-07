package domain

import (
	"fmt"
	"strings"
	"time"
)

type MemberStatus string

const (
	MemberActive   MemberStatus = "active"
	MemberInactive MemberStatus = "inactive"
	MemberPending  MemberStatus = "pending"
	// MemberVisitor adalah tamu yang datang ke pertemuan tapi BELUM mendaftar.
	//
	// Ia dicatat supaya bisa diundang lagi dan diikuti sampai menjadi anggota.
	// Yang tidak boleh terjadi: ia ikut tertagih. Lihat BolehDitagih.
	MemberVisitor MemberStatus = "visitor"
	// MemberNewMember adalah anggota baru: dibuat lewat "Tambah Member", atau
	// visitor yang sudah melunasi pendaftaran. Menjadi active saat renewal
	// pertamanya lunas. Lihat member.NaikkanStatusSetelahLunas.
	MemberNewMember MemberStatus = "new_member"
)

// SemuaStatusMember adalah daftar lengkapnya, dan satu-satunya sumbernya.
//
// Valid() dan tes klasifikasi membacanya dari sini, jadi status yang
// ditambahkan tanpa memutuskan perlakuannya akan memerahkan tes — bukan
// diam-diam ikut aturan yang kebetulan berlaku.
var SemuaStatusMember = []MemberStatus{
	MemberActive, MemberInactive, MemberPending, MemberVisitor, MemberNewMember,
}

func (s MemberStatus) Valid() bool {
	for _, v := range SemuaStatusMember {
		if s == v {
			return true
		}
	}
	return false
}

// BolehDitagih melaporkan orang berstatus ini boleh menerima tagihan bertipe t.
//
// Pendaftaran hanya untuk yang belum menjadi anggota (visitor dan pending);
// renewal hanya untuk yang sudah (active dan inactive). Member yang
// keanggotaannya lewat tetap diperpanjang, bukan didaftarkan ulang, karena ia
// pernah bergabung dan riwayat periodenya menyambung dari sana.
//
// DITULIS SEBAGAI SWITCH YANG MENYEBUT SETIAP STATUS, bukan sebagai
// `!= MemberVisitor`. Bentuk negatif membuat status yang ditambahkan nanti
// otomatis ikut tertagih, diam-diam, tanpa seorang pun memutuskannya. Di sini
// yang tidak disebut jatuh ke `false`, dan tes memaksa setiap status punya
// keputusan tertulis untuk kedua tipe.
//
// Arah gagalnya dipilih sengaja: tagihan yang tidak terbit hanya perlu
// diperbaiki; tagihan yang terlanjur terkirim dengan tipe yang salah tidak bisa
// ditarik kembali dari kotak masuk penerimanya.
func (s MemberStatus) BolehDitagih(t InvoiceType) bool {
	switch s {
	case MemberActive, MemberInactive:
		return t == TypeRenewal
	case MemberVisitor, MemberPending:
		return t == TypeRegistration
	case MemberNewMember:
		// Keduanya: pendaftaran bagi yang dibuat lewat "Tambah Member" dan
		// belum membayar biaya bergabung, renewal saat tahun pertamanya habis.
		// Pendaftaran kedua dicegah di invoice.Repository.Create.
		return t == TypeRegistration || t == TypeRenewal
	}
	return false
}

// Member mirrors the `members` table. Chapter is populated from a LEFT JOIN so
// list views don't need a second round-trip — same shape as the frontend's
// MemberWithChapter.
type Member struct {
	ID            string       `json:"id"`
	ChapterID     string       `json:"chapterId"`
	Name          string       `json:"name"`
	Email         *string      `json:"email,omitempty"`
	Phone         *string      `json:"phone,omitempty"`
	Company       *string      `json:"company,omitempty"`
	BusinessField *string      `json:"businessField,omitempty"`
	Status        MemberStatus `json:"status"`

	// Nullable in the schema, so these are `null` rather than absent — the
	// TypeScript type is `string | null`.
	JoinedDate  *Date `json:"joinedDate"`
	RenewalDate *Date `json:"renewalDate"`

	SyncedAt time.Time `json:"syncedAt"`

	// Pengajuan perpanjangan untuk jatuh tempo yang sekarang. Kosong bila
	// belum diajukan, atau bila tandanya untuk jatuh tempo sebelumnya.
	ExtensionSubmittedAt *Date   `json:"extensionSubmittedAt"`
	ExtensionSubmittedBy *string `json:"extensionSubmittedBy"`

	// Terisi bila member dihapus (diarsipkan). Member arsip tidak tampil di
	// daftar dan tidak bisa ditagih, tetapi riwayatnya tetap utuh.
	ArchivedAt *time.Time `json:"archivedAt"`
	ArchivedBy *string    `json:"archivedBy"`

	Chapter *Chapter `json:"chapter,omitempty"`
}

// JendelaPengajuan adalah jarak jatuh tempo terjauh yang masuk daftar
// Pengajuan Perpanjangan.
const JendelaPengajuan = "6 months"

// HasilPengajuan melaporkan berapa member yang ditandai dan dilewati.
type HasilPengajuan struct {
	Ditandai int `json:"ditandai"`
	Dilewati int `json:"dilewati"`
}

// RenewalDueMember is a member whose membership is about to lapse.
type RenewalDueMember struct {
	Member
	DaysUntilDue int `json:"daysUntilDue"`
}

type CreateMemberInput struct {
	ID            *string       `json:"id"`
	ChapterID     string        `json:"chapterId"`
	Name          string        `json:"name"`
	Email         *string       `json:"email"`
	Phone         *string       `json:"phone"`
	Company       *string       `json:"company"`
	BusinessField *string       `json:"businessField"`
	Status        *MemberStatus `json:"status"`
	JoinedDate    *Date         `json:"joinedDate"`
	RenewalDate   *Date         `json:"renewalDate"`
}

func (in CreateMemberInput) Validate() error {
	switch {
	case in.ChapterID == "":
		return fmt.Errorf("chapterId wajib diisi")
	case in.Name == "":
		return fmt.Errorf("name wajib diisi")
	case in.Status != nil && !in.Status.Valid():
		return fmt.Errorf("status harus 'active', 'inactive', 'pending', atau 'visitor'")
	}
	return nil
}

type UpdateMemberInput struct {
	ChapterID     *string       `json:"chapterId"`
	Name          *string       `json:"name"`
	Email         *string       `json:"email"`
	Phone         *string       `json:"phone"`
	Company       *string       `json:"company"`
	BusinessField *string       `json:"businessField"`
	Status        *MemberStatus `json:"status"`
	JoinedDate    *Date         `json:"joinedDate"`
	RenewalDate   *Date         `json:"renewalDate"`
}

func (in UpdateMemberInput) Validate() error {
	switch {
	case in.Name != nil && *in.Name == "":
		return fmt.Errorf("name tidak boleh kosong")
	case in.ChapterID != nil && *in.ChapterID == "":
		return fmt.Errorf("chapterId tidak boleh kosong")
	case in.Status != nil && !in.Status.Valid():
		return fmt.Errorf("status harus 'active', 'inactive', 'pending', atau 'visitor'")
	}
	return nil
}

// MemberFilter drives GET /members.
type MemberFilter struct {
	ChapterID string
	City      string
	// Pengajuan: "pending" = member aktif yang jatuh tempo dalam
	// JendelaPengajuan dan belum diajukan; "done" = sudah diajukan untuk
	// jatuh tempo sekarang.
	Pengajuan   string
	Status      string
	Search      string
	RenewalFrom string
	RenewalTo   string
	// IDs membatasi ke member tertentu. Dipakai halaman invoice dan pembayaran
	// untuk mengambil nama member yang tampil di satu halaman saja, bukan
	// seluruh direktori.
	IDs []string
	// Kelompok: "member" (sudah atau pernah jadi anggota) atau "visitor"
	// (tamu dan yang pendaftarannya masih diproses).
	Kelompok string
	// Kontak: "no-phone", "no-email", atau "no-contact" (tanpa keduanya).
	Kontak string
	// PunyaJatuhTempo menyisakan member yang renewal_date-nya terisi.
	PunyaJatuhTempo bool
	// Arsip menampilkan HANYA member yang dihapus (diarsipkan). Bawaannya
	// daftar tidak memuat mereka.
	Arsip  bool
	Limit  int
	Offset int
}

// KelompokMemberValid dan KontakMemberValid menjaga nilai saringan yang
// dikenal, supaya salah ketik dijawab 400 dan bukan diam-diam diabaikan.
func KelompokMemberValid(s string) bool { return s == "" || s == "member" || s == "visitor" }

func KontakMemberValid(s string) bool {
	return s == "" || s == "no-phone" || s == "no-email" || s == "no-contact"
}

// KunciNamaMember menyamakan "Anasthasia  Winna" dan "anasthasia winna".
func KunciNamaMember(s string) string {
	return strings.Join(strings.Fields(strings.ToLower(s)), " ")
}
