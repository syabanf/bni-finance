type Toast = (message: string, tone?: 'success' | 'error' | 'info') => void

/**
 * Hasil aksi massal ke Paper.id sebagai dua notifikasi: hijau untuk yang
 * berhasil, merah untuk yang gagal beserta alasan tiap baris. Satu pesan
 * campuran berwarna biru atau merah menyembunyikan salah satunya, padahal
 * pengguna harus tahu keduanya (masukan klien 3 Desember 2026).
 */
export function laporMassal(toast: Toast, berhasil: string | null, gagal: string[]) {
  if (berhasil) toast(berhasil, 'success')
  if (gagal.length) toast(`${gagal.length} gagal: ${gagal.join(' · ')}`, 'error')
}
