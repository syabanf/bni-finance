import { api, query, type ListResponse } from '@/lib/apiClient'
import type { RenewalRepository } from '@/services/types'
import type { HasilLaporanEmail, HasilTagih, LaporanRenewal, RenewalRequest } from '@/types'

/**
 * Konfirmasi renewal lewat backend Go.
 *
 * Daftarnya sudah DIBATASI CHAPTER di server: ST dan MC hanya menerima
 * permintaan chapternya sendiri, dan permintaan chapter lain tidak muncul sama
 * sekali — bukan muncul lalu ditolak. Halaman ini tidak perlu menyaring apa pun.
 */
export const apiRenewalRepository: RenewalRepository = {
  async list(params) {
    // Server membatasi 200 baris per halaman. Satu periode nasional bisa
    // melebihinya, jadi halamannya dibaca sampai habis; daftar yang terpotong
    // diam-diam membuat member hilang dari laporan dan dari daftar tugas MC.
    const semua: RenewalRequest[] = []
    for (;;) {
      const res = await api.get<ListResponse<RenewalRequest>>(
        `/renewal-requests${query({ answer: params?.answer, period: params?.period, limit: 200, offset: semua.length })}`,
      )
      semua.push(...res.data)
      if (res.data.length === 0 || semua.length >= res.meta.total) return semua
    }
  },

  async request(memberIds, period, assignedMc) {
    return api.post<{ dibuat: number; dilewati: number; visitor: number; total: number }>('/renewal-requests', {
      memberIds,
      period,
      // null, bukan string kosong: backend menyimpannya sebagai foreign key ke
      // users, dan string kosong bukan id yang sah.
      assignedMc: assignedMc || null,
    })
  },

  async cancel(id) {
    await api.delete(`/renewal-requests/${encodeURIComponent(id)}`)
  },

  async emailReport(params) {
    return api.post<HasilLaporanEmail>('/reports/renewal/email', params)
  },

  async report(params) {
    return api.get<LaporanRenewal>(`/reports/renewal${query({ period: params?.period, chapterId: params?.chapterId, city: params?.city || undefined })}`)
  },

  async answer(id, answer, note) {
    return api.patch<RenewalRequest & { tagihan?: HasilTagih }>(`/renewal-requests/${encodeURIComponent(id)}`, {
      answer,
      note: note?.trim() || null,
    })
  },
  async createInvoice(id) {
    return api.post<RenewalRequest & { tagihan?: HasilTagih }>(`/renewal-requests/${encodeURIComponent(id)}/invoice`, {})
  },
}
