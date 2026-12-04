import { useMemo } from 'react'
import { CheckCircle2, HelpCircle, Hourglass, XCircle, type LucideIcon } from 'lucide-react'
import type { RenewalRequest, RingkasanRenewal } from '@/types'
import {
  Card,
  CardHeader,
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

type Nada = 'green' | 'amber' | 'red' | 'gray'

interface Kelompok {
  judul: string
  icon: LucideIcon
  nada: Nada
  cocok: (r: RenewalRequest) => boolean
  /** Nominal dari GET /reports/renewal, bila kelompok ini punya. */
  nominal?: (r: RingkasanRenewal) => number
  kosong: string
}

// ST (brief klien 30 November butir 3): hanya yang sudah dan belum bayar.
// Definisinya sama dengan GET /reports/renewal: sudah bayar = invoice lunas,
// belum bayar = invoice draft, terkirim, atau terlambat.
const KELOMPOK_ST: Kelompok[] = [
  {
    judul: 'Belum bayar',
    icon: Hourglass,
    nada: 'amber',
    cocok: (r) => ['invoice_draft', 'invoiced', 'proof_pending'].includes(r.stage),
    nominal: (r) => r.unpaidAmount,
    kosong: 'Semua invoice renewal di periode ini sudah lunas.',
  },
  {
    judul: 'Sudah bayar',
    icon: CheckCircle2,
    nada: 'green',
    cocok: (r) => ['paid', 'submitted'].includes(r.stage),
    nominal: (r) => r.paidAmount,
    kosong: 'Belum ada invoice renewal yang lunas di periode ini.',
  },
]

// MC (brief klien 30 November butir 4): approval, yaitu jawaban konfirmasinya.
const KELOMPOK_MC: Kelompok[] = [
  { judul: 'Belum dijawab', icon: Hourglass, nada: 'gray', cocok: (r) => r.answer === 'pending', kosong: 'Semua konfirmasi di periode ini sudah dijawab.' },
  { judul: 'Diterima', icon: CheckCircle2, nada: 'green', cocok: (r) => r.answer === 'will_renew', kosong: 'Belum ada yang diterima.' },
  { judul: 'Ditolak', icon: XCircle, nada: 'red', cocok: (r) => r.answer === 'will_not', kosong: 'Belum ada yang ditolak.' },
  { judul: 'Belum pasti', icon: HelpCircle, nada: 'amber', cocok: (r) => r.answer === 'unsure', kosong: 'Tidak ada yang belum pasti.' },
]

const IKON_NADA = { green: 'green', amber: 'amber', red: 'red', gray: 'blue' } as const

/**
 * Laporan Chapter (permintaan klien 4 Desember 2026): laporan ST dan MC dari
 * brief 30 November, hanya untuk dilihat, tanpa tombol aksi atau unduhan.
 * ST melihat yang sudah dan belum bayar; MC melihat jawaban konfirmasinya.
 *
 * Server membatasi keduanya ke chapter sendiri. chapterId tetap dikirim
 * supaya Data Contoh, yang tidak membatasi per peran, menampilkan hal yang sama.
 */
export function LaporanChapterPage() {
  const { user } = useAuth()
  const olehMc = user?.role === 'mc'
  const daftarKelompok = olehMc ? KELOMPOK_MC : KELOMPOK_ST
  const chapterId = user?.chapterId ?? ''
  const periode = usePeriode()
  const period = periode.id ?? ''

  const laporan = useAsync(() => renewalService.report({ period, chapterId }), [period, chapterId])
  const permintaan = useAsync(() => renewalService.list({ period }), [period])

  const isi = useMemo(() => {
    const milik = terbaruPerMember((permintaan.data ?? []).filter((r) => !chapterId || r.chapterId === chapterId))
    return daftarKelompok.map((k) => ({ ...k, baris: milik.filter(k.cocok) }))
  }, [permintaan.data, chapterId, daftarKelompok])

  const nominal = (k: Kelompok) =>
    k.nominal && laporan.data ? formatCurrency(laporan.data.perChapter.reduce((a, r) => a + k.nominal!(r), 0)) : undefined

  return (
    <div>
      <PageHeader
        title="Laporan Chapter"
        description={
          olehMc ? 'Jawaban konfirmasi renewal untuk member chapter Anda.' : 'Member chapter Anda yang sudah dan belum membayar renewal.'
        }
      />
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
          <div
            className={`mb-5 grid grid-cols-2 gap-3 ${isi.length > 2 ? 'lg:grid-cols-4' : ''}`}
            data-tour="laporan-chapter-ringkasan"
          >
            {isi.map((k) => (
              <StatCard
                key={k.judul}
                icon={k.icon}
                iconTone={IKON_NADA[k.nada]}
                value={`${k.baris.length} member`}
                label={k.judul}
                hint={nominal(k)}
              />
            ))}
          </div>
          <div className="space-y-5" data-tour="laporan-chapter-member">
            {isi.map((k) => (
              <DaftarMember key={k.judul} kelompok={k} baris={k.baris} olehMc={olehMc} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function DaftarMember({ kelompok, baris, olehMc }: { kelompok: Kelompok; baris: RenewalRequest[]; olehMc: boolean }) {
  return (
    <Card>
      <CardHeader title={kelompok.judul} subtitle={`${baris.length} member`} />
      {baris.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-ink-400">{kelompok.kosong}</p>
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>Member</Th>
              <Th>Jatuh tempo</Th>
              {olehMc ? <Th>Dijawab</Th> : <Th>Invoice</Th>}
              {olehMc ? <Th>Catatan</Th> : <Th>Status</Th>}
            </Tr>
          </THead>
          <TBody>
            {baris.map((r) => (
              <Tr key={r.id}>
                <Td className="font-medium text-ink-900">{r.memberName ?? r.memberId}</Td>
                <Td className="whitespace-nowrap text-ink-600">{r.renewalDate ? formatDate(r.renewalDate) : '—'}</Td>
                {olehMc ? (
                  <>
                    <Td className="whitespace-nowrap text-ink-600">{r.answeredAt ? formatDate(r.answeredAt) : '—'}</Td>
                    <Td className="text-ink-600">{r.note ?? '—'}</Td>
                  </>
                ) : (
                  <>
                    <Td className="whitespace-nowrap text-ink-600">{r.invoiceNumber ?? '—'}</Td>
                    <Td className="whitespace-nowrap">
                      <TahapBadge tahap={r.stage} />
                    </Td>
                  </>
                )}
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
