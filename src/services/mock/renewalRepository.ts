import type { RenewalRepository } from '@/services/types'
import type { HasilTagih, RenewalAnswer, RenewalRequest, RenewalStage, RingkasanRenewal } from '@/types'
import { addDays, addYear, todayISO } from '@/lib/date'
import { delay, diKota, nextId, nowISO, store } from './store'
import { mockUserRepository } from './userRepository'
// Kedua modul saling mengimpor. Aman karena tidak ada yang memanggil fungsi
// modul lain saat dimuat, hanya saat repository dipakai.
import { mockPeriodRepository, periodeTerdaftar } from './periodRepository'
import { mockInvoiceRepository } from './invoiceRepository'
import { mockSettingsRepository } from './settingsRepository'
import { getMockAppSetting } from './appSettings'
import { buktiMenunggu } from './proofRepository'

/**
 * Konfirmasi renewal versi contoh.
 *
 * Menegakkan aturan yang SAMA dengan backend, bukan versi longgarnya:
 *
 *   - satu baris per member per periode (menekan dua kali tidak menggandakan)
 *   - `pending` bukan jawaban yang sah, itu keadaan awal
 *
 * Mock yang lebih longgar membuat orang menyusun sesuatu di demo yang ditolak
 * sistem sebenarnya — dan itu baru terlihat setelah mereka memercayainya.
 */
const requests: RenewalRequest[] = []

/**
 * Invoice renewal untuk konfirmasi ini, dengan aturan yang sama dengan server:
 * invoice renewal member itu yang dibuat setelah konfirmasinya diminta dan
 * tidak dibatalkan, yang terbaru.
 */
function invoiceKonfirmasi(r: RenewalRequest) {
  return store.invoices
    .filter(
      (i) =>
        i.memberId === r.memberId &&
        i.type === 'renewal' &&
        i.status !== 'cancelled' &&
        i.status !== 'terminated' &&
        i.createdAt >= r.requestedAt,
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
}

/** Urutan tahapnya sama dengan CASE di renewal/repository.go. */
function tahap(r: RenewalRequest): RenewalStage {
  const inv = invoiceKonfirmasi(r)
  if (inv?.status === 'paid') return inv.renewalSubmittedAt ? 'submitted' : 'paid'
  if (inv && buktiMenunggu(inv.id)) return 'proof_pending'
  if (inv?.status === 'sent' || inv?.status === 'overdue') return 'invoiced'
  if (inv?.status === 'draft') return 'invoice_draft'
  return r.answer
}

/**
 * Meniru renewal.PenagihDari di server: jawaban Diterima membuat invoice
 * renewal lalu mengirimnya atas nama pribadi. Kegagalan dilaporkan, jawaban
 * MC tetap tersimpan.
 */
async function tagih(r: RenewalRequest, paksa?: 'kirim'): Promise<HasilTagih | undefined> {
  const setelan = paksa ?? (await getMockAppSetting('renewal_invoice_otomatis'))
  if (setelan === 'mati') return undefined
  const mode = setelan === 'draft' ? 'draft' : 'kirim'
  // Sama dengan server: invoice renewal yang belum dibayar, termasuk yang
  // terbit sebelum konfirmasinya diminta, menahan invoice otomatis.
  const terbuka = store.invoices
    .filter((i) => i.memberId === r.memberId && i.type === 'renewal' && ['draft', 'sent', 'overdue'].includes(i.status))
    .map((i) => i.number)
  if (terbuka.length > 0) {
    return {
      mode,
      terkirim: false,
      pesan: `invoice tidak dibuat: member ini masih punya invoice renewal yang belum dibayar (${terbuka.join(', ')}); kirim atau hapus invoice itu`,
    }
  }
  const m = store.members.find((x) => x.id === r.memberId)
  const terakhir = store.invoices
    .filter((i) => i.memberId === r.memberId && i.status !== 'cancelled' && i.status !== 'terminated')
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0]
  const mulai = terakhir ? addDays(terakhir.periodEnd, 1) : (m?.renewalDate?.slice(0, 10) ?? todayISO())
  try {
    const fees = await mockSettingsRepository.getFees()
    const inv = await mockInvoiceRepository.create({
      memberId: r.memberId,
      type: 'renewal',
      amount: fees.renewalFee,
      dueDate: todayISO(),
      periodStart: mulai,
      periodEnd: addYear(mulai),
    })
    try {
      if (mode === 'draft') {
        return { invoiceId: inv.id, number: inv.number, mode, terkirim: false, pesan: `invoice ${inv.number} dibuat sebagai draft; admin yang mengirimnya` }
      }
      await mockInvoiceRepository.send(inv.id)
      return { invoiceId: inv.id, number: inv.number, mode, terkirim: true }
    } catch (err) {
      const alasan = err instanceof Error ? err.message : 'gagal dikirim'
      return { invoiceId: inv.id, number: inv.number, mode, terkirim: false, pesan: `invoice ${inv.number} tersimpan sebagai draft, belum terkirim: ${alasan}` }
    }
  } catch (err) {
    return { mode, terkirim: false, pesan: `invoice tidak dibuat: ${err instanceof Error ? err.message : err}` }
  }
}

