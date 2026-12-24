/**
 * Isi halaman Panduan, dikelompokkan per peran. Dipisah dari tampilannya
 * supaya mengubah jawaban tidak perlu menyentuh tata letak.
 *
 * Setiap langkah boleh membawa `buka` (rute yang dibuka) dan `tunjuk` (nilai
 * data-tour elemen yang disorot). Tombol "Tunjukkan di aplikasi" menjalankan
 * langkah-langkah itu sebagai tur berpenunjuk lintas halaman, dan
 * scripts/check-tour-anchors.mjs memeriksa setiap `tunjuk` benar-benar ada.
 *
 * Setiap alur punya video di public/video-panduan, direkam oleh
 * scripts/rekam-panduan.cjs dengan `id` sebagai nama berkasnya. Alur tanpa
 * skrip khusus direkam dari turnya sendiri, jadi rekam ulang alur itu setelah
 * langkah atau tampilannya berubah.
 */

export type PeranPanduan = 'admin' | 'mc' | 'st'

export const PERAN_PANDUAN: { value: PeranPanduan; label: string }[] = [
  { value: 'admin', label: 'Admin' },
  { value: 'mc', label: 'MC' },
  { value: 'st', label: 'ST' },
]

export interface LangkahPanduan {
  teks: string
  /** Rute yang dibuka sebelum langkah ini ditunjukkan. */
  buka?: string
  /** Nilai data-tour elemen yang disorot. Kosong = panel di tengah layar. */
  tunjuk?: string
}

export interface AlurPanduan {
  id: string
  judul: string
  ringkas: string
  peran: PeranPanduan[]
  langkah: LangkahPanduan[]
}

