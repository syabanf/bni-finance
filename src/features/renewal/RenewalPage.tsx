import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarCog, CheckCircle2, Eye, FileText, FileUp, HelpCircle, Mail, Send, Trash2, Upload, XCircle } from 'lucide-react'
import type { MemberWithChapter, RenewalAnswer, RenewalRequest, RenewalStage } from '@/types'
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  LoadingState,
  Field,
  Modal,
  PageHeader,
  Select,
  TBody,
  Table,
  Td,
  THead,
  Th,
  Tr,
  useToast,
  Pagination,
  TabBar,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { chapterService, importService, invoiceService, memberService, periodService, renewalService, userService } from '@/services'
import type { HasilEmailMC } from '@/services/types'
import { useAuth } from '@/features/auth/AuthContext'
import { useCan } from '@/features/auth/usePermission'
import { TAHAP, TahapBadge } from './components/TahapBadge'
import { usePeriode } from '@/features/periode/usePeriode'
import { KelolaPeriode } from './components/KelolaPeriode'
import { periodeAwal } from '@/lib/periode'
import { formatDate } from '@/lib/format'
import { bolehDitagih } from '@/lib/status'
import { cn } from '@/lib/cn'
import { usePaginasi } from '@/hooks/usePaginasi'
import { RenewalSubmissionPage } from './RenewalSubmissionPage'
import { useKota } from '@/features/kota/useKota'
import { PilihKota } from '@/features/kota/PilihKota'
import { laporMassal } from '@/lib/laporMassal'
import { useKirimKeST } from './useKirimKeST'

/**
 * Konfirmasi renewal — ST menanyakan, MC menjawab.
 *
 * Satu halaman untuk keduanya, bukan dua: ST dan MC melihat DAFTAR YANG SAMA,
 * hanya tombolnya yang berbeda. Memisahkannya akan membuat ST tidak bisa
 * melihat jawaban yang sedang ia tunggu tanpa berpindah layar.
 *
 * ST TIDAK bisa menjawab, dan itu inti alurnya: ia yang bertanya, jadi
 * membiarkannya menjawab sendiri membuat konfirmasinya tidak berarti apa-apa —
 * ia hanya akan mencatat dugaannya sendiri sebagai jawaban orang lain. Server
 * yang menegakkannya; di sini tombolnya sekadar disembunyikan.
 */

const SEMUA_PERIODE = 'semua'

const LABEL: Record<RenewalAnswer, string> = {
  pending: 'Belum dijawab',
  will_renew: 'Diterima',
  will_not: 'Tolak',
  unsure: 'Belum pasti',
}

const TONE: Record<RenewalAnswer, 'gray' | 'green' | 'red' | 'amber'> = {
  pending: 'gray',
  will_renew: 'green',
  will_not: 'red',
  unsure: 'amber',
}

type TabRenewal = 'konfirmasi' | 'pengajuan'

/**
 * Konfirmasi Renewal dan Pengajuan Perpanjangan dalam satu halaman
 * (masukan klien 30 November 2026). Tab Pengajuan khusus admin; server juga
 * menolaknya dari peran lain.
 */
export function RenewalPage() {
  const [params, setParams] = useSearchParams()
  const bolehPengajuan = useCan('invoice:manage')
  const tab: TabRenewal = bolehPengajuan && params.get('tab') === 'pengajuan' ? 'pengajuan' : 'konfirmasi'
  const pilih = (t: TabRenewal) =>
    setParams(
      (lama) => {
        const p = new URLSearchParams(lama)
        if (t === 'pengajuan') p.set('tab', t)
        else p.delete('tab')
        return p
      },
      { replace: true },
    )
  const navigasi = bolehPengajuan ? (
    <Card className="mb-5" data-tour="renewal-tabs">
      <TabBar
        tabs={[
          { value: 'konfirmasi', label: 'Konfirmasi MC' },
          { value: 'pengajuan', label: 'Pengajuan Perpanjangan' },
        ]}
        value={tab}
        onChange={pilih}
      />
    </Card>
  ) : null
  return tab === 'pengajuan' ? (
    <RenewalSubmissionPage navigasi={navigasi} />
  ) : (
    <KonfirmasiRenewal navigasi={navigasi} />
  )
}

