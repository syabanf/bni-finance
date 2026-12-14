import type { MemberRepository } from '@/services/types'
import type { Member, MemberFilters, MemberPage, MemberStatus, MemberWithChapter } from '@/types'
import { bolehDitagih } from '@/lib/status'
import { todayISO } from '@/lib/date'
import { delay, diKota, nextId, nowISO, store } from './store'

/** Cermin kolom extension_submitted_* di server, per member. */
const pengajuan = new Map<string, { untuk: string; tanggal: string; oleh: string }>()

/** Tanda hanya berlaku untuk jatuh tempo saat diajukan, sama dengan server. */
function diajukan(m: Member) {
  const p = pengajuan.get(m.id)
  return p && p.untuk === m.renewalDate ? p : undefined
}

function withChapter(memberId: string): MemberWithChapter | null {
  const member = store.members.find((m) => m.id === memberId)
  if (!member) return null
  const p = diajukan(member)
  return {
    ...member,
    extensionSubmittedAt: p?.tanggal ?? null,
    extensionSubmittedBy: p?.oleh ?? null,
    chapter: store.chapters.find((c) => c.id === member.chapterId) ?? null,
  }
}

const BATAS_PENGAJUAN = () => {
  const d = new Date()
  d.setMonth(d.getMonth() + 6)
  return d.toISOString().slice(0, 10)
}

const STATUS_VISITOR: MemberStatus[] = ['pending', 'visitor']

/**
 * Saringan yang SAMA dengan klausaMember di server.
 *
 * Dipakai bersama list() dan listPaged(). `denganStatus=false` meniru
 * ringkasan server, yang menghitung per status tanpa saringan statusnya.
 */
function saring(f: MemberFilters | undefined, denganStatus: boolean): MemberWithChapter[] {
  const q = f?.search?.trim().toLowerCase()
  const kosong = (v?: string | null) => !v?.trim()
  return store.members
    .filter((m) => {
      if (!!m.archivedAt !== !!f?.archived) return false
      if (f?.chapterId && f.chapterId !== 'all' && m.chapterId !== f.chapterId) return false
      if (!diKota(m.chapterId, f?.city)) return false
      if (denganStatus && f?.status && f.status !== 'all' && m.status !== f.status) return false
      if (f?.kelompok && f.kelompok !== 'all' && STATUS_VISITOR.includes(m.status) !== (f.kelompok === 'visitor'))
        return false
      if (f?.kontak === 'no-phone' && !kosong(m.phone)) return false
      if (f?.kontak === 'no-email' && !kosong(m.email)) return false
      if (f?.kontak === 'no-contact' && !(kosong(m.phone) && kosong(m.email))) return false
      if (f?.punyaJatuhTempo && !m.renewalDate) return false
      if (
        f?.extension === 'pending' &&
        !(['active', 'new_member'].includes(m.status) && m.renewalDate && m.renewalDate <= BATAS_PENGAJUAN() && !diajukan(m))
      )
        return false
      if (f?.extension === 'done' && !diajukan(m)) return false
      if (f?.dueFrom && (!m.renewalDate || m.renewalDate < f.dueFrom)) return false
      if (f?.dueTo && (!m.renewalDate || m.renewalDate > f.dueTo)) return false
      if (
        q &&
        !m.name.toLowerCase().includes(q) &&
        !m.id.toLowerCase().includes(q) &&
        !(m.email ?? '').toLowerCase().includes(q) &&
        !(m.company ?? '').toLowerCase().includes(q)
      )
        return false
      return true
    })
    .map((m) => withChapter(m.id)!)
    .sort((a, b) => a.name.localeCompare(b.name))
}

