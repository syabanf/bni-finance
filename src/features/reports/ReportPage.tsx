import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { InvoiceType } from '@/types'
import { Card, DateRangeFilter, PageHeader, Select, TabBar } from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { chapterService } from '@/services'
import { intiChapter } from '@/lib/chapter'
import { PilihPeriode } from '@/features/periode/PilihPeriode'
import { usePeriode } from '@/features/periode/usePeriode'
import { useKota } from '@/features/kota/useKota'
import { PilihKota } from '@/features/kota/PilihKota'
import { LaporanKeuangan } from './components/LaporanKeuangan'
import { LaporanOperasional } from './components/LaporanOperasional'
import { LaporanRenewal } from './components/LaporanRenewal'
import { PRESETS, type Preset, type Rentang } from './lib/rentang'

type Tab = 'keuangan' | 'renewal' | 'operasional'

const TABS: { value: Tab; label: string }[] = [
  { value: 'keuangan', label: 'Keuangan' },
  { value: 'renewal', label: 'Renewal' },
  { value: 'operasional', label: 'Operasional' },
]

/**
 * Halaman Laporan: Keuangan (penagihan dan penerimaan), Renewal (konfirmasi
 * MC dan pembayarannya per periode), dan Operasional (pekerjaan yang masih
 * terbuka). Saringan periode renewal di atasnya berlaku untuk ketiganya dan
 * sama dengan halaman lain.
 */
export function ReportPage() {
  const [params, setParams] = useSearchParams()
  const tab = (TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'keuangan') as Tab
  const periode = usePeriode()
  const chapterId = params.get('chapter') ?? ''
  const chapters = useAsync(() => chapterService.list().catch(() => []), [])
  const kota = useKota(chapters.data)
  // Tab dan chapter tersimpan di alamat, jadi tautan membuka laporan yang sama.
  const ubahParam = (ubah: Record<string, string>) =>
    setParams(
      (lama) => {
        const p = new URLSearchParams(lama)
        for (const [kunci, nilai] of Object.entries(ubah)) {
          if (nilai) p.set(kunci, nilai)
          else p.delete(kunci)
        }
        return p
      },
      { replace: true },
    )
  const [rentang, setRentang] = useState<Rentang>({ preset: 'this-year', from: '', to: '' })
  const [tipe, setTipe] = useState<InvoiceType | 'all'>('all')
  const pilihTab = (t: Tab) => ubahParam({ tab: t === 'keuangan' ? '' : t })
  const pilihChapter = (chapters.data?.length ?? 0) > 1 && (
    <Select
      value={chapterId}
      onChange={(e) => ubahParam({ chapter: e.target.value })}
      className="w-full sm:w-56"
      aria-label="Chapter"
    >
      <option value="">Semua chapter</option>
      {kota.saringChapter(chapters.data ?? []).map((c) => (
        <option key={c.id} value={c.id}>
          {intiChapter(c.displayName)}
        </option>
      ))}
    </Select>
  )

  return (
    <div>
      <PageHeader title="Laporan" description="Keuangan, renewal, dan pekerjaan yang masih terbuka, per periode." />
      <Card className="mb-5" data-tour="report-tabs">
        <TabBar tabs={TABS} value={tab} onChange={pilihTab} />
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <span className="text-[13px] font-medium text-ink-600">Saring</span>
          <PilihPeriode value={periode.id ?? ''} daftar={periode.daftar} onChange={periode.pilih} labelSemua="Semua masa keanggotaan" className="w-full sm:w-56" />
          <PilihKota
            value={kota.kota}
            daftar={kota.daftar}
            onChange={(k) => {
              kota.setKota(k)
              ubahParam({ kota: k, chapter: '' })
            }}
          />
          {pilihChapter}
          {tab === 'keuangan' && (
            <div data-tour="report-range" className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
              <Select
                value={rentang.preset}
                onChange={(e) => setRentang((r) => ({ ...r, preset: e.target.value as Preset }))}
                className="w-full sm:w-40"
                aria-label="Tanggal"
              >
                {PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </Select>
              {rentang.preset === 'custom' && (
                <DateRangeFilter
                  label=""
                  from={rentang.from}
                  to={rentang.to}
                  onFrom={(from) => setRentang((r) => ({ ...r, from }))}
                  onTo={(to) => setRentang((r) => ({ ...r, to }))}
                />
              )}
              <Select
                value={tipe}
                onChange={(e) => setTipe(e.target.value as InvoiceType | 'all')}
                className="w-full sm:w-40"
                aria-label="Tipe invoice"
              >
                <option value="all">Semua tipe</option>
                <option value="renewal">Renewal</option>
                <option value="registration">Pendaftaran</option>
              </Select>
            </div>
          )}
          {periode.terpilih && (
            <span className="text-xs text-ink-400">
              Invoice dengan masa keanggotaan mulai di {periode.terpilih.name}.
            </span>
          )}
        </div>
      </Card>
      {tab === 'renewal' ? (
        <LaporanRenewal chapterId={chapterId} city={kota.kota} pilihChapter={pilihChapter} />
      ) : tab === 'operasional' ? (
        <LaporanOperasional chapterId={chapterId} city={kota.kota} />
      ) : (
        <LaporanKeuangan chapterId={chapterId} city={kota.kota} rentang={rentang} tipe={tipe} />
      )}
    </div>
  )
}
