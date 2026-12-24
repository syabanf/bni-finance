import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Eye, Send } from 'lucide-react'
import type { InvoiceWithRelations } from '@/types'
import {
  Avatar,
  InvoiceStatusBadge,
  InvoiceTypeBadge,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tr,
  useToast,
  kelasTampilan,
} from '@/components/ui'
import { formatCurrency, formatDate } from '@/lib/format'
import { daysUntil } from '@/lib/date'
import { dendaBelumDitagih } from '@/lib/denda'
import { cn } from '@/lib/cn'
import { invoiceService } from '@/services'
import type { Tampilan } from '@/hooks/useTampilan'

/** Denda yang dicatat worker dan belum ditagihkan. */
function DendaHint({ invoice }: { invoice: InvoiceWithRelations }) {
  const denda = dendaBelumDitagih(invoice)
  if (denda === 0) return null
  return <div className="whitespace-nowrap text-xs font-normal text-amber-700">+ denda {formatCurrency(denda)}</div>
}

/** Relative due-date hint, e.g. "3 hari lagi" / "terlambat 5 hari". Only for unpaid issued invoices. */
function DueHint({ dueDate, status }: { dueDate: string; status: InvoiceWithRelations['status'] }) {
  if ((status !== 'sent' && status !== 'overdue') || !dueDate) return null
  const d = daysUntil(dueDate)
  const text = d === 0 ? 'jatuh tempo hari ini' : d > 0 ? `${d} hari lagi` : `terlambat ${Math.abs(d)} hari`
  const tone = d < 0 ? 'text-red-500' : d <= 7 ? 'text-amber-600' : 'text-ink-400'
  return <div className={cn('text-xs', tone)}>{text}</div>
}

/** DD-MM-YYYY-NNN dibalik jadi YYYY-MM-DD-NNN supaya urutannya mengikuti tanggal. */
const kunciNomor = (nomor: string) => nomor.replace(/^(\d{2})-(\d{2})-(\d{4})/, '$3-$2-$1')

type SortKey = 'number' | 'member' | 'amount' | 'dueDate' | 'status'

interface InvoiceTableProps {
  invoices: InvoiceWithRelations[]
  /** Hide type/actions columns for tighter dashboard view. */
  compact?: boolean
  selected?: Set<string>
  onSelectChange?: (s: Set<string>) => void
  /** Kosong berarti mengikuti lebar layar: kartu di bawah lg, tabel di atasnya. */
  tampilan?: Tampilan
}

/**
 * Pengingat lewat Paper.id.
 *
 * Dulu tombol ini membuka wa.me dengan pesan terisi — admin yang mengirimkan
 * sendiri, dari nomornya sendiri, dan tidak ada catatan bahwa pengingat pernah
 * dikirim. Sekarang Paper.id yang mengantar, lewat kanal yang sama dengan
 * penerbitan invoice, dan setiap pengingat meninggalkan baris audit.
 */
