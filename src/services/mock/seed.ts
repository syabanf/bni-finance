/**
 * Deterministic seed data for the mock backend.
 *
 * Dates are anchored around "today" = 2026-06-15 (the date in the project
 * plan) so renewal-due / overdue logic produces a realistic spread. The data
 * is generated once and held in memory by the store; the UI can mutate it
 * during a session (create / send / pay / cancel invoices).
 */

import type {
  AuditLogEntry,
  Chapter,
  FeeSettings,
  Invoice,
  InvoiceStatus,
  InvoiceType,
  Member,
  Payment,
} from '@/types'
import { addDays, addYear } from '@/lib/date'

const NOW = '2026-06-15'

/** Tahun penomoran invoice, mengikuti nomor literal di db/init.sql. */
const SEED_YEAR = '2026'
const SYNCED_AT = '2026-06-15T07:30:00Z'

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------

export const seedChapters: Chapter[] = [
  { id: 'ch-garuda', name: 'Garuda', displayName: 'Business Network International Garuda', areaName: 'Jakarta Pusat', cityName: 'Jakarta', syncedAt: SYNCED_AT },
  { id: 'ch-nusantara', name: 'Nusantara', displayName: 'Business Network International Nusantara', areaName: 'Jakarta Selatan', cityName: 'Jakarta', syncedAt: SYNCED_AT },
  { id: 'ch-merdeka', name: 'Merdeka', displayName: 'Business Network International Merdeka', areaName: 'Bandung Kota', cityName: 'Bandung', syncedAt: SYNCED_AT },
  { id: 'ch-samudra', name: 'Samudra', displayName: 'Business Network International Samudra', areaName: 'Surabaya Timur', cityName: 'Surabaya', syncedAt: SYNCED_AT },
  // Seed 2026-08-24 — dua kota yang sebelumnya belum terwakili.
  { id: 'ch-cakrawala', name: 'Cakrawala', displayName: 'Business Network International Cakrawala', areaName: 'Denpasar Selatan', cityName: 'Denpasar', syncedAt: SYNCED_AT },
  { id: 'ch-mahakam', name: 'Mahakam', displayName: 'Business Network International Mahakam', areaName: 'Samarinda Kota', cityName: 'Samarinda', syncedAt: SYNCED_AT },
  // Seed 2026-08-24 — empat chapter beserta membernya, melebarkan sebaran ke
  // luar Jawa/Bali/Kalimantan yang sebelumnya jadi satu-satunya bentuk data.
  { id: 'ch-bhinneka', name: 'Bhinneka', displayName: 'Business Network International Bhinneka', areaName: 'Medan Kota', cityName: 'Medan', syncedAt: SYNCED_AT },
  { id: 'ch-kartika', name: 'Kartika', displayName: 'Business Network International Kartika', areaName: 'Semarang Tengah', cityName: 'Semarang', syncedAt: SYNCED_AT },
  { id: 'ch-rinjani', name: 'Rinjani', displayName: 'Business Network International Rinjani', areaName: 'Mataram Barat', cityName: 'Mataram', syncedAt: SYNCED_AT },
  { id: 'ch-khatulistiwa', name: 'Khatulistiwa', displayName: 'Business Network International Khatulistiwa', areaName: 'Pontianak Kota', cityName: 'Pontianak', syncedAt: SYNCED_AT },
  // Seed 2026-12-01 — struktur laporan BNI Connect Grow dan Rise, nama fiktif.
  { id: 'ch-grow', name: 'Grow', displayName: 'Business Network International Grow', areaName: 'Jakarta Barat', cityName: 'Jakarta', syncedAt: SYNCED_AT },
  { id: 'ch-rise', name: 'Rise', displayName: 'Business Network International Rise', areaName: 'Bandung', cityName: 'Bandung', syncedAt: SYNCED_AT },
]

// ---------------------------------------------------------------------------
// Members — name, chapter, joined date drive the generated invoices below.
// ---------------------------------------------------------------------------

