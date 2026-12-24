# Feedback Klien

Catatan setiap masukan dari klien, jawabannya, dan statusnya. Dokumen ini dipakai untuk
tiga hal: menjawab klien dengan kalimat yang sama setiap kali, melihat apa yang masih
menunggu keputusan, dan menelusuri masukan mana yang menghasilkan perubahan apa.

## Cara memakai

1. Masukan baru masuk sebagai **putaran** baru di bagian atas, dengan tanggal diterimanya.
2. Setiap butir mendapat nomor (`F-03`), satu status, dan jawaban yang bisa disalin ke klien.
3. Butir yang butuh keputusan menuliskan pertanyaannya dan pilihan yang tersedia.
4. Saat butir selesai, tautkan PR-nya dan ubah statusnya. Butirnya tidak dihapus.

| Status | Arti |
| --- | --- |
| `sudah ada` | Fiturnya sudah tersedia. Yang dibutuhkan klien adalah petunjuk tempatnya |
| `selesai` | Dikerjakan karena masukan ini, sudah di `main` |
| `dikerjakan` | Sedang dikerjakan, ada PR terbuka |
| `menunggu keputusan` | Tidak bisa dikerjakan sebelum pertanyaannya dijawab |
| `tidak dikerjakan` | Sengaja tidak dibuat, dengan alasannya |

---

## Putaran 2 Desember 2026

Masukan setelah Paper.id tersambung.

