package importer

import (
	"cmp"
	"context"
	"fmt"
	"regexp"
	"strings"

	"github.com/syabanf/bni-finance/backend/internal/domain"
)

// Laporan ekspor BNI Connect, dibaca apa adanya.
//
// BNI Connect tidak mengekspor daftar member dengan kolom id; yang ada hanya
// NAMA. Tiga laporannya punya tata letak yang berbeda-beda, dan laporan Dues
// menumpuk EMPAT tabel di satu lembar (anggota aktif, anggota baru, anggota
// terlambat, anggota keluar), masing-masing dengan baris judul sendiri yang
// kolomnya tersebar di posisi berbeda. Pemeta judul generik hanya melihat
// baris pertama yang berisi, yaitu judul laporannya, dan berhenti di situ.
//
// Pembaca ini berjalan di seluruh lembar: setiap baris yang memuat "Member
// Name" (atau "First Name" + "Last Name") menjadi judul baru yang berlaku
// untuk baris-baris di bawahnya, sampai judul berikutnya. Baris pemisah dan
// tanggal parameter jatuh ke kolom nama yang kosong dan dilewati.
//
// Pencocokan ke member tersimpan memakai nama yang dinormalkan, DI DALAM
// chapter tujuan saja. Nama bukan kunci yang andal lintas chapter, tapi di
// dalam satu chapter BNI ia unik dalam praktiknya, dan laporan BNI Connect
// memang selalu per chapter. Yang tidak ketemu dibuat sebagai member baru
// dengan id turunan dari nama, deterministik supaya impor ulang laporan yang
// sama memperbarui baris yang sama alih-alih menggandakannya.

type laporanBNI string

const (
	laporanDues   laporanBNI = "Membership Dues Report"
	laporanRoster laporanBNI = "Chapter Roster Report"
	laporanLength laporanBNI = "Membership Length Report"
)

// barisBNI adalah satu member seperti yang muncul di laporan.
type barisBNI struct {
	Nomor      int
	Nama       string
	Industri   string
	Perusahaan string
	Telepon    string
	Email      string
	Status     string // sudah dipetakan ke member_status, atau kosong
	JatuhTempo string // YYYY-MM-DD atau kosong
	Bergabung  string // YYYY-MM-DD atau kosong
}

