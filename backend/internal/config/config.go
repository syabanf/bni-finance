package config

import (
	"bufio"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Port           string
	DatabaseURL    string
	AllowedOrigins []string
	ReadTimeout    time.Duration
	WriteTimeout   time.Duration
	IdleTimeout    time.Duration

	// JWTSecret signs session tokens. Required — the API has no other way to
	// authenticate a caller.
	JWTSecret string
	TokenTTL  time.Duration

	// UploadDir holds payment proofs on the local filesystem.
	UploadDir     string
	MaxUploadSize int64

	// BNI Visitor Management, the upstream for member and chapter data. The
	// token may also live in app_settings, which takes precedence.
	BNIVMURL   string
	BNIVMToken string

	// Paper.id: pushes invoices and receives payment callbacks. Credentials are
	// secrets: server-side only, never in a VITE_* variable.
	PaperIDBaseURL      string
	PaperIDClientID     string
	PaperIDClientSecret string
	// PaperIDCallbackOpen membuat webhook Paper.id menerima callback TANPA
	// token. Dipakai saat mendaftarkan dan menguji callback di dashboard
	// Paper.id, sebelum PAPER_ID_COMPANY_ID terisi.
	//
	// Bawaannya false, dan itu harus tetap begitu. Endpoint ini duduk di luar
	// middleware autentikasi, jadi menyalakannya berarti siapa pun yang tahu
	// alamatnya bisa menandai invoice lunas tanpa uang pernah masuk.
	PaperIDCallbackOpen bool
	// PaperIDCompanyID adalah id perusahaan di Paper.id, satu-satunya kredensial
	// callback: dashboard mengirimnya di header Paper-Company-Id (centang "Kirim
	// paper company id") karena webhook Paper.id tidak membawa tanda tangan.
	// Kosong = webhook menolak semua callback.
	PaperIDCompanyID string

	// BlackboxSize is how many integration calls the in-memory recorder keeps,
	// and how many rows the blackbox page reads back at once.
	BlackboxSize int

	// BlackboxRetain membatasi berapa banyak baris riwayat integrasi disimpan
	// di database. Tanpa batas, tabelnya tumbuh selamanya — tiap penerbitan
	// invoice menambah dua baris dan tidak ada yang pernah menghapusnya.
	BlackboxRetain int

	// ResendAPIKey adalah kunci REST Resend (diawali "re_"). Kosong = fitur
	// yang butuh email menjawab 503; aplikasinya tetap berjalan.
	ResendAPIKey string
	// MailFrom adalah pengirim, boleh "Nama <alamat@domain>". Domainnya harus
	// sudah diverifikasi di Resend.
	MailFrom string
	// MailAktif menyalakan email aplikasi. Bawaannya mati sejak 3 Desember
	// 2026: invoice dikirim lewat Paper.id, dan email aplikasi (OTP, reset kata
	// sandi, pemberitahuan renewal ke MC) ditunda dulu. Kunci Resend boleh
	// tetap terisi; MAIL_AKTIF=true menyalakannya lagi tanpa ubah kode.
	MailAktif bool
	// AppBaseURL adalah alamat aplikasi web, dipakai merakit tautan di email.
	//
	// Dari konfigurasi, bukan dari header Host permintaan: Host bisa dipalsukan,
	// dan tautan reset yang dirakit darinya akan mengirim token sah ke domain
	// penyerang lewat email yang tampak resmi karena memang dari kita.
	AppBaseURL string

	// Seed credentials create the first administrator on an empty users table,
	// so a fresh database is reachable without hand-writing a password hash.
	SeedAdminEmail    string
	SeedAdminPassword string
	SeedAdminName     string

	// QuickLoginEmails allows those accounts to sign in WITHOUT a password, for
	// demos and local development. Empty (the default) disables the feature.
	//
	// It is a list of emails rather than an on/off switch on purpose: a boolean
	// would turn every account passwordless the moment someone set it in
	// production. You must name the accounts you are willing to expose.
	QuickLoginEmails []string

	// MetricsToken guards /metrics when set. Empty leaves the endpoint open —
	// see internal/metrics.Handler for why that is the default.
	MetricsToken string

	// DocsPublic membuka /docs dan /openapi.* tanpa login.
	//
	// Bawaannya mengikuti APP_BASE_URL: terbuka di mesin pengembang, tertutup
	// begitu aplikasi menunjuk domain sungguhan. Dokumentasi itu memuat daftar
	// lengkap endpoint, dan situs produksi tidak perlu membagikannya ke setiap
	// pengunjung. DOCS_PUBLIC=true membukanya kembali.
	DocsPublic bool

	// DBMaxConns membatasi ukuran connection pool. 0 = DefaultMaxConns.
	// Naikkan bila db_pool_acquire_empty_total di /metrics terus bertambah.
	DBMaxConns int

	// RedisURL menyalakan cache, pembatas login, dan kunci tugas berkala yang
	// dibagi antar replika. Kosong berarti satu instance tanpa Redis.
	RedisURL string
}

