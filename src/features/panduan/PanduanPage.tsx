import { useState } from 'react'
import { ChevronDown, MousePointerClick } from 'lucide-react'
import { Button, Card, CardBody, CardHeader, PageHeader, TabBar } from '@/components/ui'
import { useAuth } from '@/features/auth/AuthContext'
import { ALUR, FAQ, PERAN_PANDUAN, type AlurPanduan, type PeranPanduan } from './panduanData'
import { useJalankanPanduan } from './PanduanBerjalan'

/**
 * Panduan per peran. MC dan ST hanya melihat panduannya sendiri; admin melihat
 * ketiganya supaya bisa melatih pengurus chapter.
 */
export function PanduanPage() {
  const { user } = useAuth()
  const peranSendiri: PeranPanduan | null = user?.role === 'mc' || user?.role === 'st' ? user.role : null
  const [pilihan, setPilihan] = useState<PeranPanduan>(peranSendiri ?? 'admin')
  const peran = peranSendiri ?? pilihan

  const alur = ALUR.filter((a) => a.peran.includes(peran))
  const faq = FAQ.map((g) => ({ ...g, butir: g.butir.filter((b) => !b.peran || b.peran.includes(peran)) })).filter(
    (g) => g.butir.length > 0,
  )

  return (
    <div>
      <PageHeader
        title="Panduan"
        description="Langkah untuk tiap alur. Tekan Tunjukkan di aplikasi supaya panduan membuka halamannya dan menunjuk tombol yang dimaksud."
      />

      {!peranSendiri && (
        <Card className="mb-5">
          <TabBar tabs={PERAN_PANDUAN} value={pilihan} onChange={setPilihan} />
        </Card>
      )}

      <div className="space-y-4">
        {alur.map((a) => (
          <KartuAlur key={a.id} alur={a} />
        ))}
      </div>

      <h2 id="faq" className="mb-3 mt-8 scroll-mt-24 text-lg font-bold text-ink-900">
        Pertanyaan yang sering muncul
      </h2>
      <div className="space-y-4">
        {faq.map((grup) => (
          <Card key={grup.kelompok}>
            <CardHeader title={grup.kelompok} />
            <div className="divide-y divide-ink-100 border-t border-ink-100">
              {grup.butir.map((b) => (
                <details key={b.tanya} className="group px-5 py-3.5">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-3 text-sm font-medium text-ink-800 [&::-webkit-details-marker]:hidden">
                    {b.tanya}
                    <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-ink-400 transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="mt-2 text-sm leading-relaxed text-ink-600">{b.jawab}</p>
                </details>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

function KartuAlur({ alur }: { alur: AlurPanduan }) {
  const jalankan = useJalankanPanduan()
  const isi = (
    <CardBody>
      <h2 className="text-base font-bold text-ink-900">{alur.judul}</h2>
      <p className="mt-1 text-sm text-ink-500">{alur.ringkas}</p>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-ink-700">
        {alur.langkah.map((l) => (
          <li key={l.teks}>{l.teks}</li>
        ))}
      </ol>
      <Button size="sm" variant="outline" className="mt-4" onClick={() => jalankan(alur)}>
        <MousePointerClick className="h-4 w-4" />
        Tunjukkan di aplikasi
      </Button>
    </CardBody>
  )

  if (!alur.video) return <Card>{isi}</Card>

  return (
    <Card className="overflow-hidden">
      <div className="grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="bg-ink-900">
          {/* preload none: video tidak boleh terunduh hanya karena halaman dibuka. */}
          <video
            controls
            playsInline
            preload="none"
            poster={`/video-panduan/${alur.id}.jpg`}
            aria-label={`Video: ${alur.judul}`}
            className="aspect-video w-full"
          >
            <source src={`/video-panduan/${alur.id}.webm`} type="video/webm" />
          </video>
        </div>
        {isi}
      </div>
    </Card>
  )
}