interface MemberSeed {
  name: string
  chapterId: string
  joined: string
  status?: Member['status']
  /**
   * Invoice yang dimiliki member ini, berurutan.
   *
   * Tipe ditulis eksplisit, tidak lagi disimpulkan dari posisi. Aturan lama
   * "entri pertama pasti registration" tidak bisa mencerminkan data nyata, di
   * mana sebagian besar member hanya punya satu invoice renewal — dan aturan
   * yang menebak akan selalu meleset di situ.
   */
  history: { status: InvoiceStatus; type: InvoiceType }[]
}

const memberSeeds: MemberSeed[] = [
  // Cerminan persis db/init.sql — nama, chapter, urutan, tipe, dan status
  // invoice-nya. Beralih antara Data Contoh dan Backend API tidak boleh
  // mengubah dunia yang dilihat pengguna; kalau berbeda, demo menjanjikan
  // sesuatu yang tidak akan mereka temukan di sistem sebenarnya.
  //
  // Enam invoice, mencakup kelima status, sama seperti data nyata.
  { name: 'Budi Santoso', chapterId: 'ch-garuda', joined: '2025-09-15',
    history: [{ status: 'sent', type: 'renewal' }] },
  { name: 'Siti Rahayu', chapterId: 'ch-garuda', joined: '2025-10-19',
    history: [{ status: 'overdue', type: 'renewal' }] },
  { name: 'Andi Wijaya', chapterId: 'ch-nusantara', joined: '2025-08-31',
    history: [{ status: 'paid', type: 'renewal' }] },
  { name: 'Dewi Lestari', chapterId: 'ch-nusantara', joined: '2026-04-17',
    history: [{ status: 'draft', type: 'registration' }] },
  { name: 'Rudi Hartono', chapterId: 'ch-merdeka', joined: '2026-02-02',
    history: [{ status: 'paid', type: 'renewal' }] },
  { name: 'Maya Puspita', chapterId: 'ch-merdeka', joined: '2026-06-01',
    status: 'pending', history: [] },
  { name: 'Hendra Gunawan', chapterId: 'ch-samudra', joined: '2026-06-21',
    history: [{ status: 'cancelled', type: 'registration' }] },
  { name: 'Rina Kartika', chapterId: 'ch-samudra', joined: '2025-05-12',
    status: 'inactive', history: [] },

  // --- Seed 2026-08-24: member yang BELUM punya invoice ---------------------
  // Cerminan db/seeds/2026-08-24-member-tanpa-invoice.sql. Semuanya
  // history: [] — itu seluruh maksudnya. Halaman "Buat Invoice" hanya
  // menampilkan member yang belum punya invoice pendaftaran aktif; tanpa
  // tambahan ini, daftarnya habis begitu member lama ditagih dan alur
  // pengiriman tidak bisa dicoba lagi.
  { name: 'Gita Anindya', chapterId: 'ch-cakrawala', joined: '2026-08-24',
    status: 'pending', history: [] },
  { name: 'Bayu Prakoso', chapterId: 'ch-cakrawala', joined: '2026-08-24',
    status: 'pending', history: [] },
  { name: 'Nadia Rahmawati', chapterId: 'ch-mahakam', joined: '2026-08-24',
    status: 'pending', history: [] },
  { name: 'Fajar Nugroho', chapterId: 'ch-mahakam', joined: '2026-08-24',
    status: 'pending', history: [] },
  { name: 'Laras Wulandari', chapterId: 'ch-garuda', joined: '2025-08-31',
    history: [] },
  { name: 'Reza Firmansyah', chapterId: 'ch-nusantara', joined: '2025-09-07',
    history: [] },
  { name: 'Ayu Kusuma', chapterId: 'ch-merdeka', joined: '2025-09-14',
    history: [] },
  { name: 'Yoga Pratama', chapterId: 'ch-samudra', joined: '2026-07-25',
    history: [] },

  // --- Seed 2026-08-24: chapter baru beserta membernya ----------------------
  // Cerminan db/seeds/2026-08-24-chapter-baru-beserta-member.sql. Lima member
  // per chapter, semuanya history: [] — tidak ada satu pun yang punya invoice.
  { name: 'Tengku Iskandar', chapterId: 'ch-bhinneka', joined: '2026-08-24', status: 'pending', history: [] },
  { name: 'Melati Sinaga', chapterId: 'ch-bhinneka', joined: '2026-08-24', status: 'pending', history: [] },
  { name: 'Ronald Sitorus', chapterId: 'ch-bhinneka', joined: '2025-09-02', history: [] },
  { name: 'Farida Lubis', chapterId: 'ch-bhinneka', joined: '2025-09-09', history: [] },
  { name: 'Anwar Nasution', chapterId: 'ch-bhinneka', joined: '2026-07-10', history: [] },

  { name: 'Sri Handayani', chapterId: 'ch-kartika', joined: '2026-08-24', status: 'pending', history: [] },
  { name: 'Bagas Susilo', chapterId: 'ch-kartika', joined: '2026-08-24', status: 'pending', history: [] },
  { name: 'Ratna Wijayanti', chapterId: 'ch-kartika', joined: '2025-09-05', history: [] },
  { name: 'Joko Prasetyo', chapterId: 'ch-kartika', joined: '2025-09-12', history: [] },
  { name: 'Endah Puspitasari', chapterId: 'ch-kartika', joined: '2026-08-04', history: [] },

  { name: 'Lalu Ahmad', chapterId: 'ch-rinjani', joined: '2026-08-24', status: 'pending', history: [] },
  { name: 'Baiq Salma', chapterId: 'ch-rinjani', joined: '2026-08-24', status: 'pending', history: [] },
  { name: 'Wayan Sudirja', chapterId: 'ch-rinjani', joined: '2025-09-07', history: [] },
  { name: 'Dinda Maharani', chapterId: 'ch-rinjani', joined: '2025-09-14', history: [] },
  { name: 'Haris Munandar', chapterId: 'ch-rinjani', joined: '2026-06-15', history: [] },

  { name: 'Rudi Tanjaya', chapterId: 'ch-khatulistiwa', joined: '2026-08-24', status: 'pending', history: [] },
  { name: 'Siska Halim', chapterId: 'ch-khatulistiwa', joined: '2026-08-24', status: 'pending', history: [] },
  { name: 'Bambang Setiadi', chapterId: 'ch-khatulistiwa', joined: '2025-09-03', history: [] },
  { name: 'Novi Andriani', chapterId: 'ch-khatulistiwa', joined: '2025-09-10', history: [] },
  { name: 'Yusuf Maulana', chapterId: 'ch-khatulistiwa', joined: '2026-08-09', history: [] },

  // --- Seed 2026-09-11: visitor --------------------------------------------
  // Cerminan db/seeds/2026-09-11-visitor.sql. Tamu yang datang ke pertemuan
  // tapi belum mendaftar — history: [] dan tanpa tanggal perpanjangan, karena
  // keanggotaannya memang belum ada.
  { name: 'Bayu Anggara', chapterId: 'ch-garuda', joined: '2026-08-28', status: 'visitor', history: [] },
  { name: 'Nadia Prameswari', chapterId: 'ch-garuda', joined: '2026-09-04', status: 'visitor', history: [] },
  { name: 'Reza Firmansyah', chapterId: 'ch-nusantara', joined: '2026-08-21', status: 'visitor', history: [] },
  { name: 'Clara Simanjuntak', chapterId: 'ch-bhinneka', joined: '2026-09-08', status: 'visitor', history: [] },

  // --- Seed 2026-12-01: Grow dan Rise --------------------------------------
  // Cerminan db/seeds/2026-12-01-grow-rise.sql: jumlah, status, dan jatuh tempo
  // dari laporan BNI Connect, nama fiktif. Jatuh tempo = bergabung + 1 tahun.
  { name: 'Arief Gunadi', chapterId: 'ch-grow', joined: '2026-02-01', history: [] },
  { name: 'Clarissa Tan', chapterId: 'ch-grow', joined: '2026-02-01', history: [] },
  { name: 'Hanum Safitri', chapterId: 'ch-grow', joined: '2026-02-01', history: [] },
  { name: 'Bima Oktavian', chapterId: 'ch-grow', joined: '2026-02-01', history: [] },
  { name: 'Galih Ramadhan', chapterId: 'ch-grow', joined: '2026-12-01', history: [] },
  { name: 'Indira Kusnadi', chapterId: 'ch-rise', joined: '2025-12-01', history: [] },
  { name: 'Teguh Santika', chapterId: 'ch-rise', joined: '2026-03-01', history: [] },
  { name: 'Wulan Pertiwi', chapterId: 'ch-rise', joined: '2026-04-01', history: [] },
  { name: 'Fikri Hamdani', chapterId: 'ch-rise', joined: '2026-05-01', history: [] },
  { name: 'Sekar Ayuningtyas', chapterId: 'ch-rise', joined: '2026-05-01', history: [] },
]

