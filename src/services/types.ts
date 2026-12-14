/**
 * Repository contracts — the boundary between the presentation layer and the
 * data source. Pages and hooks depend ONLY on these interfaces. Concrete
 * implementations live under `services/mock` today and can be replaced with
 * HTTP implementations later (see `services/index.ts`).
 *
 * Everything is async so swapping to a network-backed source is a no-op for
 * callers.
 */

import type {
  ImportHasil,
  Member,
  MemberStatus,
  ManagedUser,
  RenewalAnswer,
  RenewalPeriod,
  RenewalRequest,
  PaymentProof,
  ProofStatus,
  BarisBiaya,
  BilledTo,
  BusinessField,
  HasilLaporanEmail,
  HasilTagih,
  LaporanRenewal,
  SimpanPeriodeInput,
  UserRole,
  AuditLogEntry,
  AuthUser,
  Chapter,
  ChapterCounts,
  DashboardSummary,
  FeeSettings,
  Invoice,
  InvoiceFilters,
  InvoiceType,
  InvoicePage,
  InvoiceWithRelations,
  MemberWithChapter,
  PaymentWithInvoice,
  RenewalDueMember,
  Payment,
  MemberFilters,
  MemberPage,
  PaymentFilters,
  PaymentPage,
  ReportDetailRow,
  ReportFilters,
  ReportSummary,
} from '@/types'

export interface AuthRepository {
  /**
   * Masuk. Bisa berakhir di salah satu dari DUA keadaan.
   *
   * Kalau OTP menyala, kata sandi yang benar belum menghasilkan sesi — ia
   * mengembalikan { otpRequired: true } dan kode dikirim ke email. Sesinya baru
   * ada setelah verifikasiOtp().
   */
  login(email: string, password: string): Promise<{ user: AuthUser; otpRequired?: boolean }>
  /** Menukar kode dari email dengan sesi. */
  verifikasiOtp(email: string, code: string): Promise<AuthUser>
  /**
   * Meminta tautan reset dikirim ke email.
   *
   * SELALU berhasil, ada atau tidak ada akunnya — jawabannya sengaja tidak
   * bisa dipakai memeriksa siapa yang punya akun di sini.
   */
  mintaResetSandi(email: string): Promise<string>
  /** Menukar token dari email dengan kata sandi baru. */
  resetSandi(token: string, password: string): Promise<string>
  logout(): Promise<void>
  getCurrentUser(): AuthUser | null
  /** Update the signed-in user's display name. */
  updateProfile(input: { name: string }): Promise<AuthUser>
  /** Set a new password for the signed-in user. */
  updatePassword(newPassword: string): Promise<void>
}

/**
 * Pengelolaan akun — dipakai halaman Pengguna.
 *
 * Ada karena tanpanya peran ST dan MC tidak bisa dibuat sama sekali dari
 * aplikasi: batas chapter sudah ditegakkan backend, tapi akun yang memakainya
 * hanya bisa dibuat lewat curl.
 */
export interface UserRepository {
  list(): Promise<ManagedUser[]>
  create(input: CreateUserInput): Promise<ManagedUser>
  /** Mengubah peran dan lingkup; email login dan nama ikut diubah bila diisi (admin). */
  changeRole(
    id: string,
    role: UserRole,
    chapterId: string | null,
    ubah?: { email?: string; name?: string },
  ): Promise<ManagedUser>
  remove(id: string): Promise<void>
}

export interface CreateUserInput {
  email: string
  name: string
  password: string
  role: UserRole
  /** Wajib untuk `st` dan `mc`, harus kosong untuk `admin` dan `user`. */
  chapterId: string | null
}

/**
 * Konfirmasi renewal — ST menanyakan, MC menjawab.
 *
 * ST TIDAK boleh menjawab, dan itu inti alurnya: ia yang bertanya, jadi
 * membiarkannya menjawab sendiri membuat konfirmasinya tidak berarti apa-apa.
 * Aturan itu ditegakkan server; di sini hanya tombolnya yang disembunyikan.
 */
/**
 * Impor chapter dan member dari berkas.
 *
 * SELALU dua langkah: `preview` tidak pernah menulis. Impor yang langsung
 * menulis menyembunyikan chapter yang salah ketik, kolom yang tergeser, dan id
 * ganda di balik satu kalimat "berhasil" — dan pada data keanggotaan, itu baru
 * ketahuan saat tagihannya salah kirim.
 */
