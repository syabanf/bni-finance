# BNI Finance Hub — Ringkasan Sistem

Satu dokumen untuk memahami keseluruhan sistem: apa isinya, cara menjalankannya, di mana
batas keamanannya, dan hal-hal yang pernah menggigit di lapangan.

Dokumen ini **ringkasan**, bukan pengganti. Rujukan mendalam ada di bagian
[Peta dokumen](#peta-dokumen) di bawah.

---

## 1. Apa ini

Platform pengelolaan **invoice keanggotaan BNI** — pendaftaran dan
perpanjangan tahunan. Data member ditarik dari BNI Visitor Management, invoice diterbitkan
ke **Paper.id**, pembayaran masuk lewat webhook, dan
seluruhnya terekam dengan jejak audit.

| Lapisan | Pilihan |
|---|---|
| Frontend | Vite 5 · React 18 · TypeScript · Tailwind 3 · React Router 6 · PWA |
| Backend | Go 1.25, pustaka standar (satu dependensi: `pgx/v5`) |
| Database | Postgres 14+ — skema di [`db/init.sql`](../db/init.sql) |
| Autentikasi | JWT HS256 + PBKDF2, seluruhnya stdlib Go |
| Pembayaran | Paper.id |
| Hosting | Vercel (frontend) · backend server-side terpisah |

---

## 2. Dua sumber data

Aplikasi bisa berjalan **tanpa backend sama sekali**. Pilihannya lewat tombol
_Sumber Data_ di **Alat Teknis → Integrasi & Sumber Data**, dan di bawah form
login.

| Mode | Data | Untuk |
|---|---|---|
| **Data Contoh** | Store in-memory di browser | Demo, pengembangan UI, eksplorasi |
| **Backend API** | Postgres lewat REST API Go | Pengembangan nyata, staging, produksi |

Pilihan tersimpan di browser, jadi berpindah tidak perlu menjalankan ulang dev server.
`VITE_USE_MOCK` hanya menentukan nilai **awal** untuk browser yang belum pernah memilih.

> Di host yang terdaftar di `VITE_API_HOSTS` (produksi: `bnisystem.id`) sumber datanya
> terkunci ke Backend API. Pemilihnya tidak tampil di halaman login maupun di halaman
> Integrasi, dan pilihan Data Contoh yang tersimpan di browser diabaikan.

> Pemilih itu sengaja juga ada di halaman login. Kalau backend mati saat mode API, login
> adalah satu-satunya layar yang bisa dijangkau — tanpa tombol di sana Anda terkunci.

**Seluruh fitur hidup di kedua mode**, termasuk Konsol API dan Blackbox. Di Data Contoh,
59 endpoint dijawab di browser oleh store mock dan panggilan integrasi direkam oleh
perekam blackbox versi browser dengan bentuk rekaman yang identik.

---

## 3. Menjalankan

### Data Contoh — tanpa backend

```bash
npm install
npm run setup      # buat .env.local + backend/.env, rahasia dibangkitkan
npm run dev        # http://localhost:5173
```

Masuk dengan kredensial apa pun, atau tekan tombol **Masuk Cepat**.

`npm run setup` menyalin kedua `.env.example` lalu membangkitkan `JWT_SECRET`
dan kata sandi admin awal. Kredensial pihak ketiga
dibiarkan kosong — fitur terkait menjawab 503 dengan pesan jelas sampai diisi.
Berkas yang sudah ada tidak pernah ditimpa.

### Backend API

```bash
# 1. database + backend
cd backend
cp .env.example .env      # isi DATABASE_URL + JWT_SECRET
make db-reset             # skema, lalu data contoh dari db/seeds/ (lokal saja)
make run                  # http://localhost:8080

# 2. frontend (terminal lain)
cd ..
echo "VITE_API_URL=http://localhost:8080" >> .env.local
npm run dev
```

Lalu pilih **Backend API** pada pemilih _Sumber Data_. Admin pertama dibuat otomatis dari
`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` saat tabel `users` masih kosong.

---

## 4. Arsitektur

Dependensi mengalir satu arah: **presentation → application → data**. Halaman tidak pernah
tahu dari mana data berasal — hanya bergantung pada _interface_ repository.

```
src/
├── app/            Composition root: router & providers
├── types/          Domain models (Invoice, Member, Chapter, Payment, …)
├── services/       Data layer
│   ├── types.ts        Repository INTERFACES (kontrak)
│   ├── dataSource.ts   Sumber data aktif, bisa ditukar runtime
│   ├── index.ts        Pilih implementasi berdasarkan dataSource
│   ├── mock/           In-memory (seed, store, mockApi, blackbox)
│   └── api/            HTTP → backend Go
├── hooks/          Application layer (useAsync, …)
├── components/     ui/ (design system) · layout/
└── features/       Presentation — satu folder per domain

backend/            REST API Go
db/                 Skema Postgres + data contoh
```

Aturan yang dijaga: halaman **tidak pernah** mengimpor dari `services/mock/` atau
`services/api/` secara langsung — selalu lewat `@/services` atau `@/services/appSettings`.
Melanggarnya pernah membuat halaman Pengaturan menembak backend saat mode mock.

---

## 5. Alur bisnis invoice

```
Draft ──Terbitkan──▶ Outstanding ──pembayaran──▶ Lunas
  │                       │
  └──────Batalkan─────────┴──▶ Dibatalkan
```

Yang terjadi saat **Terbitkan** bergantung pada `self_payment_mode`:

Invoice didorong ke Paper.id, link bayar & PDF disimpan, kanal Email/WhatsApp
dijalankan, status → `sent`. Pembayaran mandiri lewat Xendit sudah dihapus —
member membayar di halaman Paper.id.

Invoice dan baris audit pertamanya ditulis dalam **satu transaksi** — tidak ada invoice
tanpa jejak.

### Pengiriman ke member

Kanal Email/WhatsApp adalah **kebijakan server**, dibaca dari `app_settings`, bukan pilihan
per-klik. Alasannya: penerbitan terjadi massal lewat tiga jalur (tombol Terbitkan, aksi
massal, "buat + kirim"). Bila tiap pemanggil harus menyertakan flagnya, satu jalur yang
lupa akan berhenti mengantar ke member sambil tetap melaporkan sukses.

Member tanpa alamat email dilewati untuk kanal email; WhatsApp tetap jalan.

---

## 6. API

**59 endpoint**, terbagi per tag:

| Tag | Jml | Tag | Jml |
|---|---|---|---|
| Auth | 11 | Pengaturan | 6 |
| Invoice | 7 | Member | 6 |
| Pembayaran | 5 | Chapter | 5 |
| Paper.id | 5 | Sistem | 5 |
| Publik | 3 | Unggahan | 2 |
| Blackbox | 2 | Dashboard | 1 |
| Sinkronisasi | 1 | | |

Respons memakai **camelCase** identik dengan tipe di `src/types`, jadi bisa dikonsumsi
klien TypeScript tanpa lapisan pemetaan.

### Tiga tingkat akses

| Tingkat | Cakupan |
|---|---|
| **Publik** | Login, halaman bayar, webhook, dokumentasi, health |
| **Login** | Semua pembacaan |
| **Admin** | Semua penulisan |

Cek peran di UI hanya menyembunyikan tombol — batas sebenarnya ada di backend.

### Dokumentasi & alat

| Alat | Lokasi | Isi |
|---|---|---|
| Halaman `/docs` | Backend, mis. `http://localhost:8080/docs` | Referensi lengkap, tanpa CDN |
| `/openapi.yaml` · `/openapi.json` | Backend | Spesifikasi OpenAPI 3.1 |
| **Konsol API** | Aplikasi → Alat Teknis | Postman built-in; body berupa form berlabel |
| **Blackbox** | Aplikasi → Alat Teknis | Rekaman tiap panggilan integrasi, dua arah |
| **`/metrics`** | Backend | Metrik Prometheus — lihat bagian di bawah |

Daftar endpoint Konsol API **dibangkitkan dari spesifikasi** (`npm run api-collection`,
ikut jalan pada `npm run build`), jadi tidak bisa melenceng dari route sungguhan. Hasilnya
`src/services/api-collection.json`, dimuat sebagai chunk terpisah saat Konsol API dibuka. Berkas
itu sengaja tidak ditaruh di `public/`, supaya daftar endpoint tidak punya alamat tetap yang bisa
dibuka tanpa login.

`/docs` dan `/openapi.*` hanya terdaftar bila `DOCS_PUBLIC` menyala. Bawaannya mengikuti
`APP_BASE_URL`: terbuka di localhost, dan 404 begitu aplikasi menunjuk domain sungguhan.

Spesifikasinya sendiri dijaga lima tes di `internal/apidocs`, yang memindai sumber dengan
`go/ast` dan membandingkannya dengan `openapi.yaml`:

| Tes | Menangkap |
|---|---|
| `TestEveryRouteIsDocumented` | Route terdaftar tapi tidak terdokumentasi |
| `TestNoPhantomEndpoints` | Terdokumentasi tapi tidak dilayani |
| `TestSpecJSONMatchesYAML` | `openapi.json` basi — lupa `make docs` |
| `TestPublicOperationsAreExplicit` | Rute publik yang tidak menandai `security: []`, dan sebaliknya |
| `TestCORSAllowsEveryRegisteredMethod` | Method yang dipakai router tapi hilang dari allow-list CORS |

---

### Metrik Prometheus

`GET /metrics` menyajikan format eksposisi teks, siap di-scrape.

| Metrik | Tipe | Label |
|---|---|---|
| `http_requests_total` | counter | `method`, `route`, `status` |
| `http_request_duration_seconds` | histogram | `method`, `route` |
| `http_requests_in_flight` | gauge | — |
| `integration_calls_total` | counter | `integration`, `direction`, `outcome` |
| `integration_call_duration_seconds` | histogram | `integration`, `direction` |
| `db_pool_conns_*`, `db_pool_acquire_*` | gauge | — |
| `go_goroutines`, `go_memstats_*`, `go_gc_cycles_total` | gauge | — |

Ditulis tanpa `prometheus/client_golang` — pustaka itu menarik ~10 paket
transitif ke modul yang justru dijaga hanya punya satu dependensi langsung.
Yang dibutuhkan cuma counter, histogram, dan format eksposisi. Konsekuensinya
tidak ada exemplar, native histogram, atau pushgateway; semua scraper membaca
format teks, jadi tak satu pun dari itu diperlukan untuk di-scrape.

**Label `route` memakai POLA route, bukan URL.** `/api/v1/invoices/{id}` adalah
satu series; URL berarti satu series per invoice, dan Prometheus menyimpan
setiap series yang pernah dilihatnya di memori — lalu lintas normal akan
menghabiskan heap scraper sampai mati. Path yang tak cocok route mana pun
dikumpulkan ke `other`, karena path 404 dipilih oleh pemanggil.

**Tidak ada data bisnis di label.** Tidak ada id member, nomor invoice, email,
atau nominal — dijamin konstruksi, bukan konfigurasi, dan dijaga tes.

Metrik integrasi diturunkan dari perekam blackbox, satu-satunya titik yang
sudah dilewati keempat integrasi. Blackbox menyimpan N panggilan terakhir;
counter ini bertahan lebih lama dan bisa memicu alert, yang ring buffer tidak
bisa.

---

## 7. Konfigurasi

### `app_settings` — runtime, bisa diubah dari UI

| Kunci | Arti | Bawaan |
|---|---|---|
| `invoice_draft_days_before` | Draft renewal disusun H-N | `30` |
| `invoice_due_days_after` | Jatuh tempo = terbit + N hari | `30` |
| `paperid_send_email` | Paper.id mengantar invoice via email | `true` |
| `paperid_send_whatsapp` | Paper.id mengantar via WhatsApp | `true` |

Kunci yang belum ada bernilai kosong. Untuk kanal kirim, **hanya `false` yang mematikan** —
invoice yang tidak pernah sampai ke member bukan hasil yang lebih ringan, melainkan
kegagalan diam-diam.

### Variabel lingkungan

**Frontend** — satu-satunya yang boleh ada di sisi klien:

| Berkas | Status | Isi |
|---|---|---|
| `.env.example` | ter-commit | Templat, disalin oleh `npm run setup` |
| `.env.local` | di-gitignore | Env kerja Anda |
| `.env.production` | **ter-commit** | Dimuat `vite build`; tertanam ke bundel publik |

```
VITE_API_URL=http://localhost:8080
VITE_USE_MOCK=true          # hanya nilai awal
```

> `.env.production` pernah menyetel `VITE_USE_MOCK=false` tanpa `VITE_API_URL`
> — tanpa VITE_API_URL. Pengunjung pertama mendarat di mode Backend API yang
> menunjuk ke origin Vercel sendiri, dan karena semua path diarahkan ke
> `index.html`, permintaan API dijawab HTML berstatus 200. Sekarang bawaannya
> Data Contoh, jadi deployment langsung bisa dipakai.

**Backend** (`backend/.env`) — seluruhnya server-side:

```
DATABASE_URL, JWT_SECRET               # wajib
PAPER_ID_CLIENT_ID, PAPER_ID_CLIENT_SECRET, PAPER_ID_COMPANY_ID
BNI_VM_URL, BNI_VM_TOKEN
SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD
AUTH_QUICK_LOGIN                       # kosong = mati
METRICS_TOKEN                          # kosong = /metrics terbuka
```

> ⚠️ **Vite menyisipkan setiap nilai `VITE_*` ke bundel JavaScript publik.** Rahasia apa pun
> di sana bisa dibaca siapa saja yang membuka devtools. `DATABASE_URL` juga menyambung
> sebagai peran tepercaya yang melewati seluruh otorisasi aplikasi — backend hanya boleh
> berjalan sebagai layanan server-side.

### Masuk cepat

`AUTH_QUICK_LOGIN` adalah **daftar email**, bukan saklar on/off. Saklar berarti sekali
dinyalakan di produksi, *semua* akun bisa dimasuki tanpa kata sandi. Kosong = fitur mati
dan endpointnya menjawab 404, sehingga produksi tidak memberi petunjuk bahwa rute itu ada.
Server mencatat peringatan di setiap start selama fitur ini menyala.

---

## 8. Pengujian

```bash
# Frontend
npm run typecheck
npm run build

# Backend — unit, tanpa database
cd backend && make test

# Backend — integration, menembak Postgres sungguhan
make test-integration TEST_DATABASE_URL=postgres://…/bni_finance_dev
```

> ⚠️ Integration test **meng-`TRUNCATE` tabel bisnis** dan menolak database yang namanya
> tidak mengandung `test`/`dev`. Muat ulang `db/init.sql` setelahnya.
> `-p 1` wajib — paket-paketnya berbagi satu database dan Go menjalankan paket berbeda
> secara paralel.

### Uji beban — k6

```bash
brew install k6
BASE_URL=http://127.0.0.1:8123 ADMIN_EMAIL=… ADMIN_PASSWORD=… k6 run loadtest/api.js
```

Tiga skenario berjalan bersamaan, meniru lalu lintas nyata: `baca` (admin
menjelajah, ramping 0→30 VU), `tulis` (penerbitan invoice 10/dtk — jalur yang
dulu punya balapan penomoran), dan `publik` (halaman bayar tanpa token, yang
sekaligus memeriksa tidak ada kontak member yang bocor).

**Threshold-nya menggagalkan run** (exit ≠ 0), jadi skrip ini bisa jadi gerbang
CI: <1% error, p95 per skenario, nol nomor invoice ganda, dan >99% check lulus.
Angkanya sengaja longgar — batas "jelas rusak", bukan target performa; batas
ketat milik pengukuran di perangkat produksi.

Login terjadi sekali di `setup()`, bukan per-VU: 100 VU yang login sendiri-
sendiri berarti 100 PBKDF2 600 ribu iterasi, dan yang terukur jadi hashing.

> Skenario `tulis` benar-benar membuat invoice. Jalankan hanya ke database
> sekali pakai, dan muat ulang `db/init.sql` setelahnya.

#### Baca serentak — 10.000 pengguna

`loadtest/baca-serentak.js` meniru banyak admin, ST, dan MC yang membuka
aplikasi bersamaan (10% admin, 45% ST, 45% MC, jeda baca 1–3 detik). Tidak ada
yang ditulis. Login lewat quick-login di `setup()`, jadi backend uji butuh
`AUTH_QUICK_LOGIN` berisi akun admin seed, `st.beban@uji.local`, dan
`mc.beban@uji.local`. `BASE_URLS` (dipisah koma) membagi pengguna ke beberapa
instance sebagai pengganti load balancer.

```bash
BASE_URLS=http://127.0.0.1:8130,http://127.0.0.1:8131 ADMIN_EMAIL=admin@bni-finance.com \
  VUS=10000 k6 run loadtest/baca-serentak.js
```

Hasil 8 Desember 2026 di satu laptop 10 inti (k6, dua instance API, dan Postgres
di mesin yang sama; Data Contoh; tanpa Redis; pool bawaan 10 koneksi per
instance, sama dengan production):

| Pengguna serentak | Median | p95 | p99 | Gagal (aplikasi) | Permintaan/detik |
| --- | --- | --- | --- | --- | --- |
| 2.000 | 0,6 ms | 6 ms | 50 ms | 0% | 787 |
| 5.000 | 182 ms | 1,95 dtk | 3,1 dtk | 0% | 1.584 |
| 10.000 (2 instance) | 2,9 dtk | 7,3 dtk | 10 dtk | 0% | 1.621 |
| 10.000 (1 instance) | 7,6 dtk | 23,5 dtk | 60 dtk | 1% (timeout `/dashboard/summary`) | 652 |

- Aplikasi tidak pernah menjawab galat. Satu-satunya kegagalan pada 2 instance
  dengan pool 40 adalah `can't assign requested address`: macOS kehabisan port
  lokal di sisi k6.
- Throughput campuran mentok di sekitar 1.600/detik saat CPU API masih ±30%;
  pengukuran per endpoint dengan `ab -c 100` pada SATU instance memberi
  1.758/detik (`/dashboard/summary`) sampai 4.904/detik (`/chapters`). Batas itu
  milik laptop yang menjalankan penguji dan server sekaligus.
- Menaikkan `DB_MAX_CONNS` ke 40 tidak menaikkan throughput. Menambah replika
  menaikkannya 2,5 kali dan menghapus timeout.
- Production memakai Redis untuk ringkasan dashboard dan daftar chapter, jadi
  endpoint terberat di sana lebih ringan daripada di uji ini.

Perbaikan 9 Desember 2026, dari temuan uji di atas:

- **Kueri tren bulanan dashboard** mencocokkan bulan sebagai rentang tanggal,
  bukan `date_trunc(kolom) = bulan`, sehingga `idx_invoices_created_at` dan
  `idx_payments_paid_at` terpakai. Pada 15.000 invoice: 37–53 ms menjadi
  1,5–2,5 ms, dengan hasil identik untuk 12 bulan.
- **Ringkasan dashboard** menggabungkan permintaan serentak berkunci sama
  menjadi satu query (`singleflight`), dan tanpa Redis menyimpan hasilnya 5 detik
  di memori (gugur saat invoice atau pembayaran ditulis lewat instance itu).
- **Replika bawaan** di `docker-compose.yml` naik dari 2 ke 3.

Pembanding binary `main` dan binary baru, bergantian di data yang sama
(15.000 invoice, tanpa Redis, `ab -n 4000 -c 200` ke `/dashboard/summary`):

| Versi | Permintaan/detik | p95 | Gagal |
| --- | --- | --- | --- |
| sebelum | 87–106 | 2,6–2,9 dtk | 0 |
| sesudah | 14.684–20.316 | 11–15 ms | 0 |

Uji 10.000 pengguna penuh tidak bisa diulang dengan andal di laptop pengembang:
saat diulang, proses lain (mesin virtual Docker proyek lain, sinkronisasi berkas)
memakai 460–700% CPU dan load average mencapai 31–63 di 10 inti, sehingga dua
run berkonfigurasi sama berbeda tiga kali lipat. Angka 10.000 pengguna yang
layak dipegang harus diukur dengan penguji di mesin terpisah dari server, ke
staging atau ke production di luar jam kerja.

Dengan 15.000 invoice, `COUNT(*)` untuk total di daftar invoice dan member
menjadi kueri terbanyak di bawah beban (1,5–3 ms sendirian). Data Grow dan Rise
saat ini jauh di bawah ukuran itu; bila tumbuh ke sana, total daftar bisa
dihitung dari tabel ringkasan.

**Tes E2E** (`internal/api/e2e_test.go`) menelusuri seluruh perjalanan lewat HTTP: masuk →
tolak tanpa token → tolak peran user untuk menulis → daftarkan chapter & member → terbitkan
draft → periksa audit → dorong ke Paper.id sungguhan → pastikan member yang ganti nomor
tetap bisa ditagih → periksa blackbox tak memuat kredensial → tolak callback bertoken salah
→ lunasi lewat callback → ulangi tanpa menggandakan → cocokkan dashboard → pastikan halaman
publik tak membocorkan kontak.

Leg Paper.id butuh `PAPER_ID_CLIENT_ID`/`_SECRET`; tanpa itu langkah kirim **dilewati,
bukan dipalsukan** — palsu di sana tidak membuktikan apa pun tentang integrasi yang justru
paling sering patah.

---

## 9. Jebakan yang pernah menggigit

Kumpulan hal yang tidak terlihat dari membaca kode, dan masing-masing pernah memakan waktu.

**Nomor invoice dibakar permanen oleh Paper.id.** Sekali sebuah nomor dipakai, percobaan
berikutnya dijawab 403 *"invoice number sudah dipakai"* selamanya. Penomoran lokal dihitung
dari `COUNT(*)`, jadi setelah database di-truncate atau di-restore dari backup lama,
penomorannya mulai ulang dan bentrok. Gejalanya: 409 pada setiap penerbitan sampai
penomorannya melewati angka yang sudah terbakar.

**`customer.id` terikat kontak di Paper.id.** Paper.id mengunci id itu ke nama/email/telepon
saat pertama melihatnya, lalu menolak id yang sama dengan kontak berbeda —
*"Failed partner doesn't match"*, sebuah 400 yang tidak menyebut kontak sama sekali. Karena
sinkronisasi BNI VM memperbarui nomor telepon secara rutin, referensinya kini memuat digest
pendek dari kontak: berubah kontak → id berubah → Paper.id mendaftarkan customer baru
alih-alih menolak invoice.

**Method HTTP harus ada di allow-list CORS.** `PUT` pernah hilang dari
`Access-Control-Allow-Methods`, sehingga menyimpan setting apa pun dan mengganti kata sandi
tidak pernah bisa dari browser — sementara `curl` dan seluruh handler test lolos, karena
keduanya tidak melakukan preflight. Sekarang dijaga tes yang memindai router.

**`self_payment_mode` membypass Paper.id sepenuhnya.** Kalau menyala, tombol Terbitkan
menjadikan invoice `sent` tanpa pernah memanggil Paper.id. Bukan bug — tapi mudah
membingungkan saat mengira integrasinya rusak.

**Paper.id staging belum tentu benar-benar mengantar.** Respons `201` dengan `status_send`
dikonfirmasi hanya berarti permintaannya diterima. Kalau pesan tidak masuk, tunjukkan
rekaman Blackbox ke Paper.id.

### Harga bisa dirinci per komponen

`fee_settings` menyimpan dua bentuk harga. Bawaannya satu harga Dollar per tipe invoice,
dikalikan kurs. Bila `rincian_aktif` menyala, harga diturunkan dari komponen: Registration
Fee, Membership Fee, VAT, dan Online Training.

- Rincian baru berlaku saat admin menyimpannya dari Pengaturan. Kolomnya ditambahkan
  dengan `rincian_aktif = false`, supaya sebuah deploy tidak mengubah harga.
- Harga per tipe adalah **jumlah baris** yang sudah dibulatkan ke rupiah, bukan total
  Dollar dikalikan kurs. Keduanya bisa berbeda beberapa rupiah.
- Tiap invoice menyimpan rinciannya di kolom `invoices.rincian` saat dibuat, dan hanya bila
  nominalnya sama dengan harga berlaku. Invoice itu dikirim ke Paper.id satu baris per
  komponen.
- Selama invoice masih draft, admin bisa mengganti item lewat Ubah Draft (`rincian` pada
  `PATCH /api/v1/invoices/{id}`). Nominal invoice menjadi jumlah itemnya.
- Bila `denda_aktif` menyala, worker invoice mencatat denda tiap 15 menit di
  `invoices.late_fee` tanpa mengubah nominal. Admin menagihnya lewat
  `POST /api/v1/invoices/{id}/late-fee`, yang menerbitkan dokumen Paper.id baru dan
  menghapus yang lama.

Hitungannya ada di `backend/internal/domain/rincian.go`, dengan cermin di
`src/lib/rincianBiaya.ts` untuk pratinjau di halaman Pengaturan dan mode Data Contoh.
Keduanya harus membulatkan dengan cara yang sama.

### Laporan dihitung dari dua view

Halaman Laporan membaca `GET /api/v1/reports/summary` dan `/reports/detail`. Keduanya
menjumlahkan dari dua view di `db/init.sql`:

| View | Isi |
| --- | --- |
| `v_laporan_invoice` | Invoice yang terhitung ditagih: semua kecuali draft dan batal, lengkap dengan nama member dan chapter |
| `v_laporan_pembayaran` | Pembayaran yang masuk, lengkap dengan tipe dan chapter invoicenya |

Aturan "invoice mana yang terhitung" hanya ditulis di view itu, dan view-nya bisa dibuka
langsung dari psql atau alat BI. Periode dan tipe dikirim sebagai `WHERE`, karena view
tidak menerima parameter. View-nya biasa, bukan materialized, supaya angkanya selalu segar.

Dua jebakan saat mengubah skema di dekatnya:

- `create or replace view` hanya menerima kolom baru di **akhir**.
- `ALTER ... TYPE` pada kolom yang dibaca view ditolak Postgres walau tipenya tidak
  berubah. `db/init.sql` diterapkan ulang tiap deploy, jadi pelebaran kolom uang ke
  `bigint` dijalankan hanya bila tipenya belum `bigint`.

Mode Data Contoh menghitung angka yang sama di browser lewat
`src/features/reports/lib/hitungLaporan.ts`. Aturannya harus tetap sama dengan kedua view.

### Periode konfirmasi renewal adalah master data

Periode di halaman Konfirmasi Renewal dibaca dari tabel `renewal_periods`, dan admin
mengelolanya lewat tombol **Kelola Periode** di halaman itu (`/api/v1/renewal-periods`).
`renewal_requests.period` menunjuk ke `renewal_periods.id` lewat foreign key.

- Server memberi id dari rentang tanggal: `2029-S2`, `2029-S1`, `2029` untuk setahun,
  dan `20290701-20290930` untuk rentang lain. Id tidak berubah walau tanggal atau nama
  diubah, supaya tautan `?periode=` di email yang sudah terkirim tetap berlaku.
- Nama ganda dan rentang yang beririsan ditolak. Periode yang sudah punya permintaan
  konfirmasi tidak bisa dihapus.
- Migrasi mengisi enam semester mulai semester berjalan bila tabelnya kosong, lalu
  memasukkan setiap periode yang sudah dipakai permintaan lama.
- Tes yang mencatat permintaan konfirmasi harus mendaftarkan periodenya dulu dengan
  `testdb.Periode`.

### Alur renewal dari klien

Klien menetapkan alur ini pada 24 November 2026, lalu mengubah langkah 3 dan 4 pada
30 November 2026:

| # | Langkah | Di sistem |
| --- | --- | --- |
| 1 | BNI Global mengirim email ke MC dan ST berisi member yang jatuh tempo | Di luar sistem |
| 2 | Daftar member yang disetujui MC | Konfirmasi Renewal: MC memasukkan daftar dari laporan BNI Connect lalu menjawab (sejak 30 November). ST hanya melihat |
| 3 dan 4 | MC menerima, invoice terbit dan terkirim | Jawaban **Diterima** memanggil `renewal.PenagihDari`: server membuat invoice renewal lalu mengirimnya lewat Paper.id atas nama pribadi |
| 5 | ST memberikan bukti bayar ke finance | **Kirim bukti bayar** di detail invoice (`/payment-proofs`). Admin menyetujui di **Bukti Bayar**, dan persetujuan itulah yang menandai lunas |
| 6 | Pengajuan perpanjangan member (sejak 30 November menggantikan pengajuan ke BNI Global) | Tab **Pengajuan Perpanjangan** di Konfirmasi Renewal (`/renewal?tab=pengajuan`): member aktif dengan `renewal_date` paling lambat 6 bulan lagi. Tanda di `members.extension_submitted_*` berlaku untuk jatuh tempo saat ditandai. API `/members?extension=`, `POST /members/extension-submissions`. Endpoint lama `/invoices/renewal-submissions` masih ada tetapi tidak dipakai tampilan |

- **Invoice otomatis.** Nominalnya `fee_settings.renewal_fee`. Masa keanggotaannya melanjutkan
  invoice terakhir yang tidak batal, atau mulai dari tanggal jatuh tempo member. Invoice tidak
  dibuat bila member masih punya invoice renewal yang belum dibayar, termasuk yang terbit
  sebelum konfirmasinya diminta, supaya member tidak tertagih dua kali. Invoice yang gagal
  dikirim tetap draft, dan alasannya kembali ke MC di `tagihan.pesan`.
- Permintaan invoice oleh ST (24 November) dihapus. Kolom `renewal_requests.invoice_requested_*`
  dibiarkan supaya migrasi tidak membuang data, tetapi tidak dibaca lagi.
- ST tidak punya `invoice:create`, `invoice:manage`, dan `payment:record`, dan punya
  `payment:submit`. `POST /invoices/send-bulk` khusus admin, dan `POST /uploads` terbuka untuk
  ST supaya ST bisa mengunggah bukti.
- Bukti bayar belum menjadi pembayaran. Baris `payments` baru tercatat saat admin menyetujui,
  dalam satu transaksi dengan status buktinya (`payment.CatatDalamTx`). Satu invoice hanya
  boleh punya satu bukti yang menunggu. Pembayaran lewat Paper.id tetap lunas otomatis.
- Setiap baris Konfirmasi Renewal membawa `stage`, tahap yang dihitung server dari jawaban
  MC, invoice terbaru sejak konfirmasi diminta, dan bukti yang menunggu. Urutan tahapnya ada
  di konstanta `tahap` di `backend/internal/renewal/repository.go`, dan mock menirunya di
  `src/services/mock/renewalRepository.ts`. Laporan Renewal (`GET /reports/renewal`) menghitung
  dari query yang sama.

### Void invoice dan atas nama

- `POST /invoices/void` membatalkan invoice yang belum dibayar tanpa alasan dan menghapus
  dokumennya di Paper.id (`DELETE /api/v1/sales-invoice/{id}`) lebih dulu. Bila Paper.id menolak
  atau tidak bisa dihubungi, invoice itu tidak di-void. Jawaban 404 dari Paper.id dianggap sudah
  terhapus. Dokumen pengingat lama (`-R1`, `-R2`) tidak ikut terhapus, karena id-nya tidak
  disimpan.
- `invoices.billed_to` (`personal` atau `company`) memilih nama pelanggan di Paper.id. Admin
  memilihnya saat mengirim, bawaannya pribadi, dan pengingat memakai pilihan yang sama.
  Nama perusahaan diambil dari `members.company`.

### Pengaturan alur renewal dan saringan periode

Pengaturan dipisah per tab (`/settings?tab=`): Biaya, Alur Renewal, Invoice & Paper.id,
Pengingat & Denda, dan Master Data (periode renewal dan bidang usaha).

| Kunci app_settings | Nilai | Bawaan |
| --- | --- | --- |
| `renewal_invoice_otomatis` | `kirim`, `draft`, `mati` | `kirim` |
| `invoice_atas_nama_bawaan` | `personal`, `company` | `personal` |
| `void_hapus_paperid` | `true`, `false` | `true` |

Saringan kota memakai `chapters.city_name`. Server menerima `?city=` di `/invoices`,
`/payments`, `/members`, `/payment-proofs`, `/reports/summary`, `/reports/detail`, dan
`/reports/renewal`, lewat `domain.KlausaKota`. Di browser, `src/features/kota/useKota` menyusun
daftar kota dari chapter yang terlihat pengguna dan menyempitkan saringan chapter.

Saringan periode renewal ada di Dashboard, Laporan, Semua Invoice, Pembayaran, Bukti Bayar,
Pengajuan BNI Global, Member, Lama Keanggotaan, dan Konfirmasi Renewal. Komponennya di
`src/features/periode/`, dan `usePeriode` menyimpan pilihannya di `?periode=` serta
sessionStorage supaya sama di semua halaman. Invoice dan pembayaran disaring menurut awal masa
keanggotaan (`periodFrom`, `periodTo`), sedangkan member menurut tanggal jatuh temponya.

Halaman Laporan punya tab Keuangan, Renewal (dulu halaman Laporan Renewal), dan Operasional
(status invoice, umur piutang, bukti bayar, pengajuan BNI Global).

### Master data bidang usaha

`business_fields` berisi pilihan bidang usaha untuk formulir member, dikelola admin di
**Pengaturan → Bidang Usaha** (`/api/v1/business-fields`). `members.business_field` tetap teks:
nilai lama yang tidak ada di master data tetap tersimpan dan tampil. Mengganti nama bidang
usaha ikut mengganti bidang usaha member yang memakainya.

---

## 10. Deploy

**Docker** — `make deploy` menyalakan enam layanan dari `docker-compose.yml`:

| Layanan | Isi |
| --- | --- |
| `db` | Postgres 17 |
| `redis` | Redis 7.4 tanpa persistensi, maksimal 128 MB. Isinya bisa dibangun ulang dari Postgres |
| `migrate` | Menerapkan `db/init.sql` (idempoten) setiap kali stack dinyalakan, lalu keluar. `api` baru start setelahnya |
| `api` | Backend Go, `API_REPLICAS` replika (bawaan 3). Tidak membuka port ke host |
| `lb` | nginx load balancer di `API_PORT` (bawaan 8080), membagi permintaan ke semua replika `api` |
| `web` | nginx di `WEB_PORT` (bawaan 8081): bundel frontend, dan meneruskan `/api`, `/uploads`, `/healthz`, `/docs`, `/openapi.*` ke `lb` |

Reverse proxy yang sudah menunjuk ke `:8080` tetap jalan tanpa diubah, karena port itu sekarang
dipegang `lb`. Jumlah replika diubah dengan `API_REPLICAS=4 make deploy`. Tiap replika membuka
`DB_MAX_CONNS` koneksi (bawaan 10), jadi jumlah replika kali angka itu harus di bawah
`max_connections` Postgres (bawaan 100).

Yang dibagi antar replika lewat Redis:

| Apa | Kenapa |
| --- | --- |
| Pembatas login (10 gagal per 15 menit per email) | Tanpa Redis tiap replika menghitung sendiri, dan batasnya berlipat dengan jumlah replika |
| Cache daftar chapter (5 menit) dan biaya keanggotaan (10 menit) | Dibuang saat chapter atau biaya berubah, termasuk dari impor dan sinkronisasi |
| Cache ringkasan dashboard dan jumlah per chapter (15 detik) | Dibuang saat invoice atau pembayaran ditulis lewat API, dan saat penyapu overdue menandai invoice. Callback Paper.id, worker pengingat, dan perubahan member tidak membuangnya, jadi angkanya tertinggal paling lama 15 detik setelah mereka menulis |

Penyapu overdue berjalan di setiap replika tanpa giliran. Tiap 15 menit ia menandai
invoice terkirim yang lewat jatuh tempo sebagai `overdue`, dan pernyataannya idempoten:
replika kedua tidak menemukan baris tersisa.

Worker pengingat tidak memakai Redis: ia sudah dijaga advisory lock Postgres. Bila Redis mati,
API tetap melayani dari Postgres. Pembatas login jatuh ke hitungan per replika, dan Redis
dilewati 5 detik setelah setiap kegagalan supaya permintaan tidak ikut menunggu.

Kebijakan cache HTTP ada di `docker/nginx.conf`: aset ber-hash disimpan setahun, video Panduan
seminggu, `index.html` dan service worker selalu divalidasi ulang, dan gzip menyala untuk teks dan
JSON. Backend menandai setiap jawaban `/api/` dengan `Cache-Control: no-store`, jadi data
keuangan per pengguna tidak pernah disimpan browser atau proxy.

**Frontend di Vercel** — tetap bisa dipakai. `npm run build` menjalankan generator koleksi API,
type-check, lalu build PWA ke `dist/`. `vercel.json` mengatur SPA rewrite dan header keamanan.

**Backend** — setelah upgrade, pastikan kunci `app_settings` yang baru ada:

```sql
insert into app_settings (key, value) values
  ('paperid_send_email','true'),
  ('paperid_send_whatsapp','true'),
  ('invoice_due_days_after','30')
on conflict (key) do nothing;
```

Halaman `/docs`, `/openapi.yaml`, dan `/openapi.json` dilayani backend, bukan Vercel.

---

## Peta dokumen

| Dokumen | Status | Isi |
|---|---|---|
| [`README.md`](../README.md) | ✅ berlaku | Fitur lengkap, arsitektur frontend, cara menjalankan |
| [`backend/README.md`](../backend/README.md) | ✅ berlaku | Endpoint, aturan bisnis, keamanan, performa, hasil stress test |
| [`db/init.sql`](../db/init.sql) | ✅ berlaku | Skema database — sumber kebenaran |
| `/docs` di backend | ✅ berlaku | Referensi API, dibangkitkan dari `openapi.yaml` |
| [`docs/FEEDBACK-KLIEN.md`](./FEEDBACK-KLIEN.md) | ✅ berlaku | Masukan klien per putaran: jawaban, status, dan keputusan yang masih ditunggu |
| [`docs/SYSTEM-PLAN.md`](./SYSTEM-PLAN.md) | 📜 historis | Rencana teknis awal |
| [`docs/BACKLOG.md`](./BACKLOG.md) · [`docs/epics/`](./epics) · [`docs/features/`](./features) | 📜 historis | User story & acceptance criteria per fitur. Dokumen pembayaran mandiri Xendit (`EPIC-001`, `11-public-payment`) sudah dihapus bersama fiturnya. |
| [`docs/AGENTIC-WORKFLOW.md`](./AGENTIC-WORKFLOW.md) · [`AGENTS.md`](../AGENTS.md) | ✅ berlaku | Cara kerja agen pada repo ini |