// ---------------------------------------------------------------------------
// Fee settings
// ---------------------------------------------------------------------------

export const seedFeeSettings: FeeSettings = {
  id: 'fee-default',
  // Harga yang berlaku sejak MOM 10 September 2026, sama dengan nilai bawaan
  // di db/init.sql. Mock yang membawa harga lain membuat halaman Pengaturan
  // menampilkan angka berbeda tergantung mode, dan yang melihatnya tidak punya
  // cara tahu mana yang benar.
  // Rincian per komponen aktif secara bawaan sejak 1 Desember 2026, jadi harga
  // adalah jumlah baris komponennya pada kurs 16.000 (sama dengan backend
  // setelah settings.AktifkanRincianSekali).
  registrationFee: 15_220_000,
  renewalFee: 11_523_200,
  currency: 'IDR',
  // Sama persis dengan nilai bawaan kolom di db/init.sql: USD × kurs harus
  // menghasilkan Rupiah di atas tanpa sisa.
  registrationFeeUsd: 920,
  renewalFeeUsd: 720.2,
  usdRate: 16_000,
  // Sama dengan nilai bawaan kolom di db/init.sql: terisi dari lembar klien,
  // tetapi belum aktif sampai admin menyimpannya.
  rincian: { aktif: true, pendaftaranUsd: 180, keanggotaanUsd: 648.83, ppnPersen: 11, training: 500_000 },
  notes: 'Biaya pendaftaran berlaku untuk visitor yang resmi bergabung. Renewal dibayar tahunan.',
  updatedBy: 'admin-national',
  updatedAt: '2026-01-05T03:00:00Z',
  createdAt: '2026-01-05T03:00:00Z',
}

