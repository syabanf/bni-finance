import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import type { Chapter, MemberWithChapter } from '@/types'
import {
  Card,
  EmptyState,
  Input,
  LoadingState,
  MemberStatusBadge,
  PageHeader,
  Select,
  TBody,
  Table,
  Td,
  THead,
  Th,
  Tr,
  Pagination,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { chapterService, memberService } from '@/services'
import { formatDate } from '@/lib/format'
import { usePaginasi } from '@/hooks/usePaginasi'
import { dalamRentang } from '@/lib/date'
import { PilihPeriode } from '@/features/periode/PilihPeriode'
import { usePeriode } from '@/features/periode/usePeriode'
import { useKota } from '@/features/kota/useKota'
import { PilihKota } from '@/features/kota/PilihKota'

/**
 * Lama keanggotaan tiap member, meniru laporan "Membership Length" BNI Connect.
 *
 * Dihitung dari tanggal bergabung yang tersimpan, bukan diimpor sebagai teks
 * "3 years (1 month)" dari laporannya. Teks itu benar pada hari laporan
 * diekspor dan basi keesokan harinya; tanggalnya yang bertahan. Laporan
 * Membership Length tetap bisa diimpor lewat halaman Impor, dan yang ia isi
 * adalah tanggal bergabung ini.
 *
 * Yang tidak ada di sini: kolom "Recent Length" untuk member yang pernah
 * keluar lalu bergabung lagi. Sistem ini hanya menyimpan satu tanggal
 * bergabung.
 */

/** Selisih bulan penuh dari tanggal bergabung sampai hari ini. */
export function bulanKeanggotaan(joined: string | null, hariIni = new Date()): number | null {
  if (!joined) return null
  const d = new Date(joined)
  if (Number.isNaN(d.getTime())) return null
  let bulan = (hariIni.getFullYear() - d.getFullYear()) * 12 + (hariIni.getMonth() - d.getMonth())
  if (hariIni.getDate() < d.getDate()) bulan -= 1
  return Math.max(0, bulan)
}

export function labelLama(bulan: number | null): string {
  if (bulan === null) return '—'
  const tahun = Math.floor(bulan / 12)
  const sisa = bulan % 12
  if (tahun === 0) return `${sisa} bulan`
  return sisa === 0 ? `${tahun} tahun` : `${tahun} tahun ${sisa} bulan`
}

/** Rentang lama keanggotaan untuk saringan, dalam bulan penuh [dari, sampai). */
const RENTANG_LAMA = [
  { value: 'lt1', label: 'Kurang dari 1 tahun', dari: 0, sampai: 12 },
  { value: '1-2', label: '1 sampai 2 tahun', dari: 12, sampai: 24 },
  { value: '2-5', label: '2 sampai 5 tahun', dari: 24, sampai: 60 },
  { value: 'gt5', label: '5 tahun atau lebih', dari: 60, sampai: Infinity },
] as const

function cocokLama(bulan: number | null, rentang: string): boolean {
  if (rentang === 'all') return true
  if (rentang === 'none') return bulan === null
  const r = RENTANG_LAMA.find((x) => x.value === rentang)
  return !!r && bulan !== null && bulan >= r.dari && bulan < r.sampai
}

export function MembershipLengthPage() {
  const { data: members, loading } = useAsync<MemberWithChapter[]>(() => memberService.list())
  const { data: chapters } = useAsync<Chapter[]>(() => chapterService.list())
  const kota = useKota(chapters)
  const [chapterId, setChapterId] = useState('all')
  const [search, setSearch] = useState('')
  // Aktif mencakup New Member: keduanya anggota yang keanggotaannya berjalan.
  const [status, setStatus] = useState<'all' | 'aktif' | 'inactive'>('all')
  const [lama, setLama] = useState('all')
  // Periode renewal menyaring jatuh tempo keanggotaan.
  const periode = usePeriode()

  const rows = useMemo(() => {
    if (!members) return []
    const q = search.trim().toLowerCase()
    return members
      .filter((m) => (chapterId === 'all' || m.chapterId === chapterId) && kota.cocok(m.chapterId))
      .filter((m) => !q || m.name.toLowerCase().includes(q))
      .filter(
        (m) =>
          status === 'all' ||
          (status === 'aktif' ? m.status === 'active' || m.status === 'new_member' : m.status === 'inactive'),
      )
      .filter((m) => dalamRentang(m.renewalDate, periode.dari, periode.sampai))
      .map((m) => ({ m, bulan: bulanKeanggotaan(m.joinedDate) }))
      .filter((r) => cocokLama(r.bulan, lama))
      // Terlama di atas. Yang tanpa tanggal bergabung di bawah, bukan dibuang:
      // merekalah yang paling perlu dilengkapi lewat impor laporan Length.
      .sort((a, b) => (b.bulan ?? -1) - (a.bulan ?? -1) || a.m.name.localeCompare(b.m.name))
  }, [members, chapterId, kota, search, status, lama, periode.dari, periode.sampai])
  const { potongan, paginasi } = usePaginasi(rows)

  const tanpaTanggal = rows.filter((r) => r.bulan === null).length

  if (loading || !members) return <LoadingState label="Memuat member…" />

  return (
    <div>
      <PageHeader
        title="Lama Keanggotaan"
        description="Dihitung dari tanggal bergabung sampai hari ini, terlama di atas."
      />

      <Card>
        <div className="space-y-3 border-b border-ink-100 p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama…"
              className="pl-10"
            />
          </div>
          <div data-tour="lama-filters" className="flex flex-wrap items-center gap-2">
            <PilihKota
              value={kota.kota}
              daftar={kota.daftar}
              onChange={(k) => {
                kota.setKota(k)
                setChapterId('all')
              }}
            />
            <Select value={chapterId} onChange={(e) => setChapterId(e.target.value)} className="w-full sm:w-52" aria-label="Filter chapter">
              <option value="all">Semua Chapter</option>
              {kota.saringChapter(chapters ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.displayName}
                </option>
              ))}
            </Select>
            <PilihPeriode value={periode.id ?? ''} daftar={periode.daftar} onChange={periode.pilih} />
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
              className="w-full sm:w-44"
              aria-label="Filter status"
            >
              <option value="all">Semua status</option>
              <option value="aktif">Aktif</option>
              <option value="inactive">Tidak aktif</option>
            </Select>
            <Select value={lama} onChange={(e) => setLama(e.target.value)} className="w-full sm:w-52" aria-label="Filter lama keanggotaan">
              <option value="all">Semua lama keanggotaan</option>
              {RENTANG_LAMA.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
              <option value="none">Tanpa tanggal bergabung</option>
            </Select>
            <span className="text-xs text-ink-500">
              {rows.length} member
              {tanpaTanggal > 0 && `, ${tanpaTanggal} tanpa tanggal bergabung`}
            </span>
          </div>
        </div>

        {rows.length === 0 ? (
          <EmptyState title="Tidak ada member" description="Ubah saringan chapter, status, lama keanggotaan, atau kata kuncinya." />
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Member</Th>
                <Th>Chapter</Th>
                <Th>Bergabung Sejak</Th>
                <Th>Lama Keanggotaan</Th>
                <Th>Jatuh Tempo</Th>
                <Th>Status</Th>
              </Tr>
            </THead>
            <TBody>
              {potongan.map(({ m, bulan }) => (
                <Tr key={m.id}>
                  <Td className="font-medium text-ink-900">{m.name}</Td>
                  <Td className="text-ink-600">{m.chapter?.displayName ?? '—'}</Td>
                  <Td className="whitespace-nowrap text-ink-600">{formatDate(m.joinedDate)}</Td>
                  <Td className="whitespace-nowrap font-medium text-ink-900">{labelLama(bulan)}</Td>
                  <Td className="whitespace-nowrap text-ink-600">{formatDate(m.renewalDate)}</Td>
                  <Td>
                    <MemberStatusBadge status={m.status} />
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
        <Pagination {...paginasi} satuan="member" />
      </Card>
    </div>
  )
}
