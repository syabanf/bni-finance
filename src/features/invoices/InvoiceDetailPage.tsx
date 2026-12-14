import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BellRing,
  ArrowLeft,
  Ban,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Download,
  Eye,
  FilePlus2,
  FileText,
  Link2,
  Pencil,
  Trash2,
  Send,
  TriangleAlert,
  Upload,
  XCircle,
  UserMinus,
  Globe2,
} from 'lucide-react'
import type { AuditAction, AuditLogEntry, BarisBiaya, InvoiceWithRelations, PaymentWithInvoice } from '@/types'
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
  Input,
  MoneyInput,
  InvoiceStatusBadge,
  InvoiceTypeBadge,
  LoadingState,
  Modal,
  PageHeader,
  Select,
  Textarea,
  useToast,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useCan } from '@/features/auth/usePermission'
import { invoiceService, paymentService } from '@/services'
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format'
import { bolehDihapus } from '@/lib/status'
import { hapusInvoice } from '@/features/invoices/lib/hapusInvoice'
import { MANUAL_METHODS, paymentMethodLabel } from '@/lib/paymentMethod'
import { addYear, todayISO } from '@/lib/date'
import { dendaBelumDitagih } from '@/lib/denda'
import { cn } from '@/lib/cn'
import { ItemInvoiceEditor } from './components/ItemInvoiceEditor'
import { InvoicePreview } from './components/InvoicePreview'
import { PilihAtasNama } from './components/PilihAtasNama'
import { useAtasNamaBawaan } from './components/useAtasNamaBawaan'
import { BuktiBayarCard } from '@/features/payments/components/BuktiBayarCard'
import { downloadInvoice } from './lib/invoiceDocument'
import { useTeksInvoice } from './lib/teksInvoice'

const AUDIT_META: Record<AuditAction, { icon: typeof FilePlus2; tone: string }> = {
  created: { icon: FilePlus2, tone: 'bg-ink-100 text-ink-500' },
  sent: { icon: Send, tone: 'bg-amber-50 text-amber-500' },
  paid: { icon: CheckCircle2, tone: 'bg-emerald-50 text-emerald-500' },
  overdue: { icon: TriangleAlert, tone: 'bg-red-50 text-red-500' },
  cancelled: { icon: XCircle, tone: 'bg-ink-100 text-ink-500' },
  updated: { icon: Pencil, tone: 'bg-blue-50 text-blue-500' },
  reminded: { icon: BellRing, tone: 'bg-brand-50 text-brand-500' },
  terminated: { icon: Ban, tone: 'bg-violet-50 text-violet-500' },
  tax_invoice: { icon: FileText, tone: 'bg-emerald-50 text-emerald-600' },
  renewal_submitted: { icon: Globe2, tone: 'bg-emerald-50 text-emerald-600' },
}

const AUDIT_LABEL: Record<AuditAction, string> = {
  created: 'Invoice dibuat',
  sent: 'Invoice diterbitkan',
  paid: 'Pembayaran diterima',
  overdue: 'Jatuh tempo terlewati',
  cancelled: 'Invoice dibatalkan',
  updated: 'Invoice diperbarui',
  reminded: 'Pengingat dikirim',
  terminated: 'Keanggotaan diputus',
  tax_invoice: 'Faktur pajak dilampirkan',
  renewal_submitted: 'Renewal diajukan ke BNI Global',
}

type DialogKind = 'send' | 'preview' | 'paid' | 'manual' | 'cancel' | 'terminate' | 'edit' | 'delete' | 'hapus' | 'denda' | null