function RemindAction({
  invoice,
  size = 'md',
  onDone,
}: {
  invoice: InvoiceWithRelations
  size?: 'sm' | 'md'
  onDone?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const { toast } = useToast()
  const dim = size === 'sm' ? 'h-7 w-7' : 'h-8 w-8'
  const icon = size === 'sm' ? 'h-[18px] w-[18px]' : 'h-4 w-4'

  const click = async (e: React.MouseEvent) => {
    e.stopPropagation()
    if (busy) return
    setBusy(true)
    try {
      await invoiceService.resend(invoice.id)
      toast(`Pengingat ${invoice.number} dikirim lewat Paper.id.`, 'success')
      onDone?.()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Pengingat gagal dikirim.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={click}
      disabled={busy}
      className={cn(
        'inline-flex items-center justify-center rounded-lg text-brand-600 transition-colors hover:bg-brand-50 disabled:opacity-50',
        dim,
      )}
      aria-label="Kirim ulang invoice via Paper.id"
      title="Kirim Ulang"
    >
      <Send className={icon} />
    </button>
  )
}

/** Pengingat hanya masuk akal untuk tagihan yang sudah dikirim dan belum lunas. */
function canRemind(inv: InvoiceWithRelations): boolean {
  return inv.status === 'sent' || inv.status === 'overdue'
}

export function InvoiceTable({ invoices, compact = false, selected, onSelectChange, tampilan }: InvoiceTableProps) {
  const kelas = tampilan ? kelasTampilan(tampilan) : { kartu: 'lg:hidden', tabel: 'hidden lg:block' }
  const selectable = !!onSelectChange
  const navigate = useNavigate()
  const [sortKey, setSortKey] = useState<SortKey>('dueDate')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  const sorted = useMemo(() => {
    const copy = [...invoices]
    copy.sort((a, b) => {
      let cmp = 0
      switch (sortKey) {
        case 'number':
          cmp = kunciNomor(a.number).localeCompare(kunciNomor(b.number))
          break
        case 'member':
          cmp = (a.member?.name ?? '').localeCompare(b.member?.name ?? '')
          break
        case 'amount':
          cmp = a.amount - b.amount
          break
        case 'status':
          cmp = a.status.localeCompare(b.status)
          break
        case 'dueDate':
          cmp = a.dueDate.localeCompare(b.dueDate)
          break
      }
      return sortDir === 'asc' ? cmp : -cmp
    })
    return copy
  }, [invoices, sortKey, sortDir])

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const sortProps = (key: SortKey) => ({
    sortable: true,
    sortDir: sortKey === key ? sortDir : null,
    onSort: () => toggleSort(key),
  })

  const allSelected = selectable && invoices.length > 0 && invoices.every((inv) => selected?.has(inv.id))

  const toggleAll = () => {
    if (!onSelectChange) return
    if (allSelected) {
      const next = new Set(selected)
      invoices.forEach((inv) => next.delete(inv.id))
      onSelectChange(next)
    } else {
      const next = new Set(selected)
      invoices.forEach((inv) => next.add(inv.id))
      onSelectChange(next)
    }
  }

  const toggleOne = (id: string) => {
    if (!onSelectChange || !selected) return
    const next = new Set(selected)
    next.has(id) ? next.delete(id) : next.add(id)
    onSelectChange(next)
  }

  return (
    <>
      {/* Kartu */}
      <div className={cn('divide-y divide-ink-100', kelas.kartu)}>
        {selectable && (
          <div className="flex items-center gap-3 px-4 py-2.5 bg-ink-50">
            <input
              type="checkbox"
              aria-label="Pilih semua invoice"
              checked={!!allSelected}
              onChange={toggleAll}
              className="h-4 w-4 cursor-pointer rounded border-ink-300 text-brand-500 focus:ring-brand-400"
            />
            <span className="text-xs text-ink-500">Pilih semua</span>
          </div>
        )}
        {sorted.map((inv) => {
          return (
            // Kartu selalu membuka detail. Di tabel desktop klik baris mencentang
            // karena ada tombol mata untuk detail; kartu ponsel tidak punya
            // tombol itu, jadi kartu yang mencentang membuat detail tak terjangkau.
            <div
              key={inv.id}
              onClick={() => navigate(`/invoices/${inv.id}`)}
              className={cn(
                'flex items-start gap-3 px-4 py-3.5 active:bg-ink-50',
                selectable && selected?.has(inv.id) ? 'bg-brand-50/50' : '',
              )}
            >
              {selectable && (
                <label className="-m-3 shrink-0 cursor-pointer p-3" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`Pilih ${inv.number}`}
                    checked={selected?.has(inv.id) ?? false}
                    onChange={() => toggleOne(inv.id)}
                    className="mt-0.5 h-4 w-4 cursor-pointer rounded border-ink-300 text-brand-500 focus:ring-brand-400"
                  />
                </label>
              )}
              <Avatar name={inv.member?.name ?? '?'} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink-900 text-sm">{inv.member?.name ?? '—'}</div>
                    <div className="text-xs text-ink-400">{inv.chapter?.displayName ?? '—'} · <span className="whitespace-nowrap">{inv.number}</span></div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-semibold text-ink-900 text-sm">{formatCurrency(inv.amount)}</div>
                    <DendaHint invoice={inv} />
                    <div className="text-xs text-ink-400 mt-0.5">{formatDate(inv.dueDate)}</div>
                    <DueHint dueDate={inv.dueDate} status={inv.status} />
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <InvoiceStatusBadge status={inv.status} cancelReason={inv.cancelReason} />
                  <InvoiceTypeBadge type={inv.type} />
                  {!!inv.paperIdReminderCount && (
                    <span className="text-xs text-ink-500">{inv.paperIdReminderCount}× diingatkan</span>
                  )}
                  {canRemind(inv) && (
                    <span className="ml-auto">
                      <RemindAction invoice={inv} size="sm" />
                    </span>
                  )}
                </div>
              </div>
              {!selectable && <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-ink-300" />}
            </div>
          )
        })}
      </div>

      {/* Tabel */}
      <div className={kelas.tabel}>
        <Table>
          <THead>
            <Tr>
              {selectable && (
                <Th className="w-10">
                  <input
                    type="checkbox"
                    aria-label="Pilih semua invoice"
                    checked={!!allSelected}
                    onChange={toggleAll}
                    className="h-4 w-4 cursor-pointer rounded border-ink-300 text-brand-500 focus:ring-brand-400"
                  />
                </Th>
              )}
              <Th {...sortProps('member')}>Member</Th>
              <Th>Chapter</Th>
              {!compact && <Th {...sortProps('number')}>No. Invoice</Th>}
              <Th>Tipe</Th>
              <Th {...sortProps('amount')}>Nominal</Th>
              <Th {...sortProps('status')}>Status</Th>
              <Th {...sortProps('dueDate')}>Jatuh Tempo</Th>
              {!compact && <Th className="text-center">Diingatkan</Th>}
              {!compact && <Th className="text-right">Aksi</Th>}
            </Tr>
          </THead>
          <TBody>
            {sorted.map((inv) => {
              return (
                <Tr
                  key={inv.id}
                  onClick={() => (selectable ? toggleOne(inv.id) : navigate(`/invoices/${inv.id}`))}
                  className={selectable && selected?.has(inv.id) ? 'bg-brand-50/40' : ''}
                >
                  {selectable && (
                    <Td>
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${inv.number}`}
                        checked={selected?.has(inv.id) ?? false}
                        onChange={() => toggleOne(inv.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="h-4 w-4 cursor-pointer rounded border-ink-300 text-brand-500 focus:ring-brand-400"
                      />
                    </Td>
                  )}
                  <Td>
                    <div className="flex items-center gap-3">
                      <Avatar name={inv.member?.name ?? '?'} size="sm" />
                      <div className="leading-tight">
                        <div className="font-medium text-ink-900">{inv.member?.name ?? '—'}</div>
                        <div className="text-xs text-ink-400">{inv.number}</div>
                      </div>
                    </div>
                  </Td>
                  <Td className="text-ink-600">{inv.chapter?.displayName ?? '—'}</Td>
                  {!compact && (
                    <Td>
                      <span className="font-mono text-[13px] text-ink-600">{inv.number}</span>
                    </Td>
                  )}
                  <Td>
                    <InvoiceTypeBadge type={inv.type} />
                  </Td>
                  <Td className="font-medium text-ink-900">
                    {formatCurrency(inv.amount)}
                    <DendaHint invoice={inv} />
                  </Td>
                  <Td>
                    <InvoiceStatusBadge status={inv.status} cancelReason={inv.cancelReason} />
                  </Td>
                  <Td className="whitespace-nowrap text-ink-600">
                    <div className="leading-tight">
                      {formatDate(inv.dueDate)}
                      <DueHint dueDate={inv.dueDate} status={inv.status} />
                    </div>
                  </Td>
                  {/* Berapa kali tagihan ini dikirim ulang sebagai pengingat.
                      Pertanyaan pertama saat ada keluhan "saya diteror invoice",
                      dan juga saat MC ingin tahu siapa yang sudah diingatkan
                      berkali-kali tanpa membayar. */}
                  {!compact && (
                    <Td className="text-center">
                      {inv.paperIdReminderCount ? (
                        <span className="font-medium text-ink-700">{inv.paperIdReminderCount}×</span>
                      ) : (
                        <span className="text-ink-300">—</span>
                      )}
                    </Td>
                  )}
                  {!compact && (
                    <Td className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        {canRemind(inv) && <RemindAction invoice={inv} />}
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            navigate(`/invoices/${inv.id}`)
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-ink-100 hover:text-brand-500"
                          aria-label="Lihat detail"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                      </div>
                    </Td>
                  )}
                </Tr>
              )
            })}
          </TBody>
        </Table>
      </div>
    </>
  )
}
