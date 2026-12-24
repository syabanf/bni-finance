import { todayISO } from '@/lib/date'

export type Preset = 'this-month' | 'last-month' | 'this-year' | 'all' | 'custom'

/** Pilihan tanggal laporan. from dan to hanya dipakai saat preset 'custom'. */
export interface Rentang {
  preset: Preset
  from: string
  to: string
}

export const PRESETS: { value: Preset; label: string }[] = [
  { value: 'this-month', label: 'Bulan ini' },
  { value: 'last-month', label: 'Bulan lalu' },
  { value: 'this-year', label: 'Tahun ini' },
  { value: 'all', label: 'Semua tanggal' },
  { value: 'custom', label: 'Pilih tanggal' },
]

const pad = (n: number) => String(n).padStart(2, '0')

export function presetRange(preset: Preset): { from: string; to: string } {
  const today = todayISO()
  const d = new Date(today)
  const y = d.getFullYear()
  const m = d.getMonth()
  const firstOf = (yy: number, mm: number) => `${yy}-${pad(mm + 1)}-01`
  const lastOf = (yy: number, mm: number) => `${yy}-${pad(mm + 1)}-${pad(new Date(yy, mm + 1, 0).getDate())}`
  switch (preset) {
    case 'this-month':
      return { from: firstOf(y, m), to: today }
    case 'last-month': {
      const lm = m === 0 ? 11 : m - 1
      const ly = m === 0 ? y - 1 : y
      return { from: firstOf(ly, lm), to: lastOf(ly, lm) }
    }
    case 'this-year':
      return { from: `${y}-01-01`, to: today }
    default:
      return { from: '', to: '' }
  }
}
