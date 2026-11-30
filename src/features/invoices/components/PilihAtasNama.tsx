import type { BilledTo } from '@/types'
import { cn } from '@/lib/cn'

const PILIHAN: { value: BilledTo; label: string; ket: string }[] = [
  { value: 'personal', label: 'Pribadi', ket: 'Nama member' },
  { value: 'company', label: 'Perusahaan', ket: 'Nama perusahaan di data member' },
]

/**
 * Pilihan nama di invoice Paper.id. Bawaannya pribadi. Atas nama perusahaan
 * ditolak server bila member belum punya nama perusahaan.
 */
export function PilihAtasNama({
  value,
  onChange,
  namaPribadi,
  namaPerusahaan,
}: {
  value: BilledTo
  onChange: (v: BilledTo) => void
  namaPribadi?: string
  namaPerusahaan?: string | null
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-[13px] font-medium text-ink-700">Invoice atas nama</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {PILIHAN.map((p) => {
          const contoh = p.value === 'personal' ? namaPribadi : namaPerusahaan
          return (
            <label
              key={p.value}
              className={cn(
                'flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2.5 text-sm',
                value === p.value ? 'border-brand-400 bg-brand-50/50' : 'border-ink-200 hover:bg-ink-50',
              )}
            >
              <input
                type="radio"
                name="atas-nama"
                checked={value === p.value}
                onChange={() => onChange(p.value)}
                className="mt-0.5 accent-bni-red"
              />
              <span className="min-w-0">
                <span className="block font-medium text-ink-800">{p.label}</span>
                <span className="block truncate text-xs text-ink-500">
                  {contoh === undefined ? p.ket : contoh || 'Belum diisi di data member'}
                </span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
