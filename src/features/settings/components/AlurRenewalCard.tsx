import { useEffect, useState } from 'react'
import { Save, Workflow } from 'lucide-react'
import { Button, Card, CardBody, CardHeader, Field, Select, useToast } from '@/components/ui'
import { getAppSetting, setAppSetting } from '@/services/appSettings'

/**
 * Pengaturan alur renewal dan invoice (masukan klien 30 November 2026). Server
 * membaca kunci yang sama dari app_settings; nilai kosong memakai bawaannya.
 */
const BAWAAN = {
  renewal_invoice_otomatis: 'kirim',
  invoice_atas_nama_bawaan: 'personal',
  void_hapus_paperid: 'true',
} as const

type Kunci = keyof typeof BAWAAN
const KUNCI = Object.keys(BAWAAN) as Kunci[]

export function AlurRenewalCard() {
  const { toast } = useToast()
  const [nilai, setNilai] = useState<Record<Kunci, string>>({ ...BAWAAN })
  const [awal, setAwal] = useState<Record<Kunci, string>>({ ...BAWAAN })
  const [menyimpan, setMenyimpan] = useState(false)

  useEffect(() => {
    let aktif = true
    Promise.all(KUNCI.map((k) => getAppSetting(k).catch(() => null))).then((hasil) => {
      if (!aktif) return
      const baru = { ...BAWAAN } as Record<Kunci, string>
      KUNCI.forEach((k, i) => {
        if (hasil[i]) baru[k] = hasil[i] as string
      })
      setNilai(baru)
      setAwal(baru)
    })
    return () => {
      aktif = false
    }
  }, [])

  const ubah = (k: Kunci, v: string) => setNilai((s) => ({ ...s, [k]: v }))
  const berubah = KUNCI.some((k) => nilai[k] !== awal[k])

  const simpan = async () => {
    setMenyimpan(true)
    try {
      await Promise.all(KUNCI.filter((k) => nilai[k] !== awal[k]).map((k) => setAppSetting(k, nilai[k])))
      setAwal(nilai)
      toast('Pengaturan alur renewal disimpan.')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.', 'error')
    } finally {
      setMenyimpan(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-500">
              <Workflow className="h-5 w-5" />
            </span>
            Alur Renewal dan Invoice
          </span>
        }
        subtitle="Apa yang terjadi saat MC menerima, nama di invoice, dan void."
      />
      <CardBody className="space-y-5">
        <Field
          label="Saat MC menjawab Diterima"
          hint="Invoice tidak dibuat bila member masih punya invoice renewal yang belum dibayar."
        >
          <Select value={nilai.renewal_invoice_otomatis} onChange={(e) => ubah('renewal_invoice_otomatis', e.target.value)}>
            <option value="kirim">Buat invoice dan langsung kirim lewat Paper.id</option>
            <option value="draft">Buat invoice sebagai draft, admin yang mengirim</option>
            <option value="mati">Jangan buat invoice otomatis</option>
          </Select>
        </Field>
        <Field
          label="Invoice atas nama (bawaan)"
          hint="Pilihan awal saat mengirim invoice, juga untuk invoice otomatis. Admin tetap bisa menggantinya saat mengirim."
        >
          <Select value={nilai.invoice_atas_nama_bawaan} onChange={(e) => ubah('invoice_atas_nama_bawaan', e.target.value)}>
            <option value="personal">Pribadi (nama member)</option>
            <option value="company">Perusahaan (nama perusahaan di data member)</option>
          </Select>
        </Field>
        <Field
          label="Saat invoice dihapus"
          hint="Menghapus di Paper.id mematikan tautan bayarnya. Bila tidak dihapus, batalkan juga di dashboard Paper.id."
        >
          <Select value={nilai.void_hapus_paperid} onChange={(e) => ubah('void_hapus_paperid', e.target.value)}>
            <option value="true">Batalkan di sistem dan hapus dokumennya di Paper.id</option>
            <option value="false">Batalkan di sistem saja</option>
          </Select>
        </Field>
        <div className="flex justify-end border-t border-ink-100 pt-4">
          <Button onClick={simpan} loading={menyimpan} disabled={!berubah}>
            <Save className="h-4 w-4" />
            Simpan
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}
