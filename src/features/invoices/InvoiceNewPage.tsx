import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, Search, Send, UserRound } from 'lucide-react'
import type { FeeSettings, Invoice, InvoiceType, MemberWithChapter } from '@/types'
import { bolehDitagih, LABEL_KONFIRMASI, type StatusRenewal } from '@/lib/status'
import { muatStatusRenewal } from '@/features/renewal/statusRenewal'
import {
  Avatar,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  MoneyInput,
  LoadingState,
  PageHeader,
  Select,
  Textarea,
  useToast,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { invoiceService, memberService, settingsService } from '@/services'
import { getAppSetting } from '@/services/appSettings'
import { addDays, addYear, todayISO } from '@/lib/date'
import { formatCurrency, formatDate } from '@/lib/format'
import { cn } from '@/lib/cn'

/**
 * Awal periode invoice renewal: melanjutkan invoice terakhir member itu, atau,
 * bila belum pernah ada invoice (member hasil impor BNI Connect), mulai dari
 * tanggal jatuh temponya. Hari ini hanya dipakai bila keduanya tidak ada.
 * Memulai dari hari ini membuat keanggotaan yang jatuh tempo 1 November
 * tercatat habis lebih awal setelah renewal-nya lunas.
 */
function mulaiRenewal(riwayat: Invoice[], renewalDate: string | null | undefined): string {
  const terakhir = riwayat
    .filter((inv) => inv.status !== 'cancelled' && inv.status !== 'terminated')
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0]
  if (terakhir) return addDays(terakhir.periodEnd, 1)
  return renewalDate ? renewalDate.slice(0, 10) : todayISO()
}

