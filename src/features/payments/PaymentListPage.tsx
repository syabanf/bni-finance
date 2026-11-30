import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, Search, Wallet } from 'lucide-react'
import type { Chapter, PaymentFilters } from '@/types'
import {
  Avatar,
  Badge,
  Card,
  DateRangeFilter,
  EmptyState,
  ErrorState,
  ExportMenu,
  Input,
  PageHeader,
  Select,
  InvoiceTypeBadge,
  SummaryCard,
  TBody,
  THead,
  Table,
  TableSkeleton,
  Td,
  Th,
  Tr,
  useToast,
  Pagination,
  TampilanToggle,
  kelasTampilan,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { cn } from '@/lib/cn'
import { chapterService, paymentService } from '@/services'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { downloadXlsx } from '@/lib/xlsx'
import { printTableReport } from '@/lib/pdfReport'
import { paymentMethodLabel } from '@/lib/paymentMethod'
import { useTampilan } from '@/hooks/useTampilan'
import { useHalamanServer, useTertunda } from '@/hooks/useHalamanServer'
import { PilihPeriode } from '@/features/periode/PilihPeriode'
import { usePeriode } from '@/features/periode/usePeriode'
import { useKota } from '@/features/kota/useKota'
import { PilihKota } from '@/features/kota/PilihKota'

export function PaymentListPage() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const { data: chapters } = useAsync<Chapter[]>(() => chapterService.list())
  const kota = useKota(chapters)

  const [searchParams] = useSearchParams()
  // Nilai awal dibaca dari ?q= — pencarian di topbar mengirimkannya ke sini.
  //
  // Tanpa ini, memilih "Pembayaran" di kotak pencarian membuka halaman ini dengan
  // kotak yang kosong: orangnya sudah mengetik, alamatnya sudah membawa
  // kata kuncinya, dan yang terlihat tetap seluruh daftar. Persis keluhan
  // yang membuat pencariannya disebut "belum berfungsi".
  const [search, setSearch] = useState(searchParams.get('q') ?? '')
  const [method, setMethod] = useState('all')
  const [chapterId, setChapterId] = useState('all')
  const [dueFrom, setDueFrom] = useState('')
  const [dueTo, setDueTo] = useState('')
  const [tipe, setTipe] = useState<'all' | 'renewal' | 'registration'>('all')
  const periode = usePeriode()

  /**
   * Pintasan rentang tanggal.
   *
   * Mengisi rentang yang SAMA dengan yang bisa diketik manual, bukan menjadi
   * mode tersendiri. Itu penting: pintasan yang menyimpan keadaannya sendiri
   * akan bertengkar dengan kolom tanggal — orang menekan "Bulan Ini", lalu
   * mengubah satu tanggal, dan tidak ada yang bisa menjelaskan rentang mana
   * yang sebenarnya berlaku. Di sini pintasan hanya mengisi kolomnya, dan
   * setelah itu kolom itulah satu-satunya kebenaran.
   */
  const hariIni = new Date()

  /**
   * Tanggal dirakit dari komponen LOKAL, bukan lewat toISOString().
   *
   * toISOString() memindahkan waktunya ke UTC lebih dulu. Tengah malam 1
   * September di WIB adalah pukul 17.00 tanggal 31 Agustus di UTC — jadi
   * "Bulan Berjalan" akan mengisi 2026-08-31 dan diam-diam menarik pembayaran
   * hari terakhir bulan LALU. Bukan galat, hanya laporan yang salah sehari,
   * dan selisih sehari pada laporan bulanan adalah selisih yang tidak
   * seorang pun cari sampai angkanya dipertanyakan.
   */
  const lokal = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const awalBulan = lokal(new Date(hariIni.getFullYear(), hariIni.getMonth(), 1))
  const awalTahun = lokal(new Date(hariIni.getFullYear(), 0, 1))
  const akhir = lokal(hariIni)

  const setRentang = (dari: string) => {
    setDueFrom(dari)
    setDueTo(akhir)
  }
  const mtdAktif = dueFrom === awalBulan && dueTo === akhir
  const ytdAktif = dueFrom === awalTahun && dueTo === akhir

  // Seluruh saringan dijalankan server. Sebelumnya 200 pembayaran terbaru
  // ditarik lalu disaring dan dijumlahkan di sini, jadi "Total Diterima"
  // berhenti tumbuh begitu pembayarannya melewati angka itu.
  const searchTertunda = useTertunda(search)
  const filterAktif = useMemo<PaymentFilters>(
    () => ({
      search: searchTertunda,
      method,
      chapterId,
      city: kota.kota || undefined,
      type: tipe,
      paidFrom: dueFrom,
      paidTo: dueTo,
      periodFrom: periode.dari,
      periodTo: periode.sampai,
      summary: true,
    }),
    [searchTertunda, method, chapterId, kota.kota, tipe, dueFrom, dueTo, periode.dari, periode.sampai],
  )
  const { halaman, loading, error, reload, paginasi } = useHalamanServer(
    (f: PaymentFilters) => paymentService.listPaged(f),
    filterAktif,
  )
  const potongan = halaman?.rows ?? []
  const totalBaris = halaman?.total ?? 0
  const ringkas = halaman?.summary
  const methodOptions = ringkas?.methods ?? []
  const adaSaringan =
    Boolean(searchTertunda.trim() || dueFrom || dueTo || periode.id) || method !== 'all' || chapterId !== 'all' || !!kota.kota || tipe !== 'all'
  const [tampilan, setTampilan] = useTampilan('pembayaran')
  const kelas = kelasTampilan(tampilan)

  // Ringkasan untuk SELURUH hasil saringan, dijumlahkan server.
  //
  // MOM: "setiap yang berbau data payment - outstanding terbagi 2 pendaftaran
  // dan renewal". Tipenya diambil dari invoice yang dibayar, bukan dari
  // pembayarannya — pembayaran sendiri tidak punya tipe, dan menebaknya dari
  // nominal akan salah begitu harga pendaftaran dan renewal berdekatan.
  const total = ringkas?.amount ?? 0
  const totalRenewal = ringkas?.byType.renewal ?? 0
  const totalPendaftaran = ringkas?.byType.registration ?? 0

  const chapterName = (id?: string) =>
    id ? (chapters?.find((c) => c.id === id)?.displayName ?? '') : ''

  const EXPORT_HEADERS = ['Member', 'Chapter', 'No. Invoice', 'Tipe', 'Nominal', 'Metode', 'Waktu Bayar']
  const labelTipe = (t?: string) =>
    t === 'renewal' ? 'Renewal' : t === 'registration' ? 'Pendaftaran' : ''
  // Ekspor memuat SELURUH hasil saringan, bukan halaman yang sedang tampil.
  const [mengekspor, setMengekspor] = useState(false)
  const ekspor = async (jenis: 'excel' | 'pdf') => {
    setMengekspor(true)
    try {
      const semua = await paymentService.list(filterAktif)
      if (jenis === 'excel') {
        // Nominal tetap angka supaya Excel bisa menjumlahkannya.
        downloadXlsx(
          'pembayaran',
          'Riwayat Pembayaran',
          EXPORT_HEADERS,
          semua.map((p) => [
            p.member?.name ?? '',
            chapterName(p.invoice?.chapterId),
            p.invoice?.number ?? '',
            labelTipe(p.invoice?.type),
            p.amount,
            paymentMethodLabel(p.paymentMethod),
            formatDateTime(p.paidAt),
          ]),
        )
        return
      }
      const ok = printTableReport({
        title: 'Riwayat Pembayaran',
        meta: [`${semua.length} transaksi`, `Dibuat ${formatDateTime(new Date())}`],
        columns: [
          { label: 'Member' },
          { label: 'Chapter' },
          { label: 'No. Invoice' },
          { label: 'Tipe' },
          { label: 'Nominal', align: 'right' },
          { label: 'Metode' },
          { label: 'Waktu Bayar' },
        ],
        rows: semua.map((p) => [
          p.member?.name ?? '—',
          chapterName(p.invoice?.chapterId) || '—',
          p.invoice?.number ?? '—',
          labelTipe(p.invoice?.type) || '—',
          formatCurrency(p.amount),
          paymentMethodLabel(p.paymentMethod),
          formatDateTime(p.paidAt),
        ]),
        totals: ['Total', '', '', '', formatCurrency(semua.reduce((a, p) => a + p.amount, 0)), '', ''],
        documentTitle: 'Riwayat Pembayaran — Business Network International Finance',
      })
      if (!ok) toast('Izinkan popup di browser untuk mengekspor PDF.', 'error')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengekspor pembayaran.', 'error')
    } finally {
      setMengekspor(false)
    }
  }

  // Bilah saringan dan kartu tampil begitu halaman pertama tiba, dan tetap
  // tampil saat saringannya tidak menemukan apa pun.
  const hasData = Boolean(halaman) && (totalBaris > 0 || adaSaringan)

  return (
    <div>
      <PageHeader
        title="Pembayaran"
        description="Riwayat pembayaran yang diterima melalui webhook Paper.id."
        action={
          <ExportMenu
            onExcel={() => void ekspor('excel')}
            onPdf={() => void ekspor('pdf')}
            disabled={totalBaris === 0 || mengekspor}
          />
        }
      />

      {hasData && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard label="Total Diterima" value={formatCurrency(total)} tone="green" />
          <SummaryCard label="Jumlah Transaksi" value={ringkas?.count ?? totalBaris} tone="brand" />
          {/* Kartunya juga menyaring, sama seperti di halaman invoice: menekan
              "Renewal" mempersempit tabel di bawahnya. Angka yang bisa ditekan
              menjawab pertanyaan berikutnya — "yang mana saja itu" — tanpa
              memaksa mencarinya lewat dropdown terpisah. */}
          <SummaryCard
            label="Renewal"
            value={formatCurrency(totalRenewal)}
            tone="amber"
            active={tipe === 'renewal'}
            onClick={() => setTipe(tipe === 'renewal' ? 'all' : 'renewal')}
          />
          <SummaryCard
            label="Pendaftaran"
            value={formatCurrency(totalPendaftaran)}
            tone="blue"
            active={tipe === 'registration'}
            onClick={() => setTipe(tipe === 'registration' ? 'all' : 'registration')}
          />
        </div>
      )}

      <Card data-tour="payment-table">
        {/* Filter bar */}
        {hasData && (
          <div className="space-y-3 border-b border-ink-100 p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama member atau nomor invoice…"
                className="pl-10"
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <TampilanToggle value={tampilan} onChange={setTampilan} />
              <Select value={method} onChange={(e) => setMethod(e.target.value)} className="w-full sm:w-48" aria-label="Filter metode pembayaran">
                <option value="all">Semua Metode</option>
                {methodOptions.map((m) => (
                  <option key={m} value={m}>
                    {paymentMethodLabel(m)}
                  </option>
                ))}
              </Select>
              <PilihKota
                value={kota.kota}
                daftar={kota.daftar}
                onChange={(k) => {
                  kota.setKota(k)
                  setChapterId('all')
                }}
              />
              <Select
                value={chapterId}
                onChange={(e) => setChapterId(e.target.value)}
                className="w-full sm:w-44"
                aria-label="Filter chapter"
              >
                <option value="all">Semua Chapter</option>
                {kota.saringChapter(chapters ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayName}
                  </option>
                ))}
              </Select>
              <PilihPeriode value={periode.id ?? ''} daftar={periode.daftar} onChange={periode.pilih} />
              {/* Filter waktu bayar (rentang tanggal) */}
              {/* Pintasan rentang. Mengisi kolom tanggal di sebelahnya, bukan
                  menjadi mode tersendiri — lihat catatan di setRentang. */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRentang(awalBulan)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    mtdAktif
                      ? 'border-brand-500 bg-brand-50 text-brand-600'
                      : 'border-ink-200 text-ink-600 hover:bg-ink-50',
                  )}
                >
                  Bulan Berjalan
                </button>
                <button
                  type="button"
                  onClick={() => setRentang(awalTahun)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                    ytdAktif
                      ? 'border-brand-500 bg-brand-50 text-brand-600'
                      : 'border-ink-200 text-ink-600 hover:bg-ink-50',
                  )}
                >
                  Tahun Berjalan
                </button>
              </div>

              <DateRangeFilter
                label="Waktu bayar"
                from={dueFrom}
                to={dueTo}
                onFrom={setDueFrom}
                onTo={setDueTo}
                onReset={() => {
                  setDueFrom('')
                  setDueTo('')
                }}
              />
            </div>
          </div>
        )}

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading && !halaman ? (
          <TableSkeleton rows={8} cols={5} />
        ) : totalBaris === 0 && !adaSaringan ? (
          <EmptyState
            icon={Wallet}
            title="Belum ada pembayaran"
            description="Pembayaran akan muncul di sini setelah diterima dari Paper.id."
          />
        ) : totalBaris === 0 ? (
          <EmptyState
            icon={Wallet}
            title="Tidak ada hasil"
            description="Tidak ada pembayaran yang cocok dengan filter saat ini."
          />
        ) : (
          <>
            {/* Kartu */}
            <div className={cn('divide-y divide-ink-100', kelas.kartu)}>
              {potongan.map((p) => (
                <div
                  key={p.id}
                  onClick={() => navigate(`/payments/${p.id}`)}
                  className="flex items-center gap-3 px-4 py-3.5 active:bg-ink-50"
                >
                  <Avatar name={p.member?.name ?? '?'} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-ink-900 text-sm">{p.member?.name ?? '—'}</div>
                        <div className="font-mono text-xs text-ink-400">{p.invoice?.number ?? '—'}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="font-semibold text-emerald-600 text-sm">{formatCurrency(p.amount)}</div>
                        <div className="text-xs text-ink-400 mt-0.5">{formatDateTime(p.paidAt)}</div>
                      </div>
                    </div>
                    <div className="mt-2">
                      <Badge tone="blue" dot={false}>
                        {paymentMethodLabel(p.paymentMethod)}
                      </Badge>
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-ink-300" />
                </div>
              ))}
            </div>

            {/* Tabel */}
            <div className={kelas.tabel}>
              <Table>
                <THead>
                  <Tr>
                    <Th>Member</Th>
                    <Th>No. Invoice</Th>
                    <Th>Tipe</Th>
                    <Th>Nominal</Th>
                    <Th>Metode</Th>
                    <Th>Waktu Bayar</Th>
                  </Tr>
                </THead>
                <TBody>
                  {potongan.map((p) => (
                    <Tr key={p.id} onClick={() => navigate(`/payments/${p.id}`)}>
                      <Td>
                        <div className="flex items-center gap-3">
                          <Avatar name={p.member?.name ?? '?'} size="sm" />
                          <span className="font-medium text-ink-900">{p.member?.name ?? '—'}</span>
                        </div>
                      </Td>
                      <Td>
                        <span className="font-mono text-[13px] text-ink-600">{p.invoice?.number ?? '—'}</span>
                      </Td>
                      <Td>
                        {p.invoice ? (
                          <InvoiceTypeBadge type={p.invoice.type} />
                        ) : (
                          <span className="text-ink-400">—</span>
                        )}
                      </Td>
                      <Td className="font-medium text-emerald-600">{formatCurrency(p.amount)}</Td>
                      <Td>
                        <Badge tone="blue" dot={false}>
                          {paymentMethodLabel(p.paymentMethod)}
                        </Badge>
                      </Td>
                      <Td className="whitespace-nowrap text-ink-600">{formatDateTime(p.paidAt)}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </div>
            <Pagination {...paginasi} satuan="pembayaran" />
          </>
        )}
      </Card>
    </div>
  )
}
