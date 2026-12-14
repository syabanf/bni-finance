import { getAppSetting } from '@/services/appSettings'
import type { BarisBiaya, Invoice } from '@/types'
import { daysUntil } from './date'

/**
 * Denda keterlambatan untuk tombol Tambah denda di Ubah Draft dan worker di
 * mode Data Contoh. Satuan dan pembulatannya sama dengan LateFeeRule.Hitung di
 * backend/internal/domain/latefee.go.
 */
export interface AturanDenda {
  persen: boolean
  /** Rupiah, atau persen dari tagihan, per satuan waktu. */
  perSatuan: number
  hariPerSatuan: number
  /** 0 berarti tanpa batas. */
  maksHari: number
}

/** Aturan di syarat dan ketentuan invoice: Rp 100.000 per hari, maksimal 14 hari. */
export const ATURAN_SYARAT: AturanDenda = { persen: false, perSatuan: 100_000, hariPerSatuan: 1, maksHari: 14 }

/** Aturan dari Pengaturan, atau null bila sakelarnya mati. */
export async function muatAturanDenda(): Promise<AturanDenda | null> {
  const [aktif, jenis, satuan, rupiah, persen, maks] = await Promise.all(
    ['denda_aktif', 'denda_jenis', 'denda_satuan', 'denda_per_hari', 'denda_persen', 'denda_maks_hari'].map(getAppSetting),
  )
  if (aktif !== 'true') return null
  return {
    persen: jenis === 'persen',
    perSatuan: Number(jenis === 'persen' ? persen : rupiah) || 0,
    hariPerSatuan: satuan === 'minggu' ? 7 : satuan === 'bulan' ? 30 : 1,
    maksHari: Number(maks) || 0,
  }
}

/** Hari telat sejak jatuh tempo membership dan dendanya. Hanya satuan yang sudah genap dihitung. */
export function hitungDenda(a: AturanDenda, tagihan: number, jatuhTempo: string): { hari: number; nominal: number } {
  const telat = Math.max(0, -daysUntil(jatuhTempo))
  const hari = a.maksHari > 0 ? Math.min(telat, a.maksHari) : telat
  const satuan = Math.floor(hari / a.hariPerSatuan)
  return { hari, nominal: Math.floor(a.persen ? (tagihan * a.perSatuan * satuan) / 100 : a.perSatuan * satuan) }
}

/** Denda yang sudah menjadi item tagihan. */
const dendaTertagih = (baris: BarisBiaya[] = []) =>
  baris.reduce((total, b) => (b.kode === 'late_fee' ? total + b.jumlah : total), 0)

/** Denda yang tercatat dan belum ditagihkan ke member. */
export function dendaBelumDitagih(inv: Pick<Invoice, 'status' | 'lateFee' | 'rincian'>): number {
  if (inv.status !== 'sent' && inv.status !== 'overdue') return 0
  return Math.max(0, (inv.lateFee?.nominal ?? 0) - dendaTertagih(inv.rincian))
}