// ---------------------------------------------------------------------------
// Generation: members → invoices → payments → audit log
// ---------------------------------------------------------------------------

/**
 * Dua alamat milik tim, dipakai berselang-seling untuk seluruh member seed.
 *
 * Alasannya sama dengan [SEED_PHONE]: menerbitkan invoice dengan kanal email
 * menyala membuat Paper.id benar-benar mengirim ke alamat yang tertulis di
 * member. Alamat karangan bisa saja milik orang lain; dengan alamat milik tim,
 * uji coba hanya sampai ke kita.
 *
 * Dua dan bukan satu supaya kedua kotak masuk benar-benar teruji — pengantaran
 * bisa berhasil ke satu domain dan tersaring di domain lain, dan itu hanya
 * ketahuan bila keduanya dipakai.
 *
 * Ganti bila kotak masuk ujinya berganti — jangan dikembalikan menjadi
 * per-nama.
 */
const SEED_EMAILS = ['muhfahmifm@gmail.com', 'fahmi@wit.id'] as const

/**
 * Satu nomor untuk seluruh member seed, dan itu disengaja.
 *
 * Menerbitkan invoice dengan kanal WhatsApp menyala membuat Paper.id benar-benar
 * mengirim pesan ke nomor yang tertulis di member. Nomor karangan yang berbeda-
 * beda berarti pesan uji coba mendarat di ponsel orang lain yang kebetulan
 * memiliki nomor itu. Dengan satu nomor milik tim, uji coba hanya sampai ke
 * kita sendiri.
 *
 * Ganti bila ponsel ujinya berganti — jangan dikembalikan menjadi acak.
 * Alamat email mengikuti alasan yang sama; lihat SEED_EMAILS.
 */