export function InvoiceDetailPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { toast } = useToast()
  const canManage = useCan('invoice:manage')
  const canRecordPayment = useCan('payment:record')

  const { data: invoice, loading, reload } = useAsync<InvoiceWithRelations | null>(
    () => invoiceService.getById(id),
    [id],
  )
  const { data: audit, reload: reloadAudit } = useAsync<AuditLogEntry[]>(
    () => invoiceService.getAuditLog(id),
    [id],
  )
  const { data: payments, reload: reloadPayments } = useAsync<PaymentWithInvoice[]>(
    () => paymentService.listByInvoice(id),
    [id],
  )

  const [dialog, setDialog] = useState<DialogKind>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [atasNama, setAtasNama] = useAtasNamaBawaan()

  // Manual payment form
  const [mpAmount, setMpAmount] = useState(0)
  const [mpDate, setMpDate] = useState('')
  const [mpMethod, setMpMethod] = useState('bank_transfer')
  const [mpNote, setMpNote] = useState('')
  const [mpFile, setMpFile] = useState<File | null>(null)
  // Formulir ubah draft.
  const [edItems, setEdItems] = useState<BarisBiaya[]>([])
  const [edStart, setEdStart] = useState('')
  const [edNotes, setEdNotes] = useState('')
  const teks = useTeksInvoice()

  if (loading) return <LoadingState label="Memuat invoice…" />
  if (!invoice)
    return (
      <Card>
        <CardBody>
          <p className="py-10 text-center text-ink-500">Invoice tidak ditemukan.</p>
        </CardBody>
      </Card>
    )

  const refresh = () => {
    reload()
    reloadAudit()
    reloadPayments()
  }

  const runAction = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true)
    try {
      await fn()
      toast(message)
      setDialog(null)
      setCancelReason('')
      refresh()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Aksi gagal.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleDownload = () => {
    if (!downloadInvoice(invoice)) toast('Izinkan popup di browser untuk mengunduh invoice.', 'error')
  }

  /**
   * Tautan yang dibagikan ke member selalu halaman pembayaran Paper.id
   * (`payper_url`) yang mereka kembalikan saat invoice diterbitkan.
   *
   * Dulu ada percabangan ke halaman publik kita sendiri untuk pembayaran
   * mandiri lewat Xendit. Jalur itu dihapus, jadi hanya tersisa satu tautan
   * yang benar — dan tidak ada lagi cara mengirim tautan yang tidak bisa
   * dibayar.
   */
  const payUrl = invoice.paperIdPaymentUrl
  const hasPayUrl = Boolean(payUrl)

  const copyPayLink = async () => {
    if (!payUrl) return
    try {
      await navigator.clipboard.writeText(payUrl)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 1500)
    } catch {
      toast('Gagal menyalin tautan. Salin manual dari address bar.', 'error')
    }
  }

  /**
   * Pengingat lewat Paper.id.
   *
   * Dulu tombol ini membuka wa.me dengan pesan terisi — admin mengirim sendiri
   * dari nomornya sendiri, dan tidak ada catatan bahwa pengingat pernah
   * dikirim. Sekarang Paper.id yang mengantar lewat kanal yang sama dengan
   * penerbitan invoice, dan setiap pengingat meninggalkan baris audit.
   */
  const kirimPengingat = () =>
    runAction(
      () => invoiceService.resend(invoice.id),
      `Pengingat ${invoice.number} dikirim lewat Paper.id.`,
    )

  const openManual = () => {
    setMpAmount(invoice.amount)
    setMpDate(todayISO())
    setMpMethod('bank_transfer')
    setMpNote('')
    setMpFile(null)
    setDialog('manual')
  }

  const submitManual = async () => {
    setBusy(true)
    try {
      let proofUrl: string | undefined
      if (mpFile) proofUrl = await paymentService.uploadProof(mpFile)
      await invoiceService.recordManualPayment(invoice.id, {
        amount: mpAmount,
        paidAt: mpDate,
        method: mpMethod,
        note: mpNote.trim() || undefined,
        proofUrl,
      })
      toast('Pembayaran manual berhasil dicatat.')
      setDialog(null)
      setMpFile(null)
      refresh()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mencatat pembayaran.', 'error')
    } finally {
      setBusy(false)
    }
  }

  const { status } = invoice
  const isPayable = status === 'sent' || status === 'overdue'
  const dendaBaru = dendaBelumDitagih(invoice)
  // Aksi yang mengubah data juga butuh izin peran, bukan cuma status yang cocok.
  const canSend = canManage && status === 'draft'
  const canPay = canManage && isPayable
  const canCancel = canManage && status !== 'paid' && status !== 'cancelled' && status !== 'terminated'
  // Bisa dari mana pun KECUALI `paid` — termasuk dari `cancelled`, karena
  // tagihan yang sudah ditarik kembali tetap bisa berakhir sebagai keanggotaan
  // yang diputus.
  const canTerminate = canManage && status !== 'paid' && status !== 'terminated'
  const canAttachTax = canManage && status === 'paid'
  const canEditDraft = canManage && status === 'draft'
  // Hapus (void) dari halaman ini juga (masukan klien 8 Desember 2026): yang
  // belum dibayar dan yang Dibatalkan. Draft punya Hapus Draft sendiri.
  const canHapus = canManage && status !== 'draft' && bolehDihapus(invoice)
  // Invoice yang dihapus hilang dari semua daftar, jadi halaman kembali ke Semua Invoice.
  const hapusDariDetail = async () => {
    setBusy(true)
    try {
      const hasil = await hapusInvoice([invoice.id])
      const baris = hasil.baris[0]
      if (!baris?.berhasil) throw new Error(baris?.alasan ?? 'Invoice gagal dihapus.')
      toast(`${invoice.number} dihapus.`)
      navigate('/invoices')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Invoice gagal dihapus.', 'error')
      setBusy(false)
    }
  }

  // Invoice tanpa rincian dikirim ke Paper.id sebagai satu baris bernama produk.
  const itemAwal: BarisBiaya[] = invoice.rincian?.length
    ? invoice.rincian
    : [
        invoice.type === 'registration'
          ? { kode: 'registration', nama: teks.produkPendaftaran, jumlah: invoice.amount }
          : { kode: 'membership', nama: teks.produkRenewal, jumlah: invoice.amount },
      ]

  const openEdit = () => {
    setEdItems(itemAwal)
    setEdStart(invoice.periodStart.slice(0, 10))
    setEdNotes(invoice.notes ?? '')
    setDialog('edit')
  }

  const hapusDraft = async () => {
    setBusy(true)
    try {
      await invoiceService.remove(invoice.id)
      toast(`${invoice.number} dihapus.`)
      navigate('/invoices')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus invoice.', 'error')
      setBusy(false)
    }
  }

  const lampirkanFaktur = (file: File | null) => {
    if (!file) return
    runAction(
      () => invoiceService.attachTaxInvoice(invoice.id, file),
      invoice.taxInvoiceUrl ? 'Faktur pajak diganti.' : 'Faktur pajak dilampirkan.',
    )
  }

  return (
    <div>
      <PageHeader
        title={invoice.number}
        breadcrumb={
          <button
            onClick={() => navigate('/invoices')}
            className="-my-1.5 inline-flex items-center gap-1.5 py-1.5 text-sm text-ink-500 hover:text-ink-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali ke Invoice
          </button>
        }
        description={
          <span className="flex items-center gap-2">
            <InvoiceStatusBadge status={status} cancelReason={invoice.cancelReason} />
            <InvoiceTypeBadge type={invoice.type} />
          </span>
        }
        action={
          // flex-wrap: sampai empat tombol berlabel panjang di sini; tanpa itu
          // barisnya memaksa lebar 599px dan menggeser halaman di ponsel.
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setDialog('preview')}>
              <Eye className="h-4 w-4" />
              Preview
            </Button>
            <Button variant="outline" onClick={handleDownload}>
              <Download className="h-4 w-4" />
              Download Invoice
            </Button>
            {canEditDraft && (
              <Button variant="outline" onClick={openEdit}>
                <Pencil className="h-4 w-4" />
                Ubah Draft
              </Button>
            )}
            {canEditDraft && (
              <Button variant="outline" onClick={() => setDialog('delete')}>
                <Trash2 className="h-4 w-4" />
                Hapus Draft
              </Button>
            )}
            {canSend && (
              <Button onClick={() => setDialog('send')}>
                <Send className="h-4 w-4" />
                Terbitkan Invoice
              </Button>
            )}
            {canPay && (
              <Button onClick={() => setDialog('paid')}>
                <CheckCircle2 className="h-4 w-4" />
                Tandai Lunas
              </Button>
            )}
            {canCancel && (
              <Button variant="danger" onClick={() => setDialog('cancel')}>
                <Ban className="h-4 w-4" />
                Batalkan
              </Button>
            )}
            {canHapus && (
              <Button variant="outline" onClick={() => setDialog('hapus')}>
                <Trash2 className="h-4 w-4" />
                Hapus Invoice
              </Button>
            )}
            {canTerminate && (
              <Button variant="outline" onClick={() => setDialog('terminate')}>
                <UserMinus className="h-4 w-4" />
                Putus Keanggotaan
              </Button>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Left: details */}
        <div className="space-y-5 lg:col-span-2">
          {/* Amount summary */}
          <Card>
            <CardBody className="flex flex-col gap-6 p-6 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="text-sm text-ink-500">Total Tagihan</div>
                <div className="mt-1 text-3xl font-bold tracking-tight text-ink-900">
                  {formatCurrency(invoice.amount)}
                </div>
                {invoice.paidAt && (
                  <div className="mt-1 text-sm text-emerald-600">
                    Dibayar {formatDateTime(invoice.paidAt)}
                  </div>
                )}
                {/* Komponen harga yang berlaku saat invoice dibuat, sama dengan
                    baris yang tercetak di invoice Paper.id. */}
                {invoice.rincian && invoice.rincian.length > 0 && (
                  <dl data-testid="rincian-invoice" className="mt-3 space-y-0.5 text-sm">
                    {invoice.rincian.map((b, i) => (
                      <div key={i} className="flex justify-between gap-8">
                        <dt className="text-ink-500">{b.nama}</dt>
                        <dd className="whitespace-nowrap text-ink-800">{formatCurrency(b.jumlah)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {dendaBaru > 0 && (
                  <div
                    data-testid="denda-invoice"
                    className="mt-4 flex max-w-md flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
                  >
                    <span>
                      Denda {invoice.lateFee?.hariTelat} hari{' '}
                      <strong className="whitespace-nowrap">{formatCurrency(invoice.lateFee?.nominal ?? 0)}</strong>
                      <span className="block text-xs text-amber-800">
                        {dendaBaru === invoice.lateFee?.nominal
                          ? 'Belum ditagihkan ke member.'
                          : `${formatCurrency(dendaBaru)} di antaranya belum ditagihkan.`}
                      </span>
                    </span>
                    {canManage && (
                      <Button onClick={() => setDialog('denda')}>
                        <Send className="h-4 w-4" />
                        Tagih Denda
                      </Button>
                    )}
                  </div>
                )}
                {canManage && isPayable && (
                  <p className="mt-3 max-w-md text-xs leading-relaxed text-ink-500">
                    Item invoice yang sudah dikirim tidak bisa diubah. Untuk mengubahnya: Hapus Invoice, buat lagi
                    dengan Simpan sebagai Draft, lalu tekan Ubah Draft sebelum menerbitkannya.
                  </p>
                )}
              </div>
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-500">
                <CreditCard className="h-7 w-7" />
              </div>
            </CardBody>
          </Card>

          {/* Details */}
          <Card data-tour="detail-status">
            <CardHeader title="Detail Invoice" />
            <div className="grid grid-cols-1 gap-px overflow-hidden rounded-b-2xl bg-ink-100 sm:grid-cols-2">
              <DetailItem label="Nomor Invoice" value={invoice.number} mono />
              <DetailItem label="Tipe" value={invoice.type === 'registration' ? 'Pendaftaran' : 'Renewal'} />
              <DetailItem label="Jatuh Tempo" value={invoice.dueDate ? formatDate(invoice.dueDate) : '—'} />
              <DetailItem label="Mata Uang" value={invoice.currency} />
              <DetailItem
                label="Atas Nama"
                value={invoice.billedTo === 'company' ? `Perusahaan (${invoice.member?.company || '—'})` : 'Pribadi'}
              />
              <DetailItem label="Awal Periode" value={formatDate(invoice.periodStart)} />
              <DetailItem label="Akhir Periode" value={formatDate(invoice.periodEnd)} />
              <DetailItem label="Tanggal Dibuat" value={formatDateTime(invoice.createdAt)} />
              <DetailItem label="Terakhir Diperbarui" value={formatDateTime(invoice.updatedAt)} />
            </div>
            {invoice.notes && (
              <div className="border-t border-ink-100 px-5 py-4">
                <div className="text-xs font-medium uppercase tracking-wide text-ink-400">Catatan</div>
                <p className="mt-1 text-sm text-ink-600">{invoice.notes}</p>
              </div>
            )}
            {(invoice.status === 'cancelled' || invoice.status === 'terminated') && invoice.cancelReason && (
              <div className="border-t border-ink-100 bg-red-50/50 px-5 py-4">
                <div className="text-xs font-medium uppercase tracking-wide text-red-400">Alasan Pembatalan</div>
                <p className="mt-1 text-sm text-red-600">{invoice.cancelReason === 'Void' ? 'Dihapus' : invoice.cancelReason}</p>
              </div>
            )}
          </Card>

          {/* Preview & PDF */}
          <Card>
            <CardHeader
              title="Dokumen Invoice"
              subtitle="Preview dan unduh invoice sebagai PDF."
            />
            <CardBody className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
              <Button variant="outline" onClick={() => setDialog('preview')}>
                <Eye className="h-4 w-4" />
                Preview Invoice
              </Button>
              <Button onClick={handleDownload}>
                <Download className="h-4 w-4" />
                Download PDF
              </Button>
              <p className="text-xs text-ink-400">
                Pilih "Save as PDF" pada dialog cetak yang muncul.
              </p>
            </CardBody>
          </Card>

          {/* Link pembayaran untuk member — aktif setelah invoice diterbitkan */}
          {canPay && (
            <Card>
              <CardHeader
                title="Link Pembayaran"
                subtitle="Halaman pembayaran Paper.id untuk invoice ini."
              />
              <CardBody className="space-y-3">
                {hasPayUrl ? (
                  <>
                    <div className="flex items-center gap-2 rounded-xl border border-ink-200 bg-ink-50 px-3 py-2.5">
                      <Link2 className="h-4 w-4 flex-shrink-0 text-ink-400" />
                      <span className="truncate text-sm text-ink-600">{payUrl}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" onClick={copyPayLink}>
                        {copiedLink ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                        {copiedLink ? 'Tersalin' : 'Salin Link'}
                      </Button>
                      {(status === 'sent' || status === 'overdue') && (
                        <Button onClick={kirimPengingat}>
                          <Send className="h-4 w-4" />
                          Kirim Pengingat
                        </Button>
                      )}
                    </div>
                    {/* Berapa kali pengingat sudah berangkat. Tanpa angka ini,
                        orang menekan tombolnya lagi "untuk memastikan", dan tiap
                        pengiriman memakai satu nomor invoice Paper.id. */}
                    <p className="text-xs text-ink-500">
                      {invoice.paperIdReminderCount ? (
                        <>
                          Sudah diingatkan{' '}
                          <span className="font-semibold text-ink-800">{invoice.paperIdReminderCount}×</span> lewat
                          Paper.id.
                        </>
                      ) : (
                        'Belum pernah diingatkan.'
                      )}
                    </p>
                  </>
                ) : (
                  // Tanpa tautan Paper.id tidak ada yang bisa dibagikan, dan
                  // sekarang itu satu-satunya halaman yang benar-benar bisa
                  // dibayar — jadi ketiadaannya harus dinyatakan, bukan ditutupi
                  // dengan tautan lain yang berujung jalan buntu.
                  <div className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                    <TriangleAlert className="mt-0.5 h-4 w-4 flex-shrink-0" />
                    Invoice ini belum punya tautan pembayaran Paper.id. Biasanya karena
                    diterbitkan sebelum integrasi Paper.id aktif, atau pengirimannya gagal
                    di tengah jalan — coba terbitkan ulang, atau catat pembayarannya manual.
                  </div>
                )}
              </CardBody>
            </Card>
          )}

          {/* Manual / offline payment */}
          {canRecordPayment && isPayable && (
            <Card>
              <CardHeader
                title="Pembayaran Manual"
                subtitle="Catat pembayaran offline (transfer bank / tunai) beserta buktinya."
              />
              <CardBody>
                <Button variant="outline" onClick={openManual}>
                  <Upload className="h-4 w-4" />
                  Catat Pembayaran Manual
                </Button>
              </CardBody>
            </Card>
          )}
        </div>

        {/* Right: member + audit */}
        <div className="space-y-5">
          <Card>
            <CardHeader title="Member" />
            <CardBody>
              {invoice.member ? (
                <Link
                  to={`/members/${invoice.member.id}`}
                  className="flex items-center gap-3 rounded-xl p-1 transition-colors hover:bg-ink-50"
                >
                  <Avatar name={invoice.member.name} />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-ink-900">{invoice.member.name}</div>
                    <div className="truncate text-xs text-ink-400">{invoice.member.email}</div>
                  </div>
                </Link>
              ) : (
                <p className="text-sm text-ink-400">—</p>
              )}
              <div className="mt-4 space-y-2.5 border-t border-ink-100 pt-4 text-sm">
                <DetailRow label="Chapter" value={invoice.chapter?.displayName ?? '—'} />
                <DetailRow label="Telepon" value={invoice.member?.phone ?? '—'} />
              </div>
            </CardBody>
          </Card>

          <BuktiBayarCard invoice={invoice} onBerubah={refresh} />

          {/* Faktur pajak terbit atas pembayaran yang sudah diterima, jadi
              kartunya baru ada setelah invoice lunas. */}
          {status === 'paid' && (invoice.taxInvoiceUrl || canAttachTax) && (
            <Card>
              <CardHeader title="Faktur Pajak" subtitle="Dilampirkan setelah pembayaran diterima." />
              <CardBody className="space-y-3">
                {invoice.taxInvoiceUrl ? (
                  <a
                    href={invoice.taxInvoiceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-3 rounded-xl border border-emerald-100 bg-emerald-50/50 px-4 py-3 transition-colors hover:bg-emerald-50"
                  >
                    <FileText className="h-5 w-5 shrink-0 text-emerald-600" />
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-emerald-700">Lihat faktur pajak</span>
                      {invoice.taxInvoiceAt && (
                        <span className="block text-xs text-ink-500">
                          Dilampirkan {formatDateTime(invoice.taxInvoiceAt)}
                        </span>
                      )}
                    </span>
                  </a>
                ) : (
                  <p className="text-sm text-ink-500">Belum ada faktur pajak untuk invoice ini.</p>
                )}
                {canAttachTax && (
                  <label
                    className={cn(
                      'flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-ink-200 px-4 py-2.5 text-sm font-medium text-ink-700 transition-colors hover:bg-ink-50',
                      busy && 'pointer-events-none opacity-50',
                    )}
                  >
                    <Upload className="h-4 w-4" />
                    {invoice.taxInvoiceUrl ? 'Ganti faktur pajak' : 'Lampirkan faktur pajak'}
                    <input
                      type="file"
                      accept="application/pdf,image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        lampirkanFaktur(e.target.files?.[0] ?? null)
                        e.target.value = ''
                      }}
                    />
                  </label>
                )}
              </CardBody>
            </Card>
          )}

          {payments && payments.length > 0 && (
            <Card>
              <CardHeader title="Pembayaran Diterima" />
              <CardBody>
                <div className="space-y-3">
                  {payments.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-emerald-100 bg-emerald-50/50 px-4 py-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-emerald-700">
                          {formatCurrency(p.amount)}
                        </div>
                        <div className="mt-0.5 text-xs text-ink-500">
                          {paymentMethodLabel(p.paymentMethod)} · {formatDateTime(p.paidAt)}
                        </div>
                        {p.note && <div className="mt-0.5 truncate text-xs text-ink-500">{p.note}</div>}
                        {p.proofUrl && (
                          <a
                            href={p.proofUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-0.5 inline-block text-xs font-medium text-brand-500 hover:underline"
                          >
                            Lihat bukti
                          </a>
                        )}
                      </div>
                      <Badge tone="green">Lunas</Badge>
                    </div>
                  ))}
                </div>
              </CardBody>
            </Card>
          )}

          <Card data-tour="detail-audit">
            <CardHeader title="Riwayat" subtitle="Audit trail perubahan status" />
            <CardBody>
              <ol className="relative space-y-5">
                {audit?.map((entry, i) => {
                  const meta = AUDIT_META[entry.action]
                  const Icon = meta.icon
                  return (
                    <li key={entry.id} className="relative flex gap-3">
                      {i < (audit?.length ?? 0) - 1 && (
                        <span className="absolute left-[15px] top-9 h-[calc(100%-4px)] w-px bg-ink-100" />
                      )}
                      <span className={cn('flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full', meta.tone)}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 pt-0.5">
                        <div className="text-sm font-medium text-ink-800">{AUDIT_LABEL[entry.action]}</div>
                        {entry.notes && <div className="text-[13px] text-ink-500">{entry.notes}</div>}
                        <div className="mt-0.5 text-xs text-ink-400">
                          {entry.actorName} · {formatDateTime(entry.createdAt)}
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ol>
            </CardBody>
          </Card>
        </div>
      </div>

      {/* Preview modal */}
      <Modal
        open={dialog === 'preview'}
        onClose={() => setDialog(null)}
        size="xl"
        title={`Preview — ${invoice.number}`}
        footer={
          <div className="flex w-full items-center justify-between">
            <Button variant="outline" onClick={() => setDialog(null)}>Tutup</Button>
            <Button onClick={handleDownload}>
              <Download className="h-4 w-4" />
              Download PDF
            </Button>
          </div>
        }
      >
        <div className="rounded-xl bg-gray-100 p-3 sm:p-5">
          <InvoicePreview invoice={invoice} />
        </div>
      </Modal>

      {/* Send dialog */}
      <Modal
        open={dialog === 'send'}
        onClose={() => setDialog(null)}
        title="Terbitkan Invoice?"
        description="Invoice dikirim lewat Paper.id dan berubah status menjadi Outstanding. Jatuh tempo dihitung dari hari ini."
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Batal</Button>
            <Button
              loading={busy}
              onClick={() => runAction(() => invoiceService.send(invoice.id, atasNama), 'Invoice diterbitkan — status Outstanding.')}
            >
              <Send className="h-4 w-4" />
              Terbitkan
            </Button>
          </>
        }
      >
        <PilihAtasNama
          value={atasNama}
          onChange={setAtasNama}
          namaPribadi={invoice.member?.name}
          namaPerusahaan={invoice.member?.company ?? ''}
        />
      </Modal>

      <Modal
        open={dialog === 'denda'}
        onClose={() => setDialog(null)}
        title="Kirim tagihan beserta denda?"
        description={`Paper.id mengirim tagihan baru senilai ${formatCurrency(invoice.amount + dendaBaru)} ke member, dan tagihan lama senilai ${formatCurrency(invoice.amount)} dihapus.`}
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Batal</Button>
            <Button
              loading={busy}
              onClick={() => runAction(() => invoiceService.sendLateFee(invoice.id), 'Tagihan beserta denda dikirim.')}
            >
              <Send className="h-4 w-4" />
              Kirim Tagihan
            </Button>
          </>
        }
      >
        {!!invoice.paperIdReminderCount && (
          <p className="rounded-lg bg-amber-50 p-3 text-xs leading-relaxed text-amber-800">
            Invoice ini sudah dikirim ulang {invoice.paperIdReminderCount} kali. Hanya dokumen terakhir yang dihapus
            otomatis; hapus dokumen sebelumnya di dashboard Paper.id supaya member tidak membayar nominal lama.
          </p>
        )}
      </Modal>

      <Modal
        open={dialog === 'paid'}
        onClose={() => setDialog(null)}
        title="Tandai sebagai lunas?"
        description="Pakai ini bila member sudah membayar lewat Paper.id tapi status invoice belum berubah. Untuk transfer bank atau tunai, pakai Catat Pembayaran Manual supaya metode dan buktinya tercatat."
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Batal</Button>
            <Button
              loading={busy}
              onClick={() => runAction(() => invoiceService.markPaid(invoice.id), 'Pembayaran dicatat — invoice lunas.')}
            >
              <CheckCircle2 className="h-4 w-4" />
              Tandai Lunas
            </Button>
          </>
        }
      />

      {/* Manual payment dialog */}
      <Modal
        open={dialog === 'manual'}
        onClose={() => setDialog(null)}
        title="Catat Pembayaran Manual"
        description="Untuk pembayaran offline (transfer bank / tunai). Status invoice menjadi Lunas."
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>
              Batal
            </Button>
            <Button loading={busy} disabled={!mpAmount || !mpDate} onClick={submitManual}>
              <CheckCircle2 className="h-4 w-4" />
              Catat Pembayaran
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Nominal (Rp)" required>
              <MoneyInput value={mpAmount} onChange={setMpAmount} />
            </Field>
            <Field label="Tanggal Bayar" required>
              <Input
                type="date"
                value={mpDate}
                max={todayISO()}
                onChange={(e) => setMpDate(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Metode Pembayaran">
            <Select value={mpMethod} onChange={(e) => setMpMethod(e.target.value)}>
              {MANUAL_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Bukti Pembayaran" hint="Gambar atau PDF — opsional tapi disarankan.">
            <input
              type="file"
              accept="image/*,application/pdf"
              onChange={(e) => setMpFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-ink-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-600 hover:file:bg-brand-100"
            />
            {mpFile && <span className="mt-1 block text-xs text-ink-400">{mpFile.name}</span>}
          </Field>
          <Field label="Catatan" hint="mis. nomor referensi transfer.">
            <Textarea
              value={mpNote}
              onChange={(e) => setMpNote(e.target.value)}
              placeholder="Catatan pembayaran…"
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog === 'edit'}
        onClose={() => setDialog(null)}
        size="lg"
        title={`Ubah draft ${invoice.number}`}
        description="Masa berlaku dihitung satu tahun dari tanggal mulai."
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Batal</Button>
            <Button
              loading={busy}
              disabled={!edStart || edItems.some((b) => !b.nama.trim() || b.jumlah <= 0)}
              onClick={() =>
                runAction(
                  () =>
                    invoiceService.updateDraft(invoice.id, {
                      rincian:
                        JSON.stringify(edItems) === JSON.stringify(itemAwal)
                          ? undefined
                          : edItems.map((b) => ({ ...b, nama: b.nama.trim() })),
                      periodStart: edStart,
                      periodEnd: addYear(edStart),
                      notes: edNotes.trim(),
                    }),
                  'Draft disimpan.',
                )
              }
            >
              Simpan
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <ItemInvoiceEditor items={edItems} onChange={setEdItems} jatuhTempo={edStart} />
          <Field label="Mulai masa berlaku" required hint={edStart ? `Berakhir ${formatDate(addYear(edStart))}` : undefined}>
            <Input type="date" value={edStart} onChange={(e) => setEdStart(e.target.value)} />
          </Field>
          <Field label="Catatan">
            <Textarea value={edNotes} onChange={(e) => setEdNotes(e.target.value)} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={dialog === 'delete'}
        onClose={() => setDialog(null)}
        title={`Hapus ${invoice.number}?`}
        description="Draft ini belum pernah dikirim ke member. Penghapusan tidak bisa dibatalkan."
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Batal</Button>
            <Button variant="danger" loading={busy} onClick={hapusDraft}>
              <Trash2 className="h-4 w-4" />
              Hapus Draft
            </Button>
          </>
        }
      />

      <Modal
        open={dialog === 'hapus'}
        onClose={() => setDialog(null)}
        title={`Hapus ${invoice.number}?`}
        description="Invoice hilang dari semua daftar dan laporan, dan dokumennya di Paper.id ikut dihapus, jadi tautan bayarnya mati."
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Batal</Button>
            <Button variant="danger" loading={busy} onClick={hapusDariDetail}>
              <Trash2 className="h-4 w-4" />
              Hapus Invoice
            </Button>
          </>
        }
      />

      <Modal
        open={dialog === 'cancel'}
        onClose={() => setDialog(null)}
        title="Batalkan invoice?"
        description={
          hasPayUrl
            ? 'Invoice yang dibatalkan tidak dapat dikembalikan. Tautan pembayaran di Paper.id tidak ikut mati: batalkan juga di dashboard Paper.id, karena pembayaran lewat tautan itu tidak akan tercatat di sini.'
            : 'Invoice yang dibatalkan tidak dapat dikembalikan.'
        }
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Batal</Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={!cancelReason.trim()}
              onClick={() => runAction(() => invoiceService.cancel(invoice.id, cancelReason.trim()), 'Invoice dibatalkan.')}
            >
              <Ban className="h-4 w-4" />
              Batalkan Invoice
            </Button>
          </>
        }
      >
        <Field label="Alasan pembatalan" required>
          <Textarea
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Mis. member mengundurkan diri sebelum pembayaran."
            autoFocus
          />
        </Field>
      </Modal>

      <Modal
        open={dialog === 'terminate'}
        onClose={() => setDialog(null)}
        title="Putus keanggotaan?"
        description="Tagihan ini akan ditandai gugur karena keanggotaannya berakhir — berbeda dari pembatalan biasa, dan tidak dapat dikembalikan."
        footer={
          <>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={busy}>Batal</Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={!cancelReason.trim()}
              onClick={() =>
                runAction(
                  () => invoiceService.terminate(invoice.id, cancelReason.trim()),
                  'Keanggotaan diputus.',
                )
              }
            >
              <UserMinus className="h-4 w-4" />
              Putus Keanggotaan
            </Button>
          </>
        }
      >
        <Field label="Alasan pemutusan" required>
          <Textarea
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Mis. member mengundurkan diri dari chapter."
            autoFocus
          />
        </Field>
        <p className="mt-3 rounded-lg bg-ink-50 p-3 text-xs leading-relaxed text-ink-600">
          Pakai <strong>Batalkan</strong> bila tagihannya sekadar ditarik kembali — salah terbit,
          nominal keliru, atau member menunda. <strong>Putus Keanggotaan</strong> untuk hubungan
          yang memang berakhir. Laporan membedakan keduanya.
        </p>
      </Modal>
    </div>
  )
}

function DetailItem({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="bg-white px-5 py-4">
      <div className="text-xs font-medium uppercase tracking-wide text-ink-400">{label}</div>
      <div className={cn('mt-1 text-sm font-medium text-ink-800', mono && 'font-mono')}>{value}</div>
    </div>
  )
}

function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-ink-500">{label}</span>
      <span className={cn('text-right font-medium text-ink-800', mono && 'font-mono text-[13px]')}>{value}</span>
    </div>
  )
}