function isiRelasi(r: RenewalRequest): RenewalRequest {
  const m = store.members.find((x) => x.id === r.memberId)
  const c = store.chapters.find((x) => x.id === (m?.chapterId ?? r.chapterId))
  const inv = invoiceKonfirmasi(r)
  return {
    ...r,
    memberName: m?.name ?? null,
    chapterName: c?.displayName ?? null,
    renewalDate: m?.renewalDate ?? null,
    stage: tahap(r),
    invoiceId: inv?.id ?? null,
    invoiceNumber: inv?.number ?? null,
    invoiceStatus: inv?.status ?? null,
  }
}

/** Permintaan konfirmasi TERAKHIR member ini; null bila belum pernah diminta. */
export function konfirmasiTerakhir(memberId: string): RenewalRequest | null {
  const milik = requests.filter((r) => r.memberId === memberId)
  if (milik.length === 0) return null
  return milik.reduce((a, b) => (b.requestedAt > a.requestedAt ? b : a))
}

/** Jumlah permintaan di satu periode. Penjaga hapus periode memakainya. */
export function jumlahPermintaanPeriode(period: string): number {
  return requests.filter((r) => r.period === period).length
}

const diarsipkan = (memberId: string) => !!store.members.find((m) => m.id === memberId)?.archivedAt