| No | Masukan | Penyebab | Perbaikan |
| --- | --- | --- | --- |
| F-26 | Setelah dikonfirmasi renewal, tidak bisa langsung buat invoice | Jawaban Diterima langsung membuat invoice; bila pengiriman ke Paper.id gagal, invoice tetap draft dan barisnya tidak punya aksi | Konfirmasi Renewal: admin mendapat **Buat invoice** (Diterima tanpa invoice) dan **Kirim invoice** (draft) per baris |
| F-27 | Kurs tidak terupdate otomatis | Worker memeriksa KMK sekali sehari; situs Kemenkeu kadang tidak menjawab, jadi satu kegagalan menahan kurs sehari | Worker KMK dihapus (3 Desember): admin mengisi kurs sendiri di Pengaturan → Biaya → Kurs, dan Rupiah dihitung ulang saat disimpan |
| F-28 | Buat Invoice: daftar chapter dan member kosong | Formulir hanya memuat member yang boleh ditagih tipe itu; bawaannya Pendaftaran, dan member hasil impor sudah aktif | Semua member dan chapter tampil; yang belum bisa ditagih terkunci dengan alasannya |
| F-29 | Ubah peran MC/ST juga bisa mengubah email | Belum ada | Dialog Ubah Peran punya kolom email; diubah dalam transaksi yang sama, email ganda ditolak |
| F-30 | Buat invoice dari Konfirmasi Renewal masih bolak-balik (3 Desember) | Tombol Buat invoice membuka formulir Buat Invoice, lalu admin kembali ke Konfirmasi Renewal | Buat invoice di baris dan Buat Invoice (n) di atas daftar langsung menerbitkan dan mengirim invoice lewat Paper.id tanpa pindah halaman, walau invoice otomatis mati |
| F-31 | Berhasil atau gagal kirim ke Paper.id, pengguna harus diberi tahu (3 Desember) | Notifikasi gagal hilang setelah 3,8 detik; hasil campuran tampil sebagai satu pesan biru; beberapa aksi massal tidak menyebut alasan gagal | Notifikasi gagal menetap sampai ditutup; aksi massal menampilkan notifikasi hijau untuk yang berhasil dan merah untuk yang gagal beserta nama dan alasannya |
| F-32 | Email aplikasi dimatikan dulu, invoice cukup lewat Paper.id (3 Desember) | Aplikasi mengirim email OTP, reset kata sandi, dan pemberitahuan renewal ke MC lewat Resend | Sakelar `MAIL_AKTIF`, bawaannya mati. OTP dilewati, reset kata sandi lewat admin di halaman Pengguna, MC melihat daftar di Konfirmasi Renewal. `MAIL_AKTIF=true` menyalakannya lagi |
| F-33 | Email dipakai lagi (4 Desember) | F-32 mematikan email aplikasi | Bawaan `MAIL_AKTIF` kembali menyala: OTP, reset kata sandi, dan email renewal ke MC berjalan lagi. `MAIL_AKTIF=false` tetap bisa mematikannya |
| F-34 | Halaman laporan khusus ST dan MC, hanya tampilan (4 Desember) | Laporan ST (F-15) dan MC (F-16) baru berupa jumlah per periode dan per chapter di tab Renewal | Menu Laporan Chapter untuk ST dan MC, sesuai brief 30 November butir 3 dan 4. ST melihat member yang sudah dan belum bayar beserta nominalnya; MC melihat member per jawaban (belum dijawab, diterima, ditolak, belum pasti). Tanpa tombol aksi atau unduhan |
| F-35 | Laporan Renewal per orang, bukan hanya ringkasan, dan dikirim ke email ST (7 Desember) | Tab Renewal hanya berisi ringkasan per periode dan per chapter | Bagian Per member (jawaban MC, status bayar, nomor invoice), hanya untuk dilihat. Tombol Kirim ke email ST mengirim laporan per member ke akun ST tiap chapter (admin dan ST) |
| F-36 | Centang di Konfirmasi Renewal masih bug; ST tidak boleh mengelola (7 Desember) | Baris yang sudah dijawab tetap bercentang tapi mati, dan baris Diterima tidak bisa dipilih untuk ditagih | Centang hanya di baris yang bisa ditindak: belum dijawab (MC, admin) dan Diterima tanpa invoice (admin, untuk Buat invoice massal). ST tidak punya centang maupun tombol aksi |
| F-37 | Void diganti Hapus (7 Desember) | Istilah Void tidak dikenal pengguna | Tombol, tab, pesan, dan riwayat invoice memakai Hapus/Dihapus. Nilai tersimpan di basis data tetap |
| F-38 | Hapus member belum bisa (7 Desember) | Tombol Hapus mati untuk member yang pernah punya invoice | Hapus mengarsipkan: member hilang dari daftar, laporan renewal, dan pilihan invoice, invoice dan pembayarannya tetap. Pulihkan dari saringan Dihapus. Invoice draft atau belum dibayar menahan Hapus |
| F-39 | Konfirmasi Renewal tidak bisa multiple select; filter Laporan Renewal per tab (7 Desember) | F-36 menyembunyikan centang di baris yang sudah dijawab, jadi daftar yang semuanya terjawab tidak bisa dipilih | Semua baris bisa dicentang. Aksi massal: Diterima, Tolak, Belum pasti (mengganti jawaban diminta konfirmasi), Buat invoice, dan Kirim invoice. Tab Per member punya saringan nama, jawaban MC, dan status bayar; tab Per periode dan Per chapter punya kolom cari |
| F-40 | Tombol kirim ke ST yang hanya view, dan tampilan ST yang hanya view (7 Desember) | Kirim ke email ST baru ada di Laporan; admin tidak bisa melihat halaman seperti ST melihatnya | Konfirmasi Renewal mendapat tombol Kirim ke ST (daftar per member ke email ST, hanya untuk dilihat) dan sakelar Tampilan ST untuk admin: tanpa centang, tombol aksi, Minta Konfirmasi, dan Kelola Periode |
| F-41 | Dua tombol: Kirim ke ST dan Konfirmasi MC (7 Desember) | Tombol yang mengirim permintaan ke MC bernama Minta Konfirmasi | Tombol itu bernama Konfirmasi MC, berdampingan dengan Kirim ke ST. Sakelar Tampilan ST tetap ada |
| F-42 | Tambah tab Pendataan ST di Konfirmasi Renewal (7 Desember) | Tampilan ST berupa sakelar di kepala halaman | Tab Pendataan ST (admin) di antara Konfirmasi MC dan Pengajuan Perpanjangan: daftar seperti yang dilihat ST, hanya untuk dilihat, dengan tombol Kirim ke ST. Sakelar Tampilan ST dihapus |
| F-43 | Hapus invoice dari halaman detail, dan invoice Dibatalkan juga bisa dihapus (8 Desember) | Hapus hanya ada di aksi massal Semua Invoice, untuk invoice belum dibayar; lencana invoice yang dihapus tetap berbunyi Dibatalkan | Tombol Hapus Invoice di detail invoice. Invoice Dibatalkan bisa dihapus dari detail maupun aksi massal, pindah ke tab Dihapus, dan alasan pembatalan lamanya tercatat di riwayat. Lencananya berbunyi Dihapus |
| F-44 | Invoice yang dihapus tidak usah tampil di daftar (8 Desember) | Invoice yang dihapus pindah ke tab Dihapus di Semua Invoice | Invoice yang dihapus hilang dari semua daftar invoice, ringkasan, laporan, dan riwayat invoice member; tab Dihapus ditiadakan. Barisnya tetap di basis data untuk jejak audit. Hapus dari detail invoice kembali ke Semua Invoice |
| F-45 | Hapus invoice gagal: Paper.id menolak (Internal Server Error), pesannya menyebut id panjang (8 Desember) | Paper.id menjawab 500 saat diminta menghapus dokumen satu invoice; baris yang gagal tidak membawa nomor invoice | Pesan gagal menyebut nomor invoice. Bila Paper.id menolak, aplikasi menawarkan Hapus di sistem saja; riwayat mencatat bahwa dokumen Paper.id perlu dihapus manual dari dashboard Paper.id |
| F-46 | Cara menambah denda keterlambatan, dan menu edit item pada invoice (14 Desember) | Ubah Draft hanya menyunting total; pengaturan denda ada tetapi hasilnya tidak pernah masuk ke invoice | Ubah Draft menyunting item: ubah nama dan nominal, tambah, hapus. Bila denda menyala di Pengaturan, worker mencatat denda invoice yang telat; admin menekan Tagih Denda untuk mengirim tagihan baru beserta dendanya |
| F-47 | Laporan Renewal, tab Per member: tambah saringan chapter (24 Desember) | Saringan chapter hanya ada di baris Saring paling atas | Saringan chapter tampil juga di baris saringan Per member. Keduanya satu pilihan: mengubah yang satu mengubah yang lain |
| F-48 | Laporan Keuangan: apakah tampilannya enak bila datanya sudah banyak (24 Desember) | Dengan 3.000 invoice halamannya sekitar 10 layar; Konfirmasi MC dan Laporan Pengiriman mengabaikan saringan chapter dan kota; Tren Bulanan berhenti di 12 bulan | Ringkasan di atas, tabel panjang jadi tiga tab dengan pencarian, saringan di satu tempat berlaku untuk semua bagian, nama chapter dipendekkan, tren memuat semua bulan |
| F-49 | Laporan Keuangan: laporan-laporannya dibuat tab (24 Desember) | Tren, metode pembayaran, dan Rincian per Chapter masih bertumpuk di atas tabel | Kartu angka tetap di atas; Ringkasan, Per Chapter, Detail Invoice, Konfirmasi MC, dan Pengiriman masing-masing satu tab |