export const mockMemberRepository: MemberRepository = {
  async markExtensionSubmitted(ids, submittedAt) {
    const tanggal = submittedAt || todayISO()
    if (tanggal > todayISO()) throw new Error('tanggal pengajuan tidak boleh di masa depan')
    let ditandai = 0
    const unik = [...new Set(ids)]
    for (const id of unik) {
      const m = store.members.find((x) => x.id === id)
      if (!m?.renewalDate || diajukan(m)) continue
      pengajuan.set(id, { untuk: m.renewalDate, tanggal, oleh: 'Admin Nasional' })
      ditandai++
    }
    return delay({ ditandai, dilewati: unik.length - ditandai }, 300)
  },

  async unmarkExtensionSubmitted(id) {
    pengajuan.delete(id)
    return delay(undefined, 200)
  },

  async list(params) {
    return delay(saring(params, true))
  },

  async listPaged(filters) {
    const semua = saring(filters, true)
    const offset = filters?.offset ?? 0
    const halaman: MemberPage = {
      rows: semua.slice(offset, offset + (filters?.limit ?? 25)),
      total: semua.length,
    }
    if (filters?.summary) {
      const byStatus: NonNullable<MemberPage['summary']>['byStatus'] = {}
      for (const m of saring(filters, false)) byStatus[m.status] = (byStatus[m.status] ?? 0) + 1
      halaman.summary = { byStatus }
    }
    return delay(halaman)
  },

  async getById(id) {
    return delay(withChapter(id))
  },

  async eligibleForRegistration() {
    // Visitor dan pending yang belum punya invoice pendaftaran terbit
    // (sent/paid). Member aktif tidak termasuk: mereka ditagih renewal.
    const hasIssuedRegistration = new Set(
      store.invoices
        .filter((i) => i.type === 'registration' && i.status !== 'draft' && i.status !== 'cancelled')
        .map((i) => i.memberId),
    )
    const result = store.members
      .filter((m) => bolehDitagih(m.status, 'registration') && !hasIssuedRegistration.has(m.id))
      .map((m) => withChapter(m.id)!)
    return delay(result.sort((a, b) => a.name.localeCompare(b.name)))
  },

  async create(input) {
    if (!store.chapters.some((c) => c.id === input.chapterId)) throw new Error('Chapter tidak ditemukan.')
    const member: Member = {
      id: nextId('mem'),
      chapterId: input.chapterId,
      name: input.name,
      email: input.email,
      phone: input.phone,
      company: input.company,
      businessField: input.businessField,
      status: input.status ?? 'active',
      joinedDate: null,
      renewalDate: null,
      syncedAt: nowISO(),
    }
    store.members.push(member)
    return delay(member, 300)
  },

  async update(id, input) {
    const member = store.members.find((m) => m.id === id)
    if (!member) throw new Error('Member tidak ditemukan.')
    if (input.chapterId && !store.chapters.some((c) => c.id === input.chapterId)) {
      throw new Error('chapterId tidak ditemukan')
    }
    Object.assign(member, input)
    return delay(member, 250)
  },

  // Sama dengan server: hapus mengarsipkan, dan invoice yang belum selesai menahannya.
  async remove(id) {
    const m = store.members.find((x) => x.id === id && !x.archivedAt)
    if (!m) throw new Error('Member tidak ditemukan.')
    const terbuka = store.invoices
      .filter((i) => i.memberId === id && ['draft', 'sent', 'overdue'].includes(i.status))
      .map((i) => i.number)
    if (terbuka.length) {
      throw new Error(`member masih punya invoice yang belum selesai (${terbuka.join(', ')}); hapus atau tagih invoice itu dulu`)
    }
    m.archivedAt = nowISO()
    m.archivedBy = 'Admin Nasional'
    return delay(undefined, 250)
  },

  async restore(id) {
    const m = store.members.find((x) => x.id === id && x.archivedAt)
    if (!m) throw new Error('Member tidak ditemukan.')
    m.archivedAt = null
    m.archivedBy = null
    return delay(m, 250)
  },

  async sync() {
    const syncedAt = nowISO()
    store.members = store.members.map((m) => ({ ...m, syncedAt }))
    return delay({ count: store.members.length, syncedAt }, 900)
  },
}
