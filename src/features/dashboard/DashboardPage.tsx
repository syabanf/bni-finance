import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Plus,
  TriangleAlert,
  Wallet,
} from 'lucide-react'
import type { ChapterStat, DashboardSummary, InvoiceStatus, InvoiceWithRelations } from '@/types'
import {
  Button,
  Card,
  CardHeader,
  DonutChart,
  type DonutSegment,
  ErrorState,
  LoadingState,
  PageHeader,
  StatCard,
  TableSkeleton,
  Pagination,
  TampilanToggle,
  kelasTampilan,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { dashboardService, invoiceService } from '@/services'
import { formatCurrency, formatCurrencyCompact } from '@/lib/format'
import { InvoiceTable } from '@/features/invoices/components/InvoiceTable'
import { InvoiceTypeFilter, type InvoiceTypeFilterValue } from '@/features/invoices/components/InvoiceTypeFilter'
import { PilihPeriode } from '@/features/periode/PilihPeriode'
import { usePeriode } from '@/features/periode/usePeriode'
import { INVOICE_STATUS_COLOR, INVOICE_STATUS_LABEL } from '@/lib/status'
import { cn } from '@/lib/cn'
import { usePaginasi } from '@/hooks/usePaginasi'
import { useTampilan } from '@/hooks/useTampilan'

/** A drill-down number cell — clickable when > 0. */
function StatCell({ value, tone, onSelect }: { value: number; tone: string; onSelect: () => void }) {
  if (value === 0) return <span className="font-semibold text-ink-300">0</span>
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onSelect()
      }}
      className={cn('font-semibold hover:underline', tone)}
    >
      {value}
    </button>
  )
}

