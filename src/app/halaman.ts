import { lazy, type ComponentType } from 'react'

const KUNCI_MUAT_ULANG = 'bni.muatUlangHalaman'

function bacaSesi(): string | null {
  try {
    return sessionStorage.getItem(KUNCI_MUAT_ULANG)
  } catch {
    return null
  }
}

function tulisSesi(nilai: string | null) {
  try {
    if (nilai === null) sessionStorage.removeItem(KUNCI_MUAT_ULANG)
    else sessionStorage.setItem(KUNCI_MUAT_ULANG, nilai)
  } catch {
    // Penyimpanan diblokir: muat ulang otomatis tidak dicoba, galatnya tetap tampil.
  }
}

/**
 * Halaman yang dimuat saat pertama kali dibuka, supaya unduhan awal hanya
 * berisi kerangka aplikasi dan halaman login.
 *
 * Setelah deploy, berkas halaman versi lama hilang dari server. Pengguna yang
 * masih memegang versi lama gagal memuat halaman berikutnya, jadi aplikasi
 * dimuat ulang sekali untuk mengambil versi baru. Bila tetap gagal, galatnya
 * diteruskan ke halaman galat rute.
 */
export function halaman<K extends string>(muat: () => Promise<{ [P in K]: ComponentType<any> }>, nama: K) {
  return lazy(async () => {
    try {
      const modul = await muat()
      tulisSesi(null)
      return { default: modul[nama] }
    } catch (err) {
      if (bacaSesi() === null) {
        tulisSesi('1')
        window.location.reload()
        return new Promise<never>(() => {})
      }
      throw err
    }
  })
}