export const mockRenewalRepository: RenewalRepository = {
  async list(params) {
    // Server mengisi nama MC lewat join ke tabel users; mock menirunya.
    const akun = new Map((await mockUserRepository.list()).map((u) => [u.id, u.name]))
    let out = requests
      .map(isiRelasi)
      .map((r) => ({ ...r, assignedMcName: r.assignedMc ? (akun.get(r.assignedMc) ?? null) : null }))
    out = out.filter((r) => !diarsipkan(r.memberId))
    if (params?.answer) out = out.filter((r) => r.answer === params.answer)
    if (params?.period) out = out.filter((r) => r.period === params.period)
    // Belum dijawab lebih dulu, lalu yang jatuh temponya terdekat — sama
    // seperti urutan di server.
    out.sort((a, b) => {
      if ((a.answer === 'pending') !== (b.answer === 'pending')) return a.answer === 'pending' ? -1 : 1
      return (a.renewalDate ?? '9999').localeCompare(b.renewalDate ?? '9999')
    })
    return delay(out, 220)
  },

  async request(memberIds, period, assignedMc) {
    // Server menolak periode yang tidak ada di master data.
    if (!periodeTerdaftar(period)) {
      throw new Error(`periode "${period}" belum terdaftar, tambahkan dulu di Kelola Periode`)
    }
    let dibuat = 0
    let dilewati = 0
    let visitor = 0
    for (const memberId of memberIds) {
      const m = store.members.find((x) => x.id === memberId)
      if (!m) throw new Error(`Member ${memberId} tidak ditemukan.`)
      // Visitor dilewati — meniru penjaga di backend.
      //
      // Mock yang lebih longgar daripada server adalah mock yang berbohong:
      // demo memperlihatkan permintaan renewal terkirim ke tamu, lalu produksi
      // menolaknya. Yang salah kemudian dikira produksinya.
      if (m.status === 'visitor') {
        visitor++
        continue
      }
      // Kunci (member, periode) — persis indeks unik di basis data.
      if (requests.some((r) => r.memberId === memberId && r.period === period)) {
        dilewati++
        continue
      }
      requests.push({
        id: nextId('rnw'),
        memberId,
        chapterId: m.chapterId,
        period,
        requestedBy: 'admin-national',
        requestedAt: nowISO(),
        assignedMc: assignedMc || null,
        answer: 'pending',
        answeredBy: null,
        answeredAt: null,
        note: null,
        memberName: null,
        chapterName: null,
        renewalDate: null,
        stage: 'pending',
        createdAt: nowISO(),
        updatedAt: nowISO(),
      })
      dibuat++
    }
    await delay(null, 300)
    return { dibuat, dilewati, visitor, total: dibuat + dilewati + visitor }
  },

  async cancel(id) {
    const i = requests.findIndex((x) => x.id === id)
    if (i < 0) throw new Error('Permintaan tidak ditemukan.')
    if (requests[i].answer !== 'pending') {
      throw new Error('permintaan yang sudah dijawab MC tidak bisa dibatalkan')
    }
    requests.splice(i, 1)
    return delay(undefined, 200)
  },

  // Data Contoh tidak mengirim email; hasilnya meniru server tanpa kunci Resend.
  async emailReport(params) {
    const ada = requests.some(
      (r) => !diarsipkan(r.memberId) && (!params.period || r.period === params.period) && (!params.chapterId || r.chapterId === params.chapterId),
    )
    if (!ada) throw new Error('belum ada konfirmasi renewal untuk dilaporkan pada saringan ini')
    return delay({ terkirim: 0, gagal: 0, belumDikonfigurasi: true, chapterTanpaSt: [] }, 300)
  },

  async report(params) {
    const daftar = requests
      .map(isiRelasi)
      .filter((r) => !diarsipkan(r.memberId))
      .filter((r) => !params?.chapterId || r.chapterId === params.chapterId)
      .filter((r) => diKota(r.chapterId, params?.city))
    const ringkas = (kunci: string, nama: string, baris: RenewalRequest[], startDate?: string): RingkasanRenewal => {
      const inv = baris.map(invoiceKonfirmasi)
      const belum = inv.filter((i) => i && ['draft', 'sent', 'overdue'].includes(i.status))
      const lunas = inv.filter((i) => i?.status === 'paid')
      return {
        key: kunci,
        name: nama,
        startDate,
        requested: baris.length,
        pending: baris.filter((r) => r.answer === 'pending').length,
        accepted: baris.filter((r) => r.answer === 'will_renew').length,
        rejected: baris.filter((r) => r.answer === 'will_not').length,
        unsure: baris.filter((r) => r.answer === 'unsure').length,
        invoiced: inv.filter(Boolean).length,
        paid: lunas.length,
        unpaid: belum.length,
        paidAmount: lunas.reduce((a, i) => a + (i?.amount ?? 0), 0),
        unpaidAmount: belum.reduce((a, i) => a + (i?.amount ?? 0), 0),
      }
    }
    const kelompok = (kunci: (r: RenewalRequest) => string, baris: RenewalRequest[]) => {
      const m = new Map<string, RenewalRequest[]>()
      for (const r of baris) m.set(kunci(r), [...(m.get(kunci(r)) ?? []), r])
      return m
    }
    const periode = await mockPeriodRepository.list()
    const perPeriod = [...kelompok((r) => r.period, daftar)]
      .map(([id, baris]) => {
        const p = periode.find((x) => x.id === id)
        return ringkas(id, p?.name ?? id, baris, p?.startDate)
      })
      .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))
    const perChapter = [
      ...kelompok(
        (r) => r.chapterId,
        daftar.filter((r) => !params?.period || r.period === params.period),
      ),
    ]
      .map(([id, baris]) => ringkas(id, baris[0].chapterName ?? id, baris))
      .sort((a, b) => a.name.localeCompare(b.name))
    return delay({ perPeriod, perChapter }, 200)
  },

  async answer(id, answer: RenewalAnswer, note) {
    if (answer === 'pending') {
      throw new Error("Jawaban tidak boleh 'pending' — itu keadaan awal, bukan jawaban.")
    }
    const r = requests.find((x) => x.id === id)
    if (!r) throw new Error('Permintaan tidak ditemukan.')
    r.answer = answer
    r.note = note?.trim() || null
    r.answeredBy = 'mc-demo'
    r.answeredAt = nowISO()
    r.updatedAt = nowISO()
    const tagihan = answer === 'will_renew' ? await tagih(r) : undefined
    return delay({ ...isiRelasi(r), tagihan }, 250)
  },

  // Sama dengan renewal.Service.BuatInvoice: admin menagih langsung dari
  // barisnya, tanpa memandang pengaturan invoice otomatis.
  async createInvoice(id) {
    const r = requests.find((x) => x.id === id)
    if (!r) throw new Error('Permintaan tidak ditemukan.')
    if (r.answer !== 'will_renew') throw new Error('hanya konfirmasi yang dijawab Diterima yang bisa dibuatkan invoice')
    const ada = invoiceKonfirmasi(r)
    if (ada) throw new Error(`konfirmasi ini sudah punya invoice ${ada.number}`)
    const tagihan = await tagih(r, 'kirim')
    return delay({ ...isiRelasi(r), tagihan }, 250)
  },
}
