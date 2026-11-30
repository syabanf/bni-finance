import { Select } from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { businessFieldService } from '@/services'

/**
 * Pilihan bidang usaha dari master data (Pengaturan → Bidang Usaha). Nilai
 * lama yang belum ada di master data tetap tampil sebagai pilihan, supaya
 * membuka formulir tidak diam-diam mengosongkannya.
 */
export function PilihBidangUsaha({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const daftar = useAsync(() => businessFieldService.list().catch(() => []), [])
  const nama = (daftar.data ?? []).map((b) => b.name)
  const lama = value && !nama.some((n) => n.toLowerCase() === value.toLowerCase())
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} disabled={!daftar.data} aria-label="Bidang usaha">
      <option value="">Tidak diisi</option>
      {lama && <option value={value}>{value}</option>}
      {nama.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </Select>
  )
}