export const ALUR: AlurPanduan[] = [
  // --- Admin ----------------------------------------------------------------
  {
    id: 'impor-member',
    judul: 'Impor member dari Business Network International Connect',
    ringkas: 'Dua laporan Business Network International Connect mengisi data member dan jatuh temponya.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Buka Pengaturan, lalu Impor Data. Biarkan Chapter tujuan pada pilihan Dari laporan Business Network International Connect.',
        buka: '/settings/import',
      },
      { teks: 'Unggah Chapter Roster Report, lalu tekan Tinjau. Chapter dibaca dari laporan, dan chapter yang belum ada dibuat saat Terapkan.' },
      { teks: 'Periksa pratinjau, tekan Terapkan, lalu Lanjut ke langkah 2.' },
      { teks: 'Unggah Membership Dues Report, atau template jatuh tempo yang diunduh di langkah itu.' },
      { teks: 'Tekan Tinjau, Terapkan, lalu Selesai.' },
    ],
  },
  {
    id: 'member-baru',
    judul: 'Tambah member dan tagih pendaftaran',
    ringkas: 'Untuk member baru yang tidak datang dari daftar visitor.',
    peran: ['admin'],
    langkah: [
      { teks: 'Buka Member, lalu tekan Tambah Member. Isi nama, chapter, dan bidang usaha.', buka: '/members', tunjuk: 'member-filters' },
      { teks: 'Member masuk dengan status New Member dan tampil di daftar ini.', buka: '/members', tunjuk: 'member-table' },
      { teks: 'Buka detail member, lalu tekan Buat Invoice. Tipe Pendaftaran dan nama member sudah terpilih.' },
      { teks: 'Periksa nominal dan masa berlaku, lalu tekan Simpan sebagai Draft atau Buat & Kirim ke Paper.id.' },
      { teks: 'Saat pendaftaran lunas, tanggal bergabung dan jatuh tempo member terisi otomatis, jadi Lama Keanggotaan langsung terhitung.' },
    ],
  },
  {
    id: 'ubah-member',
    judul: 'Ubah kontak atau status member',
    ringkas: 'Memperbaiki email dan no. HP, atau menandai member drop.',
    peran: ['admin'],
    langkah: [
      { teks: 'Buka Member, lalu pilih nama member.', buka: '/members', tunjuk: 'member-table' },
      { teks: 'Tekan Ubah Data, lalu perbaiki email atau no. HP. Untuk menghapus member, tekan Hapus; member diarsipkan dan bisa dipulihkan.' },
      { teks: 'Untuk member drop, ubah Status keanggotaan ke Inactive.' },
      { teks: 'Tekan Simpan. Invoice yang sudah terbit tidak ikut berubah.' },
    ],
  },
  {
    id: 'kirim-bayar',
    judul: 'Kirim invoice dan catat pembayaran',
    ringkas: 'Dari draft sampai lunas, termasuk pembayaran di luar Paper.id.',
    peran: ['admin'],
    langkah: [
      { teks: 'Buka tab Draft di Semua Invoice.', buka: '/invoices?status=draft', tunjuk: 'invoice-status-tabs' },
      {
        teks: 'Centang draft yang akan dikirim, pilih atas nama Pribadi atau Perusahaan, lalu tekan Kirim ke Paper.id. Tautan pembayaran dan jatuh tempo terisi otomatis.',
        buka: '/invoices?status=draft',
        tunjuk: 'invoice-table',
      },
      { teks: 'Pembayaran lewat Paper.id tercatat otomatis, dan jatuh tempo member ikut maju ke akhir masa invoice.' },
      { teks: 'Untuk transfer bank atau tunai, buka detail invoice lalu tekan Catat Pembayaran Manual.' },
    ],
  },
  {
    id: 'void-invoice',
    judul: 'Hapus invoice',
    ringkas: 'Menghapus invoice yang belum dibayar atau dibatalkan, sekaligus mematikan tautan bayarnya di Paper.id.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Di Semua Invoice, centang invoice yang belum dibayar atau dibatalkan, lalu tekan Hapus. Satu invoice juga bisa dihapus dari halaman detailnya lewat Hapus Invoice. Sistem ikut menghapus dokumennya di Paper.id.',
        buka: '/invoices?status=sent',
        tunjuk: 'invoice-table',
      },
      { teks: 'Invoice yang dihapus hilang dari semua daftar invoice, laporan, dan riwayat member.' },
      { teks: 'Bila Pengaturan, Alur Renewal diatur untuk tidak menghapus di Paper.id, batalkan juga invoicenya di dashboard Paper.id.' },
    ],
  },
  {
    id: 'perlu-tindakan',
    judul: 'Tindak lanjut tagihan terlambat',
    ringkas: 'Mengingatkan, mengunduh, atau void banyak invoice terlambat sekaligus.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Perlu Tindakan mengumpulkan invoice yang lewat jatuh tempo. Centang beberapa, atau tekan Pilih semua.',
        buka: '/urgent',
        tunjuk: 'urgent-overdue',
      },
      { teks: 'Tekan Ingatkan untuk mengirim pengingat lewat Paper.id, Unduh untuk menyimpan PDF-nya, atau Hapus untuk membatalkannya.' },
      {
        teks: 'Di bawahnya, Renewal Jatuh Tempo memuat member yang masa keanggotaannya segera berakhir. Yang sudah diterima MC bisa langsung dibuatkan invoice.',
        buka: '/urgent',
        tunjuk: 'urgent-renewal',
      },
    ],
  },
  {
    id: 'verifikasi-bukti',
    judul: 'Verifikasi bukti bayar',
    ringkas: 'Finance memeriksa bukti transfer dari ST.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Buka Bukti Bayar. Tekan Setujui bila buktinya benar, dan invoice menjadi lunas. Tolak dengan alasan bila salah.',
        buka: '/payments/proofs',
        tunjuk: 'proof-list',
      },
      { teks: 'Persetujuan mencatat pembayaran dan memajukan jatuh tempo member, sama seperti pembayaran lewat Paper.id.' },
    ],
  },
  {
    id: 'pengajuan-perpanjangan',
    judul: 'Pengajuan perpanjangan member',
    ringkas: 'Member yang masa keanggotaannya habis dalam 6 bulan, dari jatuh tempo hasil impor.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Buka Konfirmasi Renewal, tab Pengajuan Perpanjangan. Daftarnya member aktif yang jatuh temponya paling lambat 6 bulan lagi, termasuk yang sudah lewat.',
        buka: '/renewal?tab=pengajuan',
        tunjuk: 'renewal-tabs',
      },
      { teks: 'Centang member yang perpanjangannya sudah diajukan, isi tanggalnya, lalu tekan Tandai sudah diajukan.' },
      { teks: 'Tandanya berlaku untuk jatuh tempo itu. Setelah renewal lunas dan jatuh tempo maju, member muncul lagi 6 bulan sebelum jatuh tempo berikutnya.' },
    ],
  },
  {
    id: 'pengaturan',
    judul: 'Pengaturan biaya dan alur',
    ringkas: 'Biaya per komponen, kurs, alur renewal, invoice, pengingat, dan master data.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Pengaturan dibagi lima tab: Biaya, Alur Renewal, Invoice & Paper.id, Pengingat & Denda, dan Master Data.',
        buka: '/settings',
        tunjuk: 'settings-tabs',
      },
      {
        teks: 'Tab Biaya punya tab sendiri: Biaya Pendaftaran, Biaya Renewal, Kurs, dan Catatan. Tab pertama menampilkan rincian per komponen.',
        buka: '/settings',
        tunjuk: 'biaya-tabs',
      },
      {
        teks: 'Centang Pakai rincian per komponen lalu Simpan supaya invoice baru memuat satu baris per komponen. Selama mati, invoice memakai harga satu angka di bawah rincian.',
        buka: '/settings',
        tunjuk: 'settings-fee',
      },
      {
        teks: 'Tab Kurs berisi kurs USD ke Rupiah. Isi kurs KMK terbaru setiap kali terbit, lalu tekan Simpan Perubahan. Harga Rupiah dihitung ulang dari kurs itu.',
        buka: '/settings',
        tunjuk: 'biaya-tabs',
      },
      { teks: 'Tab Alur Renewal mengatur invoice otomatis saat MC menerima, atas nama bawaan, dan apakah void ikut menghapus di Paper.id.' },
    ],
  },
  {
    id: 'konfirmasi-admin',
    judul: 'Konfirmasi renewal untuk beberapa chapter',
    ringkas: 'Admin bisa menyusun daftar untuk beberapa chapter sekaligus, dan MC tiap chapter menerima email.',
    peran: ['admin'],
    langkah: [
      { teks: 'Buka Konfirmasi Renewal, pilih periode, lalu tekan Konfirmasi MC.', buka: '/renewal', tunjuk: 'renewal-masukkan' },
      { teks: 'Pilih chapter atau Semua chapter, periksa member yang dicentang, lalu tekan Kirim permintaan. MC tiap chapter menerima email.' },
      { teks: 'Kolom Status renewal menunjukkan tahap tiap member sampai lunas.', buka: '/renewal', tunjuk: 'renewal-list' },
      {
        teks: 'Member yang sudah Diterima tapi belum punya invoice menampilkan tombol Buat invoice. Tekan, lalu setujui: invoice renewal langsung dibuat dan dikirim lewat Paper.id tanpa pindah halaman. Buat Invoice di atas daftar menagih semuanya sekaligus.',
        buka: '/renewal',
        tunjuk: 'renewal-list',
      },
      { teks: 'Bila invoicenya masih draft, misalnya karena gagal terkirim, tekan Kirim invoice di baris yang sama untuk mengirimnya lewat Paper.id.' },
      {
        teks: 'Tab Pendataan ST menampilkan daftar yang sama seperti dilihat ST, hanya untuk dilihat. Tekan Kirim ke ST untuk mengirim daftar per member ke email ST tiap chapter.',
        buka: '/renewal?tab=st',
        tunjuk: 'renewal-tabs',
      },
    ],
  },
  {
    id: 'buat-invoice',
    judul: 'Buat invoice dari menu',
    ringkas: 'Semua chapter dan member tampil; yang belum bisa ditagih terkunci beserta alasannya.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Tekan + Buat Invoice, lalu pilih tipe Pendaftaran atau Renewal.',
        buka: '/invoices/new',
        tunjuk: 'invoice-new-form',
      },
      { teks: 'Saring dengan pilihan chapter atau cari nama. Semua chapter dan member tampil.' },
      { teks: 'Member yang belum bisa ditagih tipe itu terkunci dan menyebut alasannya, misalnya Sudah member: tagih dengan tipe Renewal, atau Belum diminta konfirmasi.' },
      { teks: 'Centang satu atau beberapa member, periksa ringkasan, lalu tekan Simpan sebagai Draft atau Buat & Kirim ke Paper.id.' },
    ],
  },

  {
    id: 'laporan-keuangan',
    judul: 'Laporan keuangan dan operasional',
    ringkas: 'Penagihan, penerimaan, umur piutang, dan pekerjaan yang masih terbuka.',
    peran: ['admin'],
    langkah: [
      { teks: 'Buka Laporan. Tab Keuangan merangkum yang ditagih dan diterima per chapter.', buka: '/reports', tunjuk: 'report-tabs' },
      { teks: 'Pilih rentang tanggal terbit dan bayar: bulan ini, tahun ini, atau tanggal sendiri.', buka: '/reports', tunjuk: 'report-range' },
      { teks: 'Unduh laporannya sebagai Excel atau PDF.', buka: '/reports', tunjuk: 'report-export' },
      {
        teks: 'Tab Operasional menghitung invoice per status, umur piutang, bukti bayar, dan pengajuan perpanjangan. Setiap angka membuka daftarnya.',
        buka: '/reports?tab=operasional',
        tunjuk: 'report-tabs',
      },
      {
        teks: 'Tab Renewal merinci jawaban MC dan status bayar per member. Tekan Kirim ke email ST untuk mengirim laporan per member ke ST tiap chapter.',
        buka: '/reports?tab=renewal',
        tunjuk: 'report-tabs',
      },
    ],
  },
  {
    id: 'pembayaran',
    judul: 'Daftar pembayaran',
    ringkas: 'Semua pembayaran yang masuk, dari Paper.id maupun catat manual.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Buka Pembayaran. Setiap baris menyebut invoice, member, metode, dan tanggal bayarnya. Saring per kota, chapter, metode, atau periode.',
        buka: '/payments',
        tunjuk: 'payment-table',
      },
      { teks: 'Tekan satu baris untuk melihat rinciannya, lalu Export untuk menyimpan daftarnya.' },
    ],
  },
  {
    id: 'chapter',
    judul: 'Kelola chapter',
    ringkas: 'Nama tampil, area, dan kota tiap chapter.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Buka Chapter. Tekan ikon pensil untuk mengubah nama tampil, area, dan kota. Kota dipakai saringan kota di semua halaman.',
        buka: '/chapters',
        tunjuk: 'chapter-list',
      },
      { teks: 'Chapter hanya bisa dihapus bila tidak lagi punya member, invoice, atau akun ST dan MC.' },
    ],
  },
  {
    id: 'pengguna',
    judul: 'Kelola akun pengguna',
    ringkas: 'Setiap akun punya peran dan, untuk ST dan MC, satu chapter.',
    peran: ['admin'],
    langkah: [
      { teks: 'Buka Pengaturan, Pengguna, lalu tekan Tambah Pengguna.', buka: '/settings/users', tunjuk: 'users-list' },
      { teks: 'Isi nama dan email, pilih peran ST atau MC, lalu pilih chapternya. Admin tidak berchapter dan melihat semua.' },
      { teks: 'Akun ST dan MC hanya melihat data chapternya sendiri. Tekan Ubah untuk mengganti nama, email, peran, atau chapter, dan Hapus untuk menghapus akunnya.' },
    ],
  },
  {
    id: 'master-data',
    judul: 'Master data periode dan bidang usaha',
    ringkas: 'Daftar periode renewal dan bidang usaha yang dipakai formulir.',
    peran: ['admin'],
    langkah: [
      {
        teks: 'Buka Pengaturan, tab Master Data. Tambah periode renewal berikutnya; formulirnya sudah terisi periode sesudah periode terakhir.',
        buka: '/settings?tab=master',
        tunjuk: 'master-data',
      },
      { teks: 'Di bawahnya, kelola bidang usaha. Mengganti nama bidang usaha ikut mengubah member yang memakainya.' },
    ],
  },
  {
    id: 'pengingat',
    judul: 'Pengingat dan denda',
    ringkas: 'Jadwal pengingat otomatis sebelum jatuh tempo dan denda keterlambatan.',
    peran: ['admin'],
    langkah: [
      { teks: 'Buka Pengaturan, tab Pengingat & Denda.', buka: '/settings?tab=pengingat', tunjuk: 'settings-tabs' },
      { teks: 'Nyalakan Pengingat otomatis dan isi jadwalnya, misalnya 7,3,1 untuk tujuh, tiga, dan satu hari sebelum jatuh tempo.' },
      { teks: 'Nyalakan Denda keterlambatan dan isi aturannya, lalu tekan Simpan. Server mencatat dendanya; member baru ditagih setelah admin menekan Tagih Denda di detail invoice.' },
    ],
  },

  // --- MC -------------------------------------------------------------------
  {
    id: 'konfirmasi-renewal',
    judul: 'Masukkan daftar renewal dan jawab',
    ringkas: 'MC memasukkan daftar dari laporan BNI Connect, lalu menjawab tiap member.',
    peran: ['mc'],
    langkah: [
      { teks: 'Buka Konfirmasi Renewal, pilih periode, lalu tekan Masukkan Daftar.', buka: '/renewal', tunjuk: 'renewal-masukkan' },
      { teks: 'Unggah laporan Membership Dues dari BNI Connect, atau centang member yang jatuh tempo, lalu tekan Simpan daftar.' },
      {
        teks: 'Jawab tiap member di daftar ini: Diterima, Tolak, atau Belum pasti. Baris yang belum dijawab masih bisa dibatalkan.',
        buka: '/renewal',
        tunjuk: 'renewal-list',
      },
      { teks: 'Jawaban Diterima membuat invoice renewal dan mengirimnya lewat Paper.id. Bila gagal terkirim, invoice tetap draft dan alasannya muncul di layar.' },
    ],
  },
  {
    id: 'laporan-mc',
    judul: 'Laporan konfirmasi',
    ringkas: 'Jumlah yang diterima, ditolak, dan belum dijawab per periode dan per chapter.',
    peran: ['mc'],
    langkah: [
      { teks: 'Buka Laporan, lalu tab Renewal.', buka: '/reports?tab=renewal', tunjuk: 'report-tabs' },
      { teks: 'Tabel per periode dan per chapter menghitung jawaban Anda. Tekan Unduh Excel untuk menyimpannya.' },
    ],
  },

  {
    id: 'laporan-chapter-mc',
    judul: 'Laporan Chapter',
    ringkas: 'Jawaban konfirmasi renewal untuk member chapter Anda, hanya untuk dilihat.',
    peran: ['mc'],
    langkah: [
      {
        teks: 'Buka Laporan Chapter dan pilih periode renewal. Isinya hanya chapter Anda.',
        buka: '/reports/chapter',
        tunjuk: 'laporan-chapter-saring',
      },
      {
        teks: 'Empat angka di atas menghitung member yang belum dijawab, diterima, ditolak, dan belum pasti.',
        buka: '/reports/chapter',
        tunjuk: 'laporan-chapter-ringkasan',
      },
      {
        teks: 'Di bawahnya, daftar per jawaban menyebut nama member, jatuh tempo, tanggal dijawab, dan catatannya. Halaman ini hanya untuk dilihat; jawaban diubah dari Konfirmasi Renewal.',
        buka: '/reports/chapter',
        tunjuk: 'laporan-chapter-member',
      },
    ],
  },

  // --- ST -------------------------------------------------------------------
  {
    id: 'laporan-chapter',
    judul: 'Laporan Chapter',
    ringkas: 'Member chapter Anda yang sudah dan belum membayar renewal, hanya untuk dilihat.',
    peran: ['st'],
    langkah: [
      {
        teks: 'Buka Laporan Chapter dan pilih periode renewal. Isinya hanya chapter Anda.',
        buka: '/reports/chapter',
        tunjuk: 'laporan-chapter-saring',
      },
      {
        teks: 'Dua angka di atas menghitung member yang sudah bayar dan yang belum bayar, beserta nominalnya.',
        buka: '/reports/chapter',
        tunjuk: 'laporan-chapter-ringkasan',
      },
      {
        teks: 'Di bawahnya, daftar Belum bayar dan Sudah bayar menyebut nama member, jatuh tempo, dan nomor invoicenya. Halaman ini hanya untuk dilihat; bukti transfer dikirim dari Konfirmasi Renewal.',
        buka: '/reports/chapter',
        tunjuk: 'laporan-chapter-member',
      },
    ],
  },
  {
    id: 'pantau-renewal',
    judul: 'Pantau konfirmasi renewal',
    ringkas: 'ST melihat jawaban MC dan tahap tiap member sampai lunas.',
    peran: ['st'],
    langkah: [
      {
        teks: 'Buka Konfirmasi Renewal. MC yang memasukkan daftar dan menjawabnya; ST melihat hasilnya di sini.',
        buka: '/renewal',
        tunjuk: 'renewal-list',
      },
      { teks: 'Kolom Status renewal menunjukkan tahapnya: belum dijawab, diterima, invoice terkirim, bukti menunggu, sampai lunas.' },
      { teks: 'Laporan, tab Renewal, merangkum member yang sudah dan belum membayar, lalu merinci per member di bagian Per member.', buka: '/reports?tab=renewal', tunjuk: 'report-tabs' },
      { teks: 'Tekan Kirim ke email ST untuk menerima laporan per member itu di email Anda.' },
    ],
  },
  {
    id: 'kirim-bukti',
    judul: 'Kirim bukti bayar ke finance',
    ringkas: 'Untuk member yang membayar lewat transfer di luar tautan Paper.id.',
    peran: ['st'],
    langkah: [
      { teks: 'Buka invoice yang sudah terkirim dari tab Belum Dibayar.', buka: '/invoices?status=sent', tunjuk: 'invoice-table' },
      { teks: 'Di detail invoice, tekan Kirim bukti bayar ke finance, isi tanggal dan nominal, lalu unggah buktinya.' },
      {
        teks: 'Pantau hasil pemeriksaannya di Bukti Bayar. Bila ditolak, alasannya tampil di baris itu.',
        buka: '/payments/proofs',
        tunjuk: 'proof-list',
      },
    ],
  },

  // --- Semua peran ----------------------------------------------------------
  {
    id: 'dashboard',
    judul: 'Membaca Dashboard',
    ringkas: 'Ringkasan tagihan, pembayaran, dan keanggotaan, dibatasi chapter Anda.',
    peran: ['admin', 'mc', 'st'],
    langkah: [
      {
        teks: 'Empat angka teratas: total ditagih, lunas, belum dibayar, dan terlambat. Setiap angka membuka daftar invoicenya.',
        buka: '/dashboard',
        tunjuk: 'dashboard-summary',
      },
      { teks: 'Lonceng di kanan atas menandai tagihan yang mendekati jatuh tempo dan bukti bayar yang menunggu.', buka: '/dashboard', tunjuk: 'topbar-notifications' },
      { teks: 'Kolom pencarian di atas menerima nomor invoice atau nama member.', buka: '/dashboard', tunjuk: 'topbar-search' },
    ],
  },
  {
    id: 'lama-keanggotaan',
    judul: 'Lama keanggotaan',
    ringkas: 'Berapa lama tiap member bergabung, terlama di atas.',
    peran: ['admin', 'mc', 'st'],
    langkah: [
      {
        teks: 'Buka Lama Keanggotaan. Saring per status aktif atau tidak, lama keanggotaan, chapter, dan periode.',
        buka: '/members/lama-keanggotaan',
        tunjuk: 'lama-filters',
      },
      { teks: 'Lamanya dihitung dari tanggal bergabung sampai hari ini. Jatuh tempo maju otomatis setiap renewal lunas.' },
    ],
  },
  {
    id: 'saringan',
    judul: 'Menyaring daftar dan laporan',
    ringkas: 'Kota, chapter, dan periode renewal menyaring setiap daftar dan laporan.',
    peran: ['admin', 'mc', 'st'],
    langkah: [
      {
        teks: 'Pilih kota untuk melihat chapter di kota itu saja, dan daftar chapter di sebelahnya ikut menyempit. ST dan MC hanya melihat chapternya sendiri, jadi pilihan kota tidak tampil untuk mereka.',
        buka: '/invoices',
        tunjuk: 'filter-kota',
      },
      {
        teks: 'Saringan chapter, tipe, periode renewal, dan tanggal ada di baris yang sama. Periode yang dipilih ikut terbawa ke halaman lain.',
        buka: '/invoices',
        tunjuk: 'invoice-filter-bar',
      },
      {
        teks: 'Laporan punya saringan periode, kota, dan chapter di atas ketiga tabnya: Keuangan, Renewal, dan Operasional.',
        buka: '/reports',
        tunjuk: 'report-tabs',
      },
    ],
  },
]

