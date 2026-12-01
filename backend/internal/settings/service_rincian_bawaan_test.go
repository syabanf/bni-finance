package settings

import (
	"context"
	"testing"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/httpx"
)

// storeDenganApp menambah app_settings di memori pada storePalsu.
type storeDenganApp struct {
	storePalsu
	app map[string]string
}

func (s *storeDenganApp) GetApp(_ context.Context, key string) (*domain.AppSetting, error) {
	v, ok := s.app[key]
	if !ok {
		return nil, httpx.ErrNotFound
	}
	return &domain.AppSetting{Key: key, Value: v}, nil
}

func (s *storeDenganApp) SetApp(_ context.Context, key, value string) (*domain.AppSetting, error) {
	s.app[key] = value
	return &domain.AppSetting{Key: key, Value: value}, nil
}

// Rincian dinyalakan sekali saat server menyala, harga ikut diturunkan dari
// komponen, dan restart berikutnya tidak menyalakannya lagi bila admin sudah
// mematikannya.
func TestAktifkanRincianSekali(t *testing.T) {
	st := &storeDenganApp{storePalsu: storePalsu{fees: biayaLama()}, app: map[string]string{}}
	svc := NewService(st)
	ctx := context.Background()

	dinyalakan, err := svc.AktifkanRincianSekali(ctx)
	if err != nil || !dinyalakan {
		t.Fatalf("panggilan pertama: dinyalakan=%v err=%v", dinyalakan, err)
	}
	f := st.fees
	if !f.Rincian.Aktif {
		t.Fatal("rincian harus aktif setelah migrasi")
	}
	// Kurs 16.000: renewal = Membership 10.381.280 + VAT 1.141.920.
	if f.RenewalFee != 11_523_200 || f.RenewalFeeUSD != 720.20 {
		t.Errorf("renewal harus mengikuti komponen: Rp %d, $%.2f", f.RenewalFee, f.RenewalFeeUSD)
	}
	// Pendaftaran = 2.880.000 + 10.381.280 + 1.458.720 + training 500.000.
	if f.RegistrationFee != 15_220_000 || f.RegistrationFeeUSD != 920 {
		t.Errorf("pendaftaran harus mengikuti komponen: Rp %d, $%.2f", f.RegistrationFee, f.RegistrationFeeUSD)
	}

	// Admin mematikannya; restart tidak boleh menyalakannya lagi.
	st.fees.Rincian.Aktif = false
	dinyalakan, err = svc.AktifkanRincianSekali(ctx)
	if err != nil || dinyalakan || st.fees.Rincian.Aktif {
		t.Fatalf("panggilan kedua harus diam: dinyalakan=%v aktif=%v err=%v", dinyalakan, st.fees.Rincian.Aktif, err)
	}
}