var stempelWaktu = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}`)

// deteksiBNIConnect mengenali laporan dari kombinasi judul kolomnya, di baris
// mana pun. Urutan pemeriksaannya tidak penting: ketiganya saling asing.
func deteksiBNIConnect(rows []sheetRow) (laporanBNI, bool) {
	for _, r := range rows {
		ada := map[string]bool{}
		for _, sel := range r {
			if n := normalJudul(sel); n != "" {
				ada[n] = true
			}
		}
		switch {
		case ada["membername"] && ada["duedate"]:
			return laporanDues, true
		case ada["membername"] && ada["classification"] && ada["phone"]:
			return laporanRoster, true
		case ada["firstname"] && ada["lastname"] && ada["cumulativestartdate"]:
			return laporanLength, true
		}
	}
	// Roster tanpa baris judul kolom dikenali dari judul laporannya.
	for _, r := range rows {
		for _, sel := range r {
			if strings.Contains(normalJudul(sel), "chapterrosterreport") {
				return laporanRoster, true
			}
		}
	}
	return "", false
}

// kolomRosterTanpaJudul dipakai untuk Roster yang tidak memuat baris judul
// kolom (ekspor BNI Connect Desember 2026): datanya langsung mengikuti baris
// parameter "Chapter:", dengan urutan nama, klasifikasi, perusahaan, telepon,
// lalu angka statistik. Ekspor yang lebih baru menyisipkan email di kolom
// kelima; kolom itu dibaca hanya bila isinya memang alamat email.
var kolomRosterTanpaJudul = map[string]int{"membername": 0, "classification": 1, "companyname": 2, "phone": 3, "email": 4}

// adalahJudulBNI melaporkan baris ini judul tabel, dan mengembalikan petanya.
func adalahJudulBNI(r sheetRow) (map[string]int, bool) {
	kolom := map[string]int{}
	for i, sel := range r {
		if n := normalJudul(sel); n != "" {
			if _, dup := kolom[n]; !dup {
				kolom[n] = i
			}
		}
	}
	_, nama := kolom["membername"]
	_, depan := kolom["firstname"]
	_, belakang := kolom["lastname"]
	if nama || (depan && belakang) {
		return kolom, true
	}
	return nil, false
}

func selBNI(r sheetRow, kolom map[string]int, nama string) string {
	i, ok := kolom[nama]
	if !ok || i >= len(r) {
		return ""
	}
	return strings.TrimSpace(r[i])
}

// tanggalBNI memotong "2027-05-01T00:00:00.000" menjadi "2027-05-01".
func tanggalBNI(v string) string {
	if stempelWaktu.MatchString(v) {
		return v[:10]
	}
	return ""
}

// statusBNI memetakan "Membership Status" BNI Connect ke member_status.
//
// Hanya dua nilai yang pernah terlihat di laporan sungguhan: Active dan
// Dropped. Yang lain dikembalikan kosong, yang berarti status tersimpan tidak
// disentuh; menebak pemetaan untuk nilai yang belum pernah dilihat adalah cara
// menonaktifkan member yang masih aktif.
func statusBNI(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "active":
		return string(domain.MemberActive)
	case "dropped", "expired":
		return string(domain.MemberInactive)
	}
	return ""
}

// bidangBNI mengambil cabang terakhir dari klasifikasi bertingkat
// "Computer & Programming > IT Consultants > IT Consultants".
func bidangBNI(klasifikasi string) string {
	bagian := strings.Split(klasifikasi, ">")
	return strings.TrimSpace(bagian[len(bagian)-1])
}

// bacaBNIConnect membaca seluruh tabel dalam laporan menjadi baris member.
func bacaBNIConnect(rows []sheetRow, jenis laporanBNI) []barisBNI {
	var out []barisBNI
	var kolom map[string]int
	posisi := false
	for i, r := range rows {
		if k, ok := adalahJudulBNI(r); ok {
			kolom, posisi = k, false
			continue
		}
		if jenis == laporanRoster && kolom == nil && len(r) > 0 && normalJudul(r[0]) == "chapter" {
			kolom, posisi = kolomRosterTanpaJudul, true
			continue
		}
		if kolom == nil {
			continue
		}
		// Tanpa judul kolom, hanya baris selengkap data yang dibaca, bukan
		// baris parameter lain seperti "Report Date:".
		if posisi && (len(r) < 4 || strings.HasSuffix(strings.TrimSpace(r[0]), ":")) {
			continue
		}
		nama := selBNI(r, kolom, "membername")
		if nama == "" {
			depan, belakang := selBNI(r, kolom, "firstname"), selBNI(r, kolom, "lastname")
			nama = strings.TrimSpace(depan + " " + belakang)
		}
		// Baris pemisah ("Late Members Since", tanggal parameter) jatuh ke
		// kolom nama yang kosong atau berisi stempel waktu.
		if nama == "" || stempelWaktu.MatchString(nama) {
			continue
		}
		b := barisBNI{Nomor: i + 1, Nama: nama}
		switch jenis {
		case laporanDues:
			b.Industri = selBNI(r, kolom, "industry")
			b.Status = statusBNI(selBNI(r, kolom, "membershipstatus"))
			b.JatuhTempo = tanggalBNI(selBNI(r, kolom, "duedate"))
			b.Bergabung = tanggalBNI(selBNI(r, kolom, "startdate"))
		case laporanRoster:
			b.Industri = bidangBNI(selBNI(r, kolom, "classification"))
			b.Perusahaan = selBNI(r, kolom, "companyname")
			b.Telepon = selBNI(r, kolom, "phone")
			if e := selBNI(r, kolom, "email"); strings.Contains(e, "@") {
				b.Email = e
			}
		case laporanLength:
			b.Bergabung = tanggalBNI(selBNI(r, kolom, "cumulativestartdate"))
		}
		out = append(out, b)
	}
	return out
}

var bukanAlnum = regexp.MustCompile(`[^a-z0-9]+`)

// idBNI menurunkan id member baru dari chapter dan namanya.
//
// Deterministik, bukan acak: laporan yang sama diimpor dua kali harus
// menyentuh baris yang sama. Awalan "bc-" menandai asalnya, supaya id dari
// sinkronisasi BNI VM dan id dari laporan BNI Connect tidak pernah bertabrakan.
func idBNI(chapter, nama string) string {
	slug := strings.Trim(bukanAlnum.ReplaceAllString(strings.ToLower(nama), "-"), "-")
	if len(slug) > 40 {
		slug = strings.TrimRight(slug[:40], "-")
	}
	return "bc-" + strings.TrimPrefix(chapter, "ch-") + "-" + slug
}

// membersBNIConnect adalah jalur impor member untuk laporan BNI Connect.
func (s *Service) membersBNIConnect(ctx context.Context, rows []sheetRow, jenis laporanBNI,
	format Format, terapkan bool, opsi Opsi) (*Hasil, error) {

	chapters, err := s.repo.ChapterRows(ctx)
	if err != nil {
		return nil, err
	}
	// Tanpa chapter tujuan, chapternya dibaca dari baris parameter laporan.
	// Chapter yang belum ada disiapkan di sini dan baru ditulis saat Terapkan.
	chapterBaru := false
	tujuan, ada := chapters[opsi.Chapter]
	switch {
	case opsi.Chapter == "":
		c, baru, err := chapterDariLaporan(rows, chapters)
		if err != nil {
			return nil, err
		}
		tujuan, opsi.Chapter, chapterBaru = c, c.ID, baru
	case !ada:
		return nil, fmt.Errorf("chapter %q tidak ada", opsi.Chapter)
	}
	// Chapter lama yang nama tampilnya masih "BNI …" ikut ditulis ulang dengan
	// nama lengkap saat laporannya diimpor, supaya tidak ada dua bentuk nama
	// berdampingan di daftar chapter.
	namaLama := tujuan.DisplayName
	tujuan.DisplayName = domain.PanjangkanBNI(tujuan.DisplayName)
	tulisChapter := chapterBaru || tujuan.DisplayName != namaLama
	// Laporan menyebut chapternya di baris parameter ("Chapter: Supreme").
	// Karena barisnya sendiri tidak membawa chapter, berkas chapter A yang
	// diunggah ke tujuan B akan menempelkan seluruh namanya ke B tanpa satu
	// pun penolakan. Ditolak di sini, sebelum pratinjau sempat terlihat wajar.
	if nama := chapterLaporan(rows); nama != "" && !samaChapter(nama, tujuan) {
		return nil, fmt.Errorf("laporan ini milik chapter %q, sedangkan chapter tujuan %q; "+
			"pilih chapter %s sebagai tujuan, atau tambahkan dulu di halaman Chapter bila belum ada",
			nama, cmp.Or(tujuan.DisplayName, tujuan.Name, tujuan.ID), nama)
	}
	tersimpan, err := s.repo.MemberRows(ctx)
	if err != nil {
		return nil, err
	}
	// Indeks nama hanya untuk chapter tujuan. Nama yang sama di chapter lain
	// adalah orang lain, atau setidaknya bukan urusan impor ini.
	perNama := map[string]MemberRow{}
	for _, m := range tersimpan {
		if m.ChapterID == opsi.Chapter {
			perNama[kunciNamaBNI(m.Name)] = m
		}
	}
	dipakai := map[string]bool{}

	hasil := &Hasil{Format: format, Jenis: JenisMember, Chapter: &ChapterHasil{
		ID:   tujuan.ID,
		Nama: cmp.Or(tujuan.DisplayName, tujuan.Name, tujuan.ID),
		Baru: chapterBaru,
	}}
	hasil.Peringatan = append(hasil.Peringatan, fmt.Sprintf(
		"Laporan Business Network International Connect (%s). Member dicocokkan lewat NAMA di chapter %s; yang belum ada dibuat baru dengan id bc-…",
		jenis, hasil.Chapter.Nama))
	if jenis == laporanLength {
		hasil.Peringatan = append(hasil.Peringatan,
			"Kolom Recent Length dan Recent Start date tidak disimpan — sistem ini hanya mencatat satu tanggal bergabung")
	}

	var tulis []MemberRow
	terlihat := map[string]int{}
	for _, br := range bacaBNIConnect(rows, jenis) {
		b := Baris{Nomor: br.Nomor, Nama: br.Nama}
		kunci := kunciNamaBNI(br.Nama)
		if n := terlihat[kunci]; n > 0 {
			b.Tindakan = TindakanDitolak
			b.Alasan = fmt.Sprintf("nama %q sudah muncul di baris %d", br.Nama, n)
			hasil.Ditolak++
			hasil.Baris = append(hasil.Baris, b)
			continue
		}
		terlihat[kunci] = br.Nomor

		lama, ada := perNama[kunci]
		if !ada {
			if m, ok := namaTermuat(kunci, perNama, dipakai); ok {
				lama, ada = m, true
				hasil.Peringatan = append(hasil.Peringatan, fmt.Sprintf(
					"baris %d: %q dicocokkan dengan member %q karena seluruh kata salah satunya termuat di yang lain",
					br.Nomor, br.Nama, m.Name))
			}
		}
		if ada {
			dipakai[lama.ID] = true
		}
		row := MemberRow{
			ChapterID:     opsi.Chapter,
			Name:          br.Nama,
			Email:         br.Email,
			Phone:         br.Telepon,
			Company:       br.Perusahaan,
			BusinessField: br.Industri,
			RenewalDate:   br.JatuhTempo,
			JoinedDate:    br.Bergabung,
		}
		switch {
		case ada:
			row.ID = lama.ID
			// Nama tersimpan dipertahankan. Roster menambahkan nama panggilan
			// dalam kurung, Dues tidak; menulis ulang nama setiap kali salah
			// satunya diimpor hanya membuat namanya bolak-balik.
			row.Name = lama.Name
			// Status hanya berubah bila laporannya menyebutkannya. Roster dan
			// Length tidak punya kolom status, dan impor dari keduanya tidak
			// boleh menyalakan atau mematikan keanggotaan siapa pun.
			row.Status = lama.Status
			if br.Status != "" {
				row.Status = br.Status
			}
			b.Perubahan = bedaMember(lama, row)
			if len(b.Perubahan) == 0 {
				b.Tindakan = TindakanSama
				hasil.Sama++
			} else {
				b.Tindakan = TindakanDiperbarui
				hasil.Diperbarui++
			}
		default:
			row.ID = idBNI(opsi.Chapter, br.Nama)
			row.Status = opsi.StatusBawaan
			if br.Status != "" {
				row.Status = br.Status
			}
			b.Tindakan = TindakanBaru
			hasil.Baru++
		}
		b.ID = row.ID
		tulis = append(tulis, row)
		hasil.Baris = append(hasil.Baris, b)
	}

	hasil.Total = len(hasil.Baris)
	if terapkan && len(tulis) > 0 {
		// Chapter lebih dulu: member merujuknya. Bila penulisan member gagal,
		// chapternya tetap ada, dan unggahan ulang akan mencocokkannya.
		if tulisChapter {
			if err := s.repo.UpsertChapters(ctx, []ChapterRow{tujuan}); err != nil {
				return nil, err
			}
		}
		if err := s.repo.UpsertMembers(ctx, tulis); err != nil {
			return nil, err
		}
		hasil.Diterapkan = true
	}
	return hasil, nil
}

// chapterLaporan mengambil nama chapter dari baris parameter laporan BNI
// Connect ("Chapter:" lalu namanya di sel berikutnya yang berisi). Kosong bila
// laporan tidak memuatnya.
func chapterLaporan(rows []sheetRow) string {
	for _, r := range rows {
		for i, v := range r {
			if !strings.EqualFold(strings.TrimSpace(v), "Chapter:") {
				continue
			}
			for _, w := range r[i+1:] {
				if w = strings.TrimSpace(w); w != "" {
					return w
				}
			}
		}
	}
	return ""
}

// chapterDariLaporan mencari chapter yang disebut laporan di antara chapter
// tersimpan. Bila belum ada, ia menyiapkan baris baru dengan aturan yang sama
// dengan Tambah Chapter (id "ch-…", nama tampil domain.AwalanChapter + nama)
// dan wilayah dari kolom Region laporan.
func chapterDariLaporan(rows []sheetRow, chapters map[string]ChapterRow) (ChapterRow, bool, error) {
	nama := chapterLaporan(rows)
	if nama == "" {
		return ChapterRow{}, false, fmt.Errorf("laporan ini tidak menyebut chapternya; pilih chapter tujuan dulu, lalu unggah lagi")
	}
	var cocok []ChapterRow
	for _, c := range chapters {
		if samaChapter(nama, c) {
			cocok = append(cocok, c)
		}
	}
	switch len(cocok) {
	case 0:
	case 1:
		return cocok[0], false, nil
	default:
		return ChapterRow{}, false, fmt.Errorf("laporan chapter %q cocok dengan %d chapter tersimpan; pilih chapter tujuan dulu, lalu unggah lagi",
			nama, len(cocok))
	}
	inti := domain.IntiChapter(nama)
	slug := strings.Trim(bukanAlnum.ReplaceAllString(strings.ToLower(inti), "-"), "-")
	if slug == "" {
		return ChapterRow{}, false, fmt.Errorf("nama chapter %q di laporan tidak bisa dipakai; pilih chapter tujuan dulu", nama)
	}
	return ChapterRow{
		ID:          "ch-" + slug,
		Name:        inti,
		DisplayName: domain.AwalanChapter + inti,
		AreaName:    nilaiParameter(rows, "Region"),
	}, true, nil
}

// nilaiParameter membaca blok "Running User | Run At | Country | Region |
// Chapter" di kepala laporan: nilai kolom itu ada di baris tepat di bawah
// judulnya, pada posisi yang sama.
func nilaiParameter(rows []sheetRow, judul string) string {
	for i, r := range rows[:max(len(rows)-1, 0)] {
		for j, v := range r {
			if strings.EqualFold(strings.TrimSpace(v), judul) && j < len(rows[i+1]) {
				return strings.TrimSpace(rows[i+1][j])
			}
		}
	}
	return ""
}

// samaChapter mencocokkan nama chapter di laporan dengan chapter tujuan lewat
// id, nama, atau nama tampilnya, lewat domain.KunciChapter.
func samaChapter(laporan string, c ChapterRow) bool {
	n := domain.KunciChapter(laporan)
	return n != "" && (n == domain.KunciChapter(c.ID) || n == domain.KunciChapter(c.Name) ||
		n == domain.KunciChapter(c.DisplayName))
}

var dalamKurung = regexp.MustCompile(`\([^)]*\)`)

// kunciNamaBNI adalah kunci pencocokan nama dari laporan BNI Connect: huruf
// kecil, spasi dirapikan, dan bagian dalam kurung dibuang. Roster menulis
// nama panggilan dalam kurung ("Nama Lengkap (Panggilan)"), Dues tidak.
func kunciNamaBNI(s string) string {
	return domain.KunciNamaMember(dalamKurung.ReplaceAllString(s, " "))
}

// namaTermuat mencari satu-satunya member yang seluruh kata namanya termuat di
// nama laporan, atau sebaliknya, misalnya nama dengan gelar tambahan. Hanya
// berlaku untuk nama minimal dua kata dan bila tepat satu calon yang belum
// dipakai baris lain; selebihnya dianggap orang lain.
func namaTermuat(kunci string, perNama map[string]MemberRow, dipakai map[string]bool) (MemberRow, bool) {
	kata := strings.Fields(kunci)
	var calon []MemberRow
	for k, m := range perNama {
		if dipakai[m.ID] {
			continue
		}
		lain := strings.Fields(k)
		if (len(lain) >= 2 && semuaTermuat(lain, kata)) || (len(kata) >= 2 && semuaTermuat(kata, lain)) {
			calon = append(calon, m)
		}
	}
	if len(calon) != 1 {
		return MemberRow{}, false
	}
	return calon[0], true
}

func semuaTermuat(sebagian, semua []string) bool {
	ada := map[string]bool{}
	for _, k := range semua {
		ada[k] = true
	}
	for _, k := range sebagian {
		if !ada[k] {
			return false
		}
	}
	return true
}
