import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { TourOverlay } from '@/features/tour/TourOverlay'
import type { AlurPanduan } from './panduanData'

const Mulai = createContext<(alur: AlurPanduan) => void>(() => {})

/** Menjalankan satu alur panduan sebagai tur berpenunjuk lintas halaman. */
export const useJalankanPanduan = () => useContext(Mulai)

/**
 * Dipasang di AppLayout supaya tur tetap hidup saat halaman berganti. Setiap
 * langkah yang membawa `buka` membuka rutenya dulu, lalu TourOverlay menunggu
 * elemen `tunjuk` muncul sebelum menyorotnya.
 */
export function PanduanBerjalan({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const [aktif, setAktif] = useState<{ alur: AlurPanduan; index: number } | null>(null)

  const steps = useMemo(
    () => aktif?.alur.langkah.map((l) => ({ anchor: l.tunjuk, title: aktif.alur.judul, body: l.teks })) ?? [],
    [aktif?.alur],
  )
  const buka = aktif?.alur.langkah[aktif.index]?.buka

  // Hanya saat langkah berganti, bukan setiap alamat berubah: halaman boleh
  // merapikan query-nya sendiri tanpa ditarik kembali.
  useEffect(() => {
    if (buka && `${pathname}${search}` !== buka) navigate(buka)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aktif])

  return (
    <Mulai.Provider value={(alur) => setAktif({ alur, index: 0 })}>
      {children}
      {aktif && (
        <TourOverlay
          steps={steps}
          index={aktif.index}
          onIndex={(index) => setAktif((a) => a && { ...a, index })}
          onClose={() => setAktif(null)}
        />
      )}
    </Mulai.Provider>
  )
}
