import { KelolaPeriode } from "@/features/renewal/components/KelolaPeriode";
import { useAsync } from "@/hooks/useAsync";
import { periodService } from "@/services";
import { BidangUsahaPanel } from "./BidangUsahaPanel";

/**
 * Tab Master Data di Pengaturan: periode renewal dan bidang usaha di satu
 * tempat. Chapter punya halamannya sendiri karena datanya ikut sinkron BNI VM.
 */
export function MasterData() {
  const periode = useAsync(() => periodService.list(), []);
  return (
    <div className="space-y-5" data-tour="master-data">
      {/* Dipasang setelah daftar termuat: saran periode berikutnya dihitung
          dari daftar itu saat formulir pertama kali dibuka. */}
      {periode.data && (
        <KelolaPeriode
          open
          sebagaiHalaman
          onClose={() => {}}
          periode={periode.data ?? []}
          onBerubah={() => periode.reload()}
        />
      )}
      <BidangUsahaPanel />
    </div>
  );
}
