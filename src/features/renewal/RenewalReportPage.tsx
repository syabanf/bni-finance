import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import type { RingkasanRenewal } from '@/types'
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  Select,
  TBody,
  THead,
  Table,
  Td,
  Th,
  Tr,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/features/auth/AuthContext'
import { chapterService, periodService, renewalService } from '@/services'
import { formatCurrency } from '@/lib/format'
import { downloadXlsx } from '@/lib/xlsx'

/**
 * Laporan renewal per periode dan per chapter (masukan klien 30 November 2026).
 *
 * Satu halaman, kolomnya mengikuti peran:
 *   - MC melihat jawabannya: diminta, diterima, ditolak, belum pasti.
 *   - ST melihat tagihannya: lunas dan belum bayar.
 *   - Admin dan User melihat keduanya.
 * Server sudah membatasi angkanya ke chapter pengguna.
 */

type Kolom = { label: string; ambil: (r: RingkasanRenewal) => number; uang?: boolean }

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

export function RenewalReportPage() {
  const { user } = useAuth()
  const kolom = useMemo(
    () => (user?.role === 'mc' ? KOLOM_MC : user?.role === 'st' ? KOLOM_ST : [...KOLOM_MC, ...KOLOM_ST]),
    [user?.role],
  )
  const [period, setPeriod] = useState('')
  const [chapterId, setChapterId] = useState('')
  const periode = useAsync(() => periodService.list().catch(() => []), [])
  const chapters = useAsync(() => chapterService.list().catch(() => []), [])
  const laporan = useAsync(() => renewalService.report({ period, chapterId }), [period, chapterId])

  const unduh = () => {
    if (!laporan.data) return
    const kepala = ['Kelompok', 'Nama', ...kolom.map((k) => k.label)]
    const baris = [
      ...laporan.data.perPeriod.map((r) => ['Periode', r.name, ...kolom.map((k) => k.ambil(r))]),
      ...laporan.data.perChapter.map((r) => ['Chapter', r.name, ...kolom.map((k) => k.ambil(r))]),
    ]
    downloadXlsx('laporan-renewal', 'Laporan Renewal', kepala, baris)
  }

  const namaPeriode = periode.data?.find((p) => p.id === period)?.name

  return (
    <div>
      <PageHeader
        title="Laporan Renewal"
        description={
          user?.role === 'mc'
            ? 'Jawaban konfirmasi renewal per periode dan per chapter.'
            : user?.role === 'st'
              ? 'Member yang sudah dan belum membayar renewal, per periode dan per chapter.'
              : 'Konfirmasi dan pembayaran renewal per periode dan per chapter.'
        }
        action={
          <Button variant="outline" onClick={unduh} disabled={!laporan.data}>
            <Download className="h-4 w-4" />
            Unduh Excel
          </Button>
        }
      />

      <div className="mb-5 flex flex-wrap gap-2">
        {(chapters.data?.length ?? 0) > 1 && (
          <Select value={chapterId} onChange={(e) => setChapterId(e.target.value)} className="w-full sm:w-56" aria-label="Chapter">
            <option value="">Semua chapter</option>
            {(chapters.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.displayName}
              </option>
            ))}
          </Select>
        )}
      </div>

      {laporan.loading && !laporan.data ? (
        <LoadingState />
      ) : laporan.error ? (
        <ErrorState message={laporan.error} onRetry={laporan.reload} />
      ) : (
        <div className="space-y-5">
          <Card>
            <CardHeader title="Per periode" subtitle="Semua periode, terbaru di atas." />
            <TabelRingkasan baris={laporan.data?.perPeriod ?? []} kolom={kolom} judul="Periode" />
          </Card>
          <Card>
            <CardHeader
              title="Per chapter"
              subtitle={namaPeriode ? `Periode ${namaPeriode}` : 'Semua periode'}
              action={
                <Select value={period} onChange={(e) => setPeriod(e.target.value)} className="w-52" aria-label="Periode">
                  <option value="">Semua periode</option>
                  {(periode.data ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              }
            />
            <TabelRingkasan baris={laporan.data?.perChapter ?? []} kolom={kolom} judul="Chapter" />
          </Card>
        </div>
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
