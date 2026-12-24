import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { CreditCard } from 'lucide-react'
import type { ReportFilters } from '@/types'
import { EmptyState, ErrorState, InvoiceStatusBadge, Pagination, TableSkeleton } from '@/components/ui'
import { useHalamanServer } from '@/hooks/useHalamanServer'
import { reportService } from '@/services'
import { formatCurrency, formatDate } from '@/lib/format'
import { intiChapter } from '@/lib/chapter'
import { INVOICE_TYPE_LABEL } from '@/lib/status'

/** Setiap invoice yang terbit pada periode laporan, berhalaman di server. */
export function DetailInvoice({
  filter,
  cari,
  ditagih,
  diterima,
}: {
  filter: ReportFilters
  cari: string
  /** Total seluruh periode. Disembunyikan saat mencari karena tidak ikut tersaring. */
  ditagih: number
  diterima: number
}) {
  const navigate = useNavigate()
  const saringan = useMemo<ReportFilters>(() => ({ ...filter, search: cari }), [filter, cari])
  const { halaman, loading, error, reload, paginasi } = useHalamanServer(
    (f: ReportFilters) => reportService.detailPaged(f),
    saringan,
  )
  const rows = halaman?.rows ?? []
  const total = halaman?.total ?? 0

  return (
    <>
      <p className="px-5 py-3 text-[13px] text-ink-500">
        Invoice yang terbit pada periode, berikut penerimaannya. Klik baris untuk membukanya.
      </p>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !halaman ? (
        <TableSkeleton rows={6} cols={6} />
      ) : total === 0 ? (
        <EmptyState
          icon={CreditCard}
          title={cari ? 'Tidak ada yang cocok' : 'Tidak ada data'}
          description={cari ? 'Ubah kata pencarian atau saringan di atas.' : 'Tidak ada invoice pada periode ini.'}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-ink-100 text-left text-xs font-semibold uppercase tracking-wide text-ink-400">
                <th className="px-5 py-3">Nomor</th>
                <th className="px-3 py-3">Member</th>
                <th className="px-3 py-3">Tipe</th>
                <th className="px-3 py-3">Terbit</th>
                <th className="px-3 py-3">Jatuh Tempo</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">Ditagih</th>
                <th className="px-5 py-3 text-right">Diterima</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-50">
              {rows.map((d) => (
                <tr
                  key={d.id}
                  onClick={() => navigate(`/invoices/${d.id}`)}
                  className="cursor-pointer hover:bg-ink-50/50"
                >
                  <td className="whitespace-nowrap px-5 py-3 font-medium text-ink-900">{d.number}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">
                    {d.member ?? '—'}
                    <div className="text-xs text-ink-400">{intiChapter(d.chapter ?? '')}</div>
                  </td>
                  <td className="px-3 py-3 text-ink-600">{INVOICE_TYPE_LABEL[d.type]}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-600">{formatDate(d.terbit)}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-600">{formatDate(d.jatuhTempo)}</td>
                  <td className="px-3 py-3">
                    <InvoiceStatusBadge status={d.status} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right text-ink-700">{formatCurrency(d.ditagih)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right text-emerald-600">
                    {d.diterima > 0 ? formatCurrency(d.diterima) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            {!cari && (
              <tfoot>
                <tr className="border-t border-ink-100 bg-ink-50/50 text-sm font-semibold text-ink-900">
                  <td className="px-5 py-3" colSpan={6}>
                    Total · {total.toLocaleString('id-ID')} invoice
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-right">{formatCurrency(ditagih)}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right text-emerald-600">
                    {formatCurrency(diterima)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      <Pagination {...paginasi} satuan="invoice" />
    </>
  )
}