/**
 * Mempersempit impor ke satu chapter, dan menentukan status bawaannya.
 *
 * Keduanya datang dari KONTEKS tombolnya — kartu chapter tertentu, tombol
 * "Impor Visitor" — bukan dari isi berkasnya. Daftar hadir pertemuan tidak
 * pernah memuat kolom chapter maupun status.
 */
export interface ImportOpsi {
  /** Baris tanpa kolom chapter mengikutinya; baris chapter LAIN ditolak. */
  chapter?: string
  /** Dipakai hanya untuk baris yang kolom statusnya kosong. */
  statusBawaan?: MemberStatus
}

export interface ImportRepository {
  preview(jenis: 'chapters' | 'members', file: File, opsi?: ImportOpsi): Promise<ImportHasil>
  apply(jenis: 'chapters' | 'members', file: File, opsi?: ImportOpsi): Promise<ImportHasil>
}

/**
 * Master data periode konfirmasi renewal. Membaca terbuka untuk semua peran,
 * menulis hanya admin.
 */
export interface PeriodRepository {
  list(): Promise<RenewalPeriod[]>
  create(input: SimpanPeriodeInput): Promise<RenewalPeriod>
  update(id: string, input: Partial<SimpanPeriodeInput>): Promise<RenewalPeriod>
  /** Ditolak bila periodenya sudah punya permintaan konfirmasi. */
  remove(id: string): Promise<void>
}

export interface RenewalRepository {
  /** `period` kosong berarti semua periode. */
  list(params?: { answer?: RenewalAnswer; period?: string }): Promise<RenewalRequest[]>
  /**
   * ST meminta konfirmasi untuk sekumpulan member.
   *
   * `assignedMc` boleh null — permintaan tetap terlihat oleh SELURUH MC di
   * chapter itu. Menuntutnya terisi akan menghentikan ST yang chapternya belum
   * punya akun MC sama sekali.
   */
  request(
    memberIds: string[],
    period: string,
    assignedMc?: string | null,
  ): Promise<{ dibuat: number; dilewati: number; visitor: number; total: number; email?: HasilEmailMC }>
  /**
   * MC menjawab satu permintaan. Jawaban Diterima ikut menerbitkan dan
   * mengirim invoice renewal; hasilnya ada di `tagihan`.
   */
  answer(id: string, answer: RenewalAnswer, note?: string): Promise<RenewalRequest & { tagihan?: HasilTagih }>
  /** Admin: terbitkan dan kirim invoice renewal untuk konfirmasi Diterima yang belum punya invoice. */
  createInvoice(id: string): Promise<RenewalRequest & { tagihan?: HasilTagih }>
  /** Batalkan permintaan yang belum dijawab (admin, ST). */
  cancel(id: string): Promise<void>
  /** Ringkasan per periode dan per chapter (periode terpilih), dalam lingkup chapter pengguna. */
  report(params?: { period?: string; chapterId?: string; city?: string }): Promise<LaporanRenewal>
  /** Admin dan ST: kirim laporan renewal per member ke email ST tiap chapter. */
  emailReport(params: { period?: string; chapterId?: string }): Promise<HasilLaporanEmail>
}

export interface HasilMassal {
  total: number
  berhasil: number
  gagal: number
  /** status: kode HTTP kegagalan; 502 berarti Paper.id menolak atau tidak terjangkau. */
  baris: { invoiceId: string; number?: string; berhasil: boolean; alasan?: string; status?: number }[]
}

/** Master data bidang usaha untuk formulir member. Mengubahnya khusus admin. */
export interface BusinessFieldRepository {
  list(): Promise<BusinessField[]>
  create(name: string): Promise<BusinessField>
  rename(id: number, name: string): Promise<BusinessField>
  remove(id: number): Promise<void>
}

export interface KirimBuktiInput {
  invoiceId: string
  amount: number
  paidAt: string
  paymentMethod?: string
  note?: string
  file: File
}

/** Bukti bayar: ST mengirim, finance menyetujui atau menolak. */
export interface ProofRepository {
  list(params?: {
    status?: ProofStatus
    invoiceId?: string
    chapterId?: string
    city?: string
    periodFrom?: string
    periodTo?: string
  }): Promise<PaymentProof[]>
  submit(input: KirimBuktiInput): Promise<PaymentProof>
  /** Mencatat pembayaran dan menandai invoice lunas. */
  approve(id: string, note?: string): Promise<PaymentProof>
  /** Alasan wajib, supaya ST tahu apa yang harus diperbaiki. */
  reject(id: string, note: string): Promise<PaymentProof>
  /** ST menarik bukti yang belum diperiksa. */
  withdraw(id: string): Promise<void>
}