function ChapterStatsCard({ stats }: { stats: ChapterStat[] }) {
  const navigate = useNavigate()
  const drill = (chapterId: string, status?: InvoiceStatus) =>
    navigate(`/invoices?chapter=${chapterId}${status ? `&status=${status}` : ''}`)

  const { potongan, paginasi } = usePaginasi(stats, 10)
  const [tampilan, setTampilan] = useTampilan('statistik-chapter')
  const kelas = kelasTampilan(tampilan)

  return (
    <Card>
      <CardHeader
        title="Statistik per Chapter"
        subtitle="Klik chapter atau angka untuk membuka invoice terkait."
        action={<TampilanToggle value={tampilan} onChange={setTampilan} />}
      />
      {/* Kartu */}
      <div className={cn('divide-y divide-ink-100', kelas.kartu)}>
        {potongan.map((s) => (
          <button
            key={s.chapterId}
            onClick={() => drill(s.chapterId)}
            className="flex w-full flex-col px-4 py-3.5 text-left active:bg-ink-50"
          >
            <div className="flex w-full items-center justify-between">
              <div className="font-medium text-ink-900 text-sm">{s.chapterName}</div>
              <div className="text-sm font-semibold text-ink-900">{formatCurrencyCompact(s.totalAmount)}</div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="text-ink-500">{s.total} invoice</span>
              <span className="text-ink-500">{s.renewal} renewal</span>
              <span className="text-ink-500">{s.registration} pendaftaran</span>
              {s.overdue > 0 && (
                <span className="font-semibold text-red-600">{s.overdue} terlambat</span>
              )}
              {s.outstanding > 0 && (
                <span className="font-semibold text-amber-600">{s.outstanding} belum dibayar</span>
              )}
              <span className="text-emerald-600">{s.paid} lunas</span>
            </div>
          </button>
        ))}
      </div>
      {/* Tabel */}
      <div className={kelas.tabel}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-ink-100 text-left text-xs font-semibold uppercase tracking-wide text-ink-400">
              <th className="px-5 py-3">Chapter</th>
              <th className="px-3 py-3 text-center">Total</th>
              <th className="px-3 py-3 text-center">Renewal</th>
              <th className="px-3 py-3 text-center">Pendaftaran</th>
              <th className="px-3 py-3 text-center">Terlambat</th>
              <th className="px-3 py-3 text-center">Belum Dibayar</th>
              <th className="px-3 py-3 text-center">Lunas</th>
              <th className="px-5 py-3 text-right">Total Nilai</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-50">
            {potongan.map((s) => (
              <tr
                key={s.chapterId}
                onClick={() => drill(s.chapterId)}
                className="cursor-pointer hover:bg-ink-50/50"
              >
                <td className="px-5 py-3 font-medium text-ink-900">{s.chapterName}</td>
                <td className="px-3 py-3 text-center text-ink-600">{s.total}</td>
                {/* Jumlah di atas, nominal di bawah. Renewal dan pendaftaran
                    harganya jauh berbeda, jadi "3 renewal" dan "3 pendaftaran"
                    bukan jumlah uang yang sama. */}
                <td className="px-3 py-3 text-center">
                  <div className="text-ink-700">{s.renewal}</div>
                  <div className="text-[11px] text-ink-400">{formatCurrencyCompact(s.renewalAmount)}</div>
                </td>
                <td className="px-3 py-3 text-center">
                  <div className="text-ink-700">{s.registration}</div>
                  <div className="text-[11px] text-ink-400">{formatCurrencyCompact(s.registrationAmount)}</div>
                </td>
                <td className="px-3 py-3 text-center">
                  <StatCell value={s.overdue} tone="text-red-600" onSelect={() => drill(s.chapterId, 'overdue')} />
                </td>
                <td className="px-3 py-3 text-center">
                  <StatCell value={s.outstanding} tone="text-amber-600" onSelect={() => drill(s.chapterId, 'sent')} />
                </td>
                <td className="px-3 py-3 text-center">
                  <StatCell value={s.paid} tone="text-emerald-600" onSelect={() => drill(s.chapterId, 'paid')} />
                </td>
                <td className="px-5 py-3 text-right font-medium text-ink-900">{formatCurrency(s.totalAmount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination {...paginasi} satuan="chapter" />
    </Card>
  )
}

export function DashboardPage() {
  const navigate = useNavigate()
  const [tipe, setTipe] = useState<InvoiceTypeFilterValue>('all')
  const periode = usePeriode()
  // Tautan ke daftar invoice membawa tipe dan periode yang sama.
  const tipeQuery = [tipe === 'all' ? '' : `type=${tipe}`, periode.id ? `periode=${periode.id}` : '']
    .filter(Boolean)
    .join('&')
  const { data: summary, loading, error, reload } = useAsync<DashboardSummary>(
    () =>
      dashboardService.summary({
        type: tipe === 'all' ? undefined : tipe,
        periodFrom: periode.dari || undefined,
        periodTo: periode.sampai || undefined,
      }),
    [tipe, periode.dari, periode.sampai],
  )
  // Enam invoice terbaru saja. Sebelumnya seluruh daftar invoice ditarik lalu
  // lima dari enam ratus barisnya dibuang di sini.
  const { data: recent, loading: recentLoading } = useAsync<InvoiceWithRelations[]>(() =>
    invoiceService.listPaged({ limit: 6 }).then((h) => h.rows),
  )

  const donutData: DonutSegment[] =
    summary?.statusBreakdown.map((s) => ({
      label: INVOICE_STATUS_LABEL[s.status],
      value: s.count,
      color: INVOICE_STATUS_COLOR[s.status],
    })) ?? []

  const totalInvoices = summary?.statusBreakdown.reduce((acc, s) => acc + s.count, 0) ?? 0

  if (error) {
    return (
      <div>
        <PageHeader title="Dashboard" description="Ringkasan invoice, pembayaran, dan keanggotaan." />
        <Card>
          <ErrorState message={error} onRetry={reload} />
        </Card>
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="Ringkasan invoice, pembayaran, dan keanggotaan."
        action={
          <Button onClick={() => navigate('/invoices/new')}>
            <Plus className="h-4 w-4" />
            Buat Invoice
          </Button>
        }
      />

      {/* Urgent banner */}
      {summary && (summary.overdue.count > 0 || summary.renewalDue.count > 0) && (
        <button
          onClick={() => navigate('/urgent')}
          className="mb-4 flex w-full items-center gap-3 rounded-xl border border-red-300/50 bg-red-500/10 px-4 py-3 text-left shadow-glass transition-colors hover:bg-red-500/15"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-500" />
          <div className="flex-1 text-sm">
            <span className="font-semibold text-red-700">Perlu tindakan segera: </span>
            <span className="text-red-600">
              {[
                summary.overdue.count > 0 && `${summary.overdue.count} invoice overdue`,
                summary.renewalDue.count > 0 && `${summary.renewalDue.count} member akan renewal`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-red-400" />
        </button>
      )}

      {/* Saringan tipe: berlaku untuk kartu, statistik chapter, donat, dan tren. */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <InvoiceTypeFilter value={tipe} onChange={setTipe} />
        <PilihPeriode value={periode.id ?? ''} daftar={periode.daftar} onChange={periode.pilih} />
        {(tipe !== 'all' || periode.terpilih) && (
          <span className="text-xs text-ink-400">
            {[
              'Angka di bawah hanya invoice',
              tipe === 'renewal' ? 'renewal' : tipe === 'registration' ? 'pendaftaran' : null,
              periode.terpilih ? `dengan masa keanggotaan mulai di ${periode.terpilih.name}` : null,
            ]
              .filter(Boolean)
              .join(' ')}
            .
          </span>
        )}
      </div>

      {/* KPI cards */}
      {loading || !summary ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="surface h-[148px] animate-pulse" />
          ))}
        </div>
      ) : (
        <div data-tour="dashboard-summary" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <StatCard
            icon={CreditCard}
            iconTone="brand"
            value={summary.total.count}
            label="Total Invoice"
            hint={formatCurrencyCompact(summary.total.amount)}
            onClick={() => navigate(`/invoices${tipeQuery ? `?${tipeQuery}` : ''}`)}
          />
          <StatCard
            icon={CheckCircle2}
            iconTone="green"
            value={summary.paid.count}
            label="Sudah Dibayar"
            hint={formatCurrencyCompact(summary.paid.amount)}
            onClick={() => navigate(`/invoices?status=paid${tipeQuery && `&${tipeQuery}`}`)}
          />
          <StatCard
            icon={Wallet}
            iconTone="amber"
            value={summary.outstanding.count}
            label="Belum Dibayar"
            hint={formatCurrencyCompact(summary.outstanding.amount)}
            onClick={() => navigate(`/invoices?status=outstanding${tipeQuery && `&${tipeQuery}`}`)}
          />
          <StatCard
            icon={TriangleAlert}
            iconTone="red"
            value={summary.overdue.count}
            label="Overdue"
            hint={formatCurrencyCompact(summary.overdue.amount)}
            onClick={() => navigate(`/invoices?status=overdue${tipeQuery && `&${tipeQuery}`}`)}
          />
        </div>
      )}

      {/* Chapter stats */}
      {summary && summary.chapterStats.length > 0 && (
        <div className="mt-5">
          <ChapterStatsCard stats={summary.chapterStats} />
        </div>
      )}

      {/* Main grid */}
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Recent invoices */}
        <Card className="lg:col-span-2">
          <CardHeader
            title="Invoice Terbaru"
            subtitle="Aktivitas invoice terkini di seluruh chapter"
            action={
              <Link
                to="/invoices"
                className="-my-1 inline-flex items-center gap-1 py-1 text-sm font-medium text-brand-500 hover:text-brand-600"
              >
                Lihat semua
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            }
          />
          {recentLoading || !recent ? (
            <TableSkeleton rows={6} cols={6} />
          ) : (
            <>
              <InvoiceTable invoices={recent} compact />
              <div className="px-5 py-3 text-xs text-ink-400">
                Menampilkan {Math.min(6, recent.length)} dari {recent.length} invoice
              </div>
            </>
          )}
        </Card>

        {/* Right rail */}
        <div className="space-y-5">
          <Card>
            <CardHeader title="Status Pembayaran" />
            <div className="px-5 pb-6 pt-2">
              {loading || !summary ? (
                <LoadingState />
              ) : (
                <DonutChart
                  data={donutData}
                  centerValue={totalInvoices}
                  centerLabel="Total Invoice"
                  onSelect={(i) => {
                    const st = summary.statusBreakdown[i]?.status
                    if (st) navigate(`/invoices?status=${st}`)
                  }}
                />
              )}
            </div>
          </Card>

          {/* Renewal due callout */}
          {summary && (
            <button
              onClick={() => navigate('/invoices/renewal-due')}
              className="surface group flex w-full items-center gap-4 p-5 text-left transition-shadow hover:shadow-card-hover"
            >
              <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-500">
                <CalendarClock className="h-[22px] w-[22px]" />
              </div>
              <div className="flex-1">
                <div className="text-sm font-semibold text-ink-900">
                  {summary.renewalDue.count} member akan jatuh tempo
                </div>
                <div className="text-xs text-ink-500">Renewal dalam 30 hari ke depan</div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-ink-300 transition-colors group-hover:text-brand-500" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
