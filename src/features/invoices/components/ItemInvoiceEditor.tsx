import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type { BarisBiaya } from '@/types'
import { Button, Input, MoneyInput, useToast } from '@/components/ui'
import { ATURAN_SYARAT, hitungDenda, muatAturanDenda } from '@/lib/denda'
import { formatCurrency, formatDate } from '@/lib/format'
import { jumlahBaris } from '@/lib/rincianBiaya'

interface Props {
  items: BarisBiaya[]
  onChange: (items: BarisBiaya[]) => void
  /** Awal masa berlaku, yaitu jatuh tempo membership di syarat invoice. */
  jatuhTempo: string
}

/** Item invoice draft (masukan klien 14 Desember 2026). Total invoice adalah jumlahnya. */
export function ItemInvoiceEditor({ items, onChange, jatuhTempo }: Props) {
  const { toast } = useToast()
  const [memuat, setMemuat] = useState(false)
  const ubah = (i: number, isi: Partial<BarisBiaya>) =>
    onChange(items.map((b, n) => (n === i ? { ...b, ...isi } : b)))

  const tambahDenda = async () => {
    setMemuat(true)
    try {
      const { hari, nominal } = hitungDenda((await muatAturanDenda()) ?? ATURAN_SYARAT, jumlahBaris(items), jatuhTempo)
      onChange([
        ...items,
        { kode: 'late_fee', nama: hari > 0 ? `Denda keterlambatan (${hari} hari)` : 'Denda keterlambatan', jumlah: nominal },
      ])
      if (nominal === 0) toast('Belum ada denda menurut aturan; isi nominalnya sendiri bila perlu.', 'info')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Pengaturan denda gagal dibaca.', 'error')
    } finally {
      setMemuat(false)
    }
  }

  return (
    <fieldset className="space-y-2" data-testid="item-invoice">
      <legend className="mb-1.5 text-sm font-medium text-ink-700">Item invoice</legend>
      {items.map((b, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
            <Input
              aria-label={`Nama item ${i + 1}`}
              placeholder="Nama item"
              maxLength={150}
              value={b.nama}
              onChange={(e) => ubah(i, { nama: e.target.value })}
            />
          </div>
          <div className="flex-1 sm:w-40 sm:flex-none">
            <MoneyInput
              aria-label={`Nominal item ${i + 1}`}
              placeholder="Rp"
              value={b.jumlah}
              onChange={(jumlah) => ubah(i, { jumlah })}
            />
          </div>
          <Button
            variant="ghost"
            aria-label={`Hapus item ${i + 1}`}
            disabled={items.length === 1}
            onClick={() => onChange(items.filter((_, n) => n !== i))}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button variant="outline" onClick={() => onChange([...items, { kode: 'other', nama: '', jumlah: 0 }])}>
          <Plus className="h-4 w-4" />
          Tambah item
        </Button>
        <Button
          variant="outline"
          loading={memuat}
          disabled={!jatuhTempo || items.some((b) => b.kode === 'late_fee')}
          onClick={tambahDenda}
        >
          <Plus className="h-4 w-4" />
          Tambah denda
        </Button>
        <span className="ml-auto text-sm text-ink-500">
          Total <span className="font-semibold text-ink-900">{formatCurrency(jumlahBaris(items))}</span>
        </span>
      </div>
      <p className="text-xs leading-relaxed text-ink-500">
        {jatuhTempo && `Denda dihitung sejak ${formatDate(jatuhTempo)} dan bisa diubah. `}
        VAT tidak dihitung ulang saat item lain berubah.
      </p>
    </fieldset>
  )
}
