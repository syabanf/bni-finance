import type { CreateInvoiceInput, InvoiceRepository } from '@/services/types'
import { alasanBelumKonfirmasi, bolehDitagih } from '@/lib/status'
import { rincianInvoice } from '@/lib/rincianBiaya'
import { konfirmasiTerakhir } from './renewalRepository'
import type {
  AuditLogEntry,
  Invoice,
  InvoiceFilters,
  InvoiceSummary,
  InvoiceWithRelations,
  RenewalDueMember,
} from '@/types'
import { addDays, daysUntil, todayISO } from '@/lib/date'
import { getMockAppSetting } from './appSettings'
import { delay, diKota, nextId, nowISO, store } from './store'

/** Mark sent invoices past their due date as overdue. Called lazily before reads. */
function syncOverdueStatus() {
  const today = new Date().toISOString().slice(0, 10)
  for (const inv of store.invoices) {
    if (inv.status === 'sent' && inv.dueDate < today) {
      inv.status = 'overdue'
      inv.updatedAt = nowISO()
      pushAudit({
        invoiceId: inv.id,
        action: 'overdue',
        oldStatus: 'sent',
        newStatus: 'overdue',
        actorId: 'system',
        actorName: 'Sistem',
        notes: 'Jatuh tempo terlewati — status otomatis diubah ke overdue',
      })
    }
  }
}

function relations(invoice: Invoice): InvoiceWithRelations {
  return {
    ...invoice,
    member: store.members.find((m) => m.id === invoice.memberId) ?? null,
    chapter: store.chapters.find((c) => c.id === invoice.chapterId) ?? null,
  }
}

function pushAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>) {
  store.auditLog.push({
    ...entry,
    id: nextId('aud'),
    createdAt: nowISO(),
  })
}

function nextInvoiceNumber(): string {
  const year = new Date().getFullYear()
  const seq = store.invoices.length + 1
  return `INV-${year}-${String(seq).padStart(3, '0')}`
}

/** Hari antara dua tanggal ISO, positif bila `sampai` lebih baru. */
function selisihHari(dari: string, sampai: string): number {
  return Math.floor((Date.parse(sampai) - Date.parse(dari)) / 86_400_000)
}

/**
 * Menyaring persis seperti server.
 *
 * Dipakai bersama list() dan listPaged() agar keduanya tidak bisa berbeda.
 * Mock yang menyaring lain dari server membuat bug hanya muncul di produksi,
 * dan justru di sanalah bug paling mahal untuk ditemukan.
 */
/** Cermin statusTampil di server: pembatalan beralasan Void punya tab sendiri. */
const statusTampil = (i: Invoice): string =>
  i.status === 'cancelled' && i.cancelReason === 'Void' ? 'void' : i.status