function KonfirmasiRenewal({ navigasi }: { navigasi: ReactNode }) {
  const { toast } = useToast()
  const { user } = useAuth()
  // Email ke MC menautkan ?periode=, supaya halaman membuka periode yang ditanyakan.
  const [params] = useSearchParams()
  // Periode yang sama dengan halaman lain (usePeriode). "Semua periode" di
  // halaman lain berarti SEMUA_PERIODE di sini; belum pernah dipilih berarti
  // periode berjalan.
  const bersama = usePeriode()
  const [period, setPeriodLokal] = useState(
    params.get('periode') ?? (bersama.id === '' ? SEMUA_PERIODE : (bersama.id ?? '')),
  )
  const setPeriod = (id: string) => {
    setPeriodLokal(id)
    bersama.pilih(id === SEMUA_PERIODE ? '' : id)
  }
  // Tautan ke halaman ini boleh membawa ?tahap= untuk membuka satu status.
  const [tahap, setTahap] = useState<RenewalStage | 'all'>((params.get('tahap') as RenewalStage | null) ?? 'all')
  // Daftar periode datang dari master data yang dikelola admin. Tanpa tautan,
  // halaman membuka periode yang memuat hari ini.
  const periode = useAsync(() => periodService.list(), [])
  const [kelolaPeriode, setKelolaPeriode] = useState(false)
  // Admin bisa melihat halaman ini persis seperti ST melihatnya: tanpa
  // centang, tombol aksi, dan pengaturan (masukan klien 7 Desember 2026).
  const [tampilanST, setTampilanST] = useState(false)
  const bolehKelolaPeriode = useCan('settings:manage') && !tampilanST
  useEffect(() => {
    // Bawaan halaman ini saja: tidak ditulis ke pilihan bersama.
    if (!period && periode.data) setPeriodLokal(periodeAwal(periode.data) ?? '')
  }, [period, periode.data])
  const periodeIni = periode.data?.find((p) => p.id === period)
  const [chapterFilter, setChapterFilter] = useState('all')
  // SEMUA_PERIODE membuka antrean lintas periode, misalnya permintaan invoice
  // yang menunggu finance.
  const permintaan = useAsync(
    () =>
      period ? renewalService.list(period === SEMUA_PERIODE ? {} : { period }) : Promise.resolve([]),
    [period],
  )
  const navigate = useNavigate()
  const bolehTagih = useCan('invoice:create') && !tampilanST
  const kirimKeST = useKirimKeST()
  const bolehKirimBukti = useCan('payment:submit')
  // Daftar akun hanya bisa dibaca admin. Untuk ST dan MC panggilannya gagal,
  // dan itu tidak boleh menggagalkan halaman — kolom "Ditugaskan ke" cukup
  // menampilkan idnya. Karena itu galatnya ditelan, bukan diteruskan.
  const akun = useAsync(() => userService.list().catch(() => []), [])
  const [memproses, setMemproses] = useState<string | null>(null)

  const bolehMenjawab = (user?.role === 'mc' || user?.role === 'admin') && !tampilanST
  // MC menyusun daftarnya sendiri dari laporan BNI Connect lalu menjawab; ST
  // hanya memantau (masukan klien 30 November 2026). Server menolak ST.
  const bolehMeminta = (user?.role === 'mc' || user?.role === 'admin') && !tampilanST

  const chapters = useAsync(() => chapterService.list().catch(() => []), [])
  const kota = useKota(chapters.data)
  const namaChapterDari = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of chapters.data ?? []) map.set(c.id, c.displayName)
    return map
  }, [chapters.data])

  const namaMc = useMemo(() => {
    const map = new Map<string, string>()
    for (const u of akun.data ?? []) map.set(u.id, u.name)
    return map
  }, [akun.data])

  // MC disaring ke chapter PEMANGGIL bila ia berlingkup chapter.
  //
  // Tanpa ini, menugaskan MC lintas chapter mungkin terjadi — dan terbukti
  // terjadi saat diuji: MC BNI Garuda ter-tag pada permintaan milik BNI
  // Nusantara dan BNI Bhinneka. Tidak ada yang gagal, tapi orang yang ditugaskan
  // tidak akan pernah melihat permintaannya, karena daftarnya sendiri dibatasi
  // chapter di server.
  const daftarMc = useMemo(() => {
    const mc = (akun.data ?? []).filter((u) => u.role === 'mc')
    if (user?.chapterId) return mc.filter((u) => u.chapterId === user.chapterId)
    return mc
  }, [akun.data, user?.chapterId])

  // Admin bisa meminta lintas chapter sekaligus, dan satu MC hanya masuk akal
  // untuk satu chapter. Dinyatakan di layar alih-alih dilarang: admin mungkin
  // memang sedang menangani satu chapter saja.
  const lintasChapter = !user?.chapterId

  // Daftar yang TAMPIL, sesudah filter chapter. Ringkasan dihitung dari yang
  // sama — ringkasan yang menghitung seluruh data sementara tabelnya tersaring
  // membuat dua angka di layar yang sama saling membantah.
  const tersaring = useMemo(
    () =>
      (permintaan.data ?? []).filter(
        (r) =>
          (chapterFilter === 'all' || r.chapterId === chapterFilter) &&
          kota.cocok(r.chapterId) &&
          (tahap === 'all' || r.stage === tahap),
      ),
    [permintaan.data, chapterFilter, kota, tahap],
  )
  const { potongan, paginasi } = usePaginasi(tersaring)

  const ringkas = useMemo(() => {
    const d = tersaring
    return {
      total: d.length,
      belum: d.filter((r) => r.answer === 'pending').length,
      akan: d.filter((r) => r.answer === 'will_renew').length,
      lunas: d.filter((r) => r.stage === 'paid' || r.stage === 'submitted').length,
    }
  }, [tersaring])

  // Invoice terbit otomatis saat MC menjawab Diterima. Yang masih Diterima
  // tanpa invoice adalah sisa: invoice otomatis mati, dijawab sebelum fitur
  // itu ada, atau invoicenya dibatalkan. Admin menagihnya dari halaman ini.
  const siapDitagih = useMemo(() => tersaring.filter((r) => r.stage === 'will_renew'), [tersaring])

  const [terpilih, setTerpilih] = useState<Set<string>>(new Set())
  const [massalSibuk, setMassalSibuk] = useState(false)

  // Setiap baris bisa dicentang (masukan klien 7 Desember 2026), sama
  // seperti tombol Diterima, Tolak, dan Belum pasti yang ada di setiap baris.
  // Aksi massal mengikuti isi pilihan: Buat invoice untuk yang Diterima tanpa
  // invoice, Kirim invoice untuk draft. Mengganti jawaban yang sudah masuk
  // diminta konfirmasi dulu, karena itu menimpa pekerjaan MC.
  const memilih = bolehMenjawab || bolehTagih
  const bisaDipilih = memilih ? tersaring : []
  const terpilihBaris = bisaDipilih.filter((r) => terpilih.has(r.id))
  const terpilihSiapDitagih = terpilihBaris.filter((r) => r.stage === 'will_renew')
  const terpilihDraft = terpilihBaris.filter((r) => r.stage === 'invoice_draft' && r.invoiceId)

  // Pilihan dibersihkan saat daftarnya berubah. Tanpa ini, id yang sudah tidak
  // tampil tetap ikut terkirim saat tombol massal ditekan.
  useEffect(() => {
    setTerpilih(new Set())
  }, [period, chapterFilter, kota.kota, tahap, permintaan.data])

  const jawabMassal = async (answer: RenewalAnswer) => {
    const daftar = terpilihBaris
    if (daftar.length === 0) return
    const diganti = daftar.filter((r) => r.answer !== 'pending' && r.answer !== answer).length
    if (diganti && !window.confirm(`${diganti} member sudah dijawab. Ganti jawabannya menjadi ${LABEL[answer]}?`)) return
    setMassalSibuk(true)
    let berhasil = 0
    let terkirim = 0
    let draft = 0
    const gagal: string[] = []
    const belumTerkirim: string[] = []
    // Satu per satu, dan SATU KEGAGALAN TIDAK MEMBATALKAN SISANYA. Melempar di
    // tengah loop meninggalkan sebagian terjawab dan sebagian tidak, tanpa ada
    // yang tahu batasnya di mana.
    for (const r of daftar) {
      try {
        const hasil = await renewalService.answer(r.id, answer)
        berhasil += 1
        if (hasil.tagihan?.terkirim) terkirim += 1
        else if (hasil.tagihan?.mode === 'draft' && hasil.tagihan.invoiceId) draft += 1
        else if (hasil.tagihan) belumTerkirim.push(`${r.memberName ?? r.memberId}: ${hasil.tagihan.pesan ?? 'invoice belum terkirim'}`)
      } catch (err) {
        gagal.push(`${r.memberName ?? r.memberId}: ${err instanceof Error ? err.message : 'gagal'}`)
      }
    }
    setMassalSibuk(false)
    setTerpilih(new Set())
    permintaan.reload()
    laporMassal(
      toast,
      berhasil
        ? [
            `${berhasil} konfirmasi diperbarui`,
            terkirim > 0 ? `${terkirim} invoice terkirim lewat Paper.id` : null,
            draft > 0 ? `${draft} invoice dibuat sebagai draft` : null,
          ]
            .filter(Boolean)
            .join(', ') + '.'
        : null,
      [...belumTerkirim, ...gagal],
    )
  }

  // Membatalkan mengikuti hak menulis (admin dan ST), sama seperti meminta.
  // Menerbitkan dan mengirim invoice di tempat (masukan klien 3 Desember
  // 2026): admin tidak pindah ke formulir Buat Invoice lalu kembali.
  const buatInvoice = async (daftar: RenewalRequest[]) => {
    const nama = daftar.length === 1 ? (daftar[0].memberName ?? 'member ini') : `${daftar.length} member`
    if (!window.confirm(`Buat dan kirim invoice renewal untuk ${nama} lewat Paper.id?`)) return
    setMemproses(daftar.length === 1 ? daftar[0].id : 'semua')
    const terkirim: string[] = []
    const gagal: string[] = []
    // Satu kegagalan tidak membatalkan sisanya; alasannya disebut per member.
    for (const r of daftar) {
      try {
        const { tagihan } = await renewalService.createInvoice(r.id)
        if (tagihan?.terkirim) terkirim.push(tagihan.number ?? r.memberName ?? r.id)
        else gagal.push(`${r.memberName ?? r.memberId}: ${tagihan?.pesan ?? 'invoice belum terkirim'}`)
      } catch (err) {
        gagal.push(`${r.memberName ?? r.memberId}: ${err instanceof Error ? err.message : 'gagal'}`)
      }
    }
    laporMassal(toast, terkirim.length ? `Invoice ${terkirim.join(', ')} terkirim lewat Paper.id.` : null, gagal)
    setMemproses(null)
    permintaan.reload()
  }

  const kirimDraftMassal = async (daftar: RenewalRequest[]) => {
    if (!window.confirm(`Kirim ${daftar.length} invoice draft lewat Paper.id?`)) return
    setMemproses('semua')
    const terkirim: string[] = []
    const gagal: string[] = []
    for (const r of daftar) {
      try {
        await invoiceService.send(r.invoiceId!)
        terkirim.push(r.invoiceNumber ?? r.memberName ?? r.id)
      } catch (err) {
        gagal.push(`${r.memberName ?? r.memberId}: ${err instanceof Error ? err.message : 'gagal'}`)
      }
    }
    laporMassal(toast, terkirim.length ? `Invoice ${terkirim.join(', ')} terkirim lewat Paper.id.` : null, gagal)
    setMemproses(null)
    permintaan.reload()
  }

  const kirimDraft = async (r: RenewalRequest) => {
    if (!r.invoiceId || !window.confirm(`Kirim ${r.invoiceNumber ?? 'invoice'} untuk ${r.memberName ?? 'member ini'} lewat Paper.id?`)) return
    setMemproses(r.id)
    try {
      await invoiceService.send(r.invoiceId)
      toast(`${r.invoiceNumber ?? 'Invoice'} terkirim lewat Paper.id.`)
      permintaan.reload()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Invoice gagal dikirim.', 'error')
    } finally {
      setMemproses(null)
    }
  }

  const batalkan = async (r: RenewalRequest) => {
    if (!window.confirm(`Batalkan permintaan konfirmasi ${r.memberName ?? r.memberId}?`)) return
    setMemproses(r.id)
    try {
      await renewalService.cancel(r.id)
      toast(`Permintaan ${r.memberName ?? r.memberId} dibatalkan.`)
      permintaan.reload()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membatalkan permintaan.', 'error')
    } finally {
      setMemproses(null)
    }
  }

  const jawab = async (r: RenewalRequest, answer: RenewalAnswer) => {
    setMemproses(r.id)
    try {
      const { tagihan } = await renewalService.answer(r.id, answer)
      // Jawaban Diterima menerbitkan invoice. Pesan server dipakai apa adanya
      // bila invoicenya gagal dibuat atau dikirim, supaya MC tahu sebabnya.
      if (tagihan?.mode === 'draft' && tagihan.invoiceId) {
        toast(`${r.memberName ?? r.memberId}: Diterima, invoice ${tagihan.number} dibuat sebagai draft.`)
      } else if (tagihan && !tagihan.terkirim) {
        toast(`${r.memberName ?? r.memberId}: Diterima, tetapi ${tagihan.pesan ?? 'invoice belum terkirim'}.`, 'error')
      } else {
        toast(
          `${r.memberName ?? r.memberId}: ${LABEL[answer]}` +
            (tagihan
              ? `, invoice ${tagihan.number} terkirim lewat Paper.id.`
              : answer === 'will_renew'
                ? `. Invoice otomatis mati; ${bolehTagih ? 'tekan Buat invoice untuk menagih' : 'admin yang membuat invoicenya'}.`
                : '.'),
        )
      }
      permintaan.reload()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan jawaban.', 'error')
    } finally {
      setMemproses(null)
    }
  }

  return (
    <div>
      {bolehKelolaPeriode && (
        <KelolaPeriode
          open={kelolaPeriode}
          onClose={() => setKelolaPeriode(false)}
          periode={periode.data ?? []}
          onBerubah={(pilih) => {
            periode.reload()
            if (pilih) setPeriod(pilih)
          }}
        />
      )}
      <PageHeader
        title="Konfirmasi Renewal"
        description="MC memasukkan daftar member dari laporan BNI Connect lalu menjawab per member. ST memantau hasilnya."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {user?.role === 'admin' && (
              <Button
                variant="outline"
                onClick={() => kirimKeST.kirim(period === SEMUA_PERIODE ? '' : period, chapterFilter === 'all' ? '' : chapterFilter)}
                loading={kirimKeST.mengirim}
              >
                <Mail className="h-4 w-4" />
                Kirim ke ST
              </Button>
            )}
            {user?.role === 'admin' && (
              <Button variant={tampilanST ? 'primary' : 'outline'} onClick={() => setTampilanST((v) => !v)}>
                <Eye className="h-4 w-4" />
                {tampilanST ? 'Tampilan admin' : 'Tampilan ST'}
              </Button>
            )}
          {bolehMeminta && periodeIni ? (
            <TombolMinta
              period={period}
              namaPeriode={periodeIni.name}
              rentang={{ dari: periodeIni.startDate, sampai: periodeIni.endDate }}
              sudahDiminta={new Set((permintaan.data ?? []).map((r) => r.memberId))}
              lintasChapter={lintasChapter}
              chapterOptions={(chapters.data ?? []).map((c) => ({ id: c.id, displayName: c.displayName }))}
              namaChapter={(id) => namaChapterDari.get(id) ?? id}
              chapterMc={user?.role === 'mc' ? (user.chapterId ?? null) : undefined}
              daftarMc={daftarMc.map((u) => ({
                id: u.id,
                nama: u.name,
                chapterId: u.chapterId,
                namaChapter: (u.chapterId && namaChapterDari.get(u.chapterId)) || null,
              }))}
              onDone={() => {
                permintaan.reload()
                periode.reload()
              }}
            />
          ) : null}
          </div>
        }
      />
      {navigasi}

      {tampilanST && (
        <p className="mb-4 rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-800">
          Pratinjau tampilan ST: ST hanya melihat jawaban MC dan status renewal, tanpa kotak centang dan tombol aksi.
        </p>
      )}
      <Card data-tour="renewal-list">
        <CardHeader
          title={period === SEMUA_PERIODE ? 'Semua periode' : period ? `Periode ${periodeIni?.name ?? period}` : 'Periode'}
          subtitle={
            permintaan.data
              ? `${ringkas.total} member: ${ringkas.belum} belum dijawab, ${ringkas.akan} akan perpanjang, ${ringkas.lunas} lunas`
              : undefined
          }
          action={
            <div className="flex flex-wrap items-center gap-2">
              {bolehTagih && siapDitagih.length > 0 && (
                <Button size="sm" loading={memproses === 'semua'} onClick={() => buatInvoice(siapDitagih)}>
                  <FileText className="h-4 w-4" />
                  Buat Invoice ({siapDitagih.length})
                </Button>
              )}
              <Select
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                aria-label="Periode"
                className="w-52"
                disabled={!periode.data}
              >
                {/* Periode dari tautan yang sudah dihapus tetap tampil, supaya
                    dropdown tidak menunjuk periode lain dari yang dibuka. */}
                {period && period !== SEMUA_PERIODE && periode.data && !periodeIni && (
                  <option value={period}>{period}</option>
                )}
                {!period && <option value="">Belum ada periode</option>}
                <option value={SEMUA_PERIODE}>Semua periode</option>
                {(periode.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              {bolehKelolaPeriode && (
                <Button size="sm" variant="outline" onClick={() => setKelolaPeriode(true)} data-testid="kelola-periode">
                  <CalendarCog className="h-4 w-4" />
                  Kelola Periode
                </Button>
              )}
              <PilihKota
                value={kota.kota}
                daftar={kota.daftar}
                onChange={(k) => {
                  kota.setKota(k)
                  setChapterFilter('all')
                }}
                className="w-40"
              />
              <Select
                value={chapterFilter}
                onChange={(e) => setChapterFilter(e.target.value)}
                aria-label="Chapter"
                className="w-44"
              >
                <option value="all">Semua Chapter</option>
                {kota.saringChapter(chapters.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.displayName}</option>
                ))}
              </Select>
              <Select
                value={tahap}
                onChange={(e) => setTahap(e.target.value as RenewalStage | 'all')}
                aria-label="Status renewal"
                className="w-52"
              >
                <option value="all">Semua status</option>
                {TAHAP.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </div>
          }
        />
        {/* Bilah aksi massal muncul HANYA saat ada yang dipilih.
            Bilah yang selalu ada dengan tombol mati sepanjang waktu mengajarkan
            orang mengabaikannya, lalu tidak terlihat justru saat menyala. */}
        {memilih && terpilih.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 bg-brand-50/40 px-5 py-3">
            <span className="text-sm font-medium text-ink-700">
              {terpilih.size} dipilih
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {bolehMenjawab && (
              <>
              <Button
                size="sm"
                variant="outline"
                loading={massalSibuk}
                onClick={() => jawabMassal('will_renew')}
              >
                <CheckCircle2 className="h-4 w-4" />
                Diterima
              </Button>
              <Button
                size="sm"
                variant="outline"
                loading={massalSibuk}
                onClick={() => jawabMassal('will_not')}
              >
                <XCircle className="h-4 w-4" />
                Tolak
              </Button>
              <Button
                size="sm"
                variant="outline"
                loading={massalSibuk}
                onClick={() => jawabMassal('unsure')}
              >
                <HelpCircle className="h-4 w-4" />
                Belum pasti
              </Button>
              </>
              )}
              {bolehTagih && terpilihDraft.length > 0 && (
                <Button size="sm" loading={memproses === 'semua'} onClick={() => kirimDraftMassal(terpilihDraft)}>
                  <Send className="h-4 w-4" />
                  Kirim invoice ({terpilihDraft.length})
                </Button>
              )}
              {bolehTagih && terpilihSiapDitagih.length > 0 && (
                <Button size="sm" loading={memproses === 'semua'} onClick={() => buatInvoice(terpilihSiapDitagih)}>
                  <FileText className="h-4 w-4" />
                  Buat invoice ({terpilihSiapDitagih.length})
                </Button>
              )}
              <button
                type="button"
                onClick={() => setTerpilih(new Set())}
                className="text-sm text-ink-500 hover:text-ink-700"
              >
                Batal
              </button>
            </div>
          </div>
        )}

        <CardBody>
          {periode.data && periode.data.length === 0 ? (
            <EmptyState
              title="Belum ada periode"
              description={
                bolehKelolaPeriode
                  ? 'Tambahkan periode lewat tombol "Kelola Periode" sebelum meminta konfirmasi.'
                  : 'Admin belum menambahkan periode konfirmasi renewal.'
              }
            />
          ) : permintaan.loading ? (
            <LoadingState />
          ) : permintaan.error ? (
            <ErrorState message={permintaan.error} onRetry={permintaan.reload} />
          ) : !tersaring.length && permintaan.data?.length ? (
            // Periode ini punya permintaan, hanya saringannya yang tidak cocok.
            // Pesan "belum ada permintaan" di sini menyuruh ST meminta ulang
            // konfirmasi yang sebenarnya sudah ada.
            <EmptyState
              title="Tidak ada yang cocok dengan saringan"
              description={`${permintaan.data.length} permintaan di periode ini tersembunyi oleh saringan kota, chapter, atau status.`}
              action={
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setChapterFilter('all')
                    kota.setKota('')
                    setTahap('all')
                  }}
                >
                  Hapus saringan
                </Button>
              }
            />
          ) : !tersaring.length ? (
            <EmptyState
              title="Belum ada permintaan konfirmasi"
              description={
                bolehMeminta
                  ? 'Tekan "Masukkan Daftar" lalu unggah laporan BNI Connect atau centang member yang jatuh tempo.'
                  : 'MC belum memasukkan daftar renewal untuk periode ini.'
              }
            />
          ) : (
            <Table>
              <THead>
                <Tr>
                  {memilih && (
                    <Th className="w-10">
                      <input
                        type="checkbox"
                        aria-label="Pilih semua"
                        checked={bisaDipilih.length > 0 && terpilih.size === bisaDipilih.length}
                        onChange={(e) =>
                          setTerpilih(e.target.checked ? new Set(bisaDipilih.map((r) => r.id)) : new Set())
                        }
                        disabled={bisaDipilih.length === 0}
                        className="h-4 w-4 cursor-pointer rounded border-ink-300 text-brand-500 focus:ring-brand-400"
                      />
                    </Th>
                  )}
                  <Th>Member</Th>
                  <Th>Jatuh tempo</Th>
                  <Th>Jawaban MC</Th>
                  <Th>Status renewal</Th>
                  {(bolehMenjawab || bolehTagih || bolehMeminta) && <Th className="text-right">Tindakan</Th>}
                </Tr>
              </THead>
              <TBody>
                {potongan.map((r) => (
                  <Tr key={r.id}>
                    {memilih && (
                      <Td>
                        <input
                          type="checkbox"
                          aria-label={`Pilih ${r.memberName ?? r.memberId}`}
                          checked={terpilih.has(r.id)}
                          onChange={() =>
                            setTerpilih((lama) => {
                              const baru = new Set(lama)
                              if (baru.has(r.id)) baru.delete(r.id)
                              else baru.add(r.id)
                              return baru
                            })
                          }
                          className="h-4 w-4 cursor-pointer rounded border-ink-300 text-brand-500 focus:ring-brand-400"
                        />
                      </Td>
                    )}
                    <Td className="whitespace-nowrap">
                      <div className="font-medium text-ink-900">{r.memberName ?? r.memberId}</div>
                      <div className="text-xs text-ink-400">{r.chapterName ?? r.chapterId}</div>
                    </Td>
                    <Td className="whitespace-nowrap text-ink-600">
                      {r.renewalDate ? formatDate(r.renewalDate) : <span className="text-ink-400">—</span>}
                    </Td>
                    <Td className="whitespace-nowrap">
                      <Badge tone={TONE[r.answer]}>{LABEL[r.answer]}</Badge>
                      {r.note && <div className="mt-1 text-xs text-ink-500">{r.note}</div>}
                      <div className="mt-1 text-xs text-ink-400">
                        {r.assignedMc
                          ? // Nama dari server. Id akun tidak pernah ditampilkan:
                            // deretan huruf dan angka tidak memberi tahu siapa pun
                            // siapa yang harus menjawab.
                            (r.assignedMcName ?? namaMc.get(r.assignedMc) ?? 'MC tidak dikenal')
                          : // Tidak ditugaskan ke siapa pun BUKAN berarti tidak ada
                            // yang menanganinya: seluruh MC chapter itu melihatnya.
                            'Semua MC'}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <TahapBadge tahap={r.stage} />
                      {r.invoiceId && r.invoiceNumber && (
                        <Link
                          to={`/invoices/${r.invoiceId}`}
                          className="mt-1 block text-xs font-medium text-brand-600 hover:underline"
                        >
                          {r.invoiceNumber}
                        </Link>
                      )}
                    </Td>
                    {(bolehMenjawab || bolehTagih || bolehMeminta) && (
                      <Td className="text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1">
                          {bolehMenjawab && (
                            <>
                              <TombolJawab
                                icon={CheckCircle2}
                                label="Diterima"
                                tone="hover:text-emerald-600"
                                disabled={memproses === r.id}
                                onClick={() => jawab(r, 'will_renew')}
                              />
                              <TombolJawab
                                icon={XCircle}
                                label="Tolak"
                                tone="hover:text-red-600"
                                disabled={memproses === r.id}
                                onClick={() => jawab(r, 'will_not')}
                              />
                              <TombolJawab
                                icon={HelpCircle}
                                label="Belum pasti"
                                tone="hover:text-amber-600"
                                disabled={memproses === r.id}
                                onClick={() => jawab(r, 'unsure')}
                              />
                            </>
                          )}
                          {/* Tagihan langsung dari baris (masukan klien 2 dan 3
                              Desember 2026): Diterima tanpa invoice langsung
                              dibuatkan dan dikirim, draft dikirim ulang. */}
                          {bolehTagih && r.stage === 'will_renew' && (
                            <TombolJawab
                              icon={FileText}
                              label="Buat invoice"
                              tone="hover:text-brand-600"
                              disabled={memproses === r.id || memproses === 'semua'}
                              onClick={() => buatInvoice([r])}
                            />
                          )}
                          {bolehTagih && r.stage === 'invoice_draft' && r.invoiceId && (
                            <TombolJawab
                              icon={Send}
                              label="Kirim invoice"
                              tone="hover:text-brand-600"
                              disabled={memproses === r.id}
                              onClick={() => kirimDraft(r)}
                            />
                          )}
                          {bolehKirimBukti && r.stage === 'invoiced' && r.invoiceId && (
                            <TombolJawab
                              icon={Upload}
                              label="Kirim bukti bayar"
                              tone="hover:text-brand-600"
                              onClick={() => navigate(`/invoices/${r.invoiceId}`)}
                            />
                          )}
                          {bolehMeminta && r.answer === 'pending' && (
                            <TombolJawab
                              icon={Trash2}
                              label="Batalkan"
                              tone="hover:text-red-600"
                              disabled={memproses === r.id}
                              onClick={() => batalkan(r)}
                            />
                          )}
                        </div>
                      </Td>
                    )}
                  </Tr>
                ))}
              </TBody>
            </Table>
          )}
        </CardBody>
        <Pagination {...paginasi} satuan="permintaan" />
      </Card>
    </div>
  )
}

