import { useMemo, useState } from 'react'
import { Download, Mail } from 'lucide-react'
import type { RenewalRequest, RingkasanRenewal } from '@/types'
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Pagination,
  TabBar,
  TBody,
  THead,
  Table,
  Td,
  Th,
  Tr,
  useToast,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { usePaginasi } from '@/hooks/usePaginasi'
import { useAuth } from '@/features/auth/AuthContext'
import { chapterService, renewalService } from '@/services'
import { usePeriode } from '@/features/periode/usePeriode'
import { TahapBadge } from '@/features/renewal/components/TahapBadge'
import { formatCurrency, formatDate } from '@/lib/format'
import { downloadXlsx } from '@/lib/xlsx'

type TabRenewal = 'member' | 'periode' | 'chapter'

// Tiga tampilan dalam tab (masukan klien 7 Desember 2026); per member lebih
// dulu karena itu yang diminta klien saat membuka laporan ini.
const TAB_RENEWAL: { value: TabRenewal; label: string }[] = [
  { value: 'member', label: 'Per member' },
  { value: 'periode', label: 'Per periode' },
  { value: 'chapter', label: 'Per chapter' },
]

const LABEL_JAWABAN: Record<string, string> = {
  pending: 'Belum dijawab',
  will_renew: 'Diterima',
  will_not: 'Ditolak',
  unsure: 'Belum pasti',
}

/**
 * Tab Renewal di halaman Laporan: per periode dan per chapter (masukan klien
 * 30 November 2026).
 *
 * Satu halaman, kolomnya mengikuti peran:
 *   - MC melihat jawabannya: diminta, diterima, ditolak, belum pasti.
 *   - ST melihat tagihannya: lunas dan belum bayar.
 *   - Admin dan User melihat keduanya.
 * Server sudah membatasi angkanya ke chapter pengguna.
 */

type Kolom = {
  label: string
  ambil: (r: RingkasanRenewal) => number
  uang?: boolean
}

const KOLOM_MC: Kolom[] = [
  { label: 'Diminta', ambil: (r) => r.requested },
  { label: 'Belum dijawab', ambil: (r) => r.pending },
  { label: 'Diterima', ambil: (r) => r.accepted },
  { label: 'Ditolak', ambil: (r) => r.rejected },
  { label: 'Belum pasti', ambil: (r) => r.unsure },
]

const KOLOM_ST: Kolom[] = [
  { label: 'Ditagih', ambil: (r) => r.invoiced },
  { label: 'Lunas', ambil: (r) => r.paid },
  { label: 'Belum bayar', ambil: (r) => r.unpaid },
  { label: 'Nominal lunas', ambil: (r) => r.paidAmount, uang: true },
  { label: 'Nominal belum', ambil: (r) => r.unpaidAmount, uang: true },
]