export function InvoiceNewPage() {
  const navigate = useNavigate()
  const { toast } = useToast()

  const { data: fees } = useAsync<FeeSettings>(() => settingsService.getFees())
  const { data: hariJatuhTempo } = useAsync(async () => Number(await getAppSetting('invoice_due_days_after')) || 3)

  // Datang dari detail member atau dari Konfirmasi Renewal: ?type=renewal&member=id1,id2
  // memilihkan tipe dan membernya, supaya orang tidak mencari nama yang baru
  // saja ia lihat di halaman sebelumnya.
  const [params] = useSearchParams()
  const [titipan, setTitipan] = useState(() => params.get('member')?.split(',').filter(Boolean) ?? [])
  const [type, setType] = useState<InvoiceType>(params.get('type') === 'renewal' ? 'renewal' : 'registration')
  // Daftar yang ditawarkan sudah mengikuti aturan server: pendaftaran hanya
  // untuk visitor dan pending, renewal hanya untuk member aktif dan nonaktif.
  // Server tetap menolak yang lolos, tapi pilihan yang pasti ditolak tidak
  // perlu ditampilkan.
  //
  // Renewal juga menunggu konfirmasi: alurnya Member, lalu Konfirmasi Renewal,
  // baru Invoice. Yang ditawarkan hanya member yang permintaan konfirmasi
  // TERAKHIR-nya dijawab MC "Diterima" dan belum ditagih sejak itu.
  //
  // Seluruh member tetap TAMPIL, dan yang belum bisa ditagih tipe ini dikunci
  // dengan alasannya (masukan klien 2 Desember 2026). Daftar yang hanya berisi
  // yang boleh ditagih terlihat kosong, termasuk pilihan chapternya, padahal
  // datanya ada; orang lalu mengira datanya hilang.
  const { data: calon, loading: membersLoading } = useAsync<Calon[]>(async () => {
    const [semua, layakDaftar, status] = await Promise.all([
      memberService.list(),
      type === 'registration' ? memberService.eligibleForRegistration() : Promise.resolve([]),
      type === 'renewal' ? muatStatusRenewal() : Promise.resolve(new Map<string, StatusRenewal>()),
    ])
    const bisaDaftar = new Set(layakDaftar.map((m) => m.id))
    return semua
      .map((m) => ({ ...m, alasan: alasanBelumBisaDitagih(m, type, bisaDaftar, status) }))
      .sort((a, b) => Number(!!a.alasan) - Number(!!b.alasan) || a.name.localeCompare(b.name))
  }, [type])
  const members = useMemo(() => calon?.filter((m) => !m.alasan), [calon])

  // Pilihan JAMAK. Halaman ini dulu hanya bisa satu member, sehingga
  // menerbitkan renewal untuk satu chapter berarti mengulang seluruh formulir
  // puluhan kali — dan tiap pengulangan adalah kesempatan salah pilih tipe atau
  // nominal.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  // Titipan dari URL dipasang sekali, setelah daftar termuat, dan hanya yang
  // memang ada di daftar. Member yang tidak boleh ditagih tipe ini tidak ikut
  // diam-diam terpilih; ia disebut supaya orangnya tahu kenapa tidak muncul.
  useEffect(() => {
    if (!members || titipan.length === 0) return
    const ada = titipan.filter((id) => members.some((m) => m.id === id))
    setSelectedIds(new Set(ada))
    if (ada.length < titipan.length) {
      toast(
        `${titipan.length - ada.length} member belum bisa ditagih ${type === 'renewal' ? 'renewal' : 'pendaftaran'}. ` +
          (type === 'renewal' ? 'Renewal menunggu konfirmasi MC "Diterima".' : 'Cek status membernya.'),
        'info',
      )
    }
    setTitipan([])
  }, [members, titipan, type, toast])
  const [search, setSearch] = useState('')
  const [chapterFilter, setChapterFilter] = useState('all')
  const [amount, setAmount] = useState<number>(0)
  const [periodStart, setPeriodStart] = useState<string>(todayISO())
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [progress, setProgress] = useState<{ selesai: number; total: number } | null>(null)

  const selectedMembers = useMemo(
    () => (members ?? []).filter((m) => selectedIds.has(m.id)),
    [members, selectedIds],
  )
  const selectedMember = selectedMembers.length === 1 ? selectedMembers[0] : null
  const jumlah = selectedIds.size
  const dueDate = todayISO()
  const periodEnd = useMemo(() => addYear(periodStart), [periodStart])

  // Auto-fill the amount from fee settings whenever type/fees change.
  useEffect(() => {
    if (!fees) return
    setAmount(type === 'registration' ? fees.registrationFee : fees.renewalFee)
  }, [fees, type])

  // Compute the membership period start (renewal continues the previous period).
  // Untuk SATU member, periode lanjutan dihitung dari invoice terakhirnya dan
  // ditampilkan di ringkasan. Untuk banyak member, tiap orang punya periodenya
  // sendiri — jadi dihitung di dalam loop saat pembuatan, bukan di sini, dan
  // ringkasannya menyatakan "dihitung per member" alih-alih memajang satu
  // tanggal yang hanya benar untuk salah satunya.
  useEffect(() => {
    let active = true
    const satu = selectedIds.size === 1 ? [...selectedIds][0] : ''
    if (type === 'registration' || !satu) {
      setPeriodStart(todayISO())
      return
    }
    const member = (members ?? []).find((m) => m.id === satu)
    invoiceService.listByMember(satu).then((list) => {
      if (active) setPeriodStart(mulaiRenewal(list, member?.renewalDate))
    })
    return () => {
      active = false
    }
  }, [type, selectedIds, members])

  // Hanya chapter yang PUNYA member di daftar ini yang ditawarkan.
  //
  // Menawarkan seluruh chapter berarti sebagian pilihan menghasilkan daftar
  // kosong — dan pada tipe Pendaftaran itu sering terjadi, karena daftarnya
  // sudah disaring ke visitor yang belum punya invoice pendaftaran aktif.
  // Pilihan yang pasti kosong hanya membuat orang mengira datanya hilang.
  const chapterOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const m of calon ?? []) {
      if (m.chapter) map.set(m.chapter.id, m.chapter.displayName)
    }
    return [...map.entries()]
      .map(([id, nama]) => ({ id, nama }))
      .sort((a, b) => a.nama.localeCompare(b.nama))
  }, [calon])

  const filteredMembers = useMemo(() => {
    if (!calon) return []
    const q = search.trim().toLowerCase()
    return calon.filter((m) => {
      if (chapterFilter !== 'all' && m.chapterId !== chapterFilter) return false
      if (!q) return true
      return m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
    })
  }, [calon, search, chapterFilter])
  const bisaDipilih = useMemo(() => filteredMembers.filter((m) => !m.alasan), [filteredMembers])

  const toggleMember = (id: string) =>
    setSelectedIds((lama) => {
      const baru = new Set(lama)
      if (baru.has(id)) baru.delete(id)
      else baru.add(id)
      return baru
    })

  // Memilih SELURUH hasil filter, bukan seluruh member. Bedanya menentukan:
  // orang menyaring dulu ke satu chapter lalu menekan ini, dan yang dipilih
  // harus persis yang sedang ia lihat — bukan diam-diam menyertakan chapter
  // lain yang tersembunyi oleh filter.
  const pilihSemuaTerlihat = () =>
    setSelectedIds((lama) => {
      const terlihat = bisaDipilih.map((m) => m.id)
      const semuaSudah = terlihat.every((id) => lama.has(id))
      const baru = new Set(lama)
      terlihat.forEach((id) => (semuaSudah ? baru.delete(id) : baru.add(id)))
      return baru
    })

  const handleSubmit = async (send: boolean) => {
    if (selectedIds.size === 0) {
      toast('Pilih minimal satu member.', 'error')
      return
    }
    setSubmitting(true)
    setProgress({ selesai: 0, total: selectedMembers.length })

    // MEMBUAT dan MENGIRIM dipisah per member, dan urutannya per orang:
    // buat lalu kirim, baru lanjut ke member berikutnya.
    //
    // Bukan "buat semua dulu, kirim semua kemudian": kalau pengirimannya
    // berhenti di tengah, sisanya tertinggal sebagai draft yang tidak terlihat
    // dari halaman ini — dan orang yang mengulang dari sini akan membuat
    // invoice KEDUA untuk tagihan yang sama.
    //
    // Kegagalan satu member TIDAK menghentikan sisanya. Tiap baris berdiri
    // sendiri, dan yang gagal disebut nomor beserta alasannya — nomor Paper.id
    // yang telanjur terbakar tidak bisa dikembalikan, jadi mengulang seluruh
    // daftar bukan pilihan.
    const dibuat: string[] = []
    const gagal: { nama: string; sebab: string }[] = []
    let terkirim = 0
    let invoiceTerakhir = ''

    for (const [i, m] of selectedMembers.entries()) {
      try {
        // Periode dihitung PER MEMBER: renewal melanjutkan periode invoice
        // terakhir orang itu sendiri, bukan tanggal yang sama untuk semua.
        const mulai =
          type === 'renewal' ? mulaiRenewal(await invoiceService.listByMember(m.id), m.renewalDate) : todayISO()

        const inv = await invoiceService.create({
          memberId: m.id,
          type,
          amount,
          dueDate,
          periodStart: mulai,
          periodEnd: addYear(mulai),
          notes: notes.trim() || undefined,
        })
        dibuat.push(inv.number)
        invoiceTerakhir = inv.id

        if (send) {
          try {
            await invoiceService.send(inv.id)
            terkirim++
          } catch (err) {
            // Invoicenya SUDAH ADA. Dilaporkan sebagai gagal KIRIM, bukan gagal
            // buat — bedanya menentukan tindakan berikutnya: kirim ulang dari
            // halaman invoicenya, bukan buat lagi dari sini.
            gagal.push({
              nama: `${m.name} (${inv.number})`,
              sebab: `dibuat, gagal kirim — ${err instanceof Error ? err.message : 'sebab tidak diketahui'}`,
            })
          }
        }
      } catch (err) {
        gagal.push({
          nama: m.name,
          sebab: err instanceof Error ? err.message : 'gagal tanpa keterangan',
        })
      }
      setProgress({ selesai: i + 1, total: selectedMembers.length })
    }

    setProgress(null)
    setSubmitting(false)

    const ringkas = send
      ? `${dibuat.length} invoice dibuat, ${terkirim} terkirim`
      : `${dibuat.length} invoice draft dibuat`

    if (gagal.length === 0) {
      toast(`${ringkas}.`)
    } else {
      // Nama yang gagal disebut, bukan hanya jumlahnya: "3 gagal" memaksa orang
      // menelusuri satu per satu untuk tahu siapa.
      const contoh = gagal.slice(0, 3).map((g) => `${g.nama}: ${g.sebab}`).join('; ')
      const sisa = gagal.length > 3 ? ` dan ${gagal.length - 3} lainnya` : ''
      toast(`${ringkas}; ${gagal.length} gagal — ${contoh}${sisa}.`,
        dibuat.length === 0 ? 'error' : 'info')
    }

    // Satu invoice dibuka langsung; lebih dari satu dibawa ke daftarnya, karena
    // tidak ada satu pun di antaranya yang lebih layak dibuka daripada yang lain.
    if (dibuat.length === 1 && invoiceTerakhir) navigate(`/invoices/${invoiceTerakhir}`)
    else if (dibuat.length > 0) navigate('/invoices')
    else setSelectedIds(new Set())
  }

  return (
    <div>
      <PageHeader
        title="Buat Invoice"
        description="Terbitkan invoice pendaftaran atau renewal untuk member."
        breadcrumb={
          <button
            onClick={() => navigate('/invoices')}
            className="-my-1.5 inline-flex items-center gap-1.5 py-1.5 text-sm text-ink-500 hover:text-ink-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali ke Invoice
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        {/* Left: type + member picker */}
        <div className="space-y-5 lg:col-span-3">
          <Card data-tour="invoice-new-form">
            <CardHeader title="1. Tipe Invoice" />
            <div className="grid grid-cols-2 gap-3 px-5 pb-5">
              {(['registration', 'renewal'] as InvoiceType[]).map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    setType(t)
                    // Pilihan dikosongkan saat tipe berganti: daftar membernya
                    // berbeda (registrasi hanya menampilkan yang belum punya
                    // invoice pendaftaran), jadi id yang tetap terpilih bisa
                    // tidak ada lagi di daftar dan tak terlihat untuk dibatalkan.
                    setSelectedIds(new Set())
                    setChapterFilter('all')
                  }}
                  className={cn(
                    'rounded-xl border-2 p-4 text-left transition-colors',
                    type === t
                      ? 'border-brand-500 bg-brand-50/50'
                      : 'border-ink-200 hover:border-ink-300',
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink-900">
                      {t === 'registration' ? 'Pendaftaran' : 'Renewal'}
                    </span>
                    {type === t && (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-white">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-ink-500">
                    {t === 'registration'
                      ? 'Visitor resmi bergabung jadi member.'
                      : 'Perpanjangan keanggotaan tahunan.'}
                  </p>
                </button>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="2. Pilih Member"
              subtitle={
                type === 'registration'
                  ? 'Visitor dan calon yang belum punya invoice pendaftaran aktif. Member aktif tampil terkunci; tagih mereka dengan tipe Renewal.'
                  : 'Member yang konfirmasi renewal terakhirnya dijawab MC "Diterima". Yang lain tampil terkunci beserta alasannya.'
              }
            />
            <div className="px-5 pb-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs text-ink-500">
                  {jumlah > 0
                    ? `${jumlah} dipilih`
                    : chapterFilter !== 'all'
                      ? `${bisaDipilih.length} dari ${filteredMembers.length} member di chapter ini bisa ditagih`
                      : `${members?.length ?? 0} member bisa ditagih ${type === 'renewal' ? 'renewal' : 'pendaftaran'}`}
                </span>
                {bisaDipilih.length > 0 && (
                  <button
                    onClick={pilihSemuaTerlihat}
                    className="-my-1.5 py-1.5 text-xs font-medium text-brand-600 hover:text-brand-700"
                  >
                    {bisaDipilih.every((m) => selectedIds.has(m.id))
                      ? 'Batalkan semua'
                      : `Pilih semua (${bisaDipilih.length})`}
                  </button>
                )}
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari nama atau ID member…"
                    className="pl-10"
                  />
                </div>
                {/* Filter chapter berdampingan dengan pencarian, bukan di
                    tempat lain: keduanya menyaring daftar yang sama, dan
                    "Pilih semua" di atasnya memilih HASIL keduanya. Menyaring
                    ke satu chapter lalu menekan Pilih semua adalah cara
                    menerbitkan renewal satu chapter penuh dalam sekali klik. */}
                <Select
                  value={chapterFilter}
                  onChange={(e) => setChapterFilter(e.target.value)}
                  className="sm:w-52"
                  aria-label="Filter chapter"
                >
                  <option value="all">Semua Chapter ({calon?.length ?? 0})</option>
                  {chapterOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nama}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="max-h-[360px] overflow-y-auto px-3 pb-3">
              {membersLoading ? (
                <LoadingState />
              ) : filteredMembers.length === 0 ? (
                <p className="px-2 py-8 text-center text-sm text-ink-400">
                  {!search && chapterFilter === 'all' ? 'Belum ada member.' : 'Tidak ada member yang cocok.'}
                </p>
              ) : (
                <div className="space-y-1">
                  {filteredMembers.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => toggleMember(m.id)}
                      disabled={!!m.alasan}
                      title={m.alasan ?? undefined}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                        m.alasan
                          ? 'cursor-not-allowed opacity-60'
                          : selectedIds.has(m.id)
                            ? 'bg-brand-50 ring-1 ring-brand-200'
                            : 'hover:bg-ink-50',
                      )}
                    >
                      <Avatar name={m.name} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-ink-900">{m.name}</div>
                        <div className="text-xs text-ink-400">
                          {m.id} · {m.chapter?.displayName ?? '—'}
                        </div>
                        {m.alasan && <div className="text-xs text-amber-700">{m.alasan}</div>}
                      </div>
                      {selectedIds.has(m.id) && (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-white">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Right: review & submit */}
        <div className="lg:col-span-2">
          <Card className="sticky top-20">
            <CardHeader title="3. Ringkasan Invoice" />
            <div className="space-y-4 px-5 pb-5">
              {selectedMember ? (
                <div className="flex items-center gap-3 rounded-xl bg-ink-50 p-3">
                  <Avatar name={selectedMember.name} />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink-900">{selectedMember.name}</div>
                    <div className="text-xs text-ink-400">
                      {selectedMember.chapter?.displayName ?? '—'}
                    </div>
                  </div>
                </div>
              ) : jumlah > 1 ? (
                <div className="rounded-xl bg-ink-50 p-3">
                  <div className="mb-2 text-sm font-medium text-ink-900">{jumlah} member dipilih</div>
                  {/* Namanya disebut, bukan hanya jumlahnya. Menerbitkan tagihan
                      untuk orang yang salah tidak bisa dibatalkan begitu
                      terkirim, jadi daftarnya harus bisa diperiksa sebelum
                      ditekan. */}
                  <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                    {selectedMembers.map((m) => (
                      <div key={m.id} className="flex items-center gap-2 text-xs text-ink-600">
                        <span className="truncate">{m.name}</span>
                        <span className="shrink-0 text-ink-400">· {m.chapter?.displayName ?? '—'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-3 rounded-xl border border-dashed border-ink-200 p-3 text-sm text-ink-400">
                  <UserRound className="h-5 w-5" />
                  Belum ada member dipilih
                </div>
              )}

              <Field label="Nominal (Rp)">
                <MoneyInput value={amount} onChange={setAmount} />
              </Field>

              <div className="space-y-2.5 rounded-xl bg-ink-50 p-4 text-sm">
                <Row label="Tanggal terbit" value={formatDate(dueDate)} />
                {/* Server mengisi jatuh tempo saat invoice dikirim ke Paper.id,
                    bukan saat dibuat; draft yang dikirim minggu depan tetap
                    mendapat tenggat penuh. */}
                {hariJatuhTempo && <Row label="Jatuh tempo" value={`${hariJatuhTempo} hari setelah dikirim`} />}
                {jumlah === 1 ? (
                  <Row label="Masa berlaku" value={`${formatDate(periodStart)} → ${formatDate(periodEnd)}`} />
                ) : (
                  // Tiap member punya periodenya sendiri; memajang satu tanggal
                  // di sini hanya benar untuk salah satunya.
                  <Row label="Masa berlaku" value="Dihitung per member" />
                )}
                <Row label="Tipe" value={type === 'registration' ? 'Pendaftaran' : 'Renewal'} />
                <div className="my-1 border-t border-ink-200" />
                {jumlah > 1 && (
                  <Row label="Jumlah member" value={`${jumlah} member`} />
                )}
                <Row
                  label={jumlah > 1 ? 'Total seluruhnya' : 'Total'}
                  value={formatCurrency(amount * jumlah)}
                  bold
                />
              </div>

              <Field label="Catatan (opsional)">
                <Textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Catatan internal untuk invoice ini…"
                />
              </Field>

              <div className="space-y-2 pt-1">
                {progress && (
                  // Pengiriman ke Paper.id memakan sekitar 20 detik per invoice,
                  // jadi tanpa penunjuk kemajuan halaman ini tampak menggantung
                  // selama bermenit-menit dan orang wajar menekan tombolnya lagi.
                  <div className="rounded-xl bg-ink-50 p-3 text-center text-sm text-ink-600">
                    Memproses {progress.selesai} dari {progress.total}…
                  </div>
                )}
                <Button
                  className="w-full"
                  loading={submitting}
                  disabled={jumlah === 0}
                  onClick={() => handleSubmit(true)}
                >
                  <Send className="h-4 w-4" />
                  {jumlah > 1 ? `Buat & Kirim ${jumlah} Invoice` : 'Buat & Kirim ke Paper.id'}
                </Button>
                <Button
                  variant="outline"
                  className="w-full"
                  disabled={submitting || jumlah === 0}
                  onClick={() => handleSubmit(false)}
                >
                  {jumlah > 1 ? `Simpan ${jumlah} Draft` : 'Simpan sebagai Draft'}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-ink-500">{label}</span>
      <span className={cn('text-right', bold ? 'text-base font-bold text-ink-900' : 'font-medium text-ink-700')}>
        {value}
      </span>
    </div>
  )
}

type Calon = MemberWithChapter & { alasan: string | null }

/** Alasan member belum bisa ditagih tipe ini, atau null bila bisa. */
function alasanBelumBisaDitagih(
  m: MemberWithChapter,
  tipe: InvoiceType,
  bisaDaftar: Set<string>,
  status: Map<string, StatusRenewal>,
): string | null {
  if (tipe === 'registration') {
    if (!bolehDitagih(m.status, tipe)) return 'Sudah member: tagih dengan tipe Renewal'
    return bisaDaftar.has(m.id) ? null : 'Sudah punya invoice pendaftaran'
  }
  if (!bolehDitagih(m.status, tipe)) return 'Belum member: tagih dengan tipe Pendaftaran'
  const s = status.get(m.id) ?? 'belum_diminta'
  return s === 'will_renew' ? null : LABEL_KONFIRMASI[s]
}