function saring(semua: InvoiceWithRelations[], filters?: InvoiceFilters) {
  let hasil = semua

  if (filters?.status && filters.status !== 'all') {
    hasil =
      filters.status === 'outstanding'
        ? hasil.filter((i) => i.status === 'sent' || i.status === 'overdue')
        : hasil.filter((i) => statusTampil(i) === filters.status)
  }
  if (filters?.type && filters.type !== 'all') {
    hasil = hasil.filter((i) => i.type === filters.type)
  }
  if (filters?.city) hasil = hasil.filter((i) => diKota(i.chapterId, filters.city))
  if (filters?.chapterId && filters.chapterId !== 'all') {
    hasil = hasil.filter((i) => i.chapterId === filters.chapterId)
  }
  if (filters?.search) {
    const q = filters.search.toLowerCase()
    hasil = hasil.filter(
      (i) =>
        i.number.toLowerCase().includes(q) || (i.member?.name ?? '').toLowerCase().includes(q),
    )
  }
  if (filters?.periodFrom) hasil = hasil.filter((i) => i.periodStart >= filters.periodFrom!)
  if (filters?.periodTo) hasil = hasil.filter((i) => i.periodStart <= filters.periodTo!)
  if (filters?.dueFrom) hasil = hasil.filter((i) => i.dueDate >= filters.dueFrom!)
  if (filters?.dueTo) hasil = hasil.filter((i) => i.dueDate <= filters.dueTo!)
  // Server menyaring created_at untuk "tanggal terbit"; mock harus memakai
  // kolom yang sama, bukan dueDate — dua sumbu waktu yang berbeda akan membuat
  // rentang tanggal memilih baris yang berbeda antara mock dan produksi.
  if (filters?.issuedFrom) hasil = hasil.filter((i) => i.createdAt.slice(0, 10) >= filters.issuedFrom!)
  if (filters?.issuedTo) hasil = hasil.filter((i) => i.createdAt.slice(0, 10) <= filters.issuedTo!)
  // Sama dengan server: mengisi salah satunya membuang yang belum dikirim.
  if (filters?.sentFrom)
    hasil = hasil.filter((i) => !!i.paperIdSentAt && i.paperIdSentAt.slice(0, 10) >= filters.sentFrom!)
  if (filters?.sentTo)
    hasil = hasil.filter((i) => !!i.paperIdSentAt && i.paperIdSentAt.slice(0, 10) <= filters.sentTo!)

  if (filters?.aging && filters.aging !== 'all') {
    const hariIni = todayISO()
    hasil = hasil.filter((i) => {
      if (i.status !== 'sent' && i.status !== 'overdue') return false
      const telat = selisihHari(i.dueDate, hariIni)
      if (filters.aging === '1-30') return telat >= 1 && telat <= 30
      if (filters.aging === '31-60') return telat >= 31 && telat <= 60
      return telat > 60
    })
  }

  // Sama dengan server: kedua nilai sekaligus membatasi ke renewal yang lunas.
  if (filters?.submission) {
    const sudah = filters.submission === 'done'
    hasil = hasil.filter((i) => i.type === 'renewal' && i.status === 'paid' && !!i.renewalSubmittedAt === sudah)
  }

  if (filters?.memberIds) {
    const milik = new Set(filters.memberIds)
    hasil = hasil.filter((i) => milik.has(i.memberId))
  }

  const terbit = (a: InvoiceWithRelations, b: InvoiceWithRelations) => b.createdAt.localeCompare(a.createdAt)
  if (filters?.sort === 'sent') {
    return hasil.sort((a, b) => (b.paperIdSentAt ?? '').localeCompare(a.paperIdSentAt ?? '') || terbit(a, b))
  }
  return hasil.sort(terbit)
}

/**
 * Cermin member.NaikkanStatusSetelahLunas di server: pendaftaran lunas
 * menjadikan visitor atau pending New Member, renewal lunas menjadikan New
 * Member atau Inactive Active. Pendaftaran lunas mengisi joinedDate yang
 * masih kosong. Keduanya memajukan renewal_date ke akhir
 * periode invoice tanpa memundurkan tanggal yang lebih jauh.
 */
function naikkanStatusSetelahLunas(invoice: Invoice) {
  const member = store.members.find((m) => m.id === invoice.memberId)
  if (!member) return
  if (invoice.type === 'registration') {
    if (!['visitor', 'pending', 'new_member'].includes(member.status)) return
    if (member.status !== 'new_member') member.status = 'new_member'
    member.joinedDate ??= invoice.periodStart
  } else if (member.status === 'new_member' || member.status === 'inactive') {
    member.status = 'active'
  }
  if (!member.renewalDate || member.renewalDate < invoice.periodEnd) member.renewalDate = invoice.periodEnd
}

/** Cermin kanalKirim di server: ke mana invoice diminta dikirim, untuk riwayat. */
function kanalKirim(memberId: string): string {
  const m = store.members.find((x) => x.id === memberId)
  const kanal = [m?.phone && `WhatsApp ${m.phone}`, m?.email && `email ${m.email}`].filter(Boolean)
  const dasar = kanal.length ? `lewat ${kanal.join(' dan ')}` : 'tanpa notifikasi'
  return m?.email ? dasar : `${dasar}; email dilewati karena member belum punya alamat email`
}