/** Pemberitahuan ke MC setelah permintaan konfirmasi renewal dibuat. */
export interface HasilEmailMC {
  terkirim: number
  gagal: number
  belumDikonfigurasi: boolean
  chapterTanpaMc: string[]
}

export interface UpdateDraftInput {
  /** Mengganti seluruh item; nominal invoice menjadi jumlahnya. */
  rincian?: BarisBiaya[]
  periodStart?: string
  periodEnd?: string
  notes?: string
}

export interface ChapterRepository {
  list(): Promise<Chapter[]>
  /** Jumlah member dan nominal tunggakan tiap chapter, dihitung server. */
  counts(): Promise<ChapterCounts[]>
  getById(id: string): Promise<Chapter | null>
  /** Tambah satu chapter (admin). */
  create(input: CreateChapterInput): Promise<Chapter>
  /** Ubah nama tampil, area, atau kota chapter (admin). */
  update(id: string, input: UpdateChapterInput): Promise<Chapter>
  /** Hapus chapter yang tidak lagi dipakai member, invoice, atau akun (admin). */
  remove(id: string): Promise<void>
  /** Pull fresh data from BNI VM and refresh the local mirror. */
  sync(): Promise<{ count: number; syncedAt: string; needsReview?: string[] }>
}

export interface CreateChapterInput {
  id: string
  name: string
  displayName: string
  areaName?: string
  cityName?: string
}

export interface MemberRepository {
  /** SELURUH member yang cocok. Untuk daftar berhalaman pakai listPaged. */
  list(params?: MemberFilters): Promise<MemberWithChapter[]>
  /** Satu halaman, disaring dan dihitung server. */
  listPaged(filters?: MemberFilters): Promise<MemberPage>
  getById(id: string): Promise<MemberWithChapter | null>
  /** Members eligible for a new registration invoice (no active one yet). */
  eligibleForRegistration(): Promise<MemberWithChapter[]>
  /** Tambah satu member (admin). */
  create(input: CreateMemberInput): Promise<Member>
  /** Ubah kontak atau status member (admin). String kosong mengosongkan kolomnya. */
  update(id: string, input: UpdateMemberInput): Promise<Member>
  /** Hapus (arsipkan) member (admin). Ditolak bila masih ada invoice draft atau belum dibayar. */
  remove(id: string): Promise<void>
  /** Pulihkan member arsip (admin). */
  restore(id: string): Promise<Member>
  sync(): Promise<{ count: number; syncedAt: string; needsReview?: string[] }>
  /** Tandai perpanjangan sudah diajukan (admin). Tanggal kosong = hari ini. */
  markExtensionSubmitted(ids: string[], submittedAt?: string): Promise<{ ditandai: number; dilewati: number }>
  unmarkExtensionSubmitted(id: string): Promise<void>
}

export type UpdateChapterInput = Partial<Pick<Chapter, 'displayName' | 'areaName' | 'cityName'>>

export type UpdateMemberInput = Partial<Pick<Member, 'status' | 'chapterId'>> & {
  renewalDate?: string
  joinedDate?: string
  email?: string
  phone?: string
  company?: string
  businessField?: string
}

export interface CreateMemberInput {
  chapterId: string
  name: string
  email?: string
  phone?: string
  company?: string
  businessField?: string
  status?: MemberStatus
}