// Load reads configuration from the environment, first pulling in a .env file
// if present (tiny loader — avoids a dependency just for local DX).
func Load() (Config, error) {
	loadDotEnv(".env")

	cfg := Config{
		Port:           envOr("PORT", "8080"),
		DatabaseURL:    os.Getenv("DATABASE_URL"),
		AllowedOrigins: splitAndTrim(envOr("ALLOWED_ORIGINS", "*")),
		ReadTimeout:    15 * time.Second,
		WriteTimeout:   30 * time.Second,
		IdleTimeout:    60 * time.Second,

		JWTSecret: os.Getenv("JWT_SECRET"),
		TokenTTL:  durationOr("TOKEN_TTL", 12*time.Hour),

		UploadDir:     envOr("UPLOAD_DIR", "./uploads"),
		MaxUploadSize: bytesOr("MAX_UPLOAD_SIZE", 5<<20), // 5 MiB

		BNIVMURL:   envOr("BNI_VM_URL", "https://www.bni-vh.com/api/external/v1"),
		BNIVMToken: strings.TrimSpace(os.Getenv("BNI_VM_TOKEN")),

		PaperIDBaseURL:      envOr("PAPER_ID_BASE_URL", "https://open-api.paper.id"),
		PaperIDClientID:     strings.TrimSpace(os.Getenv("PAPER_ID_CLIENT_ID")),
		PaperIDClientSecret: strings.TrimSpace(os.Getenv("PAPER_ID_CLIENT_SECRET")),
		PaperIDCallbackOpen: boolOr("PAPER_ID_CALLBACK_OPEN", false),
		PaperIDCompanyID:    strings.TrimSpace(os.Getenv("PAPER_ID_COMPANY_ID")),

		BlackboxSize:   int(bytesOr("BLACKBOX_SIZE", 200)),
		BlackboxRetain: int(bytesOr("BLACKBOX_RETAIN", 10_000)),

		ResendAPIKey: strings.TrimSpace(os.Getenv("RESEND_API_KEY")),
		MailFrom:     strings.TrimSpace(os.Getenv("MAIL_FROM")),
		MailAktif:    boolOr("MAIL_AKTIF", false),
		AppBaseURL:   envOr("APP_BASE_URL", "http://localhost:5173"),

		SeedAdminEmail:    strings.TrimSpace(os.Getenv("SEED_ADMIN_EMAIL")),
		SeedAdminPassword: os.Getenv("SEED_ADMIN_PASSWORD"),
		SeedAdminName:     envOr("SEED_ADMIN_NAME", "Administrator"),

		QuickLoginEmails: splitAndTrim(os.Getenv("AUTH_QUICK_LOGIN")),
		MetricsToken:     strings.TrimSpace(os.Getenv("METRICS_TOKEN")),
		DBMaxConns:       int(bytesOr("DB_MAX_CONNS", 0)),
		RedisURL:         strings.TrimSpace(os.Getenv("REDIS_URL")),
	}

	cfg.DocsPublic = boolOr("DOCS_PUBLIC", Lokal(cfg.AppBaseURL))

	if cfg.DatabaseURL == "" {
		return cfg, fmt.Errorf("DATABASE_URL wajib diisi (lihat .env.example)")
	}
	if cfg.JWTSecret == "" {
		return cfg, fmt.Errorf("JWT_SECRET wajib diisi — buat dengan: openssl rand -base64 48")
	}
	return cfg, nil
}

