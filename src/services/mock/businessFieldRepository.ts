import type { BusinessFieldRepository } from '@/services/types'
import type { BusinessField } from '@/types'
import { delay, nowISO, store } from './store'

/**
 * Master data bidang usaha versi contoh, dengan aturan yang sama dengan server:
 * nama dirapikan, nama ganda ditolak tanpa membedakan huruf besar, dan
 * mengganti nama ikut mengganti bidang usaha member yang memakainya.
 */
let berikutnya = 1
const daftar: Omit<BusinessField, 'memberCount'>[] = []

function isiAwal() {
  if (daftar.length > 0 || berikutnya > 1) return
  const nama = new Map<string, string>()
  for (const m of store.members) {
    const b = m.businessField?.trim()
    if (b && !nama.has(b.toLowerCase())) nama.set(b.toLowerCase(), b)
  }
  for (const n of [...nama.values()].sort((a, b) => a.localeCompare(b))) {
    daftar.push({ id: berikutnya++, name: n, createdAt: nowISO() })
  }
  berikutnya = Math.max(berikutnya, 2)
}

const sama = (a?: string | null, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').toLowerCase()

function denganHitungan(b: Omit<BusinessField, 'memberCount'>): BusinessField {
  return { ...b, memberCount: store.members.filter((m) => sama(m.businessField, b.name)).length }
}

function bersih(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ')
  if (!n) throw new Error('nama bidang usaha wajib diisi')
  if (n.length > 80) throw new Error('nama bidang usaha paling panjang 80 karakter')
  return n
}

function cekGanda(name: string, kecuali?: number) {
  if (daftar.some((b) => b.id !== kecuali && sama(b.name, name))) throw new Error('bidang usaha dengan nama itu sudah ada')
}

export const mockBusinessFieldRepository: BusinessFieldRepository = {
  async list() {
    isiAwal()
    return delay([...daftar].sort((a, b) => a.name.localeCompare(b.name)).map(denganHitungan), 150)
  },
  async create(name) {
    isiAwal()
    const n = bersih(name)
    cekGanda(n)
    const b = { id: berikutnya++, name: n, createdAt: nowISO() }
    daftar.push(b)
    return delay(denganHitungan(b), 150)
  },
  async rename(id, name) {
    const b = daftar.find((x) => x.id === id)
    if (!b) throw new Error('Bidang usaha tidak ditemukan.')
    const n = bersih(name)
    cekGanda(n, id)
    for (const m of store.members) if (sama(m.businessField, b.name)) m.businessField = n
    b.name = n
    return delay(denganHitungan(b), 150)
  },
  async remove(id) {
    const i = daftar.findIndex((x) => x.id === id)
    if (i < 0) throw new Error('Bidang usaha tidak ditemukan.')
    daftar.splice(i, 1)
    return delay(undefined, 150)
  },
}
