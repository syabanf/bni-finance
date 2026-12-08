import { invoiceService } from '@/services'
import type { HasilMassal } from '@/services/types'

/**
 * Menghapus invoice lewat Paper.id. Bila Paper.id menolak menghapus
 * dokumennya (502), admin ditawari menghapus di sistem saja, lalu baris itu
 * dikirim ulang tanpa menghubungi Paper.id (masukan klien 8 Desember 2026).
 * Riwayat invoice mencatat bahwa dokumennya perlu dihapus manual di dashboard
 * Paper.id. Hasil kedua panggilan digabung per baris.
 */
export async function hapusInvoice(ids: string[]): Promise<HasilMassal> {
  const hasil = await invoiceService.voidBulk(ids)
  const ditolak = hasil.baris.filter((b) => !b.berhasil && b.status === 502)
  if (ditolak.length === 0) return hasil
  const nomor = ditolak.map((b) => b.number ?? b.invoiceId).join(', ')
  const lanjut = window.confirm(
    `Paper.id menolak menghapus dokumen ${nomor}. Hapus di sistem saja?\n\n` +
      'Tautan bayarnya di Paper.id tetap aktif sampai Anda menghapusnya manual di dashboard Paper.id.',
  )
  if (!lanjut) return hasil
  const ulang = await invoiceService.voidBulk(
    ditolak.map((b) => b.invoiceId),
    { tanpaPaperId: true },
  )
  const perId = new Map(ulang.baris.map((b) => [b.invoiceId, b]))
  const baris = hasil.baris.map((b) => perId.get(b.invoiceId) ?? b)
  const berhasil = baris.filter((b) => b.berhasil).length
  return { total: hasil.total, berhasil, gagal: baris.length - berhasil, baris }
}