// HasSeedAdmin reports whether both seed credentials were supplied. Half a pair
// is a misconfiguration worth surfacing rather than silently ignoring.
func (c Config) HasSeedAdmin() bool {
	return c.SeedAdminEmail != "" && c.SeedAdminPassword != ""
}

func durationOr(key string, fallback time.Duration) time.Duration {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		return fallback
	}
	return d
}

func bytesOr(key string, fallback int64) int64 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func splitAndTrim(s string) []string {
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// loadDotEnv sets any KEY=VALUE pairs from path that aren't already in the
// environment. Real env vars always win.
func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, found := strings.Cut(line, "=")
		if !found {
			continue
		}
		key = strings.TrimSpace(key)
		value = strings.Trim(strings.TrimSpace(value), `"'`)
		if _, exists := os.LookupEnv(key); !exists {
			_ = os.Setenv(key, value)
		}
	}
}

// boolOr membaca sakelar dari environment.
//
// GAGAL KE NILAI BAWAAN, bukan ke true. Nilai yang tidak bisa dibaca seperti
// "yes" atau "aktif" berarti sakelarnya tidak menyala, dan untuk sakelar yang
// melemahkan keamanan itu arah gagal yang benar: yang salah ketik mendapati
// fiturnya tidak jalan, bukan mendapati pintunya terbuka tanpa ia tahu.
func boolOr(key string, bawaan bool) bool {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return bawaan
	}
	v, err := strconv.ParseBool(raw)
	if err != nil {
		return bawaan
	}
	return v
}

// Lokal melaporkan URL ini menunjuk mesin yang sama.
//
// Dipakai memperingatkan konfigurasi yang tampak benar dari sisi server tapi
// menghasilkan tautan mati di kotak masuk penerimanya: APP_BASE_URL localhost
// sementara pengiriman email menyala berarti email TERKIRIM, log bersih, dan
// penerimanya menekan tautan yang tidak bisa dibuka di perangkatnya.
func Lokal(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return false
	}
	host := u.Hostname()
	return host == "localhost" || host == "127.0.0.1" || host == "::1" || host == ""
}

// PengirimSedomain melaporkan alamat pengirim email berada di domain yang sama
// dengan aplikasinya, atau di subdomainnya (mail.contoh.id untuk contoh.id,
// dan sebaliknya).
//
// Email dari satu domain yang tautannya menuju domain lain adalah pola khas
// phishing. Penerima yang menekan "laporkan phishing" pada satu email seperti
// itu cukup untuk membuat Google Safe Browsing menandai seluruh situs, dan
// Chrome lalu menutupnya dengan halaman peringatan merah bagi semua orang.
//
// APP_BASE_URL lokal selalu lolos: di mesin pengembang tautannya memang tidak
// menuju domain pengirim, dan untuk itu sudah ada peringatannya sendiri.
func PengirimSedomain(mailFrom, baseURL string) bool {
	if Lokal(baseURL) {
		return true
	}
	u, err := url.Parse(strings.TrimSpace(baseURL))
	if err != nil {
		return false
	}
	situs := strings.ToLower(u.Hostname())

	alamat := strings.TrimSpace(mailFrom)
	if i := strings.LastIndex(alamat, "<"); i >= 0 {
		alamat = strings.TrimSuffix(alamat[i+1:], ">")
	}
	_, pengirim, ada := strings.Cut(alamat, "@")
	pengirim = strings.ToLower(strings.TrimSpace(pengirim))
	if !ada || pengirim == "" || situs == "" {
		return false
	}
	return pengirim == situs ||
		strings.HasSuffix(pengirim, "."+situs) ||
		strings.HasSuffix(situs, "."+pengirim)
}