export interface FaqPanduan {
  tanya: string
  jawab: string
  /** Kosong berarti untuk semua peran. */
  peran?: PeranPanduan[]
}

export const FAQ: { kelompok: string; butir: FaqPanduan[] }[] = [
  {
    kelompok: 'Data member dan chapter',
    butir: [
      {
        tanya: 'Bagaimana cara mengubah email atau no. HP member?',
        jawab: 'Buka Member, pilih nama member, lalu tekan Ubah Data. Email dan no. HP bisa diubah di sana.',
        peran: ['admin'],
      },
      {
        tanya: 'Bagaimana cara mengubah status Active menjadi Inactive saat member drop?',
        jawab: 'Buka detail member, tekan Ubah Data, lalu ubah Status keanggotaan ke Inactive. Invoice yang sudah terbit tidak ikut berubah; void dari halaman invoice bila perlu.',
        peran: ['admin'],
      },
      {
        tanya: 'Apakah masa keanggotaan otomatis diperpanjang saat lunas?',
        jawab: 'Ya. Saat invoice lunas, lewat Paper.id, catat manual, atau bukti bayar yang disetujui, jatuh tempo member maju ke akhir masa invoice dan tidak pernah mundur. Pendaftaran yang lunas juga mengisi tanggal bergabung bila masih kosong.',
      },
      {
        tanya: 'Bagaimana cara menghapus member?',
        jawab: 'Buka detail member, lalu tekan Hapus. Member hilang dari daftar, laporan renewal, dan pilihan invoice, tetapi invoice dan pembayarannya tetap tersimpan. Member yang masih punya invoice draft atau belum dibayar harus dihapus atau ditagih dulu invoicenya. Untuk memulihkan, pilih Dihapus di saringan daftar Member, buka membernya, lalu tekan Pulihkan.',
        peran: ['admin'],
      },
      {
        tanya: 'Bagaimana cara mengubah chapter atau kotanya?',
        jawab: 'Buka Chapter, lalu tekan ikon pensil di kartu chapter untuk mengubah nama tampil, area, dan kota. Kota inilah yang dipakai saringan kota.',
        peran: ['admin'],
      },
      {
        tanya: 'Bagaimana cara menghapus chapter?',
        jawab: 'Buka Chapter, lalu tekan ikon tempat sampah di kartu chapter. Chapter hanya bisa dihapus bila tidak lagi punya member, invoice, atau akun ST/MC.',
        peran: ['admin'],
      },
    ],
  },
  {
    kelompok: 'Konfirmasi renewal',
    butir: [
      {
        tanya: 'Siapa yang memasukkan daftar renewal?',
        jawab: 'MC, dari laporan Membership Dues BNI Connect atau dengan mencentang member yang jatuh tempo. ST hanya melihat. Admin juga bisa menyusun daftar untuk beberapa chapter sekaligus.',
      },
      {
        tanya: 'Bagaimana membatalkan daftar yang salah masuk?',
        jawab: 'Di Konfirmasi Renewal, tekan Batalkan pada baris yang belum dijawab. Baris yang sudah dijawab tidak bisa dibatalkan, karena jawabannya menjadi dasar invoice renewal.',
        peran: ['admin', 'mc'],
      },
      {
        tanya: 'Bagaimana cara menambah periode renewal?',
        jawab: 'Admin menekan Kelola Periode di Konfirmasi Renewal. Formulirnya sudah terisi periode sesudah periode terakhir, jadi cukup tekan Tambah periode.',
      },
      {
        tanya: 'Email konfirmasi tidak masuk ke MC. Apa yang harus diperiksa?',
        jawab: 'Lihat pesan setelah menekan Kirim permintaan: pesan itu menyebut jumlah email yang terkirim, yang gagal, dan chapter yang belum punya akun MC. Pastikan MC punya akun di chapter yang benar, lalu periksa folder spam. MC yang menyusun daftarnya sendiri tidak menerima email.',
        peran: ['admin'],
      },
    ],
  },
  {
    kelompok: 'Invoice',
    butir: [
      {
        tanya: 'Apakah Membership Fee otomatis berubah mengikuti KMK?',
        jawab: 'Tidak. Admin mengisi kurs KMK terbaru di Pengaturan, Biaya, tab Kurs, lalu menekan Simpan Perubahan. Sistem menghitung ulang biaya Rupiah dari kurs itu. Invoice yang sudah dibuat nominalnya tidak berubah.',
        peran: ['admin'],
      },
      {
        tanya: 'Apakah invoice renewal harus dibuat satu per satu?',
        jawab: 'Tidak. Saat MC menjawab Diterima, sistem membuat dan mengirim invoicenya sendiri. Yang Diterima tapi belum punya invoice ditagih sekaligus lewat Buat Invoice di atas daftar Konfirmasi Renewal. Untuk yang lain, di Perlu Tindakan centang member di Renewal Jatuh Tempo lalu tekan Buat Invoice Renewal.',
        peran: ['admin'],
      },
      {
        tanya: 'Apakah bisa melihat invoice sudah diterima member?',
        jawab: 'Tab Operasional di Laporan dan tab Pengiriman di Laporan Keuangan menampilkan tanggal kirim, jumlah pengingat, dan status bayar tiap invoice. Paper.id hanya memberi kabar ke sistem saat invoice lunas, jadi sistem tidak tahu kapan invoice dibuka member.',
      },
      {
        tanya: 'Bagaimana bila invoice yang sudah dikirim perlu dibatalkan?',
        jawab: 'Pakai Hapus: centang invoicenya di Semua Invoice atau Perlu Tindakan, lalu tekan Hapus. Sistem ikut menghapus dokumennya di Paper.id sehingga tautan bayarnya mati. Invoice itu pindah ke tab Void.',
        peran: ['admin'],
      },
      {
        tanya: 'Bagaimana mengubah atau menghapus invoice?',
        jawab: 'Invoice draft bisa diubah item, masa berlaku, dan catatannya lewat Ubah Draft, atau dihapus lewat Hapus Draft. Item invoice yang sudah dikirim tidak bisa diubah: tekan Hapus Invoice, buat lagi dengan Simpan sebagai Draft, ubah itemnya, lalu terbitkan.',
        peran: ['admin'],
      },
      {
        tanya: 'Bagaimana menambahkan denda keterlambatan?',
        jawab: 'Nyalakan dulu Denda keterlambatan di Pengaturan, tab Pengingat & Denda. Denda invoice yang telat lalu tampil di daftar dan detail invoice; tekan Tagih Denda untuk mengirim tagihan baru yang memuat dendanya. Untuk invoice draft, tekan Ubah Draft lalu Tambah denda.',
        peran: ['admin'],
      },
    ],
  },
  {
    kelompok: 'Laporan dan saldo',
    butir: [
      {
        tanya: 'Bagaimana melihat laporan satu kota atau satu chapter?',
        jawab: 'Di Laporan, pilih kota lalu chapter di samping periode. Saringan itu berlaku untuk tab Keuangan, Renewal, dan Operasional, dan ikut tersimpan di alamat halaman.',
      },
      {
        tanya: 'Bagaimana cara menarik dana (withdraw)?',
        jawab: 'Platform ini tidak memiliki menu saldo atau penarikan. Dana pembayaran masuk ke akun Paper.id, jadi saldo dan penarikan diurus di sana.',
        peran: ['admin'],
      },
    ],
  },
]