export const mockInvoiceRepository: InvoiceRepository = {
  async list(filters) {
    syncOverdueStatus()
    return delay(saring(store.invoices.map(relations), filters))
  },

  async listPaged(filters) {
    syncOverdueStatus()
    // Ringkasan dihitung dari SELURUH hasil filter — tanpa status, karena kartu
    // dan tab harus tetap menampilkan angka status lain saat satu tab dipilih.
    const semua = saring(store.invoices.map(relations), { ...filters, status: 'all' })
    const byStatus: InvoiceSummary['byStatus'] = {}
    const byType: InvoiceSummary['byType'] = {}
    let total = { count: 0, amount: 0 }

    // Meniru server: byStatus mengabaikan filter status, byType mengikutinya.
    // Mock yang memperlakukan keduanya sama akan menyembunyikan bug yang baru
    // muncul di produksi — dan di sanalah ia paling mahal ditemukan.
    const diminta = filters?.status && filters.status !== 'all' ? filters.status : ''
    const cocokStatus = (st: string) =>
      diminta === '' ||
      (diminta === 'outstanding' ? st === 'sent' || st === 'overdue' : st === diminta)

    for (const i of semua) {
      const st = statusTampil(i)
      const b = (byStatus[st] ??= { count: 0, amount: 0 })
      b.count += 1
      b.amount += i.amount
      if (cocokStatus(st)) {
        const t = (byType[i.type] ??= { count: 0, amount: 0 })
        t.count += 1
        t.amount += i.amount
      }
      if (i.status !== 'cancelled' && i.status !== 'terminated') {
        total = { count: total.count + 1, amount: total.amount + i.amount }
      }
    }

    const cocok = saring(store.invoices.map(relations), filters)
    const offset = filters?.offset ?? 0
    return delay({
      rows: cocok.slice(offset, offset + (filters?.limit ?? 25)),
      total: cocok.length,
      summary: { byStatus, byType, total },
    })
  },

  async getById(id) {
    const invoice = store.invoices.find((i) => i.id === id)
    return delay(invoice ? relations(invoice) : null)
  },

  async listByMember(memberId) {
    return delay(
      store.invoices
        .filter((i) => i.memberId === memberId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    )
  },

  async create(input: CreateInvoiceInput) {
    const member = store.members.find((m) => m.id === input.memberId)
    if (!member) throw new Error('Member tidak ditemukan.')
    // Meniru penolakan server: tipe harus cocok dengan status member.
    if (!bolehDitagih(member.status, input.type)) {
      throw new Error(
        input.type === 'renewal'
          ? `Member berstatus ${member.status} belum menjadi anggota, jadi tidak bisa ditagih renewal; terbitkan invoice pendaftaran.`
          : `Member berstatus ${member.status} sudah menjadi anggota, jadi tidak bisa ditagih pendaftaran; terbitkan invoice renewal.`,
      )
    }
    if (input.type === 'renewal') {
      const konfirmasi = konfirmasiTerakhir(member.id)
      const alasan = alasanBelumKonfirmasi(konfirmasi?.answer ?? null)
      if (alasan) throw new Error(alasan)
      // Satu jawaban "Diterima" membuka satu invoice renewal, sama seperti server.
      if (
        konfirmasi &&
        store.invoices.some(
          (i) =>
            i.memberId === member.id &&
            i.type === 'renewal' &&
            i.status !== 'cancelled' &&
            i.status !== 'terminated' &&
            i.createdAt >= konfirmasi.requestedAt,
        )
      ) {
        throw new Error(
          'Member ini sudah punya invoice renewal untuk konfirmasi terakhirnya; batalkan invoice itu dulu bila perlu diterbitkan ulang.',
        )
      }
    }
    if (
      input.type === 'registration' &&
      store.invoices.some(
        (i) => i.memberId === member.id && i.type === 'registration' && i.status !== 'cancelled' && i.status !== 'terminated',
      )
    ) {
      throw new Error('Member ini sudah punya invoice pendaftaran; batalkan yang lama dulu bila memang perlu diterbitkan ulang.')
    }

    const invoice: Invoice = {
      id: nextId('inv'),
      number: nextInvoiceNumber(),
      memberId: input.memberId,
      chapterId: member.chapterId,
      type: input.type,
      amount: input.amount,
      // Rincian yang berlaku saat dibuat, sama seperti server.
      rincian: rincianInvoice(store.feeSettings, input.type, input.amount),
      currency: 'IDR',
      dueDate: input.dueDate,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      status: 'draft',
      notes: input.notes,
      createdBy: 'admin-national',
      createdAt: nowISO(),
      updatedAt: nowISO(),
    }
    store.invoices.unshift(invoice)
    pushAudit({
      invoiceId: invoice.id,
      action: 'created',
      newStatus: 'draft',
      actorId: 'admin-national',
      actorName: 'Admin Nasional',
      notes: `Invoice ${input.type} dibuat`,
    })
    return delay(invoice, 400)
  },

  async send(id, pilihan) {
    const billedTo = pilihan ?? ((await getMockAppSetting('invoice_atas_nama_bawaan')) === 'company' ? 'company' : 'personal')
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    if (invoice.status !== 'draft') throw new Error('Hanya invoice draft yang bisa dikirim.')
    // Seperti server: atas nama perusahaan butuh nama perusahaan member.
    const member = store.members.find((m) => m.id === invoice.memberId)
    if (billedTo === 'company' && !member?.company?.trim()) {
      throw new Error('member belum punya nama perusahaan; isi di data member atau kirim atas nama pribadi')
    }
    invoice.billedTo = billedTo

    const old = invoice.status
    invoice.status = 'sent'
    // Seperti server: jatuh tempo dihitung saat dikirim, bukan saat dibuat.
    invoice.dueDate = addDays(todayISO(), Number(await getMockAppSetting('invoice_due_days_after')) || 3)
    // Simulate Paper.id response
    const ref = nextId('PPR').toUpperCase()
    invoice.paperIdInvoiceId = ref
    invoice.paperIdInvoiceUrl = `https://app.paper.id/invoice/${ref}`
    invoice.paperIdPaymentUrl = `https://pay.paper.id/${ref}`
    invoice.paperIdSentAt = nowISO()
    invoice.updatedAt = nowISO()

    pushAudit({
      invoiceId: id,
      action: 'sent',
      oldStatus: old,
      newStatus: 'sent',
      actorId: 'admin-national',
      actorName: 'Admin Nasional',
      notes: `Dikirim ke Paper.id ${kanalKirim(invoice.memberId)}`,
    })
    return delay(invoice, 800)
  },

  async resend(id) {
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    if (invoice.status !== 'sent' && invoice.status !== 'overdue') {
      throw new Error('Hanya invoice outstanding/overdue yang bisa di-resend.')
    }
    // Refresh Paper.id payment link
    const ref = invoice.paperIdInvoiceId ?? nextId('PPR').toUpperCase()
    invoice.paperIdInvoiceId = ref
    invoice.paperIdInvoiceUrl = `https://app.paper.id/invoice/${ref}`
    invoice.paperIdPaymentUrl = `https://pay.paper.id/${ref}`
    invoice.paperIdSentAt = nowISO()
    invoice.updatedAt = nowISO()

    pushAudit({
      invoiceId: id,
      action: 'sent',
      oldStatus: invoice.status,
      newStatus: invoice.status,
      actorId: 'admin-national',
      actorName: 'Admin Nasional',
      notes: `Dikirim ulang ke Paper.id ${kanalKirim(invoice.memberId)}`,
    })
    return delay(invoice, 600)
  },

  async updateDraft(id, input) {
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    if (invoice.status !== 'draft') throw new Error('Hanya invoice draft yang bisa diubah di sini.')
    const berubah = (Object.keys(input) as (keyof typeof input)[]).some((k) => input[k] !== invoice[k])
    // Sama seperti server: patch yang tidak mengubah apa pun tidak menulis riwayat.
    if (!berubah) return delay(invoice, 200)
    Object.assign(invoice, input, { updatedAt: nowISO() })
    pushAudit({ invoiceId: id, action: 'updated', actorName: 'Admin' })
    return delay(invoice, 250)
  },

  async remove(id) {
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    if (invoice.status !== 'draft') {
      throw new Error('hanya invoice draft yang bisa dihapus; batalkan invoice yang sudah dikirim')
    }
    store.invoices = store.invoices.filter((i) => i.id !== id)
    store.auditLog = store.auditLog.filter((a) => a.invoiceId !== id)
    return delay(undefined, 250)
  },

  async cancel(id, reason) {
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    if (invoice.status === 'paid') throw new Error('Invoice yang sudah dibayar tidak bisa dibatalkan.')
    // Pembatalan ganda tidak menulis riwayat kedua, sama seperti server.
    if (invoice.status === 'cancelled' && invoice.cancelReason === reason) return delay(invoice, 200)

    const old = invoice.status
    invoice.status = 'cancelled'
    invoice.cancelledBy = 'admin-national'
    invoice.cancelledAt = nowISO()
    invoice.cancelReason = reason
    invoice.updatedAt = nowISO()

    pushAudit({
      invoiceId: id,
      action: 'cancelled',
      oldStatus: old,
      newStatus: 'cancelled',
      actorId: 'admin-national',
      actorName: 'Admin Nasional',
      notes: reason,
    })
    return delay(invoice, 400)
  },

  async terminate(id, reason) {
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    // Tidak dari `paid`, dan alasannya bukan kerapian: uangnya sudah masuk.
    // Memutus keanggotaan tidak membatalkan pembayaran yang sudah diterima, dan
    // menandai tagihan lunas sebagai diputus akan menghilangkannya dari laporan
    // pendapatan. Aturan yang sama ditegakkan server.
    if (invoice.status === 'paid') {
      throw new Error('Invoice yang sudah dibayar tidak bisa diputus.')
    }

    const old = invoice.status
    invoice.status = 'terminated'
    invoice.cancelledBy = 'admin-national'
    invoice.cancelledAt = nowISO()
    invoice.cancelReason = reason
    invoice.updatedAt = nowISO()

    pushAudit({
      invoiceId: id,
      action: 'terminated',
      oldStatus: old,
      newStatus: 'terminated',
      actorId: 'admin-national',
      actorName: 'Admin Nasional',
      notes: reason,
    })
    return delay(invoice, 400)
  },

  async markPaid(id) {
    // Simulates the Paper.id "payment.success" webhook arriving.
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    if (invoice.status !== 'sent' && invoice.status !== 'overdue') {
      throw new Error('Hanya invoice terkirim/overdue yang bisa ditandai lunas.')
    }

    const old = invoice.status
    const paidAt = nowISO()
    invoice.status = 'paid'
    invoice.paidAt = paidAt
    invoice.paidAmount = invoice.amount
    invoice.updatedAt = paidAt
    naikkanStatusSetelahLunas(invoice)

    store.payments.unshift({
      id: nextId('pay'),
      invoiceId: id,
      amount: invoice.amount,
      paidAt,
      paymentMethod: 'virtual_account',
      paperIdPaymentId: nextId('PAY').toUpperCase(),
      paperIdStatus: 'success',
      createdAt: paidAt,
    })

    pushAudit({
      invoiceId: id,
      action: 'paid',
      oldStatus: old,
      newStatus: 'paid',
      actorId: 'system',
      actorName: 'Webhook Paper.id',
      notes: 'Pembayaran diterima via Paper.id',
    })
    return delay(invoice, 600)
  },

  async attachTaxInvoice(id, file) {
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    if (invoice.status !== 'paid') {
      throw new Error('Faktur pajak hanya bisa dilampirkan pada invoice yang sudah lunas.')
    }
    const diganti = !!invoice.taxInvoiceUrl
    // Mock tidak punya penyimpanan; object URL cukup untuk dilihat selama sesi.
    invoice.taxInvoiceUrl = URL.createObjectURL(file)
    invoice.taxInvoiceAt = nowISO()
    invoice.updatedAt = invoice.taxInvoiceAt
    pushAudit({
      invoiceId: id,
      action: 'tax_invoice',
      actorId: 'admin-national',
      actorName: 'Admin Nasional',
      notes: diganti ? 'faktur pajak diganti' : 'faktur pajak dilampirkan',
    })
    return delay(invoice, 400)
  },

  async voidBulk(ids) {
    const hapusPaperId = (await getMockAppSetting('void_hapus_paperid')) !== 'false'
    const baris = [...new Set(ids)].map((id) => {
      const inv = store.invoices.find((i) => i.id === id)
      if (!inv) return { invoiceId: id, berhasil: false, alasan: 'invoice tidak ditemukan' }
      if (inv.status !== 'draft' && inv.status !== 'sent' && inv.status !== 'overdue') {
        return { invoiceId: id, number: inv.number, berhasil: false, alasan: `invoice berstatus ${inv.status} tidak bisa di-void` }
      }
      const lama = inv.status
      inv.status = 'cancelled'
      inv.cancelReason = 'Void'
      inv.cancelledAt = nowISO()
      inv.cancelledBy = 'Admin Nasional'
      inv.updatedAt = nowISO()
      pushAudit({
        invoiceId: id,
        action: 'cancelled',
        oldStatus: lama,
        newStatus: 'cancelled',
        actorId: 'admin-national',
        actorName: 'Admin Nasional',
        notes: !inv.paperIdInvoiceId
          ? 'Void'
          : hapusPaperId
            ? 'Void, dokumen Paper.id dihapus'
            : 'Void, dokumen Paper.id tidak dihapus (dimatikan di Pengaturan)',
      })
      return { invoiceId: id, number: inv.number, berhasil: true }
    })
    const berhasil = baris.filter((b) => b.berhasil).length
    return delay({ total: baris.length, berhasil, gagal: baris.length - berhasil, baris }, 400)
  },

  async markRenewalSubmitted(ids, submittedAt) {
    if (submittedAt && submittedAt > todayISO()) throw new Error('tanggal pengajuan tidak boleh di masa depan')
    const tanggal = submittedAt ? new Date(submittedAt).toISOString() : nowISO()
    let ditandai = 0
    for (const id of new Set(ids)) {
      const inv = store.invoices.find((i) => i.id === id)
      if (!inv || inv.type !== 'renewal' || inv.status !== 'paid' || inv.renewalSubmittedAt) continue
      inv.renewalSubmittedAt = tanggal
      inv.renewalSubmittedBy = 'Admin Nasional'
      inv.updatedAt = nowISO()
      pushAudit({
        invoiceId: id,
        action: 'renewal_submitted',
        actorId: 'admin-national',
        actorName: 'Admin Nasional',
        notes: `renewal diajukan ke BNI Global, tanggal ${tanggal.slice(0, 10)}`,
      })
      ditandai++
    }
    return delay({ ditandai, dilewati: new Set(ids).size - ditandai }, 300)
  },

  async unmarkRenewalSubmitted(id) {
    const inv = store.invoices.find((i) => i.id === id)
    if (!inv) throw new Error('Invoice tidak ditemukan.')
    if (!inv.renewalSubmittedAt) throw new Error('invoice ini belum ditandai diajukan ke BNI Global')
    inv.renewalSubmittedAt = undefined
    inv.renewalSubmittedBy = undefined
    inv.updatedAt = nowISO()
    pushAudit({
      invoiceId: id,
      action: 'updated',
      actorId: 'admin-national',
      actorName: 'Admin Nasional',
      notes: 'tanda pengajuan renewal ke BNI Global dibatalkan',
    })
    return delay(inv, 200)
  },

  async recordManualPayment(id, input) {
    const invoice = store.invoices.find((i) => i.id === id)
    if (!invoice) throw new Error('Invoice tidak ditemukan.')
    if (invoice.status !== 'sent' && invoice.status !== 'overdue') {
      throw new Error('Hanya invoice terkirim/overdue yang bisa dicatat pembayarannya.')
    }

    const old = invoice.status
    const paidAt = new Date(input.paidAt).toISOString()
    invoice.status = 'paid'
    invoice.paidAt = paidAt
    invoice.paidAmount = input.amount
    invoice.updatedAt = nowISO()
    naikkanStatusSetelahLunas(invoice)

    store.payments.unshift({
      id: nextId('pay'),
      invoiceId: id,
      amount: input.amount,
      paidAt,
      paymentMethod: input.method,
      proofUrl: input.proofUrl,
      note: input.note,
      paperIdStatus: 'manual',
      createdAt: nowISO(),
    })

    pushAudit({
      invoiceId: id,
      action: 'paid',
      oldStatus: old,
      newStatus: 'paid',
      actorId: 'admin-national',
      actorName: 'Admin Nasional',
      notes: `Pembayaran manual dicatat (${input.method})${input.note ? ' — ' + input.note : ''}`,
    })
    return delay(invoice, 500)
  },

  async getAuditLog(invoiceId) {
    return delay(
      store.auditLog
        .filter((a) => a.invoiceId === invoiceId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    )
  },

  async renewalDue(withinDays = 30) {
    // Latest invoice per member that defines the current membership period.
    const latestByMember = new Map<string, Invoice>()
    for (const inv of store.invoices) {
      if (inv.status === 'cancelled') continue
      const existing = latestByMember.get(inv.memberId)
      if (!existing || inv.periodEnd > existing.periodEnd) {
        latestByMember.set(inv.memberId, inv)
      }
    }

    const result: RenewalDueMember[] = []
    for (const [memberId, lastInvoice] of latestByMember) {
      const days = daysUntil(lastInvoice.periodEnd)
      if (days > withinDays) continue // not due yet

      // Skip if a newer invoice already covers the next period.
      const hasFuture = store.invoices.some(
        (i) =>
          i.memberId === memberId &&
          i.status !== 'cancelled' &&
          i.periodStart > lastInvoice.periodStart,
      )
      if (hasFuture) continue

      const member = store.members.find((m) => m.id === memberId)
      if (!member) continue

      result.push({
        ...member,
        chapter: store.chapters.find((c) => c.id === member.chapterId) ?? null,
        lastInvoice,
        daysUntilDue: days,
      })
    }

    return delay(result.sort((a, b) => a.daysUntilDue - b.daysUntilDue))
  },
}
