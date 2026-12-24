import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, CreditCard, Percent, Wallet } from 'lucide-react'
import type { InvoiceType, ReportDetailRow, ReportFilters, ReportSummary } from '@/types'
import {
  Card,
  DonutChart,
  EmptyState,
  ErrorState,
  ExportMenu,
  Input,
  Pagination,
  StatCard,
  TabBar,
  TableSkeleton,
  type DonutSegment,
  useToast,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useTertunda } from '@/hooks/useHalamanServer'
import { usePaginasi } from '@/hooks/usePaginasi'
import { usePeriode } from '@/features/periode/usePeriode'
import { reportService } from '@/services'
import { formatCurrency, formatCurrencyCompact, formatDate, formatDateTime } from '@/lib/format'
import { intiChapter } from '@/lib/chapter'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { todayISO } from '@/lib/date'
import { downloadXlsxSheets } from '@/lib/xlsx'
import { printTableReport } from '@/lib/pdfReport'
import { INVOICE_STATUS_LABEL, INVOICE_TYPE_LABEL } from '@/lib/status'
import { PRESETS, presetRange, type Rentang } from '../lib/rentang'
import { DetailInvoice } from './DetailInvoice'
import { KonfirmasiPembayaran } from './KonfirmasiPembayaran'
import { LaporanPengiriman } from './LaporanPengiriman'

function monthLabel(key: string): string {
  const [y, m] = key.split('-')
  const name = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('id-ID', { month: 'short' })
  return `${name} ${y.slice(2)}`
}

/** Angka sebelum jawaban server tiba. */
const KOSONG: ReportSummary = {
  count: 0, ditagih: 0, diterima: 0, outstanding: 0, rate: 0,
  chapters: [], types: { registration: 0, renewal: 0 }, monthly: [], methods: [], detailDiterima: 0,
}

type Bagian = 'ringkasan' | 'chapter' | 'invoice' | 'konfirmasi' | 'pengiriman'

const BAGIAN: { value: Bagian; label: string }[] = [
  { value: 'ringkasan', label: 'Ringkasan' },
  { value: 'chapter', label: 'Per Chapter' },
  { value: 'invoice', label: 'Detail Invoice' },
  { value: 'konfirmasi', label: 'Konfirmasi MC' },
  { value: 'pengiriman', label: 'Pengiriman' },
]

/**
 * Tab Keuangan: kartu angka di atas, lalu satu kartu bertab untuk tiap
 * laporan. Bagian yang terbuka tersimpan di alamat (?bagian=), jadi kembali
 * dari detail invoice membuka tab yang sama.
 */