const SEED_PHONE = '082240274833'

interface BuiltData {
  members: Member[]
  invoices: Invoice[]
  payments: Payment[]
  auditLog: AuditLogEntry[]
}

export function buildSeedData(): BuiltData {
  const members: Member[] = []
  const invoices: Invoice[] = []
  const payments: Payment[] = []
  const auditLog: AuditLogEntry[] = []

  let invoiceSeq = 0
  let paymentSeq = 0
  let auditSeq = 0

  memberSeeds.forEach((seed, idx) => {
    const memberId = `m${String(idx + 1).padStart(3, '0')}`
    const member: Member = {
      id: memberId,
      chapterId: seed.chapterId,
      name: seed.name,
      email: SEED_EMAILS[idx % SEED_EMAILS.length],
      phone: SEED_PHONE,
      status: seed.status ?? (seed.history.some((h) => h.status === 'overdue') ? 'pending' : 'active'),
      joinedDate: seed.joined,
      // Member yang PUNYA riwayat invoice mendapat renewalDate dari periode
      // invoice terakhirnya, di bawah. Yang tidak punya riwayat mendapatnya
      // dari joinedDate + 1 tahun.
      //
      // Sebelumnya yang tanpa riwayat dibiarkan null, dan itu membuat mock
      // berbeda dari Postgres: seed SQL 2026-08-24 mengisi renewal_date untuk
      // member aktif tanpa invoice, sementara mock menampilkannya "—". Beralih
      // sumber data mengubah dunia yang dilihat pengguna, dan itu justru yang
      // paling ingin dihindari dari punya dua sumber.
      // Visitor ikut null, sama seperti `pending`.
      //
      // Bukan kosmetik: renewal_date adalah kolom yang dibaca pemanen renewal.
      // Tamu yang punya tanggal jatuh tempo masuk antrean tagihan lewat pintu
      // yang tidak dijaga penyaring status — dan mock yang lebih longgar
      // daripada seed SQL (yang menulisnya null) membuat demo memperlihatkan
      // sesuatu yang tidak akan terjadi di server.
      renewalDate:
        seed.status === 'pending' || seed.status === 'visitor' || !seed.joined
          ? null
          : addYear(seed.joined),
      syncedAt: SYNCED_AT,
    }
    members.push(member)

    // Walk the member's invoice history. First entry = registration, the rest = renewals.
    let periodStart = seed.joined
    seed.history.forEach(({ status, type }, hIdx) => {
      invoiceSeq += 1
      // Nominal invoice contoh mengikuti angka di db/init.sql apa adanya, bukan
      // diturunkan dari seedFeeSettings. Tagihan yang sudah terbit memang
      // memakai harga yang berlaku saat itu, dan menurunkannya dari pengaturan
      // sekarang akan menulis ulang sejarah setiap kali harganya diubah.
      //
      // Renewal sempat memakai seedFeeSettings.renewalFee. Itu kebetulan cocok
      // selama keduanya sama-sama 1.500.000, lalu berhenti cocok begitu harga
      // pengaturan diperbarui ke 12.700.000 sementara db/init.sql tetap
      // menyeed 1.500.000.
      const amount = type === 'registration' ? 2_000_000 : 1_500_000
      const periodEnd = addYear(periodStart)
      // Issued shortly before the period starts (registration on join day; renewal ~ when prior ends).
      const dueDate = hIdx === 0 ? periodStart : addDays(periodStart, -2)
      const createdAt = `${dueDate}T02:00:00Z`
      // Tahunnya tetap, bukan diturunkan dari jatuh tempo. Nomor di
      // db/init.sql ditulis literal sebagai INV-2026-001 sampai 006, dan
      // menurunkannya dari tanggal membuat tiga nomor pertama jatuh ke 2025 —
      // beda dengan data nyata tanpa alasan yang bisa dijelaskan ke pengguna.
      const number = `INV-${SEED_YEAR}-${String(invoiceSeq).padStart(3, '0')}`

      const invoiceId = `inv-${String(invoiceSeq).padStart(4, '0')}`
      const sent = status === 'sent' || status === 'paid' || status === 'overdue'
      const paid = status === 'paid'

      const invoice: Invoice = {
        id: invoiceId,
        number,
        memberId,
        chapterId: seed.chapterId,
        type,
        amount,
        currency: 'IDR',
        dueDate,
        periodStart,
        periodEnd,
        status,
        paperIdInvoiceId: sent ? `PPR-${invoiceSeq}${dueDate.slice(2, 4)}` : undefined,
        paperIdInvoiceUrl: sent ? `https://app.paper.id/invoice/PPR-${invoiceSeq}` : undefined,
        paperIdPaymentUrl: sent ? `https://pay.paper.id/PPR-${invoiceSeq}` : undefined,
        paperIdSentAt: sent ? `${addDays(dueDate, 0)}T03:15:00Z` : undefined,
        paidAt: paid ? `${addDays(dueDate, 4)}T08:20:00Z` : undefined,
        paidAmount: paid ? amount : undefined,
        notes: undefined,
        createdBy: 'admin-national',
        cancelledBy: status === 'cancelled' ? 'admin-national' : undefined,
        cancelledAt: status === 'cancelled' ? `${addDays(dueDate, 3)}T05:00:00Z` : undefined,
        cancelReason: status === 'cancelled' ? 'Member mengundurkan diri sebelum pembayaran.' : undefined,
        createdAt,
        updatedAt: paid ? `${addDays(dueDate, 4)}T08:20:00Z` : createdAt,
      }
      invoices.push(invoice)

      // Audit trail
      const pushAudit = (action: AuditLogEntry['action'], oldS: InvoiceStatus | undefined, newS: InvoiceStatus, at: string, notes?: string) => {
        auditSeq += 1
        auditLog.push({
          id: `aud-${String(auditSeq).padStart(4, '0')}`,
          invoiceId,
          action,
          oldStatus: oldS,
          newStatus: newS,
          actorId: 'admin-national',
          actorName: 'Admin Nasional',
          notes,
          createdAt: at,
        })
      }
      pushAudit('created', undefined, 'draft', createdAt, `Invoice ${type} dibuat`)
      if (sent) pushAudit('sent', 'draft', 'sent', `${dueDate}T03:15:00Z`, 'Dikirim ke Paper.id')
      if (paid) pushAudit('paid', 'sent', 'paid', invoice.paidAt!, 'Pembayaran diterima via Paper.id')
      if (status === 'overdue') pushAudit('overdue', 'sent', 'overdue', addDays(dueDate, 32) + 'T00:05:00Z', 'Jatuh tempo terlewati')
      if (status === 'cancelled') pushAudit('cancelled', 'draft', 'cancelled', invoice.cancelledAt!, invoice.cancelReason)

      // Payment record for paid invoices
      if (paid) {
        paymentSeq += 1
        payments.push({
          id: `pay-${String(paymentSeq).padStart(4, '0')}`,
          invoiceId,
          amount,
          paidAt: invoice.paidAt!,
          paymentMethod: ['virtual_account', 'bank_transfer', 'qris'][invoiceSeq % 3],
          paperIdPaymentId: `PAY-${invoiceSeq}${dueDate.slice(2, 4)}`,
          paperIdStatus: 'success',
          createdAt: invoice.paidAt!,
        })
      }

      // The membership lapses when its latest covered period ends. The backend
      // filters renewal-due on `renewal_date` alone, so leaving it null here
      // would make that endpoint permanently empty on mock data.
      if (status !== 'cancelled') member.renewalDate = periodEnd

      // Next renewal period begins the day after the current one ends.
      periodStart = addDays(periodEnd, 1)
    })
  })

  return { members, invoices, payments, auditLog }
}

export { NOW }