## Putaran 30 November 2026

Sumber: daftar masukan klien dan lembar rincian biaya dari Bu Noni. Keputusan atas butir yang
berbenturan dengan putaran sebelumnya diambil pada hari yang sama.

Butir berstatus `selesai` masuk lewat [PR #120](https://github.com/syabanf/bni-finance/pull/120).

### Ringkasan

| No | Masukan | Status |
| --- | --- | --- |
| F-13 | Tambah member dengan dropdown chapter dan bidang usaha, dari master data | `selesai` |
| F-14 | Konfirmasi MC bisa untuk beberapa chapter | `sudah ada` |
| F-15 | Laporan ST: mana yang sudah dan belum bayar | `selesai` |
| F-16 | Laporan MC: approval | `selesai` |
| F-17 | MC yang mencentang, ST hanya melihat | `selesai` |
| F-18 | MC klik Diterima, invoice otomatis dibuat dan dikirim | `selesai` |
| F-19 | Peran Admin, MC, ST: ada yang nasional, ada yang per chapter | `sudah ada` |
| F-20 | Ringkasan renewal dan tolak per periode | `selesai` |
| F-21 | Void invoice yang belum dibayar, massal, tanpa alasan, ikut dihapus di Paper.id | `selesai` |
| F-22 | Filter periode di pembayaran dan invoice | `selesai` |
| F-23 | Filter lama keanggotaan: aktif atau tidak, dan lamanya | `selesai` |
| F-24 | Invoice atas nama PT atau perseorangan, dipilih saat kirim, bawaan pribadi | `selesai` |
| F-25 | Nominal dirinci sesuai lembar rincian Bu Noni | `sudah ada` |

Tambahan pada hari yang sama: klien meminta setiap fitur ini punya pengaturan, halaman
Pengaturan dipisah per tab, filter periode di semua halaman, rincian biaya disusun seperti
lembar Bu Noni, dan Laporan yang lebih lengkap. Semuanya masuk lewat PR berikutnya; lihat
bagian "Pengaturan alur renewal dan saringan periode" di `docs/OVERVIEW.md`.

Putaran susulan pada hari yang sama:

- **Biaya per tab.** Kartu Biaya dibagi menjadi tab Biaya Pendaftaran, Biaya Renewal, Kurs,
  dan Catatan. Tab pertama membuka rincian komponen. Selama **Pakai rincian** mati, harga
  satu angka yang masih dipakai invoice tampil di bawah rinciannya.
- **Konfirmasi Renewal dan Pengajuan BNI Global digabung.** Pengajuan menjadi tab khusus admin
  di halaman Konfirmasi Renewal. Alamat lama `/renewal/submissions` diarahkan ke tab itu.
- **MC menyusun daftar.** Lihat F-17.
- **Filter laporan.** Laporan punya saringan chapter di samping periode, berlaku untuk
  ketiga tab.
- **Filter void.** Semua Invoice punya tab **Void**, terpisah dari Dibatalkan.
- **Filter kota.** Setiap halaman yang punya saringan chapter kini juga punya saringan kota,
  dari kota chapter: Semua Invoice, Pembayaran, Bukti Bayar, Member, Lama Keanggotaan,
  Konfirmasi Renewal dan Pengajuan, Perlu Tindakan, serta Laporan. Memilih kota menyempitkan
  daftar chapter ke chapter di kota itu.
- **Pengajuan perpanjangan.** Tab Pengajuan di Konfirmasi Renewal kini berisi member aktif yang
  masa keanggotaannya habis paling lambat 6 bulan lagi, dari jatuh tempo hasil impor Membership
  Dues. Admin mencentang lalu menandai **sudah diajukan**; sistem hanya mencatat tanggal dan
  pengajunya. Tanda itu gugur sendiri saat renewal lunas memajukan jatuh tempo. Pengajuan per
  invoice ke BNI Global tidak lagi ada di tampilan.
- **Seed Grow dan Rise.** Laporan BNI Connect chapter Grow dan Rise (1 Desember 2026) diimpor
  lewat Impor Data ke basis data lokal; berkas aslinya disimpan di `.trial-bnic/` dan tidak
  di-commit. Seed publik `db/seeds/2026-12-01-grow-rise.sql` dan Data Contoh memakai jumlah,
  industri, dan jatuh tempo yang sama dengan nama dan kontak fiktif. Impor ini juga menemukan
  bahwa Chapter Roster Report versi Desember tidak lagi memuat baris judul kolom; importer kini
  mengenalinya dari judul laporan dan membaca kolomnya menurut posisi.
- **Hanya data hasil impor.** `db/init.sql` tidak lagi mengisi chapter, member, atau invoice
  contoh; data contoh pindah ke `db/seeds/2026-01-01-data-contoh-awal.sql` untuk lingkungan
  lokal. Untuk produksi yang sudah berisi data contoh, `db/bersihkan-selain-impor.sql` menghapus
  semua data bisnis kecuali member hasil impor (id `bc-`) di Grow dan Rise, dalam satu
  transaksi, dan berhenti tanpa mengubah apa pun bila impor belum dilakukan.
- **Roster versi kedua (1 Desember 2026).** Roster terbaru menambah kolom email dan menulis
  nama panggilan dalam kurung, sehingga nama di Roster tidak lagi sama persis dengan nama di
  Dues. Importer kini mengabaikan bagian dalam kurung saat mencocokkan, mencocokkan nama yang
  memuat nama lain bila calonnya tepat satu (dan menyebutnya di pratinjau), membaca kolom email,
  dan tidak mengganti nama tersimpan. Satu baris Grow berisi nama perusahaan; atas keputusan
  klien baris itu diimpor sebagai member baru tanpa jatuh tempo.
- **Akun Grow dan Rise.** `db/akun-grow-rise.sql` membuat Admin (nasional), serta ST dan MC
  untuk Grow dan Rise, dengan email alias `@bnisystem.id` dan kata sandi bawaan yang ditetapkan
  klien (hanya hash-nya di repo). Dijalankan di produksi setelah impor; akun ST dan MC dilewati
  bila chapternya belum ada. Pemilik akun perlu mengganti kata sandinya setelah masuk pertama.
- **Invoice dirinci secara bawaan.** Rincian per komponen (lembar Bu Noni) kini menyala secara
  bawaan: invoice ke Paper.id memuat Membership Fee, VAT 11%, dan untuk pendaftaran juga
  Registration Fee serta Online Training. Atas keputusan klien, harga mengikuti komponen: renewal
  $720,20 dan pendaftaran $920 + Rp 500.000. Backend menyalakannya sekali saat menyala
  (`settings.AktifkanRincianSekali`); admin tetap bisa mematikannya di Pengaturan → Biaya.
- **Panduan per peran.** Halaman Panduan dibagi Admin, MC, dan ST, mencakup semua fitur. Tombol
  **Tunjukkan di aplikasi** membuka halamannya dan menunjuk tombol yang dimaksud langkah demi langkah.
- **Pilih banyak di Perlu Tindakan.** Invoice overdue bisa dicentang lalu diingatkan, diunduh,
  atau di-void sekaligus.
- **Lunas memperpanjang keanggotaan.** Pelunasan sudah memajukan jatuh tempo member ke akhir
  periode invoice. Sekarang pendaftaran yang lunas juga mengisi tanggal bergabung bila masih
  kosong, supaya Lama Keanggotaan langsung terhitung.

**F-13. Dropdown chapter dan bidang usaha.** `selesai`

Chapter sudah berupa dropdown dari master data chapter. Bidang usaha sekarang juga dropdown,
diisi dari master data baru di **Pengaturan → Bidang Usaha**. Admin bisa menambah, mengganti
nama, dan menghapus pilihannya. Mengganti nama ikut mengganti bidang usaha member yang
memakainya. Isi awalnya diambil dari bidang usaha yang sudah dipakai member.

**F-14. MC untuk beberapa chapter.** `sudah ada`

Keputusan 30 November 2026: akun MC tetap satu chapter atau nasional. MC nasional melihat dan
menjawab konfirmasi semua chapter dari satu halaman, dan bisa menyaringnya per chapter.

**F-15, F-16, dan F-20. Laporan.** `selesai`

Halaman baru **Laporan Renewal** berisi ringkasan per periode (semua periode) dan per chapter
(periode terpilih). Kolomnya mengikuti peran:

| Peran | Kolom |
| --- | --- |
| MC | Diminta, belum dijawab, diterima, ditolak, belum pasti |
| ST | Ditagih, lunas, belum bayar, nominal lunas, nominal belum |
| Admin | Keduanya |

Angkanya dibatasi chapter pengguna, dan bisa diunduh sebagai Excel.

**F-17. MC mencentang, ST melihat.** `sudah ada`

MC memasukkan daftar member chapternya sendiri, dari laporan BNI Connect (.xls) atau dengan
mencentang member yang jatuh tempo, lalu menjawab tiap member. ST hanya melihat. Server
menolak ST membuat, membatalkan, atau menjawab permintaan. MC boleh membaca laporan BNI
Connect untuk chapternya, tetapi tidak bisa menerapkan impor. MC tidak menerima email untuk
daftar yang ia susun sendiri; admin yang menyusun daftar tetap memicu email ke MC.

**F-18. Invoice otomatis saat MC menerima.** `selesai`

Keputusan 30 November 2026: menggantikan langkah "ST meminta invoice ke finance" dari putaran
24 November. Saat MC menekan **Diterima**, sistem membuat invoice renewal dan mengirimnya lewat
Paper.id atas nama pribadi. Nominalnya dari pengaturan biaya, dan masa keanggotaannya
melanjutkan invoice terakhir.

- Bila member masih punya invoice renewal yang belum dibayar, invoice baru tidak dibuat,
  supaya member tidak tertagih dua kali. MC mendapat pesan berisi nomor invoice lamanya.
- Bila pengiriman ke Paper.id gagal, misalnya member belum punya nomor telepon, invoice tetap
  tersimpan sebagai draft dan MC mendapat alasannya. Admin bisa mengirimnya dari halaman
  invoice.

**F-19. Peran nasional dan per chapter.** `sudah ada`

Setiap akun ST, MC, dan User bisa nasional atau terikat ke satu chapter. Admin selalu
nasional. Pengaturannya di **Pengaturan → Pengguna**.

**F-21. Void invoice.** `selesai`

Keputusan 30 November 2026: menggantikan keputusan F-05. Di **Semua Invoice**, admin mencentang
invoice yang belum dibayar lalu menekan **Void**, tanpa alasan. Sistem menghapus dokumennya di
Paper.id lebih dulu sehingga tautan bayarnya mati, lalu membatalkan invoice di sistem. Bila
Paper.id menolak, invoice itu tidak di-void dan alasannya ditampilkan. Barisnya tetap tersimpan
sebagai riwayat dengan status Dibatalkan.

**F-22. Filter periode.** `selesai`

Semua Invoice dan Pembayaran punya dropdown periode renewal dari master data yang sama dengan
Konfirmasi Renewal. Saringan ini memakai awal masa keanggotaan invoice. Semua Invoice juga
punya pintasan tanggal: bulan ini, bulan lalu, kuartal ini, dan tahun ini. Pembayaran sudah
punya pintasan bulan dan tahun berjalan.

**F-23. Filter lama keanggotaan.** `selesai`

Halaman **Lama Keanggotaan** punya saringan status (aktif atau tidak aktif) dan rentang lama:
kurang dari 1 tahun, 1 sampai 2 tahun, 2 sampai 5 tahun, 5 tahun atau lebih, dan tanpa tanggal
bergabung.

**F-24. Atas nama PT atau perseorangan.** `selesai`

Saat mengirim invoice, admin memilih **Pribadi** (nama member) atau **Perusahaan** (nama
perusahaan di data member). Bawaannya pribadi, termasuk invoice yang terbit otomatis. Detail
invoice menampilkan pilihannya, dan pengingat memakai nama yang sama.

**F-25. Rincian biaya.** `sudah ada`

Lembar Bu Noni sama dengan rincian biaya yang masuk lewat F-07. Komponen pendaftaran terdiri
dari Registration Fee $180, Membership Fee $648,83, VAT 11% (= $91,17), dan Online Training
Investment Bundling Rp 500.000. Komponen renewal terdiri dari Membership Fee $648,83 dan
VAT 11% (= $71,37). Sejak 1 Desember 2026 rincian ini menyala secara bawaan; lihat butir "Invoice dirinci secara bawaan".

---

## Putaran 24 November 2026

Sumber: pesan klien berisi alur renewal membership, dan pertanyaan lanjutan apakah halaman
Konfirmasi Renewal bisa menampilkan status sampai lunas.

Kedua butir masuk lewat [PR #117](https://github.com/syabanf/bni-finance/pull/117).

### Ringkasan

| No | Masukan | Status |
| --- | --- | --- |
| F-11 | Alur renewal enam langkah, dari email BNI Global sampai finance mengajukan renewal | `selesai` |
| F-12 | Status lunas atau belum ditampilkan di Konfirmasi Renewal | `selesai` |

**F-11. Alur renewal.** `selesai`

Langkah 3 dan 4 diganti F-18 pada 30 November 2026: invoice terbit otomatis saat MC menerima.

Alur dari klien:

1. BNI Global mengirim email ke MC dan ST berisi member yang akan jatuh tempo.
2. ST meminta daftar member yang sudah disetujui MC.
3. ST meminta invoice ke finance national office.
4. Invoice dikirim ke member berdasarkan permintaan ST.
5. ST memberikan bukti bayar ke finance.
6. Finance mengajukan renewal membership.

Langkah 1 terjadi di luar sistem, dan langkah 2 sudah ada lewat Konfirmasi Renewal.
Perubahan untuk langkah 3 sampai 6:

- **Langkah 3.** ST mencentang member yang sudah Diterima MC lalu menekan **Minta invoice
  ke finance**. Finance menerima email dan melihat antreannya di Konfirmasi Renewal dengan
  saringan status **Invoice diminta**.
- **Langkah 4.** Hanya finance (admin) yang membuat dan mengirim invoice. ST tidak lagi
  punya tombol buat, kirim, atau tandai lunas.
- **Langkah 5.** ST mengirim bukti transfer dari halaman detail invoice. Bukti itu berstatus
  **Menunggu verifikasi** sampai finance menyetujuinya di halaman **Bukti Bayar**, dan baru
  saat itu invoice menjadi lunas. Bila ditolak, finance menulis alasannya dan ST bisa mengirim
  bukti baru. Pembayaran lewat Paper.id tetap lunas otomatis.
- **Langkah 6.** Halaman **Pengajuan BNI Global** memuat invoice renewal yang sudah lunas.
  Finance mencentang yang sudah diajukan, mengisi tanggalnya, lalu menandainya. Tab
  **Belum diajukan** menjadi daftar kerja supaya tidak ada member yang terlewat.

Kedua halaman baru punya pencarian nomor invoice atau nama member dan saringan chapter.

Jawaban untuk klien: alur itu sudah diterapkan. ST meminta invoice dan mengirim bukti bayar,
finance menerbitkan invoice, memverifikasi bukti, dan menandai renewal yang sudah diajukan
ke BNI Global.

**F-12. Status sampai lunas di Konfirmasi Renewal.** `selesai`

Kolom **Status renewal** menampilkan tahap terakhir tiap member: menunggu jawaban MC, siap
diminta invoice, invoice diminta, belum dibayar, bukti menunggu finance, lunas, dan diajukan
ke BNI Global. Nomor invoicenya tertaut ke halaman detail. Saringan **Semua status** memilih
satu tahap, dan pilihan periode **Semua periode** membuka antrean lintas periode.

Jawaban untuk klien: bisa. Halaman Konfirmasi Renewal menampilkan status tiap member sampai
lunas dan sampai diajukan ke BNI Global, tanpa perlu membuka halaman invoice.

---

## Putaran 19 November 2026

Sumber: lembar feedback klien dan penjelasan lanjutan lewat pesan pada hari yang sama.

Butir berstatus `selesai` di putaran ini masuk lewat [PR #112](https://github.com/syabanf/bni-finance/pull/112),
kecuali F-07 yang masuk lewat [PR #114](https://github.com/syabanf/bni-finance/pull/114) dan F-09
yang diganti lewat [PR #116](https://github.com/syabanf/bni-finance/pull/116).

### Ringkasan

| No | Masukan | Status |
| --- | --- | --- |
| F-01 | Mengubah atau menambah keterangan produk di invoice | `sudah ada` |
| F-02 | Mengubah atau menambah keterangan deskripsi di invoice | `sudah ada` |
| F-03 | Detail rekening bila member ingin transfer | `selesai` |
| F-04 | Syarat dan ketentuan di invoice | `selesai` |
| F-05 | Hapus invoice yang overdue | `tidak dikerjakan` |
| F-06 | Apakah invoice mengikuti format Paper.id | `sudah ada` |
| F-07 | Rincian pengaturan biaya per komponen | `selesai` |
| F-08 | Bila MC tidak menyetujui renewal, apakah memilih "dibatalkan" | `sudah ada` |
| F-09 | Menambah periode di Konfirmasi Renewal | `selesai` |
| F-10 | Kolom Ditugaskan menampilkan ID, seharusnya nama MC | `selesai` |

### Invoice

**F-01 dan F-02. Keterangan produk dan deskripsi.** `sudah ada`

Keduanya diatur di **Pengaturan → Biaya Keanggotaan → Teks Invoice di Paper.id**, terpisah
untuk Pendaftaran dan Renewal. Perubahan berlaku untuk invoice yang dikirim setelah
disimpan. Invoice yang sudah terkirim tidak bisa diubah teksnya, karena nomornya sudah
terbit di Paper.id.

Perbaikan yang ikut masuk: pratinjau dan unduhan invoice di aplikasi dulu menulis nama
produknya sendiri, jadi teks yang diubah admin tampil di invoice Paper.id tetapi tidak di
salinan yang diunduh pengurus. Sekarang keduanya membaca pengaturan yang sama.

**F-03. Detail rekening untuk transfer.** `selesai`

Kolom baru **Catatan invoice** di kartu yang sama. Isinya dikirim ke kolom `notes` invoice
Paper.id dan ikut tercetak di invoice, pengingat, pratinjau, dan unduhan.

Yang perlu disampaikan ke klien: pembayaran lewat transfer langsung tidak melewati
Paper.id, jadi invoicenya tidak lunas otomatis. Pengurus mencatatnya lewat tombol
**Catat Pembayaran Manual** di halaman detail invoice.

**F-04. Syarat dan ketentuan.** `selesai`

Kolom baru **Syarat dan ketentuan** di kartu yang sama, dikirim ke kolom `terms_condition`
invoice Paper.id. Bila dikosongkan, bagian itu tidak tampil di invoice Paper.id.

**F-05. Hapus invoice yang overdue.** `tidak dikerjakan`

Diganti oleh F-21 pada 30 November 2026: invoice yang belum dibayar bisa di-void massal.

Keputusan 19 November 2026: **Batalkan sudah cukup.** Penghapusan invoice terkirim tidak
dibuat.

Hanya invoice **draft** yang bisa dihapus. Invoice yang sudah terkirim, termasuk yang
overdue, bisa **Dibatalkan** dengan alasan, atau **Diputus** bila keanggotaannya berakhir.
Keduanya tetap tersimpan sebagai riwayat.

Alasannya: invoice yang sudah terkirim punya tautan pembayaran Paper.id yang tetap hidup.
Kalau barisnya dihapus dari sistem lalu member membayar lewat tautan itu, uangnya masuk
tanpa invoice yang bisa dicocokkan. Invoice yang dibatalkan juga keluar dari hitungan
ditagih dan outstanding di Laporan, jadi untuk angka, membatalkan sama dengan menghapus.

**F-06. Apakah mengikuti format Paper.id.** `sudah ada`

Ya. Invoice yang diterima member dicetak oleh Paper.id dengan tata letaknya. Sistem ini
mengisi kolom yang disediakan Paper.id:

| Kolom Paper.id | Diisi dari |
| --- | --- |
| Produk dan deskripsi | Pengaturan (F-01, F-02) |
| Catatan (`notes`) | Pengaturan (F-03) |
| Syarat dan ketentuan (`terms_condition`) | Pengaturan (F-04) |
| Baris item | Satu baris per komponen harga bila rincian aktif (F-07). Tanpa rincian, satu baris berisi total |
| Pajak per baris (`tax_id`) | Belum dipakai. Butuh pajak yang didaftarkan di dasbor Paper.id |

Logo, warna, dan tata letak invoice diatur di dasbor Paper.id, bukan dari sistem ini.

### Pengaturan biaya

**F-07. Rincian biaya per komponen.** `selesai`

Rincian yang diminta klien:

| Komponen | Pendaftaran | Renewal |
| --- | --- | --- |
| Registration Fee | $180,00 | tidak ada |
| Membership Fee | $648,83 | $648,83 |
| VAT 11% | $91,17 | $71,37 |
| Online Training Investment Bundling | Rp 500.000 | tidak ada |
| **Jumlah** | **$920,00 + Rp 500.000** | **$720,20** |

Keputusan 19 November 2026, mengikuti usulan:

| | Pertanyaan | Keputusan |
| --- | --- | --- |
| a | Baris terpisah atau satu baris total di invoice member? | Baris terpisah, satu per komponen |
| b | Apakah biaya training kena VAT? | Tidak |
| c | Kapan harga baru berlaku? | Saat admin menyimpan rincian di Pengaturan. Deploy tidak mengubah harga |
| d | Pembulatan ke Rupiah | Tiap baris dibulatkan, lalu dijumlah |

Yang dibuat:

1. **Pengaturan → Biaya Keanggotaan → Nominal Biaya** punya bagian **Rinci harga per
   komponen**. Admin mengisi Registration Fee, Membership Fee, persen VAT, dan biaya
   training, lalu melihat baris dan totalnya sebelum menyimpan.
2. VAT dihitung dari komponen Dollar sebelum pajak dan dibulatkan ke sen, sama dengan
   lembar klien. Tiap baris lalu dikalikan kurs dan dibulatkan ke rupiah. Harga per tipe
   adalah jumlah baris-barisnya.
3. Sebelum Simpan ditekan, halaman menyebut harga lama dan harga baru bila keduanya berbeda.
4. Tiap invoice menyimpan rinciannya sendiri saat dibuat. Perubahan harga atau kurs
   sesudahnya tidak mengubah invoice yang sudah ada.
5. Invoice dikirim ke Paper.id sebagai satu baris per komponen. Pratinjau, unduhan, dan
   halaman detail invoice menampilkan baris yang sama.

Diuji ke Paper.id staging pada 19 November 2026 dengan satu invoice pendaftaran. Paper.id
menerima keempat baris, dan invoice PDF-nya menampilkan tiap baris, total yang sama dengan
jumlah barisnya, catatan tiga baris di bagian Keterangan, dan Syarat & Ketentuan.

Dua hal yang terlihat di invoice Paper.id itu dan belum diputuskan:

- **Baris "Pajak" di bagian total berisi Rp 0.** VAT dikirim sebagai baris item biasa, jadi
  kolom pajak milik Paper.id tidak terisi. Supaya VAT tampil di kolom itu, pajaknya harus
  didaftarkan di dasbor Paper.id dan id-nya dikirim sebagai `tax_id` per baris.
- **Deskripsi tiap baris sama.** Keempat baris memakai deskripsi produk tipe invoicenya,
  termasuk baris VAT dan training.

Tiga hal yang perlu disampaikan ke klien:

- **Rincian belum aktif setelah deploy.** Kolomnya sudah terisi angka dari lembar klien,
  tetapi harga tetap seperti sekarang sampai admin mencentang rincian dan menyimpannya.
- **Mengaktifkannya mengubah harga.** Pada kurs 16.000, pendaftaran menjadi Rp 15.220.000
  dan renewal Rp 11.523.200. Angka pastinya mengikuti kurs yang berlaku saat disimpan.
- **Nominal yang diketik sendiri tetap satu baris.** Invoice yang nominalnya berbeda dari
  harga berlaku tidak punya rincian, karena baris pengaturan tidak berjumlah sama dengannya.

### Konfirmasi renewal

**F-08. Bila MC tidak menyetujui.** `sudah ada`

MC memilih **Tolak** pada baris member itu. Tidak ada yang perlu dibatalkan: invoice
renewal memang tidak bisa diterbitkan untuk member yang jawabannya Tolak, jadi belum ada
invoice yang terbentuk.

| Jawaban MC | Akibatnya |
| --- | --- |
| Diterima | Invoice renewal boleh diterbitkan, satu kali untuk konfirmasi itu |
| Tolak | Invoice renewal tidak bisa diterbitkan |
| Belum pasti | Invoice renewal belum bisa diterbitkan, dan jawabannya bisa diubah nanti |

Bila invoice renewal sudah terlanjur terbit sebelum MC menjawab Tolak, invoice itu
dibatalkan dari halaman detailnya (lihat F-05).

**F-09. Menambah periode.** `selesai`

Penjelasan klien: daftar periode berhenti di 2029 · Jan–Jun, dan periode sesudahnya tidak
bisa dipilih.

Sebabnya: daftar itu hanya memuat enam semester dari semester berjalan.

Perbaikan pertama di PR #112 menambah pilihan **Tampilkan periode berikutnya…** di
daftar itu. Pada 20 November 2026 klien mengulang pertanyaannya, dan perbaikan itu diganti
dengan master data periode di [PR #116](https://github.com/syabanf/bni-finance/pull/116):

- Admin membuka **Konfirmasi Renewal → Kelola Periode**. Formulirnya sudah terisi periode
  sesudah periode terakhir, jadi menambah 2029 · Jul–Des cukup satu klik **Tambah periode**.
- Periode bisa diberi nama sendiri dan rentang tanggal bebas, misalnya per kuartal.
- Periode bisa diubah nama dan tanggalnya kapan saja. Periode yang sudah punya permintaan
  konfirmasi tidak bisa dihapus.
- Halaman menolak nama yang sudah dipakai dan rentang yang beririsan sebelum disimpan.
- ST dan MC melihat daftar yang sama, tanpa tombol Kelola Periode.

Jawaban untuk klien: bisa. Admin menambah periode 2029 · Jul–Des lewat tombol Kelola
Periode di halaman Konfirmasi Renewal, dan periode itu langsung bisa dipilih semua chapter.

**F-10. Kolom Ditugaskan menampilkan ID.** `selesai`

Kolom itu menampilkan deretan huruf dan angka, yaitu id akun MC, bila namanya tidak
ditemukan. Halaman mencari nama itu dari daftar akun yang dimuat terpisah. Daftar itu hanya
bisa dibaca admin, dan bila gagal dimuat, yang tersisa untuk ditampilkan hanya id-nya.

Sekarang server mengirim nama MC bersama tiap baris, jadi namanya tampil untuk admin, ST,
maupun MC tanpa bergantung pada daftar akun. Id akun tidak ditampilkan lagi dalam keadaan
apa pun.
