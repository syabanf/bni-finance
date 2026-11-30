import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAsync } from '@/hooks/useAsync'
import { periodService } from '@/services'
import type { RenewalPeriod } from '@/types'

const KUNCI_SESI = 'bni.periode'

function bacaSesi(): string | null {
  try {
    return sessionStorage.getItem(KUNCI_SESI)
  } catch {
    return null
  }
}

function tulisSesi(id: string) {
  try {
    sessionStorage.setItem(KUNCI_SESI, id)
  } catch {
    // Penyimpanan diblokir: pilihan tetap berlaku lewat alamat halaman.
  }
}

/**
 * Periode renewal yang sedang dipilih, sama di semua halaman.
 *
 * Disimpan di alamat (?periode=) supaya tautan bisa dibagikan, dan di sesi
 * peramban supaya pilihannya ikut saat pindah halaman lewat menu. `id` kosong
 * berarti Semua periode; `null` berarti belum pernah dipilih, dan halaman
 * memakai bawaannya sendiri (Konfirmasi Renewal memakai periode berjalan).
 */
export function usePeriode() {
  const [params, setParams] = useSearchParams()
  const daftar = useAsync(() => periodService.list().catch(() => [] as RenewalPeriod[]), [])
  const id = params.get('periode') ?? bacaSesi()

  const pilih = useCallback(
    (baru: string) => {
      tulisSesi(baru)
      setParams(
        (lama) => {
          const p = new URLSearchParams(lama)
          if (baru) p.set('periode', baru)
          else p.delete('periode')
          return p
        },
        { replace: true },
      )
    },
    [setParams],
  )

  const terpilih = useMemo(() => daftar.data?.find((p) => p.id === id), [daftar.data, id])
  return {
    id,
    daftar: daftar.data ?? [],
    terpilih,
    /** Rentang awal masa keanggotaan untuk parameter periodFrom/periodTo. Kosong = semua. */
    dari: terpilih?.startDate ?? '',
    sampai: terpilih?.endDate ?? '',
    pilih,
  }
}
