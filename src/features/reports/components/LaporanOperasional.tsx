import { useNavigate } from 'react-router-dom'
import { Card, CardHeader, ErrorState, LoadingState } from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { useCan } from '@/features/auth/usePermission'
import { usePeriode } from '@/features/periode/usePeriode'
import { invoiceService, memberService, proofService } from '@/services'
import { formatCurrency } from '@/lib/format'
import { INVOICE_STATUS_LABEL } from '@/lib/status'
import type { InvoiceStatus } from '@/types'

const STATUS: (InvoiceStatus | 'void')[] = ['draft', 'sent', 'overdue', 'paid', 'cancelled', 'void', 'terminated']

const UMUR = [
  { aging: '1-30', label: '1 sampai 30 hari' },
  { aging: '31-60', label: '31 sampai 60 hari' },
  { aging: '60+', label: 'Lebih dari 60 hari' },
] as const

/**
 * Tab Operasional di halaman Laporan: pekerjaan yang masih terbuka di tiap
 * tahap alur renewal, dalam periode yang dipilih. Setiap angka membuka daftar
 * yang menghasilkannya.
 */
export function LaporanOperasional({ chapterId, city }: { chapterId: string; city: string }) {
  const navigate = useNavigate()
  const bolehPengajuan = useCan('invoice:manage')
  const periode = usePeriode()
  const masa = {
    periodFrom: periode.dari || undefined,
    periodTo: periode.sampai || undefined,
    chapterId: chapterId || undefined,
    city: city || undefined,
  }
  // Tautan membawa saringan yang sama ke halaman daftarnya.
  const q = [periode.id && `periode=${periode.id}`, chapterId && `chapter=${chapterId}`, city && `kota=${encodeURIComponent(city)}`].filter(Boolean).join('&')

  // Pengajuan perpanjangan memakai jatuh tempo member, jadi periode menyaring
  // jatuh temponya.
  const pengajuan = {
    chapterId: masa.chapterId,
    city: masa.city,
    dueFrom: masa.periodFrom,
    dueTo: masa.periodTo,
    limit: 1,
  }

  const data = useAsync(async () => {
    const [ringkas, bukti, belum, sudah, ...umur] = await Promise.all([
      invoiceService.listPaged({ ...masa, limit: 1, summary: true }),
      proofService.list(masa),
      bolehPengajuan ? memberService.listPaged({ ...pengajuan, extension: 'pending' }) : null,
      bolehPengajuan ? memberService.listPaged({ ...pengajuan, extension: 'done' }) : null,
      ...UMUR.map((u) => invoiceService.listPaged({ ...masa, aging: u.aging, limit: 1, summary: true })),
    ])
    return { ringkas, bukti, belum, sudah, umur }
  }, [periode.dari, periode.sampai, chapterId, city, bolehPengajuan])

  if (data.loading && !data.data) return <LoadingState />
  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />
  if (!data.data) return null
  const { ringkas, bukti, belum, sudah, umur } = data.data
  const byStatus = ringkas.summary?.byStatus ?? {}
  const buktiPer = (s: string) => bukti.filter((b) => b.status === s)

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card>
        <CardHeader title="Invoice per status" subtitle="Jumlah dan nominal di periode terpilih." />
        <Daftar
          baris={STATUS.map((s) => ({
            label: s === 'void' ? 'Dihapus' : INVOICE_STATUS_LABEL[s],
            jumlah: byStatus[s]?.count ?? 0,
            nominal: byStatus[s]?.amount ?? 0,
            buka: () => navigate(`/invoices?status=${s}${q && `&${q}`}`),
          }))}
        />
      </Card>

      <Card>
        <CardHeader title="Umur piutang" subtitle="Invoice terkirim yang belum dibayar, dihitung dari jatuh tempo." />
        <Daftar
          baris={UMUR.map((u, i) => ({
            label: u.label,
            jumlah: umur[i].summary?.total.count ?? umur[i].total,
            nominal: umur[i].summary?.total.amount ?? 0,
            buka: () => navigate(`/invoices?status=outstanding${q && `&${q}`}`),
          }))}
        />
      </Card>

      <Card>
        <CardHeader title="Bukti bayar" subtitle="Bukti dari ST dan hasil verifikasi finance." />
        <Daftar
          baris={[
            ['pending', 'Menunggu verifikasi'],
            ['approved', 'Disetujui'],
            ['rejected', 'Ditolak'],
          ].map(([s, label]) => ({
            label,
            jumlah: buktiPer(s).length,
            nominal: buktiPer(s).reduce((a, b) => a + b.amount, 0),
            buka: () => navigate(`/payments/proofs${q && `?${q}`}`),
          }))}
        />
      </Card>

      {belum && sudah && (
        <Card>
          <CardHeader
            title="Pengajuan perpanjangan"
            subtitle="Member aktif yang masa keanggotaannya habis dalam 6 bulan."
          />
          <Daftar
            baris={[
              { label: 'Belum diajukan', jumlah: belum.total },
              { label: 'Sudah diajukan', jumlah: sudah.total },
            ].map((b) => ({ ...b, buka: () => navigate(`/renewal?tab=pengajuan${q && `&${q}`}`) }))}
          />
        </Card>
      )}
    </div>
  )
}

function Daftar({
  baris,
}: {
  baris: { label: string; jumlah: number; nominal?: number; buka: () => void }[]
}) {
  return (
    <ul className="divide-y divide-ink-100">
      {baris.map((b) => (
        <li key={b.label}>
          <button
            type="button"
            onClick={b.buka}
            className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left text-sm transition-colors hover:bg-ink-50"
          >
            <span className="text-ink-700">{b.label}</span>
            <span className="text-right tabular-nums">
              <span className="font-semibold text-ink-900">{b.jumlah.toLocaleString('id-ID')}</span>
              {b.nominal !== undefined && <span className="ml-3 text-ink-500">{formatCurrency(b.nominal)}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