export function LaporanKeuangan({
  chapterId,
  city,
  rentang,
  tipe,
}: {
  chapterId: string
  city: string
  rentang: Rentang
  tipe: InvoiceType | 'all'
}) {
  const navigate = useNavigate()
  const periode = usePeriode()
  const { toast } = useToast()
  const { preset } = rentang
  const range = preset === 'custom' ? rentang : presetRange(preset)
  const [params, setParams] = useSearchParams()
  const bagian = BAGIAN.find((b) => b.value === params.get('bagian'))?.value ?? 'ringkasan'
  const pilihBagian = (b: Bagian) =>
    setParams(
      (lama) => {
        const p = new URLSearchParams(lama)
        if (b === 'ringkasan') p.delete('bagian')
        else p.set('bagian', b)
        return p
      },
      { replace: true },
    )
  const [ketikan, setKetikan] = useState('')
  const cari = useTertunda(ketikan.trim())

  // Stabil antar-render: useHalamanServer membaca identitas baru sebagai
  // saringan baru dan mengembalikan tabel ke halaman satu.
  const filter = useMemo<ReportFilters>(
    () => ({
      from: range.from,
      to: range.to,
      type: tipe,
      periodFrom: periode.dari,
      periodTo: periode.sampai,
      chapterId,
      city,
    }),
    [range.from, range.to, tipe, periode.dari, periode.sampai, chapterId, city],
  )

  // Seluruh angka dihitung server dari view v_laporan_invoice dan
  // v_laporan_pembayaran. Sebelumnya seluruh invoice dan pembayaran ditarik ke
  // browser untuk dijumlahkan di sini, satu permintaan per 200 baris.
  const {
    data: ringkas,
    loading,
    error,
    reload,
  } = useAsync<ReportSummary>(() => reportService.summary(filter), [filter])

  const report = useMemo(() => {
    const r = ringkas ?? KOSONG
    return {
      ...r,
      // Nilai turun dulu, lalu abjad. Tanpa pengurutan kedua, chapter yang
      // sama-sama nol muncul dalam urutan acak yang berubah tiap muat.
      chapterRows: [...r.chapters].sort((a, b) => b.ditagih - a.ditagih || a.name.localeCompare(b.name)),
      typeData: [
        { label: 'Pendaftaran', value: r.types.registration, color: '#ef4444' },
        { label: 'Renewal', value: r.types.renewal, color: '#3b82f6' },
      ] satisfies DonutSegment[],
    }
  }, [ringkas])
  const chapterHal = usePaginasi(report.chapterRows, 10)

  const periodLabel = PRESETS.find((p) => p.value === preset)?.label ?? 'Semua'
  const tipeLabel = tipe === 'all' ? '' : tipe === 'renewal' ? ' · Renewal' : ' · Pendaftaran'
  const periodRange = `${range.from ? formatDate(range.from) : 'awal'} – ${formatDate(range.to || todayISO())}`

  const EXPORT_HEADERS = [
    'Chapter',
    'Jumlah Invoice',
    'Renewal',
    'Pendaftaran',
    'Ditagih',
    'Diterima',
    'Outstanding',
    'Collection Rate',
  ]
  // Raw rows (amounts numeric so Excel can sum) — reflects the active period.
  const exportRows = () =>
    report.chapterRows.map((r) => [
      r.name, r.count, r.renewal, r.pendaftaran, r.ditagih, r.diterima, r.outstanding, `${r.rate}%`,
    ])
  const exportBase = `laporan${tipe === 'all' ? '' : `-${tipe}`}-${range.from || 'awal'}_${range.to || todayISO()}`

  const DETAIL_HEADERS = ['Nomor', 'Member', 'Chapter', 'Tipe', 'Terbit', 'Jatuh Tempo', 'Status', 'Ditagih', 'Diterima']
  const detailRows = (semua: ReportDetailRow[], uang: (n: number) => string | number = (n) => n) =>
    semua.map((d) => [
      d.number,
      d.member ?? '—',
      d.chapter ?? '—',
      INVOICE_TYPE_LABEL[d.type],
      formatDate(d.terbit),
      formatDate(d.jatuhTempo),
      INVOICE_STATUS_LABEL[d.status],
      uang(d.ditagih),
      uang(d.diterima),
    ])

  // Dua lembar: rekap per chapter dan detail per invoice. Detail di lembar
  // sendiri supaya rekapnya tetap bisa dijumlahkan tanpa tercampur.
  // Tabel detail di layar berhalaman, jadi ekspor meminta seluruh barisnya.
  const [mengekspor, setMengekspor] = useState(false)
  const ekspor = async (jenis: 'excel' | 'pdf') => {
    setMengekspor(true)
    try {
      const semua = await reportService.detail(filter)
      if (jenis === 'excel') exportExcel(semua)
      else exportPdf(semua)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengekspor laporan.', 'error')
    } finally {
      setMengekspor(false)
    }
  }

  const exportExcel = (semua: ReportDetailRow[]) =>
    downloadXlsxSheets(exportBase, [
      { name: 'Per Chapter', headers: EXPORT_HEADERS, rows: exportRows() },
      { name: 'Detail Invoice', headers: DETAIL_HEADERS, rows: detailRows(semua) },
    ])

  const exportPdf = (semua: ReportDetailRow[]) => {
    const ok = printTableReport({
      title: 'Laporan Keuangan',
      subtitle: `${periodLabel}${tipeLabel} · ${periodRange}`,
      meta: [`${report.count} invoice`, `Dibuat ${formatDateTime(new Date())}`],
      summary: [
        { label: 'Total Ditagih', value: formatCurrency(report.ditagih) },
        { label: 'Total Diterima', value: formatCurrency(report.diterima) },
        { label: 'Outstanding', value: formatCurrency(report.outstanding) },
        { label: 'Collection Rate', value: `${report.rate}%` },
      ],
      tableHeading: 'Rincian per Chapter',
      columns: [
        { label: 'Chapter' },
        { label: 'Invoice', align: 'center' },
        { label: 'Renewal', align: 'right' },
        { label: 'Pendaftaran', align: 'right' },
        { label: 'Ditagih', align: 'right' },
        { label: 'Diterima', align: 'right' },
        { label: 'Outstanding', align: 'right' },
        { label: 'Rate', align: 'right' },
      ],
      rows: report.chapterRows.map((r) => [
        r.name,
        r.count,
        formatCurrency(r.renewal),
        formatCurrency(r.pendaftaran),
        formatCurrency(r.ditagih),
        formatCurrency(r.diterima),
        formatCurrency(r.outstanding),
        `${r.rate}%`,
      ]),
      totals: [
        'Total',
        report.count,
        formatCurrency(report.chapterRows.reduce((a, r) => a + r.renewal, 0)),
        formatCurrency(report.chapterRows.reduce((a, r) => a + r.pendaftaran, 0)),
        formatCurrency(report.ditagih),
        formatCurrency(report.diterima),
        formatCurrency(report.outstanding),
        `${report.rate}%`,
      ],
      extraSections: [
        {
          heading: 'Detail Invoice',
          columns: [
            { label: 'Nomor' },
            { label: 'Member' },
            { label: 'Chapter' },
            { label: 'Tipe' },
            { label: 'Terbit' },
            { label: 'Jatuh Tempo' },
            { label: 'Status' },
            { label: 'Ditagih', align: 'right' },
            { label: 'Diterima', align: 'right' },
          ],
          rows: detailRows(semua, formatCurrency),
        },
        {
          heading: 'Per Tipe Invoice',
          columns: [{ label: 'Tipe' }, { label: 'Jumlah', align: 'right' }],
          rows: report.typeData.map((t) => [t.label, t.value]),
        },
        {
          heading: 'Metode Pembayaran',
          columns: [
            { label: 'Metode' },
            { label: 'Transaksi', align: 'right' },
            { label: 'Nominal', align: 'right' },
          ],
          rows: report.methods.map((m) => [
            paymentMethodLabel(m.method),
            m.count,
            formatCurrency(m.amount),
          ]),
        },
      ],
      documentTitle: 'Laporan Keuangan — Business Network International Finance',
    })
    if (!ok) toast('Izinkan popup di browser untuk mengekspor PDF.', 'error')
  }

  if (error) {
    return (
      <Card>
        <ErrorState message={error} onRetry={reload} />
      </Card>
    )
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-500">Ditagih menurut tanggal terbit, diterima menurut tanggal bayar · {periodRange}</p>
        <span data-tour="report-export">
          <ExportMenu
            onExcel={() => void ekspor('excel')}
            onPdf={() => void ekspor('pdf')}
            disabled={report.chapterRows.length === 0 || mengekspor}
          />
        </span>
      </div>

      {/* KPIs */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="surface h-[148px] animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <StatCard
            icon={CreditCard}
            iconTone="brand"
            value={formatCurrencyCompact(report.ditagih)}
            label="Total Ditagih"
            hint={`${report.count} invoice`}
          />
          <StatCard
            icon={CheckCircle2}
            iconTone="green"
            value={formatCurrencyCompact(report.diterima)}
            label="Total Diterima"
            hint="Diterima periode ini"
          />
          <StatCard
            icon={Wallet}
            iconTone="amber"
            value={formatCurrencyCompact(report.outstanding)}
            label="Outstanding"
            hint="Belum dibayar"
          />
          <StatCard
            icon={Percent}
            iconTone="blue"
            value={`${report.rate}%`}
            label="Collection Rate"
            hint="Diterima / ditagih"
          />
        </div>
      )}

      <Card className="mt-5">
        <TabBar tabs={BAGIAN} value={bagian} onChange={pilihBagian} />
        {bagian === 'ringkasan' ? (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-3">
              <div className="min-w-0 p-5 lg:col-span-2">
                <h3 className="mb-4 text-[15px] font-semibold text-ink-900">Tren Bulanan</h3>
                {loading ? (
                  <TableSkeleton rows={4} cols={1} />
                ) : (
                  <MonthlyBars data={report.monthly} />
                )}
              </div>
              <div className="border-t border-ink-100 p-5 lg:border-l lg:border-t-0">
                <h3 className="mb-4 text-[15px] font-semibold text-ink-900">Per Tipe Invoice</h3>
                {loading ? (
                  <TableSkeleton rows={3} cols={1} />
                ) : report.count === 0 ? (
                  <p className="py-6 text-center text-sm text-ink-400">Tidak ada data.</p>
                ) : (
                  <DonutChart data={report.typeData} centerValue={report.count} centerLabel="Invoice" />
                )}
              </div>
            </div>
            <div className="border-t border-ink-100 p-5">
              <h3 className="mb-4 text-[15px] font-semibold text-ink-900">Metode Pembayaran</h3>
              {loading ? (
                <TableSkeleton rows={3} cols={1} />
              ) : report.methods.length === 0 ? (
                <p className="py-4 text-center text-sm text-ink-400">Belum ada pembayaran.</p>
              ) : (
                <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
                  {report.methods.map((m) => (
                    <div key={m.method} className="flex items-center justify-between gap-3 text-sm">
                      <span className="text-ink-600">{paymentMethodLabel(m.method)}</span>
                      <div className="text-right">
                        <div className="font-semibold text-ink-900">{formatCurrency(m.amount)}</div>
                        <div className="text-xs text-ink-400">{m.count}× transaksi</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : bagian === 'chapter' ? (
          <>
            <p className="px-5 py-3 text-[13px] text-ink-500">Klik baris untuk membuka invoice chapter.</p>
            {loading ? (
              <TableSkeleton rows={6} cols={5} />
            ) : report.chapterRows.length === 0 ? (
              <EmptyState icon={CreditCard} title="Tidak ada data" description="Tidak ada invoice pada periode ini." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-y border-ink-100 text-left text-xs font-semibold uppercase tracking-wide text-ink-400">
                      <th className="px-5 py-3">Chapter</th>
                      <th className="px-2.5 py-3 text-center">Invoice</th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">Renewal</th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">Pendaftaran</th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">Ditagih</th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">Diterima</th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">Outstanding</th>
                      <th className="whitespace-nowrap px-5 py-3 text-right">Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-50">
                    {chapterHal.potongan.map((r) => (
                      <tr
                        key={r.id}
                        onClick={() => navigate(`/invoices?chapter=${r.id}`)}
                        className="cursor-pointer hover:bg-ink-50/50"
                      >
                        <td className="whitespace-nowrap px-5 py-3 font-medium text-ink-900">{intiChapter(r.name)}</td>
                        <td className="px-2.5 py-3 text-center text-ink-600">{r.count}</td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right text-ink-600">{formatCurrency(r.renewal)}</td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right text-ink-600">{formatCurrency(r.pendaftaran)}</td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right text-ink-700">{formatCurrency(r.ditagih)}</td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right text-emerald-600">{formatCurrency(r.diterima)}</td>
                        <td className="whitespace-nowrap px-2.5 py-3 text-right text-amber-600">{formatCurrency(r.outstanding)}</td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-semibold text-ink-900">{r.rate}%</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-ink-100 bg-ink-50/50 text-sm font-semibold text-ink-900">
                      <td className="px-5 py-3">Total</td>
                      <td className="px-2.5 py-3 text-center">{report.count}</td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right text-ink-600">
                        {formatCurrency(report.chapterRows.reduce((a, r) => a + r.renewal, 0))}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right text-ink-600">
                        {formatCurrency(report.chapterRows.reduce((a, r) => a + r.pendaftaran, 0))}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right">{formatCurrency(report.ditagih)}</td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right text-emerald-600">{formatCurrency(report.diterima)}</td>
                      <td className="whitespace-nowrap px-2.5 py-3 text-right text-amber-600">{formatCurrency(report.outstanding)}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">{report.rate}%</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            {!loading && <Pagination {...chapterHal.paginasi} satuan="chapter" />}
          </>
        ) : (
          <>
            <div className="px-5 pt-4">
              <Input
                value={ketikan}
                onChange={(e) => setKetikan(e.target.value)}
                placeholder="Cari nomor invoice atau nama member…"
                className="w-full sm:w-80"
                aria-label="Cari nomor invoice atau nama member"
              />
            </div>
            {bagian === 'invoice' ? (
              <DetailInvoice filter={filter} cari={cari} ditagih={report.ditagih} diterima={report.detailDiterima} />
            ) : bagian === 'konfirmasi' ? (
              <KonfirmasiPembayaran periode={periode.id ?? ''} chapterId={chapterId} city={city} cari={cari} />
            ) : (
              <LaporanPengiriman laporan={filter} cari={cari} namaBerkas={exportBase} />
            )}
          </>
        )}
      </Card>
    </div>
  )
}

function MonthlyBars({ data }: { data: { month: string; issued: number; paid: number }[] }) {
  // Riwayat yang lebih panjang dari lebar layar dibuka pada bulan terbaru.
  const gulir = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (gulir.current) gulir.current.scrollLeft = gulir.current.scrollWidth
  }, [data])
  if (data.length === 0) {
    return <p className="py-6 text-center text-sm text-ink-400">Tidak ada data pada periode ini.</p>
  }
  const max = Math.max(1, ...data.map((d) => Math.max(d.issued, d.paid)))
  return (
    <div>
      <div className="mb-4 flex items-center gap-4 text-xs text-ink-500">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-ink-300" />
          Ditagih
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-brand-500" />
          Diterima
        </span>
      </div>
      <div ref={gulir} className="flex items-end gap-2 overflow-x-auto pb-1">
        {data.map((d) => (
          /* Tooltip menempel pada SATU kolom bulan, bukan pada tiap batang.
             Angka yang dicari orang adalah perbandingannya — "bulan itu ditagih
             berapa dan masuk berapa" — dan tooltip per batang memaksa mereka
             mengarahkan kursor dua kali lalu mengingat angka pertama. */
          <div
            key={d.month}
            className="group relative flex min-w-[36px] flex-1 flex-col items-center gap-2"
          >
            <div className="flex h-[160px] w-full items-end justify-center gap-1">
              <div
                className="w-1/2 max-w-[16px] rounded-t bg-ink-300 transition-opacity group-hover:opacity-80"
                style={{ height: `${(d.issued / max) * 100}%` }}
              />
              <div
                className="w-1/2 max-w-[16px] rounded-t bg-brand-500 transition-opacity group-hover:opacity-80"
                style={{ height: `${(d.paid / max) * 100}%` }}
              />
            </div>
            <span className="whitespace-nowrap text-[11px] text-ink-400">{monthLabel(d.month)}</span>

            <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink-900 px-3 py-2 text-xs text-white shadow-lg group-hover:block">
              <div className="mb-1 font-semibold">{monthLabel(d.month)}</div>
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-ink-300" />
                Ditagih {formatCurrency(d.issued)}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-brand-500" />
                Diterima {formatCurrency(d.paid)}
              </div>
              {d.issued > 0 && (
                <div className="mt-1 border-t border-white/20 pt-1 text-white/70">
                  {Math.round((d.paid / d.issued) * 100)}% tertagih
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
