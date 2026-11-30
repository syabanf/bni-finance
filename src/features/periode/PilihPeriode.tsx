import { Select } from '@/components/ui'
import type { RenewalPeriod } from '@/types'

/**
 * Pilihan periode renewal dari master data (Pengaturan → Periode Renewal).
 * Pasangkan dengan usePeriode supaya pilihannya sama di semua halaman.
 */
export function PilihPeriode({
  value,
  daftar,
  onChange,
  className = 'w-full sm:w-48',
  labelSemua = 'Semua periode',
}: {
  value: string
  daftar: RenewalPeriod[]
  onChange: (id: string) => void
  className?: string
  labelSemua?: string
}) {
  const dikenal = daftar.some((p) => p.id === value)
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className={className} aria-label="Periode renewal">
      <option value="">{labelSemua}</option>
      {/* Periode dari tautan yang sudah dihapus tetap tampil supaya pilihan tidak meloncat. */}
      {value && !dikenal && daftar.length > 0 && <option value={value}>{value}</option>}
      {daftar.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </Select>
  )
}