function TombolJawab({
  icon: Icon,
  label,
  tone,
  disabled,
  onClick,
}: {
  icon: typeof CheckCircle2
  label: string
  tone: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-ink-200 px-1.5 py-1 text-xs text-ink-600 transition-colors disabled:opacity-40 ${tone}`}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  )
}

type Kelompok = 'jatuhTempo' | 'terlewat' | 'tanpaTanggal'

const LABEL_KELOMPOK: Record<Kelompok, string> = {
  jatuhTempo: 'Jatuh tempo di periode ini',
  terlewat: 'Sudah lewat jatuh tempo',
  tanpaTanggal: 'Tanpa tanggal jatuh tempo',
}

/**
 * Status pemberitahuan ke MC, untuk disebut di toast. Permintaan tetap tersimpan
 * saat email gagal, jadi ST harus tahu MC mana yang perlu dihubungi sendiri.
 */
function pesanEmail(email: HasilEmailMC | undefined, namaChapter: (id: string) => string): string | null {
  if (!email) return null
  const tanpaMc = email.chapterTanpaMc.map(namaChapter).join(', ')
  return (
    [
      email.belumDikonfigurasi ? 'email ke MC belum aktif di server' : null,
      email.terkirim > 0 ? `email terkirim ke ${email.terkirim} MC` : null,
      email.gagal > 0 ? `email gagal ke ${email.gagal} MC` : null,
      tanpaMc ? `${tanpaMc} belum punya akun MC` : null,
    ]
      .filter(Boolean)
      .join(', ') || null
  )
}

function TombolMinta({
  period,
  namaPeriode,
  rentang,
  sudahDiminta,
  daftarMc,
  lintasChapter,
  chapterOptions,
  namaChapter,
  chapterMc,
  onDone,
}: {
  /**
   * Terisi saat MC sendiri yang menyusun daftar: chapternya terkunci dan tidak
   * ada MC lain untuk ditugaskan. undefined berarti admin.
   */
  chapterMc?: string | null
  period: string
  namaPeriode: string
  rentang: { dari: string; sampai: string }
  sudahDiminta: Set<string>
  daftarMc: { id: string; nama: string; chapterId: string | null; namaChapter: string | null }[]
  lintasChapter: boolean
  chapterOptions: { id: string; displayName: string }[]
  namaChapter: (id: string) => string
  onDone: () => void
}) {
  const { toast } = useToast()
  const [buka, setBuka] = useState(false)
  const [assignedMc, setAssignedMc] = useState('')
  const olehMc = chapterMc !== undefined
  const [chapterId, setChapterId] = useState(chapterMc || 'all')
  const [berkas, setBerkas] = useState<File | null>(null)
  const [mengirim, setMengirim] = useState(false)
  const [anggota, setAnggota] = useState<MemberWithChapter[] | null>(null)
  const [terpilih, setTerpilih] = useState<Set<string>>(new Set())

  // Daftar member dimuat setiap kali modal dibuka, supaya jatuh tempo yang
  // baru saja diimpor atau dilunasi langsung terbaca.
  useEffect(() => {
    if (!buka) return
    setAnggota(null)
    memberService.list().then(setAnggota).catch(() => setAnggota([]))
  }, [buka])

  /**
   * Daftar jatuh tempo disusun sistem; ST yang menyetujui.
   *
   * Calon: member yang boleh ditagih renewal (active, inactive, new_member) di
   * chapter terpilih. Yang jatuh temponya masuk periode ini dicentang otomatis.
   * Yang sudah lewat jatuh tempo dan yang belum punya tanggal ikut ditampilkan
   * tanpa centang, karena keduanya butuh keputusan orang: bisa jadi sudah
   * keluar, bisa jadi tanggalnya belum diimpor. Member yang jatuh temponya
   * sesudah periode ini tidak ditampilkan; belum waktunya ditanyakan.
   */
  const kandidat = useMemo(() => {
    const out: Record<Kelompok, MemberWithChapter[]> = { jatuhTempo: [], terlewat: [], tanpaTanggal: [] }
    for (const m of anggota ?? []) {
      if (!bolehDitagih(m.status, 'renewal')) continue
      if (chapterId !== 'all' && m.chapterId !== chapterId) continue
      const tgl = m.renewalDate?.slice(0, 10)
      if (!tgl) out.tanpaTanggal.push(m)
      else if (tgl >= rentang.dari && tgl <= rentang.sampai) out.jatuhTempo.push(m)
      else if (tgl < rentang.dari) out.terlewat.push(m)
    }
    for (const k of Object.keys(out) as Kelompok[]) {
      out[k].sort((a, b) => (a.renewalDate ?? '').localeCompare(b.renewalDate ?? '') || a.name.localeCompare(b.name))
    }
    return out
  }, [anggota, chapterId, rentang.dari, rentang.sampai])

  useEffect(() => {
    setTerpilih(new Set(kandidat.jatuhTempo.filter((m) => !sudahDiminta.has(m.id)).map((m) => m.id)))
    // Bergantung pada kandidat saja: sudahDiminta dibangun ulang tiap render
    // induk, dan memasukkannya akan menimpa centang ST di setiap render.
  }, [kandidat])

  const alihkan = (id: string) =>
    setTerpilih((lama) => {
      const baru = new Set(lama)
      if (baru.has(id)) baru.delete(id)
      else baru.add(id)
      return baru
    })

  /**
   * Member yang ditanyakan datang dari salah satu dua sumber.
   *
   * Tanpa berkas: seluruh member aktif di chapter terpilih. Dengan berkas:
   * nama-nama di laporan Membership Dues BNI Connect (format yang sama dengan
   * yang diterima halaman Impor), dicocokkan ke member chapter itu lewat
   * pratinjau impor. Pratinjau tidak menulis apa pun; ia hanya meminjam
   * pencocokan namanya, supaya ST yang sudah memegang laporan jatuh tempo dari
   * BNI Connect tidak perlu memilih nama satu per satu.
   */
  const idDariBerkas = async (f: File): Promise<{ ids: string[]; takDikenal: string[] }> => {
    const hasil = await importService.preview('members', f, { chapter: chapterId })
    const ids: string[] = []
    const takDikenal: string[] = []
    for (const b of hasil.baris) {
      // "baru" berarti namanya tidak ada di chapter ini; id-nya hanya usulan
      // dan belum ada barisnya, jadi tidak bisa ditanyai.
      if (b.tindakan === 'diperbarui' || b.tindakan === 'sama') ids.push(b.id)
      else takDikenal.push(b.nama)
    }
    return { ids, takDikenal }
  }

  const minta = async () => {
    if (berkas && chapterId === 'all') {
      toast('Pilih chapternya dulu: laporan Business Network International Connect tidak memuat kolom chapter.', 'error')
      return
    }
    setMengirim(true)
    try {
      let ids: string[]
      let takDikenal: string[] = []
      if (berkas) {
        ;({ ids, takDikenal } = await idDariBerkas(berkas))
      } else {
        // Hanya yang dicentang ST dari daftar jatuh tempo.
        ids = [...terpilih]
      }
      if (ids.length === 0) {
        toast(
          berkas
            ? 'Tidak ada nama di laporan yang cocok dengan member chapter itu.'
            : 'Belum ada member yang dicentang.',
          'error',
        )
        return
      }
      const hasil = await renewalService.request(ids, period, assignedMc || null)
      // Membedakan "dibuat" dari "dilewati" secara eksplisit: menekan dua kali
      // harus terbaca "0 baru, 12 sudah ada", bukan "12 dibuat" yang membuat
      // orang mengira permintaan pertamanya hilang.
      //
      // Tamu disebut TERPISAH, dengan alasannya. Menyatukannya ke "sudah ada"
      // membuat orang mengira pekerjaannya beres, padahal ada nama yang tidak
      // menerima apa pun — dan mungkin memang statusnya yang belum diperbarui
      // setelah ia mendaftar.
      const bagian = [
        hasil.dibuat > 0 ? `${hasil.dibuat} permintaan dibuat` : null,
        hasil.dilewati > 0 ? `${hasil.dilewati} sudah ada` : null,
        hasil.visitor > 0
          ? `${hasil.visitor} dilewati karena masih berstatus visitor`
          : null,
        takDikenal.length > 0 ? `${takDikenal.length} nama di laporan tidak dikenal` : null,
        pesanEmail(hasil.email, namaChapter),
      ].filter(Boolean)
      toast(
        bagian.length > 0
          ? `${bagian.join(', ')}.`
          : 'Tidak ada permintaan yang dibuat.',
        hasil.dibuat === 0 && hasil.visitor > 0 ? 'error' : undefined,
      )
      setBuka(false)
      onDone()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal meminta konfirmasi.', 'error')
    } finally {
      setMengirim(false)
    }
  }

  return (
    <>
      <Button onClick={() => setBuka(true)} data-tour="renewal-masukkan">
        <Send className="h-4 w-4" />
        {olehMc ? 'Masukkan Daftar' : 'Minta Konfirmasi'}
      </Button>

      <Modal
        open={buka}
        onClose={() => setBuka(false)}
        title={olehMc ? `Daftar renewal periode ${namaPeriode}` : `Minta konfirmasi periode ${namaPeriode}`}
      >
        <div className="space-y-4">
          {!olehMc && (
            <Field
              label="Chapter"
              hint="Menentukan member siapa saja yang ditanyakan. Dengan Semua chapter, tiap MC menerima email untuk chapternya sendiri."
            >
              <Select value={chapterId} onChange={(e) => setChapterId(e.target.value)} aria-label="Filter chapter">
                <option value="all">Semua chapter</option>
                {chapterOptions.map((c) => (
                  <option key={c.id} value={c.id}>{c.displayName}</option>
                ))}
              </Select>
            </Field>
          )}

          <Field
            label="Dari laporan Business Network International Connect (opsional)"
            hint={
              olehMc
                ? 'Laporan Membership Dues (.xls) chapter Anda. Bila diisi, nama di laporan yang masuk daftar, menggantikan centang di bawah.'
                : 'Laporan Membership Dues (.xls) atau template jatuh tempo dari halaman Impor. Bila diisi, nama di laporan yang ditanyakan, menggantikan daftar di bawah.'
            }
          >
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-ink-300 px-4 py-3 text-sm transition-colors hover:bg-ink-50">
              <FileUp className="h-4 w-4 shrink-0 text-brand-500" />
              <span className="min-w-0 flex-1 truncate text-ink-700">
                {berkas ? berkas.name : 'Pilih berkas…'}
              </span>
              {berkas && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault()
                    setBerkas(null)
                  }}
                  className="text-xs text-ink-500 hover:text-ink-700"
                >
                  Hapus
                </button>
              )}
              <input
                type="file"
                accept=".xls,.xlsx,.csv"
                className="hidden"
                onChange={(e) => setBerkas(e.target.files?.[0] ?? null)}
              />
            </label>
          </Field>

          {!berkas && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-ink-800">Member yang ditanyakan</span>
                <span className="text-xs text-ink-500">{terpilih.size} dicentang</span>
              </div>
              {anggota === null ? (
                <p className="rounded-xl border border-ink-200 p-4 text-sm text-ink-500">Menyusun daftar jatuh tempo…</p>
              ) : kandidat.jatuhTempo.length + kandidat.terlewat.length + kandidat.tanpaTanggal.length === 0 ? (
                <p className="rounded-xl border border-ink-200 p-4 text-sm text-ink-500">
                  Tidak ada member yang jatuh tempo di {namaPeriode} untuk chapter ini.
                </p>
              ) : (
                <div className="max-h-72 space-y-3 overflow-y-auto rounded-xl border border-ink-200 p-3">
                  {(Object.keys(LABEL_KELOMPOK) as Kelompok[])
                    .filter((k) => kandidat[k].length > 0)
                    .map((k) => (
                      <div key={k}>
                        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-400">
                          {LABEL_KELOMPOK[k]} ({kandidat[k].length})
                        </div>
                        {kandidat[k].map((m) => {
                          const sudah = sudahDiminta.has(m.id)
                          return (
                            <label
                              key={m.id}
                              className={cn(
                                'flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm',
                                sudah ? 'text-ink-400' : 'cursor-pointer hover:bg-ink-50',
                              )}
                            >
                              <input
                                type="checkbox"
                                disabled={sudah}
                                checked={!sudah && terpilih.has(m.id)}
                                onChange={() => alihkan(m.id)}
                                className="h-4 w-4 accent-bni-red"
                              />
                              <span className="min-w-0 flex-1 truncate">
                                {m.name}
                                <span className="text-ink-400"> · {m.chapter?.displayName ?? m.chapterId}</span>
                              </span>
                              <span className="shrink-0 text-xs text-ink-500">
                                {sudah ? 'sudah diminta' : m.renewalDate ? formatDate(m.renewalDate) : '—'}
                              </span>
                            </label>
                          )
                        })}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}

          {!olehMc && (
          <Field
            label="Tugaskan ke MC"
            hint="Boleh dikosongkan — permintaan tetap terlihat oleh seluruh MC di chapter itu."
          >
            <Select value={assignedMc} onChange={(e) => setAssignedMc(e.target.value)}>
              {/* Pilihan pertama bukan placeholder kosong melainkan pilihan yang
                  SAH dan dinamai, supaya orang tahu mengosongkannya bukan
                  kelalaian melainkan keputusan. */}
              <option value="">Semua MC di chapter</option>
              {daftarMc.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nama}
                  {m.namaChapter ? ` — ${m.namaChapter}` : ''}
                </option>
              ))}
            </Select>
          </Field>
          )}

          {lintasChapter && assignedMc && (
            <p className="rounded-lg bg-amber-50 p-3 text-xs leading-relaxed text-amber-800">
              Permintaan ini mencakup member dari BEBERAPA chapter, sedangkan satu MC hanya
              menangani chapternya sendiri. MC yang dipilih tidak akan melihat permintaan milik
              chapter lain — kosongkan pilihannya bila ingin setiap MC melihat chapternya
              masing-masing.
            </p>
          )}

          {!olehMc && daftarMc.length === 0 && (
            <p className="rounded-lg bg-ink-50 p-3 text-xs leading-relaxed text-ink-600">
              Belum ada akun MC yang bisa ditugaskan. Permintaan tetap bisa dibuat — ia akan
              terlihat oleh MC mana pun yang ditambahkan kemudian.
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => setBuka(false)}>
              Batal
            </Button>
            <Button onClick={minta} loading={mengirim}>
              <Send className="h-4 w-4" />
              {olehMc ? 'Simpan daftar' : 'Kirim permintaan'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
