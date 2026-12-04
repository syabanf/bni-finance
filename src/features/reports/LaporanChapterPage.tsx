import { useMemo } from 'react'
import { CheckCircle2, Hourglass } from 'lucide-react'
import type { RenewalRequest, RenewalStage } from '@/types'
import {
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatCard,
  TBody,
  THead,
  Table,
  Td,
  Th,
  Tr,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useAuth } from '@/features/auth/AuthContext'
import { renewalService } from '@/services'
import { usePeriode } from '@/features/periode/usePeriode'
import { PilihPeriode } from '@/features/periode/PilihPeriode'
import { TahapBadge } from '@/features/renewal/components/TahapBadge'
import { formatCurrency, formatDate } from '@/lib/format'

// Sama dengan GET /reports/renewal: sudah bayar = invoice lunas, belum bayar =
// invoice draft, terkirim, atau terlambat (termasuk yang buktinya menunggu finance).
const SUDAH: RenewalStage[] = ['paid', 'submitted']
const BELUM: RenewalStage[] = ['invoice_draft', 'invoiced', 'proof_pending']

/**
 * Laporan Chapter untuk ST, sesuai brief klien 30 November 2026 butir 3:
 * hanya member yang sudah bayar dan yang belum bayar, untuk dilihat saja
 * (tanpa tombol aksi atau unduhan). Server membatasi ST ke chapternya;
 * chapterId tetap dikirim supaya Data Contoh, yang tidak membatasi per peran,
 * menampilkan hal yang sama.
 */
export function LaporanChapterPage() {
  const { user } = useAuth()
  const chapterId = user?.chapterId ?? ''
  const periode = usePeriode()
  const period = periode.id ?? ''

  const laporan = useAsync(() => renewalService.report({ period, chapterId }), [period, chapterId])
  const permintaan = useAsync(() => renewalService.list({ period }), [period])

  const { sudah, belum } = useMemo(() => {
    const milik = terbaruPerMember((permintaan.data ?? []).filter((r) => !chapterId || r.chapterId === chapterId))
    return {
      sudah: milik.filter((r) => SUDAH.includes(r.stage)),
      belum: milik.filter((r) => BELUM.includes(r.stage)),
    }
  }, [permintaan.data, chapterId])

  const total = (laporan.data?.perChapter ?? []).reduce(
    (a, r) => ({ lunas: a.lunas + r.paidAmount, belum: a.belum + r.unpaidAmount }),
    { lunas: 0, belum: 0 },
  )

  return (
    <div>
      <PageHeader title="Laporan Chapter" description="Member chapter Anda yang sudah dan belum membayar renewal." />
      <Card className="mb-5" data-tour="laporan-chapter-saring">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <span className="text-[13px] font-medium text-ink-600">Periode</span>
          <PilihPeriode value={period} daftar={periode.daftar} onChange={periode.pilih} />
        </div>
      </Card>

      {permintaan.loading && !permintaan.data ? (
        <LoadingState />
      ) : permintaan.error ? (
        <ErrorState message={permintaan.error} onRetry={permintaan.reload} />
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3" data-tour="laporan-chapter-ringkasan">
            <StatCard
              icon={CheckCircle2}
              iconTone="green"
              value={`${sudah.length} member`}
              label="Sudah bayar"
              hint={laporan.data ? formatCurrency(total.lunas) : undefined}
            />
            <StatCard
              icon={Hourglass}
              iconTone="amber"
              value={`${belum.length} member`}
              label="Belum bayar"
              hint={laporan.data ? formatCurrency(total.belum) : undefined}
            />
          </div>
          <div className="space-y-5" data-tour="laporan-chapter-member">
            <DaftarMember judul="Belum bayar" baris={belum} kosong="Semua invoice renewal di periode ini sudah lunas." />
            <DaftarMember judul="Sudah bayar" baris={sudah} kosong="Belum ada invoice renewal yang lunas di periode ini." />
          </div>
        </>
      )}
    </div>
  )
}

function DaftarMember({ judul, baris, kosong }: { judul: string; baris: RenewalRequest[]; kosong: string }) {
  return (
    <Card>
      <CardHeader title={judul} subtitle={`${baris.length} member`} />
      {baris.length === 0 ? (
        <EmptyState title={`Tidak ada yang ${judul.toLowerCase()}`} description={kosong} />
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>Member</Th>
              <Th>Jatuh tempo</Th>
              <Th>Invoice</Th>
              <Th>Status</Th>
            </Tr>
          </THead>
          <TBody>
            {baris.map((r) => (
              <Tr key={r.id}>
                <Td className="font-medium text-ink-900">{r.memberName ?? r.memberId}</Td>
                <Td className="whitespace-nowrap text-ink-600">{r.renewalDate ? formatDate(r.renewalDate) : '—'}</Td>
                <Td className="whitespace-nowrap text-ink-600">{r.invoiceNumber ?? '—'}</Td>
                <Td className="whitespace-nowrap">
                  <TahapBadge tahap={r.stage} />
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  )
}

/** Konfirmasi terbaru tiap member, jatuh tempo terdekat di atas. */
function terbaruPerMember(daftar: RenewalRequest[]) {
  const terbaru = new Map<string, RenewalRequest>()
  for (const r of daftar) {
    const lama = terbaru.get(r.memberId)
    if (!lama || r.requestedAt > lama.requestedAt) terbaru.set(r.memberId, r)
  }
  return [...terbaru.values()].sort((a, b) => (a.renewalDate ?? '9999').localeCompare(b.renewalDate ?? '9999'))
}
