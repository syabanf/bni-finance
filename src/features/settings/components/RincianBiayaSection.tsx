import type { InvoiceType, RincianBiaya } from '@/types'
import { Input, MoneyInput } from '@/components/ui'
import { formatCurrency } from '@/lib/format'
import { barisBiaya, jumlahBaris, ppnUsd } from '@/lib/rincianBiaya'

const dolar = (n: number) => `$ ${n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * Penyunting rincian harga per komponen, disusun seperti lembar "Cara Break
 * Down Pengaturan Biaya" dari Bu Noni: bagian Biaya Pendaftaran dan bagian
 * Biaya Renewal, masing-masing dengan komponen, nilai Dollar, Rupiah, dan
 * totalnya.
 *
 * Membership Fee dan VAT dipakai kedua bagian, jadi mengubahnya di satu bagian
 * ikut mengubah bagian lain. Selama kotak centangnya mati, harga tetap satu
 * angka Dollar per tipe dan komponen di sini tidak berlaku.
 */
export function RincianBiayaSection({
  rincian,
  onChange,
  kurs,
}: {
  rincian: RincianBiaya
  onChange: (r: RincianBiaya) => void
  kurs: number
}) {
  const ubah = (bagian: Partial<RincianBiaya>) => onChange({ ...rincian, ...bagian })

  return (
    <div data-testid="rincian-biaya" className="space-y-4">
      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-ink-200 p-4">
        <input
          type="checkbox"
          checked={rincian.aktif}
          onChange={(e) => ubah({ aktif: e.target.checked })}
          className="mt-0.5 h-4 w-4 accent-bni-red"
        />
        <span>
          <span className="block text-sm font-semibold text-ink-900">Pakai rincian per komponen</span>
          <span className="block text-xs leading-relaxed text-ink-500">
            Harga pendaftaran dan renewal dihitung dari komponen di bawah, dan invoice baru memuat satu baris
            per komponen.
          </span>
        </span>
      </label>

      {rincian.aktif && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <BagianBiaya judul="Biaya Pendaftaran" tipe="registration" rincian={rincian} kurs={kurs} ubah={ubah} />
          <BagianBiaya judul="Biaya Renewal" tipe="renewal" rincian={rincian} kurs={kurs} ubah={ubah} />
        </div>
      )}
    </div>
  )
}

const angka = (v: string) => Math.max(0, Number(v) || 0)

function IsianDolar({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="relative w-32">
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-400">$</span>
      <Input
        type="number"
        inputMode="decimal"
        min={0}
        step="0.01"
        value={value}
        onChange={(e) => onChange(angka(e.target.value))}
        aria-label={label}
        className="h-9 pl-6 text-right"
      />
    </div>
  )
}

/** Satu bagian lembar biaya: komponen yang bisa diisi, lalu Rupiah dan totalnya. */
function BagianBiaya({
  judul,
  tipe,
  rincian,
  kurs,
  ubah,
}: {
  judul: string
  tipe: InvoiceType
  rincian: RincianBiaya
  kurs: number
  ubah: (bagian: Partial<RincianBiaya>) => void
}) {
  const rupiah = new Map(barisBiaya(rincian, tipe, kurs).map((b) => [b.kode, b.jumlah]))
  const total = jumlahBaris(barisBiaya(rincian, tipe, kurs))
  const bersama = tipe === 'renewal' ? 'Sama dengan Biaya Pendaftaran' : 'Dipakai juga di Biaya Renewal'

  const baris: { kode: string; nama: string; isian: React.ReactNode; dolar?: number; ket?: string }[] = [
    ...(tipe === 'registration'
      ? [
          {
            kode: 'registration',
            nama: 'Registration Fee',
            isian: (
              <IsianDolar
                value={rincian.pendaftaranUsd}
                onChange={(n) => ubah({ pendaftaranUsd: n })}
                label="Registration Fee dalam dolar"
              />
            ),
          },
        ]
      : []),
    {
      kode: 'membership',
      nama: 'Membership Fee',
      ket: bersama,
      isian: (
        <IsianDolar
          value={rincian.keanggotaanUsd}
          onChange={(n) => ubah({ keanggotaanUsd: n })}
          label={`Membership Fee dalam dolar (${judul})`}
        />
      ),
    },
    {
      kode: 'vat',
      nama: `VAT (${rincian.ppnPersen}%)`,
      ket: bersama,
      dolar: ppnUsd(rincian, tipe),
      isian: (
        <div className="relative w-32">
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step="0.01"
            value={rincian.ppnPersen}
            onChange={(e) => ubah({ ppnPersen: Math.min(100, angka(e.target.value)) })}
            aria-label={`Persen VAT (${judul})`}
            className="h-9 pr-7 text-right"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-ink-400">%</span>
        </div>
      ),
    },
    ...(tipe === 'registration'
      ? [
          {
            kode: 'training',
            nama: 'Online Training Investment Bundling',
            ket: 'Dalam Rupiah, tidak kena VAT',
            isian: (
              <div className="w-32">
                <MoneyInput
                  value={rincian.training}
                  onChange={(v) => ubah({ training: v })}
                  aria-label="Online Training dalam rupiah"
                  className="h-9 text-right"
                />
              </div>
            ),
          },
        ]
      : []),
  ]

  return (
    <div className="rounded-xl border border-ink-200">
      <div className="border-b border-ink-100 px-4 py-3 text-sm font-semibold text-ink-900">{judul}</div>
      <table className="w-full text-sm">
        <tbody>
          {baris.map((b) => (
            <tr key={b.kode} className="border-b border-ink-50 align-middle">
              <td className="px-4 py-2.5">
                <div className="text-ink-800">{b.nama}</div>
                {b.ket && <div className="text-[11px] text-ink-400">{b.ket}</div>}
              </td>
              <td className="py-2.5 pr-2">
                {b.isian}
                {b.dolar !== undefined && <div className="mt-0.5 text-right text-[11px] text-ink-400">{dolar(b.dolar)}</div>}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-ink-900">
                {formatCurrency(rupiah.get(b.kode) ?? 0)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="px-4 py-3 text-ink-900" colSpan={2}>
              Total {judul.replace('Biaya ', '').toLowerCase()}
            </td>
            <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-ink-900">{formatCurrency(total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