export function LaporanRenewal({ chapterId, city }: { chapterId: string; city: string }) {
  const { user } = useAuth()
  const kolom = useMemo(
    () => (user?.role === 'mc' ? KOLOM_MC : user?.role === 'st' ? KOLOM_ST : [...KOLOM_MC, ...KOLOM_ST]),
    [user?.role],
  )
  // Periode yang sama dengan saringan di atas halaman Laporan.
  const { id: period, terpilih } = usePeriode()
  const laporan = useAsync(
    () => renewalService.report({ period: period ?? '', chapterId, city }),
    [period, chapterId, city],
  )

  const unduh = () => {
    if (!laporan.data) return
    const kepala = ['Kelompok', 'Nama', ...kolom.map((k) => k.label)]
    const baris = [
      ...laporan.data.perPeriod.map((r) => ['Periode', r.name, ...kolom.map((k) => k.ambil(r))]),
      ...laporan.data.perChapter.map((r) => ['Chapter', r.name, ...kolom.map((k) => k.ambil(r))]),
    ]
    downloadXlsx('laporan-renewal', 'Laporan Renewal', kepala, baris)
  }

  const namaPeriode = terpilih?.name
  const { toast } = useToast()
  const [tab, setTab] = useState<TabRenewal>('member')
  const [mengirim, setMengirim] = useState(false)
  const bolehKirim = user?.role === 'admin' || user?.role === 'st'

  // Laporan per member ke email ST tiap chapter (masukan klien 7 Desember 2026).
  const kirimKeST = async () => {
    setMengirim(true)
    try {
      const h = await renewalService.emailReport({
        period: period ?? '',
        chapterId,
      })
      if (h.belumDikonfigurasi) toast('Email aplikasi belum aktif di server, jadi laporan belum terkirim.', 'error')
      else {
        if (h.terkirim) toast(`Laporan terkirim ke ${h.terkirim} email ST.`)
        if (h.gagal) toast(`${h.gagal} email ST gagal terkirim.`, 'error')
        if (h.chapterTanpaSt.length) toast(`Chapter tanpa akun ST: ${h.chapterTanpaSt.join(', ')}.`, 'error')
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Laporan gagal dikirim.', 'error')
    } finally {
      setMengirim(false)
    }
  }

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm text-ink-500">
          {user?.role === 'mc'
            ? 'Jawaban konfirmasi renewal per member, per periode, dan per chapter.'
            : user?.role === 'st'
              ? 'Member yang sudah dan belum membayar renewal, per member, per periode, dan per chapter.'
              : 'Konfirmasi dan pembayaran renewal per member, per periode, dan per chapter.'}
        </p>
        {bolehKirim && (
          <Button variant="outline" size="sm" onClick={kirimKeST} loading={mengirim}>
            <Mail className="h-4 w-4" />
            Kirim ke email ST
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={unduh} disabled={!laporan.data}>
          <Download className="h-4 w-4" />
          Unduh Excel
        </Button>
      </div>

      {laporan.loading && !laporan.data ? (
        <LoadingState />
      ) : laporan.error ? (
        <ErrorState message={laporan.error} onRetry={laporan.reload} />
      ) : (
        <Card>
          <TabBar tabs={TAB_RENEWAL} value={tab} onChange={setTab} />
          <p className="px-5 pt-3 text-sm text-ink-500">
            {tab === 'member'
              ? 'Jawaban MC dan status pembayaran tiap member, hanya untuk dilihat.'
              : tab === 'periode'
                ? 'Semua periode, terbaru di atas.'
                : namaPeriode
                  ? `Periode ${namaPeriode}`
                  : 'Semua periode'}
          </p>
          {tab === 'member' ? (
            <PerMember period={period ?? ''} chapterId={chapterId} city={city} />
          ) : tab === 'periode' ? (
            <TabelRingkasan baris={laporan.data?.perPeriod ?? []} kolom={kolom} judul="Periode" />
          ) : (
            <TabelRingkasan baris={laporan.data?.perChapter ?? []} kolom={kolom} judul="Chapter" />
          )}
        </Card>
      )}
    </div>
  )
}

function TabelRingkasan({ baris, kolom, judul }: { baris: RingkasanRenewal[]; kolom: Kolom[]; judul: string }) {
  if (baris.length === 0) {
    return <EmptyState title="Belum ada konfirmasi renewal" description="Angka muncul setelah ST meminta konfirmasi." />
  }
  const total = (k: Kolom) => baris.reduce((a, r) => a + k.ambil(r), 0)
  const tampil = (k: Kolom, n: number) => (k.uang ? formatCurrency(n) : n.toLocaleString('id-ID'))
  return (
    <Table>
      <THead>
        <Tr>
          <Th>{judul}</Th>
          {kolom.map((k) => (
            <Th key={k.label} className="text-right">
              {k.label}
            </Th>
          ))}
        </Tr>
      </THead>
      <TBody>
        {baris.map((r) => (
          <Tr key={r.key}>
            <Td className="whitespace-nowrap font-medium text-ink-900">{r.name}</Td>
            {kolom.map((k) => (
              <Td key={k.label} className="whitespace-nowrap text-right tabular-nums text-ink-700">
                {tampil(k, k.ambil(r))}
              </Td>
            ))}
          </Tr>
        ))}
        {baris.length > 1 && (
          <Tr>
            <Td className="font-semibold text-ink-900">Total</Td>
            {kolom.map((k) => (
              <Td key={k.label} className="whitespace-nowrap text-right font-semibold tabular-nums text-ink-900">
                {tampil(k, total(k))}
              </Td>
            ))}
          </Tr>
        )}
      </TBody>
    </Table>
  )
}

/**
 * Satu baris per member (masukan klien 7 Desember 2026: laporan per orang,
 * bukan hanya ringkasan). Hanya untuk dilihat; tindakannya ada di Konfirmasi
 * Renewal. Server membatasi barisnya ke chapter pengguna.
 */
function PerMember({ period, chapterId, city }: { period: string; chapterId: string; city: string }) {
  const data = useAsync(
    () => Promise.all([renewalService.list({ period }), chapterService.list().catch(() => [])]),
    [period],
  )
  const baris = useMemo(() => {
    if (!data.data) return []
    const [daftar, chapters] = data.data
    const diKota = new Set(chapters.filter((c) => !city || c.cityName === city).map((c) => c.id))
    return daftar
      .filter((r: RenewalRequest) => (!chapterId || r.chapterId === chapterId) && diKota.has(r.chapterId))
      .sort(
        (a, b) =>
          (a.chapterName ?? '').localeCompare(b.chapterName ?? '') ||
          (a.memberName ?? '').localeCompare(b.memberName ?? ''),
      )
  }, [data.data, chapterId, city])
  const { potongan, paginasi } = usePaginasi(baris, 25)

  return data.loading && !data.data ? (
    <LoadingState />
  ) : data.error ? (
    <ErrorState message={data.error} onRetry={data.reload} />
  ) : baris.length === 0 ? (
    <EmptyState
      title="Belum ada konfirmasi renewal"
      description="Daftar per member muncul setelah konfirmasi diminta."
    />
  ) : (
    <>
      <Table>
        <THead>
          <Tr>
            <Th>Member</Th>
            <Th>Chapter</Th>
            <Th>Jatuh tempo</Th>
            <Th>Jawaban MC</Th>
            <Th>Status</Th>
            <Th>Invoice</Th>
          </Tr>
        </THead>
        <TBody>
          {potongan.map((r) => (
            <Tr key={r.id}>
              <Td className="font-medium text-ink-900">{r.memberName ?? r.memberId}</Td>
              <Td className="text-ink-600">{r.chapterName ?? r.chapterId}</Td>
              <Td className="whitespace-nowrap text-ink-600">{r.renewalDate ? formatDate(r.renewalDate) : '—'}</Td>
              <Td className="whitespace-nowrap text-ink-600">{LABEL_JAWABAN[r.answer] ?? r.answer}</Td>
              <Td className="whitespace-nowrap">
                <TahapBadge tahap={r.stage} />
              </Td>
              <Td className="whitespace-nowrap text-ink-600">{r.invoiceNumber ?? '—'}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
      <Pagination {...paginasi} satuan="member" />
    </>
  )
}
