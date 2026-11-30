import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CalendarCheck2, Undo2 } from 'lucide-react'
import type { MemberWithChapter } from '@/types'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  TabBar,
  TBody,
  THead,
  Table,
  TableSkeleton,
  Td,
  Th,
  Tr,
  useToast,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { usePaginasi } from '@/hooks/usePaginasi'
import { chapterService, memberService } from '@/services'
import { Saringan } from '@/features/payments/components/Saringan'
import { usePeriode } from '@/features/periode/usePeriode'
import { useKota } from '@/features/kota/useKota'
import { formatDate } from '@/lib/format'
import { dalamRentang, todayISO } from '@/lib/date'

type Tab = 'pending' | 'done'

/** Sisa hari sampai jatuh tempo; negatif bila sudah lewat. */
function sisaHari(iso: string): number {
  return Math.round((new Date(iso).getTime() - new Date(todayISO()).getTime()) / 86_400_000)
}

function BadgeSisa({ tanggal }: { tanggal: string }) {
  const hari = sisaHari(tanggal)
  if (hari < 0) return <Badge tone="red">Lewat {-hari} hari</Badge>
  if (hari <= 30) return <Badge tone="amber">{hari} hari lagi</Badge>
  return <Badge tone="gray">{Math.round(hari / 30)} bulan lagi</Badge>
}

/**
 * Pengajuan perpanjangan member (masukan klien 30 November 2026). Daftarnya
 * member aktif yang masa keanggotaannya habis paling lambat 6 bulan lagi,
 * dari jatuh tempo hasil impor Membership Dues. Admin menandai yang sudah
 * diajukan; tanda itu gugur sendiri saat renewal lunas memajukan jatuh tempo.
 */
