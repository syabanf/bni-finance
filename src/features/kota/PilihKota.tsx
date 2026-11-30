import { Select } from '@/components/ui'

/** Pilihan kota. Tidak tampil bila chapter yang terlihat hanya ada di satu kota. */
export function PilihKota({
  value,
  daftar,
  onChange,
  className = 'w-full sm:w-44',
}: {
  value: string
  daftar: string[]
  onChange: (kota: string) => void
  className?: string
}) {
  if (daftar.length < 2) return null
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className={className} aria-label="Filter kota" data-tour="filter-kota">
      <option value="">Semua kota</option>
      {daftar.map((k) => (
        <option key={k} value={k}>
          {k}
        </option>
      ))}
    </Select>
  )
}
