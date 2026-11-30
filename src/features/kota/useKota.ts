import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Chapter } from '@/types'

/**
 * Saringan kota bersama (chapters.city_name). Kota terpilih menyempitkan
 * daftar chapter di saringan chapter, dan nilai awalnya dibaca dari ?kota=
 * supaya tautan bisa membawa saringannya.
 */
export function useKota(chapters: Pick<Chapter, 'id' | 'cityName'>[] | null | undefined) {
  const [params] = useSearchParams()
  const [kota, setKota] = useState(params.get('kota') ?? '')

  return useMemo(() => {
    const semua = chapters ?? []
    const daftar = [...new Set(semua.map((c) => c.cityName?.trim()).filter((k): k is string => !!k))].sort((a, b) =>
      a.localeCompare(b, 'id'),
    )
    const diKota = new Set(semua.filter((c) => c.cityName?.trim() === kota).map((c) => c.id))
    return {
      kota,
      setKota,
      daftar,
      /** Chapter yang tampil di saringan chapter. */
      saringChapter: <T extends { id: string }>(cs: T[]) => (kota ? cs.filter((c) => diKota.has(c.id)) : cs),
      /** Untuk daftar yang disaring di browser. */
      cocok: (chapterId: string | null | undefined) => !kota || (!!chapterId && diKota.has(chapterId)),
    }
  }, [chapters, kota])
}
