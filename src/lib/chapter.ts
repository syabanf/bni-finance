/**
 * Nama chapter tanpa nama organisasi di depannya: "Business Network
 * International Grow" menjadi "Grow". Dipakai di laporan, tempat puluhan
 * chapter dengan awalan sama harus bisa dibedakan. Aturannya sama dengan
 * domain.IntiChapter di server.
 */
export function intiChapter(nama: string): string {
  return nama.trim().replace(/^(bni|business network international)\s+/i, '').trim()
}
