import { useMemo } from 'react'
import { CircleDollarSign, Hourglass, Percent, Wallet } from 'lucide-react'
import type { MemberWithChapter, RenewalRequest } from '@/types'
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
import { memberService, renewalService, reportService } from '@/services'
import { usePeriode } from '@/features/periode/usePeriode'
import { PilihPeriode } from '@/features/periode/PilihPeriode'
import { TahapBadge } from '@/features/renewal/components/TahapBadge'
import { formatCurrencyCompact, formatDate } from '@/lib/format'

/**
 * Laporan Chapter untuk ST (permintaan klien 4 Desember 2026): hanya
 * tampilan, tanpa tombol aksi atau unduhan. Server membatasi ST ke
 * chapternya sendiri; chapterId tetap dikirim supaya Data Contoh, yang tidak
 * membatasi per peran, menampilkan hal yang sama.
 */
export function LaporanChapterPage() {
  const { user } = useAuth()
  const chapterId = user?.chapterId ?? ''
  const periode = usePeriode()
  const ringkas = useAsync(
    () => reportService.summary({ periodFrom: periode.dari, periodTo: periode.sampai, chapterId }),
    [periode.dari, periode.sampai, chapterId],
  )
  const data = useAsync(
    () =>
      Promise.all([
        memberService.list({ kelompok: 'member', chapterId: chapterId || 'all' }),
        renewalService.list({ period: periode.id ?? '' }),
      ]),
    [periode.id, chapterId],
  )

  const baris = useMemo(() => {
    if (!data.data) return []
    const [members, permintaan] = data.data
    return gabung(members, permintaan)
  }, [data.data])

  const hitung = (tahap: string[]) => baris.filter((b) => b.konfirmasi && tahap.includes(b.konfirmasi.stage)).length
  const r = ringkas.data

  return (
    <div>
      <PageHeader title="Laporan Chapter" description="Tagihan dan status renewal member chapter Anda." />
      <Card className="mb-5" data-tour="laporan-chapter-saring">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <span className="text-[13px] font-medium text-ink-600">Periode</span>
          <PilihPeriode value={periode.id ?? ''} daftar={periode.daftar} onChange={periode.pilih} />
          <span className="text-xs text-ink-400">
            {periode.terpilih ? `Masa keanggotaan mulai di ${periode.terpilih.name}.` : 'Semua periode.'}
          </span>
        </div>
      </Card>

      {ringkas.error ? (
        <ErrorState message={ringkas.error} onRetry={ringkas.reload} />
      ) : (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4" data-tour="laporan-chapter-ringkasan">
          <StatCard icon={CircleDollarSign} value={r ? formatCurrencyCompact(r.ditagih) : '…'} label="Total ditagih" />
          <StatCard icon={Wallet} iconTone="green" value={r ? formatCurrencyCompact(r.diterima) : '…'} label="Sudah dibayar" />
          <StatCard icon={Hourglass} iconTone="amber" value={r ? formatCurrencyCompact(r.outstanding) : '…'} label="Belum dibayar" />
          <StatCard icon={Percent} iconTone="blue" value={r ? `${r.rate}%` : '…'} label="Tingkat pembayaran" />
        </div>
      )}

      <Card data-tour="laporan-chapter-member">
        <CardHeader
          title="Status renewal per member"
          subtitle={
            data.data
              ? `${baris.length} member · ${hitung(['paid', 'submitted'])} lunas · ` +
                `${hitung(['invoiced', 'invoice_draft', 'proof_pending'])} belum lunas · ` +
                `${hitung(['pending'])} menunggu jawaban MC`
              : undefined
          }
        />
        {data.loading && !data.data ? (
          <LoadingState />
        ) : data.error ? (
          <ErrorState message={data.error} onRetry={data.reload} />
        ) : baris.length === 0 ? (
          <EmptyState title="Belum ada member" description="Member chapter Anda tampil di sini setelah admin mengimpornya." />
        ) : (
          <Table>
            <THead>
              <Tr>
                <Th>Member</Th>
                <Th>Jatuh tempo</Th>
                <Th>Status renewal</Th>
                <Th>Invoice</Th>
              </Tr>
            </THead>
            <TBody>
              {baris.map(({ member, konfirmasi }) => (
                <Tr key={member.id}>
                  <Td className="font-medium text-ink-900">{member.name}</Td>
                  <Td className="whitespace-nowrap text-ink-600">
                    {member.renewalDate ? formatDate(member.renewalDate) : '—'}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {konfirmasi ? (
                      <TahapBadge tahap={konfirmasi.stage} />
                    ) : (
                      <span className="text-xs text-ink-400">Belum diminta konfirmasi</span>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-ink-600">{konfirmasi?.invoiceNumber ?? '—'}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  )
}

/** Member chapter beserta konfirmasi terbarunya di periode terpilih, jatuh tempo terdekat di atas. */
function gabung(members: MemberWithChapter[], permintaan: RenewalRequest[]) {
  const terbaru = new Map<string, RenewalRequest>()
  for (const p of permintaan) {
    const lama = terbaru.get(p.memberId)
    if (!lama || p.requestedAt > lama.requestedAt) terbaru.set(p.memberId, p)
  }
  return members
    .map((member) => ({ member, konfirmasi: terbaru.get(member.id) ?? null }))
    .sort((a, b) => (a.member.renewalDate ?? '9999').localeCompare(b.member.renewalDate ?? '9999'))
}
