import type { UserRole } from '@/types'

/**
 * RBAC berbasis kemampuan (capability), bukan cakupan data.
 *
 * - **Admin** — kontrol penuh, nasional.
 * - **ST**: Secretary/Treasurer, di chapternya sendiri atau nasional. Meminta
 *   konfirmasi ke MC, melihat status bayar, dan mengirim bukti bayar. Finance
 *   (admin) yang menandai lunas.
 * - **MC**: Membership Committee, satu chapter atau nasional. Menjawab
 *   konfirmasi renewal; jawaban Diterima menerbitkan dan mengirim invoice.
 * - **User**  — hanya melihat & mengekspor, nasional.
 *
 * Berkas ini membatasi APA yang bisa dilakukan, bukan BARIS MANA yang terlihat.
 *
 * Lingkup per-chapter ditegakkan di BACKEND, di dalam query — lihat
 * backend/internal/scope. TIDAK ada row-level security yang menegakkannya:
 * backend menyambung ke Postgres sebagai satu peran tepercaya, jadi basis data
 * melihat satu identitas saja. Berkas ini menyembunyikan tombol; yang benar-benar
 * menahan data adalah query di sisi server.
 */

export const ROLE_LABEL: Record<UserRole, string> = {
  admin: 'Administrator',
  st: 'Secretary/Treasurer',
  mc: 'Membership Committee',
  user: 'User',
}

export type Permission =
  /** Buat invoice baru (termasuk bulk-generate renewal). */
  | 'invoice:create'
  /** Terbitkan / kirim ulang / tandai lunas / batalkan invoice. */
  | 'invoice:manage'
  /** Catat pembayaran manual + unggah bukti. */
  | 'payment:record'
  /** Ubah pengaturan biaya & metode pembayaran. */
  | 'settings:manage'
  /** Jalankan sinkronisasi data dari BNI VM. */
  | 'sync:run'
  /** Ekspor Excel / CSV / PDF. */
  | 'export:data'
  /** ST mengirim bukti bayar ke finance untuk diverifikasi. */
  | 'payment:submit'
  /** Laporan Chapter: tampilan khusus ST dan MC, tanpa aksi. */
  | 'report:chapter'

const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  admin: [
    'invoice:create',
    'invoice:manage',
    'payment:record',
    'settings:manage',
    'sync:run',
    'export:data',
  ],
  // ST mengirim bukti bayar ke finance. Menerbitkan invoice dan menandai lunas
  // adalah pekerjaan finance (atau otomatis saat MC menerima), dan server
  // menolaknya dari ST.
  st: ['payment:submit', 'export:data', 'report:chapter'],
  mc: ['export:data', 'report:chapter'],
  user: ['export:data'],
}

export function can(role: UserRole | null | undefined, permission: Permission): boolean {
  if (!role) return false
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false
}

