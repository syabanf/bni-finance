import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Send } from 'lucide-react'
import type { InvoiceFilters, ReportFilters } from '@/types'
import { EmptyState, ErrorState, ExportMenu, InvoiceStatusBadge, TableSkeleton, Pagination, useToast } from '@/components/ui'
import { formatCurrency, formatDate } from '@/lib/format'
import { intiChapter } from '@/lib/chapter'
import { INVOICE_STATUS_LABEL } from '@/lib/status'
import { downloadXlsx } from '@/lib/xlsx'
import { useHalamanServer } from '@/hooks/useHalamanServer'
import { invoiceService } from '@/services'

/** Batas awal untuk "semua periode" pada saringan tanggal kirim. */
const AWAL_WAKTU = '1970-01-01'

/**
 * Invoice yang dikirim ke Paper.id pada periode laporan, dihitung dari tanggal
 * kirim. Paper.id hanya memberi kabar saat invoice lunas, jadi laporan ini
 * menyebut kapan invoice dikirim dan diingatkan, lalu apakah sudah dibayar.
 */
export function LaporanPengiriman({
  laporan,
  cari,
  namaBerkas,
}: {
  /** Saringan halaman. Rentang tanggalnya dipakai sebagai tanggal kirim. */
  laporan: ReportFilters
  cari: string
  namaBerkas: string
}) {
  const navigate = useNavigate()
  const { toast } = useToast()

  // Batas awal selalu diisi: saringan tanggal kirim yang terisi membuang
  // invoice yang belum pernah dikirim, dan hanya yang terkirim yang dilaporkan.
  const filter = useMemo<InvoiceFilters>(
    () => ({
      type: laporan.type,
      chapterId: laporan.chapterId,
      city: laporan.city,
      periodFrom: laporan.periodFrom,
      periodTo: laporan.periodTo,
      sentFrom: laporan.from || AWAL_WAKTU,
      sentTo: laporan.to,
      search: cari,
      sort: 'sent',
      summary: true,
    }),
    [laporan, cari],
  )
  const { halaman, loading, error, reload, paginasi } = useHalamanServer(
    (f: InvoiceFilters) => invoiceService.listPaged(f),
    filter,
  )
  const potongan = halaman?.rows ?? []
  const total = halaman?.total ?? 0
  const lunas = halaman?.summary?.byStatus.paid?.count ?? 0

  // Ekspor memuat seluruh invoice terkirim pada periode, bukan satu halaman.
  const ekspor = async () => {
    try {
      const semua = await invoiceService.list(filter)
      downloadXlsx(
        `${namaBerkas}-pengiriman`,
        'Pengiriman',
        ['Nomor', 'Member', 'Chapter', 'Dikirim', 'Pengingat', 'Jatuh Tempo', 'Status', 'Dibayar', 'Nominal'],
        semua.map((i) => [
          i.number,
          i.member?.name ?? '',
          i.chapter?.displayName ?? '',
          (i.paperIdSentAt ?? '').slice(0, 10),
          i.paperIdReminderCount ?? 0,
          i.dueDate.slice(0, 10),
          INVOICE_STATUS_LABEL[i.status],
          (i.paidAt ?? '').slice(0, 10),
          i.amount,
        ]),
      )
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengekspor pengiriman.', 'error')
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <p className="text-[13px] text-ink-500">
          Invoice yang dikirim ke Paper.id pada periode ini · {lunas.toLocaleString('id-ID')} dari{' '}
          {total.toLocaleString('id-ID')} sudah dibayar.
        </p>
        <ExportMenu onExcel={() => void ekspor()} disabled={total === 0} />
      </div>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !halaman ? (
        <TableSkeleton rows={4} cols={6} />
      ) : total === 0 ? (
        <EmptyState
          icon={Send}
          title={cari ? 'Tidak ada yang cocok' : 'Belum ada pengiriman'}
          description={cari ? 'Ubah kata pencarian atau saringan di atas.' : 'Tidak ada invoice yang dikirim pada periode ini.'}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-ink-100 text-left text-xs font-semibold uppercase tracking-wide text-ink-400">
                <th className="px-5 py-3">Nomor</th>
                <th className="px-3 py-3">Member</th>
                <th className="px-3 py-3">Dikirim</th>
                <th className="px-3 py-3 text-right">Pengingat</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Dibayar</th>
                <th className="px-5 py-3 text-right">Nominal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-50">
              {potongan.map((i) => (
                <tr key={i.id} onClick={() => navigate(`/invoices/${i.id}`)} className="cursor-pointer hover:bg-ink-50/50">
                  <td className="whitespace-nowrap px-5 py-3 font-medium text-ink-900">{i.number}</td>
                  <td className="px-3 py-3 text-ink-700">
                    {i.member?.name ?? '—'}
                    <div className="text-xs text-ink-400">{intiChapter(i.chapter?.displayName ?? '')}</div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-600">{formatDate(i.paperIdSentAt)}</td>
                  <td className="px-3 py-3 text-right text-ink-600">{i.paperIdReminderCount ?? 0}</td>
                  <td className="px-3 py-3">
                    <InvoiceStatusBadge status={i.status} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-600">{i.paidAt ? formatDate(i.paidAt) : '—'}</td>
                  <td className="whitespace-nowrap px-5 py-3 text-right text-ink-700">{formatCurrency(i.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination {...paginasi} satuan="invoice" />
    </>
  )
}
