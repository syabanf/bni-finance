import { Search } from 'lucide-react'
import { DateRangeFilter, Input, Select } from '@/components/ui'
import { PilihPeriode } from '@/features/periode/PilihPeriode'
import { usePeriode } from '@/features/periode/usePeriode'
import { PilihKota } from '@/features/kota/PilihKota'
import type { useKota } from '@/features/kota/useKota'

export interface RentangTanggal {
  label: string
  dari: string
  sampai: string
  onDari: (v: string) => void
  onSampai: (v: string) => void
}

/**
 * Pencarian nomor invoice atau nama member, saring kota dan chapter, periode renewal,
 * dan rentang tanggal. Periode dibaca dari usePeriode, jadi pilihannya sama
 * dengan halaman lain.
 */
export function Saringan({
  cari,
  onCari,
  placeholder = 'Cari nomor invoice atau nama member',
  chapterId,
  onChapter,
  chapters,
  kota,
  tanggal,
}: {
  cari: string
  onCari: (v: string) => void
  placeholder?: string
  chapterId: string
  onChapter: (v: string) => void
  chapters: { id: string; displayName: string }[]
  kota: ReturnType<typeof useKota>
  tanggal: RentangTanggal
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 px-4 py-3">
      <div className="relative min-w-[14rem] flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <Input
          value={cari}
          onChange={(e) => onCari(e.target.value)}
          placeholder={placeholder}
          aria-label="Cari"
          className="pl-9"
        />
      </div>
      <PilihKota
        value={kota.kota}
        daftar={kota.daftar}
        onChange={(k) => {
          kota.setKota(k)
          onChapter('all')
        }}
      />
      {/* ST hanya menerima chapternya sendiri dari server, jadi pilihannya
          tidak pernah memuat chapter lain. */}
      <Select value={chapterId} onChange={(e) => onChapter(e.target.value)} aria-label="Chapter" className="w-52">
        <option value="all">Semua Chapter</option>
        {kota.saringChapter(chapters).map((c) => (
          <option key={c.id} value={c.id}>
            {c.displayName}
          </option>
        ))}
      </Select>
      <PilihPeriodeBersama />
      <DateRangeFilter
        label={tanggal.label}
        from={tanggal.dari}
        to={tanggal.sampai}
        onFrom={tanggal.onDari}
        onTo={tanggal.onSampai}
        onReset={() => {
          tanggal.onDari('')
          tanggal.onSampai('')
        }}
      />
    </div>
  )
}

function PilihPeriodeBersama() {
  const periode = usePeriode()
  return <PilihPeriode value={periode.id ?? ''} daftar={periode.daftar} onChange={periode.pilih} />
}
