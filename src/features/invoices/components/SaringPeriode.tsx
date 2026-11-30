import { Select } from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { periodService } from '@/services'
import { todayISO } from '@/lib/date'

export interface RentangPeriode {
  id: string
  dari: string
  sampai: string
}

export const TANPA_PERIODE: RentangPeriode = { id: '', dari: '', sampai: '' }

/**
 * Pilihan periode renewal dari master data yang sama dengan Konfirmasi
 * Renewal. Server menyaring invoice yang awal masa keanggotaannya jatuh di
 * dalam rentang periode itu.
 */
export function PilihPeriode({ value, onChange }: { value: string; onChange: (p: RentangPeriode) => void }) {
  const periode = useAsync(() => periodService.list().catch(() => []), [])
  return (
    <Select
      value={value}
      onChange={(e) => {
        const p = periode.data?.find((x) => x.id === e.target.value)
        onChange(p ? { id: p.id, dari: p.startDate, sampai: p.endDate } : TANPA_PERIODE)
      }}
      className="w-full sm:w-48"
      aria-label="Periode renewal"
    >
      <option value="">Semua periode</option>
      {(periode.data ?? []).map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </Select>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Rentang pintasan, dihitung dalam waktu lokal pada saat dipilih. */
function rentang(kunci: string): [string, string] {
  const k = new Date()
  const y = k.getFullYear()
  const m = k.getMonth()
  switch (kunci) {
    case 'bulan-ini':
      return [iso(new Date(y, m, 1)), todayISO()]
    case 'bulan-lalu':
      return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))]
    case 'kuartal-ini':
      return [iso(new Date(y, Math.floor(m / 3) * 3, 1)), todayISO()]
    default:
      return [`${y}-01-01`, todayISO()]
  }
}

/** Pintasan untuk mengisi rentang tanggal: bulan ini, bulan lalu, kuartal, tahun. */
export function PintasanTanggal({ onPilih }: { onPilih: (dari: string, sampai: string) => void }) {
  return (
    <Select
      value=""
      onChange={(e) => {
        if (e.target.value) onPilih(...rentang(e.target.value))
      }}
      className="w-full sm:w-40"
      aria-label="Pintasan tanggal"
    >
      <option value="">Pintasan tanggal</option>
      <option value="bulan-ini">Bulan ini</option>
      <option value="bulan-lalu">Bulan lalu</option>
      <option value="kuartal-ini">Kuartal ini</option>
      <option value="tahun-ini">Tahun ini</option>
    </Select>
  )
}
