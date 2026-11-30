import { useEffect, useState } from 'react'
import type { BilledTo } from '@/types'
import { getAppSetting } from '@/services/appSettings'

/**
 * Pilihan atas nama di dialog kirim, dimulai dari pengaturan
 * invoice_atas_nama_bawaan (Pengaturan → Alur Renewal).
 */
export function useAtasNamaBawaan() {
  const [atasNama, setAtasNama] = useState<BilledTo>('personal')
  useEffect(() => {
    getAppSetting('invoice_atas_nama_bawaan')
      .then((v) => {
        if (v === 'company') setAtasNama('company')
      })
      .catch(() => {})
  }, [])
  return [atasNama, setAtasNama] as const
}
