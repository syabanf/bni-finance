import { useState } from 'react'
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  PageHeader,
  useToast,
} from '@/components/ui'
import { useAsync } from '@/hooks/useAsync'
import { businessFieldService } from '@/services'
import type { BusinessField } from '@/types'

/**
 * Master data bidang usaha untuk formulir member (masukan klien 30 November
 * 2026). Mengganti nama ikut mengganti bidang usaha member yang memakainya.
 * Menghapus hanya mencabut pilihannya; member yang sudah memakainya tetap
 * menyimpan namanya.
 */
export function BusinessFieldsPage() {
  const { toast } = useToast()
  const daftar = useAsync(() => businessFieldService.list(), [])
  const [baru, setBaru] = useState('')
  const [ubah, setUbah] = useState<{ id: number; nama: string } | null>(null)
  const [sibuk, setSibuk] = useState(false)

  const jalankan = async (fn: () => Promise<unknown>, pesan: string, lalu?: () => void) => {
    setSibuk(true)
    try {
      await fn()
      toast(pesan)
      lalu?.()
      daftar.reload()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan bidang usaha.', 'error')
    } finally {
      setSibuk(false)
    }
  }

  const tambah = () =>
    jalankan(() => businessFieldService.create(baru), `Bidang usaha ${baru.trim()} ditambahkan.`, () => setBaru(''))

  const simpanNama = (b: BusinessField) => {
    if (!ubah || ubah.nama.trim() === b.name) return setUbah(null)
    jalankan(() => businessFieldService.rename(b.id, ubah.nama), 'Nama bidang usaha diubah.', () => setUbah(null))
  }

  const hapus = (b: BusinessField) => {
    const ket = b.memberCount > 0 ? ` ${b.memberCount} member tetap menyimpan nama ini.` : ''
    if (!window.confirm(`Hapus bidang usaha ${b.name} dari pilihan?${ket}`)) return
    jalankan(() => businessFieldService.remove(b.id), `Bidang usaha ${b.name} dihapus.`)
  }

  return (
    <div>
      <PageHeader
        title="Bidang Usaha"
        description="Pilihan bidang usaha di formulir member. Mengganti nama ikut mengganti bidang usaha member yang memakainya."
      />
      <Card>
        <CardHeader title="Tambah bidang usaha" />
        <CardBody>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (baru.trim()) tambah()
            }}
          >
            <Input
              value={baru}
              onChange={(e) => setBaru(e.target.value)}
              placeholder="Mis. Kuliner"
              maxLength={80}
              className="min-w-[14rem] flex-1"
              aria-label="Nama bidang usaha baru"
            />
            <Button type="submit" loading={sibuk} disabled={!baru.trim()}>
              <Plus className="h-4 w-4" />
              Tambah
            </Button>
          </form>
        </CardBody>
      </Card>

      <Card className="mt-5">
        <CardHeader title="Daftar bidang usaha" subtitle={daftar.data ? `${daftar.data.length} bidang usaha` : undefined} />
        <CardBody>
          {daftar.loading ? (
            <LoadingState />
          ) : daftar.error ? (
            <ErrorState message={daftar.error} onRetry={daftar.reload} />
          ) : !daftar.data?.length ? (
            <EmptyState title="Belum ada bidang usaha" description="Tambahkan bidang usaha pertama di atas." />
          ) : (
            <ul className="divide-y divide-ink-100">
              {daftar.data.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-3 py-3">
                  {ubah?.id === b.id ? (
                    <Input
                      value={ubah.nama}
                      onChange={(e) => setUbah({ id: b.id, nama: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') simpanNama(b)
                        if (e.key === 'Escape') setUbah(null)
                      }}
                      maxLength={80}
                      autoFocus
                      className="min-w-[12rem] flex-1"
                      aria-label={`Nama baru untuk ${b.name}`}
                    />
                  ) : (
                    <div className="min-w-[12rem] flex-1">
                      <div className="text-sm font-medium text-ink-900">{b.name}</div>
                      <div className="text-xs text-ink-500">{b.memberCount} member</div>
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    {ubah?.id === b.id ? (
                      <>
                        <Button size="sm" loading={sibuk} onClick={() => simpanNama(b)}>
                          <Check className="h-4 w-4" />
                          Simpan
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setUbah(null)}>
                          <X className="h-4 w-4" />
                          Batal
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setUbah({ id: b.id, nama: b.name })}>
                          <Pencil className="h-4 w-4" />
                          Ubah
                        </Button>
                        <Button size="sm" variant="outline" disabled={sibuk} onClick={() => hapus(b)}>
                          <Trash2 className="h-4 w-4" />
                          Hapus
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  )
}