export function RenewalSubmissionPage({ navigasi }: { navigasi?: ReactNode }) {
  const { toast } = useToast()
  const [tab, setTab] = useState<Tab>('pending')
  const [tanggal, setTanggal] = useState(todayISO())
  const [terpilih, setTerpilih] = useState<Set<string>>(new Set())
  const [sibuk, setSibuk] = useState(false)

  const [params] = useSearchParams()
  const [cari, setCari] = useState('')
  const [chapterId, setChapterId] = useState(params.get('chapter') ?? 'all')
  const [dari, setDari] = useState('')
  const [sampai, setSampai] = useState('')
  const chapters = useAsync(() => chapterService.list().catch(() => []), [])
  const kota = useKota(chapters.data)
  const periode = usePeriode()
  const masa = { dueFrom: periode.dari || undefined, dueTo: periode.sampai || undefined }
  const belum = useAsync(() => memberService.list({ extension: 'pending', ...masa }), [periode.dari, periode.sampai])
  const sudah = useAsync(() => memberService.list({ extension: 'done', ...masa }), [periode.dari, periode.sampai])
  const aktif = tab === 'pending' ? belum : sudah

  const cocok = useMemo(() => {
    const q = cari.trim().toLowerCase()
    // Tab Belum diajukan menyaring jatuh tempo, tab Sudah diajukan menyaring
    // tanggal pengajuannya.
    return (m: MemberWithChapter) =>
      (chapterId === 'all' || m.chapterId === chapterId) &&
      kota.cocok(m.chapterId) &&
      dalamRentang(tab === 'pending' ? m.renewalDate : m.extensionSubmittedAt, dari, sampai) &&
      (!q || m.name.toLowerCase().includes(q))
  }, [cari, chapterId, kota, dari, sampai, tab])
  const daftar = useMemo(
    () =>
      (aktif.data ?? []).filter(cocok).sort((a, b) =>
        tab === 'pending'
          ? (a.renewalDate ?? '').localeCompare(b.renewalDate ?? '')
          : (b.extensionSubmittedAt ?? '').localeCompare(a.extensionSubmittedAt ?? ''),
      ),
    [aktif.data, tab, cocok],
  )
  const { potongan, paginasi } = usePaginasi(daftar)

  useEffect(() => setTerpilih(new Set()), [tab, belum.data, cari, chapterId, kota.kota, dari, sampai])

  const muatUlang = () => {
    belum.reload()
    sudah.reload()
  }

  const tandai = async () => {
    setSibuk(true)
    try {
      const hasil = await memberService.markExtensionSubmitted([...terpilih], tanggal)
      toast(
        hasil.dilewati > 0
          ? `${hasil.ditandai} ditandai, ${hasil.dilewati} dilewati karena sudah diajukan atau belum punya jatuh tempo.`
          : `${hasil.ditandai} member ditandai sudah diajukan perpanjangannya.`,
      )
      muatUlang()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menandai pengajuan.', 'error')
    } finally {
      setSibuk(false)
    }
  }

  const batalkan = async (m: MemberWithChapter) => {
    if (!window.confirm(`Batalkan tanda pengajuan ${m.name}?`)) return
    try {
      await memberService.unmarkExtensionSubmitted(m.id)
      toast(`Tanda pengajuan ${m.name} dibatalkan.`)
      muatUlang()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membatalkan tanda.', 'error')
    }
  }

  const alihkan = (id: string) =>
    setTerpilih((lama) => {
      const baru = new Set(lama)
      if (baru.has(id)) baru.delete(id)
      else baru.add(id)
      return baru
    })

  const hapusSaringan = () => {
    setCari('')
    setChapterId('all')
    kota.setKota('')
    setDari('')
    setSampai('')
  }

  return (
    <div>
      <PageHeader
        title="Pengajuan Perpanjangan"
        description="Member aktif yang masa keanggotaannya habis dalam 6 bulan, dari jatuh tempo hasil impor. Tandai setelah perpanjangannya diajukan."
      />
      {navigasi}
      <Card>
        <TabBar
          tabs={[
            { value: 'pending', label: 'Belum diajukan', count: belum.data?.filter(cocok).length },
            { value: 'done', label: 'Sudah diajukan', count: sudah.data?.filter(cocok).length },
          ]}
          value={tab}
          onChange={setTab}
        />
        <Saringan
          cari={cari}
          onCari={setCari}
          placeholder="Cari nama member"
          chapterId={chapterId}
          onChapter={setChapterId}
          chapters={chapters.data ?? []}
          kota={kota}
          tanggal={{
            label: tab === 'pending' ? 'Jatuh tempo' : 'Tanggal diajukan',
            dari,
            sampai,
            onDari: setDari,
            onSampai: setSampai,
          }}
        />
        {tab === 'pending' && terpilih.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 bg-brand-50/40 px-5 py-3">
            <span className="text-sm font-medium text-ink-700">{terpilih.size} dipilih</span>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-sm text-ink-600">
                Diajukan tanggal
                <Input
                  type="date"
                  value={tanggal}
                  max={todayISO()}
                  onChange={(e) => setTanggal(e.target.value)}
                  className="w-40"
                />
              </label>
              <Button size="sm" loading={sibuk} onClick={tandai}>
                <CalendarCheck2 className="h-4 w-4" />
                Tandai sudah diajukan
              </Button>
            </div>
          </div>
        )}
        {aktif.loading ? (
          <TableSkeleton />
        ) : aktif.error ? (
          <ErrorState message={aktif.error} onRetry={aktif.reload} />
        ) : daftar.length === 0 && !!aktif.data?.length ? (
          <EmptyState
            title="Tidak ada yang cocok dengan saringan"
            description="Daftar lengkapnya tersembunyi oleh saringan."
            action={
              <Button size="sm" variant="outline" onClick={hapusSaringan}>
                Hapus saringan
              </Button>
            }
          />
        ) : daftar.length === 0 ? (
          <EmptyState
            title={tab === 'pending' ? 'Tidak ada member yang perlu diajukan' : 'Belum ada perpanjangan yang diajukan'}
            description="Daftar ini memakai jatuh tempo dari impor Membership Dues. Member muncul di sini 6 bulan sebelum masa keanggotaannya habis."
          />
        ) : (
          <Table>
            <THead>
              <Tr>
                {tab === 'pending' && (
                  <Th className="w-10">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua"
                      checked={terpilih.size === daftar.length}
                      onChange={(e) => setTerpilih(e.target.checked ? new Set(daftar.map((m) => m.id)) : new Set())}
                      className="h-4 w-4 cursor-pointer rounded border-ink-300 text-brand-500 focus:ring-brand-400"
                    />
                  </Th>
                )}
                <Th>Member</Th>
                <Th>Jatuh tempo</Th>
                {tab === 'done' && <Th>Diajukan</Th>}
                {tab === 'done' && <Th className="text-right">Tindakan</Th>}
              </Tr>
            </THead>
            <TBody>
              {potongan.map((m) => (
                <Tr key={m.id}>
                  {tab === 'pending' && (
                    <Td>
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${m.name}`}
                        checked={terpilih.has(m.id)}
                        onChange={() => alihkan(m.id)}
                        className="h-4 w-4 cursor-pointer rounded border-ink-300 text-brand-500 focus:ring-brand-400"
                      />
                    </Td>
                  )}
                  <Td className="whitespace-nowrap">
                    <Link to={`/members/${m.id}`} className="font-medium text-brand-600 hover:underline">
                      {m.name}
                    </Link>
                    <div className="text-xs text-ink-400">{m.chapter?.displayName ?? m.chapterId}</div>
                  </Td>
                  <Td className="whitespace-nowrap text-ink-600">
                    {m.renewalDate ? formatDate(m.renewalDate) : '—'}
                    {m.renewalDate && tab === 'pending' && (
                      <div className="mt-1">
                        <BadgeSisa tanggal={m.renewalDate} />
                      </div>
                    )}
                  </Td>
                  {tab === 'done' && (
                    <Td className="whitespace-nowrap text-ink-600">
                      {m.extensionSubmittedAt ? formatDate(m.extensionSubmittedAt) : '—'}
                      {m.extensionSubmittedBy && <div className="text-xs text-ink-400">{m.extensionSubmittedBy}</div>}
                    </Td>
                  )}
                  {tab === 'done' && (
                    <Td className="text-right">
                      <Button size="sm" variant="outline" onClick={() => batalkan(m)}>
                        <Undo2 className="h-4 w-4" />
                        Batalkan tanda
                      </Button>
                    </Td>
                  )}
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
        <Pagination {...paginasi} satuan="member" />
      </Card>
    </div>
  )
}
