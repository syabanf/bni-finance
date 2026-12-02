// Command api serves the BNI Finance API: CRUD for every resource, local
// accounts, file uploads, and the public payment page.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/api"
	"github.com/syabanf/bni-finance/backend/internal/audit"
	"github.com/syabanf/bni-finance/backend/internal/auth"
	"github.com/syabanf/bni-finance/backend/internal/blackbox"
	"github.com/syabanf/bni-finance/backend/internal/businessfield"
	"github.com/syabanf/bni-finance/backend/internal/cache"
	"github.com/syabanf/bni-finance/backend/internal/chapter"
	"github.com/syabanf/bni-finance/backend/internal/config"
	"github.com/syabanf/bni-finance/backend/internal/dashboard"
	"github.com/syabanf/bni-finance/backend/internal/database"
	"github.com/syabanf/bni-finance/backend/internal/importer"
	"github.com/syabanf/bni-finance/backend/internal/invoice"
	"github.com/syabanf/bni-finance/backend/internal/kurs"
	"github.com/syabanf/bni-finance/backend/internal/mailer"
	"github.com/syabanf/bni-finance/backend/internal/member"
	"github.com/syabanf/bni-finance/backend/internal/metrics"
	"github.com/syabanf/bni-finance/backend/internal/paperid"
	"github.com/syabanf/bni-finance/backend/internal/payment"
	"github.com/syabanf/bni-finance/backend/internal/period"
	"github.com/syabanf/bni-finance/backend/internal/proof"
	"github.com/syabanf/bni-finance/backend/internal/reminder"
	"github.com/syabanf/bni-finance/backend/internal/renewal"
	"github.com/syabanf/bni-finance/backend/internal/report"
	"github.com/syabanf/bni-finance/backend/internal/settings"
	"github.com/syabanf/bni-finance/backend/internal/sync"
	"github.com/syabanf/bni-finance/backend/internal/upload"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	// httpx.Fail logs unexpected causes through the default logger, so point it
	// at ours before serving anything.
	slog.SetDefault(log)

	if err := run(log); err != nil {
		log.Error("server berhenti", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	signer, err := auth.NewSigner(cfg.JWTSecret, cfg.TokenTTL)
	if err != nil {
		return err
	}

	uploads, err := upload.NewStore(cfg.UploadDir, cfg.MaxUploadSize)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, err := database.NewPool(ctx, cfg.DatabaseURL, cfg.DBMaxConns)
	if err != nil {
		return err
	}
	defer pool.Close()
	log.Info("terhubung ke database")

	// Redis dibagi seluruh replika API. Tanpa REDIS_URL, rdb bernilai nil dan
	// setiap pemakainya kembali ke perilaku satu instance.
	rdb, err := cache.Buka(ctx, cfg.RedisURL, log)
	if err != nil {
		return err
	}
	defer rdb.Close()
	if rdb != nil {
		log.Info("redis dipakai untuk cache, pembatas login, dan giliran worker")
	}

	// One recorder shared by every integration, so the blackbox page shows all
	// traffic in a single timeline.
	//
	// Riwayatnya disimpan ke Postgres: pertanyaan yang benar-benar diajukan
	// orang — "invoice ini dikirim kapan, dan Paper.id menjawab apa" — hampir
	// selalu datang berhari-hari setelah prosesnya di-restart.
	recorder := blackbox.New(cfg.BlackboxSize).
		WithStore(blackbox.NewRepository(pool, cfg.BlackboxRetain), log)

	// Metrics. The registry is per-process and passed explicitly rather than
	// kept in a package global, so tests get a clean one each time.
	reg := metrics.NewRegistry()
	metrics.RegisterRuntime(reg)
	metrics.RegisterPool(reg, func() metrics.PoolStats { return pool.Stat() })

	// The blackbox keeps the last N calls; these counters survive it and can
	// raise an alert, which a ring buffer cannot.
	integrationMetrics := metrics.NewIntegrations(reg)
	recorder.WithObserver(func(c blackbox.Call) {
		integrationMetrics.Record(c.Integration, c.Direction, c.Success, c.Duration.Seconds())
	})

	// Wire: repository → service → handler, one chain per resource.
	surat := mailer.New(mailer.Config{APIKey: cfg.ResendAPIKey, From: cfg.MailFrom})
	if !surat.Siap() {
		// Peringatan, bukan galat fatal: aplikasinya tetap berguna tanpa email,
		// hanya fitur yang membutuhkannya yang menjawab 503 dengan pesan jelas.
		log.Warn("email belum dikonfigurasi, reset kata sandi, OTP, dan pemberitahuan renewal ke MC tidak akan berfungsi",
			"perlu", "RESEND_API_KEY dan MAIL_FROM")
	} else if config.Lokal(cfg.AppBaseURL) {
		// Pengiriman email menyala TAPI tautannya menunjuk localhost.
		//
		// Kombinasi itu hampir selalu salah di luar mesin pengembang, dan
		// gagalnya di tempat yang tidak terlihat dari sini: emailnya TERKIRIM,
		// pengirimnya melihat "berhasil", dan yang menerima menekan tautan yang
		// mati di perangkatnya. Tidak ada galat yang muncul di log mana pun —
		// hanya orang yang tidak bisa masuk dan tidak tahu kenapa.
		log.Warn("APP_BASE_URL menunjuk localhost padahal pengiriman email aktif — "+
			"tautan reset yang dikirim TIDAK akan bisa dibuka penerimanya",
			"app_base_url", cfg.AppBaseURL)
	} else if !config.PengirimSedomain(cfg.MailFrom, cfg.AppBaseURL) {
		// Pengirim dan tautan beda domain: email tetap terkirim, dan yang
		// tersisa hanya peringatan ini. Lihat config.PengirimSedomain untuk
		// risikonya. Pengiriman sempat dimatikan di sini, lalu dinyalakan
		// lagi supaya OTP dan reset kata sandi bisa diuji sebelum domain
		// pengirimnya diganti.
		log.Warn("domain MAIL_FROM berbeda dari APP_BASE_URL: email seperti ini mudah dilaporkan "+
			"sebagai phishing; ganti MAIL_FROM ke alamat di domain aplikasinya",
			"mail_from", cfg.MailFrom, "app_base_url", cfg.AppBaseURL)
	}
	authSvc := auth.NewService(auth.NewRepository(pool), signer, cfg.QuickLoginEmails...).
		PakaiPengirimEmail(surat)
	if rdb != nil {
		authSvc.PakaiPembatas(auth.NewPembatasBersama(rdb))
	}

	// Passwordless sign-in is a deliberate hole in authentication. Say so at
	// every start, naming the accounts, so it can never be on unnoticed.
	if authSvc.QuickLoginEnabled() {
		log.Warn("QUICK LOGIN AKTIF — akun berikut bisa masuk tanpa kata sandi; jangan dipakai di produksi",
			"akun", strings.Join(cfg.QuickLoginEmails, ", "))
	}

	if cfg.HasSeedAdmin() {
		created, err := authSvc.EnsureSeedAdmin(ctx, cfg.SeedAdminEmail, cfg.SeedAdminPassword, cfg.SeedAdminName)
		if err != nil {
			return err
		}
		if created {
			log.Info("admin awal dibuat", "email", cfg.SeedAdminEmail)
		}
	}

	paperSvc := paperid.NewService(paperid.NewRepository(pool),
		cfg.PaperIDBaseURL, cfg.PaperIDClientID, cfg.PaperIDClientSecret,
		cfg.PaperIDCompanyID, recorder).
		IzinkanCallbackTanpaToken(cfg.PaperIDCallbackOpen)
	if cfg.PaperIDCallbackOpen {
		// Diucapkan di setiap start, dengan akibatnya disebut utuh.
		//
		// Sakelar sementara yang dipasang untuk satu sore pengujian adalah
		// sakelar yang paling mudah tertinggal menyala, dan yang tertinggal di
		// sini membiarkan siapa pun yang tahu alamat callback menandai invoice
		// lunas tanpa uang pernah masuk.
		log.Warn("WEBHOOK PAPER.ID TERBUKA TANPA KREDENSIAL — siapa pun yang tahu alamatnya "+
			"bisa menandai invoice lunas; matikan PAPER_ID_CALLBACK_OPEN sebelum dipakai sungguhan",
			"endpoint", "/api/v1/webhooks/paperid/*")
	}

	settingsSvc := settings.NewService(settings.NewRepository(pool)).PakaiCache(rdb)
	if dinyalakan, err := settingsSvc.AktifkanRincianSekali(ctx); err != nil {
		log.Error("rincian biaya bawaan tidak bisa dinyalakan", "error", err)
	} else if dinyalakan {
		log.Info("rincian biaya per komponen dinyalakan sekali; harga kini mengikuti komponen")
	}
	chapterSvc := chapter.NewService(chapter.NewRepository(pool)).PakaiCache(rdb)
	dashboardSvc := dashboard.NewService(dashboard.NewRepository(pool)).PakaiCache(rdb)
	// Invoice dan pembayaran mengubah dua angka tersimpan sekaligus: ringkasan
	// dashboard dan tunggakan per chapter.
	angkaBerubah := func(ctx context.Context) {
		dashboardSvc.Kedaluwarsakan(ctx)
		chapterSvc.KedaluwarsakanAngka(ctx)
	}

	invoiceSvc := invoice.NewService(invoice.NewRepository(pool)).SetelahTulis(angkaBerubah)

	handler := api.NewHandler(log, cfg, signer, api.Services{
		Auth:      authSvc,
		Invoice:   invoiceSvc,
		Payment:   payment.NewService(payment.NewRepository(pool)).SetelahTulis(angkaBerubah),
		Member:    member.NewService(member.NewRepository(pool)),
		Chapter:   chapterSvc,
		Settings:  settingsSvc,
		Audit:     audit.NewService(audit.NewRepository(pool)),
		Dashboard: dashboardSvc,
		Report:    report.NewService(report.NewRepository(pool)),
		Upload:    uploads,
		Sync: sync.NewService(sync.NewRepository(pool), cfg.BNIVMURL, cfg.BNIVMToken, recorder).
			SetelahJalan(chapterSvc.Kedaluwarsakan),
		Importer: importer.NewService(importer.NewRepository(pool)).
			SetelahTerapkan(chapterSvc.Kedaluwarsakan),
		Renewal: renewal.NewService(renewal.NewRepository(pool), surat, cfg.AppBaseURL).
			SetelahDiterima(renewal.PenagihDari(invoiceSvc, paperSvc)),
		Period:   period.NewService(period.NewRepository(pool)),
		Bidang:   businessfield.NewService(businessfield.NewRepository(pool)),
		Proof:    proof.NewService(proof.NewRepository(pool)).SetelahTulis(angkaBerubah),
		PaperID:  paperSvc,
		Blackbox: recorder,
		Metrics:  reg,
	}, pool.Ping)

	srv := &http.Server{
		Addr:         ":" + cfg.Port,
		Handler:      handler,
		ReadTimeout:  cfg.ReadTimeout,
		WriteTimeout: cfg.WriteTimeout,
		IdleTimeout:  cfg.IdleTimeout,
	}

	// Worker pengingat berjalan sebagai goroutine di proses yang sama, dan
	// berhenti saat context aplikasi dibatalkan — sama seperti server-nya.
	//
	// Bawaannya MATI (app_settings.reminder_worker_enabled = false). Worker ini
	// mengirim pesan sungguhan ke member dan membakar nomor invoice Paper.id
	// secara permanen, jadi menyalakannya harus keputusan sadar, bukan efek
	// samping dari sebuah deploy.
	workerCtx, hentikanWorker := context.WithCancel(ctx)
	defer hentikanWorker()
	go reminder.NewWorker(
		reminder.NewRepository(pool),
		reminder.NewPaperPengirim(paperSvc),
		log,
	).Jalankan(workerCtx)

	// Invoice terkirim yang lewat jatuh tempo ditandai overdue saat start, lalu
	// tiap 15 menit. Sebelumnya hanya browser yang menulis status itu.
	go invoice.NewWorker(invoice.NewRepository(pool), log).
		SetelahMenandai(angkaBerubah).
		Jalankan(workerCtx)

	// Kurs pajak KMK diperiksa saat start lalu setiap 6 jam (30 menit setelah gagal); kurs USD di
	// fee_settings mengikutinya kecuali app_settings.kurs_kmk_otomatis = false.
	// Melewati settings.Service supaya Rupiah ikut diturunkan ulang dari USD.
	//
	// Dengan beberapa replika, hanya yang pertama mengambil giliran dalam 25
	// menit yang memeriksa. Worker pengingat tidak butuh ini: ia sudah memakai
	// advisory lock Postgres.
	go kurs.NewWorker(settingsSvc, log).
		HanyaSatuReplika(func(ctx context.Context) bool {
			// Lebih pendek dari selang ulang 30 menit, supaya replika yang gagal
			// membaca sumbernya bisa mencoba lagi pada gilirannya sendiri.
			return rdb.Sekali(ctx, "kurs:giliran", 25*time.Minute)
		}).
		Jalankan(workerCtx)

	errCh := make(chan error, 1)
	go func() {
		log.Info("server berjalan",
			"port", cfg.Port,
			"uploads", uploads.Dir())
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		log.Info("mematikan server…")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	}
}
