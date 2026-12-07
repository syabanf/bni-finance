import { useState } from 'react'
import { useToast } from '@/components/ui'
import { renewalService } from '@/services'

/**
 * Mengirim daftar konfirmasi renewal per member ke email ST tiap chapter
 * (masukan klien 7 Desember 2026). ST hanya melihat isinya; tindakannya tetap
 * di aplikasi. Dipakai Konfirmasi Renewal dan Laporan > Renewal.
 */
export function useKirimKeST() {
  const { toast } = useToast()
  const [mengirim, setMengirim] = useState(false)
  const kirim = async (period: string, chapterId: string) => {
    setMengirim(true)
    try {
      const h = await renewalService.emailReport({ period, chapterId })
      if (h.belumDikonfigurasi) {
        toast('Email aplikasi belum aktif di server, jadi daftar belum terkirim.', 'error')
        return
      }
      if (h.terkirim) toast(`Daftar terkirim ke ${h.terkirim} email ST.`)
      if (h.gagal) toast(`${h.gagal} email ST gagal terkirim.`, 'error')
      if (h.chapterTanpaSt.length) toast(`Chapter tanpa akun ST: ${h.chapterTanpaSt.join(', ')}.`, 'error')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Daftar gagal dikirim.', 'error')
    } finally {
      setMengirim(false)
    }
  }
  return { kirim, mengirim }
}