export interface InvoiceRepository {
  list(filters?: InvoiceFilters): Promise<InvoiceWithRelations[]>
  /**
   * Satu halaman, disaring dan dihitung SERVER.
   *
   * Terpisah dari list() dengan sengaja. list() menarik apa adanya dan dipakai
   * pemanggil yang memang butuh seluruh baris; ia juga masih terpaku pada batas
   * 200 baris — potongan diam yang belum diperbaiki untuk Dasbor, daftar
   * Chapter, dan Notifikasi.
   */
  listPaged(filters?: InvoiceFilters): Promise<InvoicePage>
  getById(id: string): Promise<InvoiceWithRelations | null>
  listByMember(memberId: string): Promise<Invoice[]>
  create(input: CreateInvoiceInput): Promise<Invoice>
  /** Push to Paper.id and move the invoice to `sent`. Bawaannya atas nama pribadi. */
  send(id: string, billedTo?: BilledTo): Promise<Invoice>
  /**
   * Void invoice yang belum dibayar, tanpa alasan, dan hapus dokumennya di
   * Paper.id. Hasil per invoice; satu kegagalan tidak menghentikan sisanya.
   */
  voidBulk(ids: string[], opsi?: { tanpaPaperId?: boolean }): Promise<HasilMassal>
  /** Re-send an already-sent/overdue invoice to Paper.id (refreshes payment link). */
  resend(id: string): Promise<Invoice>
  cancel(id: string, reason: string): Promise<Invoice>
  /**
   * Terbitkan tagihan baru yang memuat denda tercatat, menggantikan dokumen
   * Paper.id yang lama.
   */
  sendLateFee(id: string): Promise<Invoice>
  /** Ubah item, masa berlaku, atau catatan invoice draft. */
  updateDraft(id: string, input: UpdateDraftInput): Promise<Invoice>
  /** Hapus invoice draft. Invoice yang sudah dikirim dibatalkan, bukan dihapus. */
  remove(id: string): Promise<void>
  /**
   * Memutus keanggotaan: invoicenya gugur karena hubungannya berakhir.
   *
   * Berbeda dari `cancel`, dan bedanya bukan kosmetik — `cancel` adalah
   * pembatalan biasa (salah terbit, member menunda), sedangkan ini menandai
   * tagihan yang gugur karena keanggotaannya diputus. Menyatukan keduanya
   * membuat laporan tidak bisa lagi membedakan tagihan yang batal dari
   * hubungan yang berakhir.
   */
  terminate(id: string, reason: string): Promise<Invoice>
  /** Simulate a Paper.id "payment.success" webhook for a sent invoice. */
  markPaid(id: string): Promise<Invoice>
  /** Manually record an offline payment (e.g. bank transfer) with optional proof. */
  recordManualPayment(id: string, input: ManualPaymentInput): Promise<Invoice>
  /** Lampirkan atau ganti faktur pajak. Hanya untuk invoice yang sudah lunas. */
  attachTaxInvoice(id: string, file: File): Promise<Invoice>
  getAuditLog(invoiceId: string): Promise<AuditLogEntry[]>
  /** Members at/near the end of their membership period. */
  renewalDue(withinDays?: number): Promise<RenewalDueMember[]>
}

export interface CreateInvoiceInput {
  memberId: string
  type: InvoiceType
  amount: number
  dueDate: string
  periodStart: string
  periodEnd: string
  notes?: string
}

export interface ManualPaymentInput {
  amount: number
  paidAt: string
  method: string
  note?: string
  /** URL of the uploaded payment proof (from PaymentRepository.uploadProof). */
  proofUrl?: string
}

export interface SettingsRepository {
  getFees(): Promise<FeeSettings>
  updateFees(
    input: Pick<FeeSettings, 'registrationFeeUsd' | 'renewalFeeUsd' | 'usdRate' | 'rincian' | 'notes'>,
  ): Promise<FeeSettings>
}

export interface PaymentRepository {
  /** SELURUH pembayaran yang cocok. Untuk daftar berhalaman pakai listPaged. */
  list(filters?: PaymentFilters): Promise<PaymentWithInvoice[]>
  /** Satu halaman, disaring dan dijumlahkan server. */
  listPaged(filters?: PaymentFilters): Promise<PaymentPage>
  getById(id: string): Promise<PaymentWithInvoice | null>
  listByInvoice(invoiceId: string): Promise<PaymentWithInvoice[]>
  /** Upload a payment-proof file, returning a URL to store with the payment. */
  uploadProof(file: File): Promise<string>
  /** Ubah metode atau catatan pembayaran. Nominal dan tanggalnya tetap. */
  update(id: string, input: { paymentMethod?: string; note?: string }): Promise<Payment>
}

export interface UrgentCount {
  overdue: number
  renewalDue: number
  total: number
}

export interface ReportRepository {
  summary(filters?: ReportFilters): Promise<ReportSummary>
  /** Satu halaman detail invoice. */
  detailPaged(filters?: ReportFilters): Promise<{ rows: ReportDetailRow[]; total: number }>
  /** SELURUH detail invoice pada periode, untuk ekspor. */
  detail(filters?: ReportFilters): Promise<ReportDetailRow[]>
}

export interface DashboardRepository {
  /** type kosong = semua tipe. */
  summary(params?: { type?: InvoiceType; periodFrom?: string; periodTo?: string }): Promise<DashboardSummary>
}
