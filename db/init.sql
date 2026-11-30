-- =============================================================================
-- db/init.sql — SATU berkas untuk menyiapkan database dari nol.
--
--     cd backend && make db-init
--
-- Menggantikan pasangan schema.sql + seed.sql yang dulu harus dijalankan
-- berurutan. Satu perintah, satu berkas, satu urutan yang benar.
--
-- Seluruhnya IDEMPOTEN dan aman diulang:
--
--   1. SKEMA        create ... if not exists — selalu dijalankan.
--   2. AKUN AWAL    hanya bila tabel users MASIH KOSONG.
--   3. DATA CONTOH  hanya bila tabel members MASIH KOSONG.
--
-- Penjaga "hanya bila kosong" itu yang membuat berkas ini tidak berbahaya bila
-- tidak sengaja dijalankan pada database berisi data nyata: skemanya menyesuaikan,
-- tetapi tidak satu baris pun akun atau data contoh yang ditambahkan.
--
-- Tidak memakai meta-command psql (\if, \echo) supaya bisa diterapkan lewat psql
-- MAUPUN klien lain seperti pgx.
--
-- -----------------------------------------------------------------------------
-- PERINGATAN — KREDENSIAL PENGEMBANGAN
--
-- Bagian 2 membuat akun dengan kata sandi yang TERTULIS DI BERKAS INI dan sama
-- di setiap salinan repo. Itu disengaja untuk pengembangan dan demo, dan itu
-- pula sebabnya berkas ini TIDAK BOLEH dijalankan pada database produksi yang
-- masih kosong.
--
-- Untuk produksi, jangan pakai bagian 2. Backend membuat admin awalnya sendiri
-- dari SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD di environment (EnsureSeedAdmin),
-- yang juga hanya berjalan saat tabel users kosong.
-- =============================================================================


-- =============================================================================
-- 1. SKEMA
-- =============================================================================

-- =============================================================================
-- BNI Finance System — skema Postgres
--
-- Skema lengkap untuk database lokal/self-hosted. Satu berkas, idempoten:
-- skema selalu diterapkan, akun awal dan data contoh hanya bila tabelnya kosong.
--
-- Dua hal yang perlu diketahui sebelum membacanya:
--   • TIDAK ADA row-level security, dan itu bukan kelalaian. Backend menyambung
--     sebagai SATU peran tepercaya, jadi database melihat satu identitas saja
--     dan tidak punya apa pun untuk dipakai sebagai kunci kebijakan per-baris.
--     Seluruh otorisasi ditegakkan backend Go lewat JWT + peran.
--   • Bukti pembayaran disimpan di disk (lihat UPLOAD_DIR), bukan di database.
--
-- Jalankan:  make db-reset      (drop + create + schema + seed)
-- =============================================================================

create extension if not exists pgcrypto;   -- gen_random_uuid()
create extension if not exists pg_trgm;    -- pencarian ILIKE '%…%'

-- --- Enum -------------------------------------------------------------------

do $$ begin
  create type invoice_type   as enum ('registration', 'renewal');
exception when duplicate_object then null; end $$;

do $$ begin
  create type invoice_status as enum ('draft', 'sent', 'paid', 'overdue', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type member_status  as enum ('active', 'inactive', 'pending');
exception when duplicate_object then null; end $$;

do $$ begin
  create type audit_action   as enum ('created', 'sent', 'paid', 'cancelled', 'overdue', 'updated');
exception when duplicate_object then null; end $$;

do $$ begin
  create type user_role      as enum ('admin', 'user');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- users — akun aplikasi
--
-- password_hash berformat  pbkdf2_sha256$<iterasi>$<salt-b64>$<hash-b64>
-- (lihat internal/auth/password.go). Tidak ada kata sandi tersimpan polos.
-- ---------------------------------------------------------------------------
create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  password_hash text not null,
  name          text not null,
  role          user_role not null default 'user',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- TOKEN RESET KATA SANDI
--
-- Yang disimpan adalah HASH-nya, bukan tokennya.
--
-- Token reset setara kata sandi sementara: siapa pun yang memegangnya bisa
-- mengambil alih akun. Menyimpannya apa adanya berarti seseorang yang berhasil
-- membaca tabel ini — dump, backup yang bocor, atau SQL injection di tempat
-- lain — bisa langsung memakai setiap token yang masih berlaku. Dengan hash,
-- isi tabel ini tidak bisa dipakai untuk apa pun.
--
-- used_at, bukan DELETE: token yang sudah dipakai tetap tercatat, sehingga
-- percobaan memakainya lagi bisa dibedakan dari token yang memang tidak pernah
-- ada. Dibersihkan berkala oleh aplikasinya.
-- ---------------------------------------------------------------------------
create table if not exists password_reset_tokens (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_reset_tokens_user on password_reset_tokens (user_id);
create index if not exists idx_reset_tokens_expires on password_reset_tokens (expires_at);

-- ---------------------------------------------------------------------------
-- KODE OTP LOGIN
--
-- Yang disimpan hash-nya, dengan alasan yang sama seperti token reset: satu
-- dump basis data tidak boleh menghasilkan kode yang bisa langsung dipakai.
--
-- attempts ADA DI SINI, bukan di memori proses. Kode enam digit hanya punya
-- sejuta kemungkinan — tanpa batas percobaan, menebaknya selesai dalam hitungan
-- detik. Menyimpan hitungannya di memori berarti hitungannya hilang setiap
-- restart, dan penyerang yang tahu itu cukup memaksa server restart. Di baris
-- ini, batasnya bertahan.
-- ---------------------------------------------------------------------------
create table if not exists login_otp_codes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users(id) on delete cascade,
  code_hash  text not null,
  attempts   integer not null default 0,
  expires_at timestamptz not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_login_otp_user on login_otp_codes (user_id);
create index if not exists idx_login_otp_expires on login_otp_codes (expires_at);

-- Email dibandingkan tanpa membedakan huruf besar/kecil saat login.
create unique index if not exists idx_users_email_lower on users (lower(email));

-- ---------------------------------------------------------------------------
-- chapters
-- ---------------------------------------------------------------------------
create table if not exists chapters (
  id           text primary key,
  name         text not null,
  display_name text not null,
  area_name    text,
  city_name    text,
  synced_at    timestamptz not null default now()
);

create index if not exists idx_chapters_display_name on chapters (display_name);
create index if not exists idx_chapters_city_name    on chapters (city_name) where city_name is not null;

-- Id chapter ini di BNI VM. Laporan BNI Connect membuat chapter ber-id "ch-…"
-- sedangkan BNI VM memakai uuid, dan users.chapter_id membatasi akun ST dan MC ke
-- id baris, jadi chapter yang sudah ada ditautkan, id barisnya tidak diganti.
alter table chapters add column if not exists bni_vm_id text;
create unique index if not exists idx_chapters_bni_vm_id on chapters (bni_vm_id)
  where bni_vm_id is not null;

-- ---------------------------------------------------------------------------
-- members
-- ---------------------------------------------------------------------------
create table if not exists members (
  id             text primary key,
  chapter_id     text not null references chapters(id),
  name           text not null,
  email          text,
  phone          text,
  company        text,
  business_field text,
  status         member_status not null default 'active',
  joined_date    date,
  renewal_date   date,
  synced_at      timestamptz not null default now()
);

create index if not exists idx_members_chapter_name on members (chapter_id, name);
create index if not exists idx_members_status       on members (status);
create index if not exists idx_members_name_trgm    on members using gin (name gin_trgm_ops);
create index if not exists idx_members_renewal_date on members (renewal_date)
  where status = 'active' and renewal_date is not null;

-- Id member ini di BNI VM. NULL berarti BNI VM belum pernah mengembalikannya:
-- impor laporan dan Tambah Member. Hanya baris yang terisi yang boleh dinonaktifkan
-- saat hilang dari snapshot BNI VM.
--
-- synced_at tidak bisa menjawabnya: kolom itu NOT NULL DEFAULT now(), dan PATCH
-- ikut mengisinya. Bentuk id juga tidak: BNI VM dan Tambah Member sama-sama uuid.
--
-- Kolom terpisah, id baris tidak diganti: invoice, renewal_requests, dan
-- customer.id di Paper.id merujuk id baris, jadi tautan bisa dibuat dan dilepas
-- tanpa menyentuh riwayat tagihan. Baris lama terisi saat sinkronisasi berikutnya
-- mengembalikannya.
alter table members add column if not exists bni_vm_id text;
create unique index if not exists idx_members_bni_vm_id on members (bni_vm_id)
  where bni_vm_id is not null;

-- bni_vm_seen_at digantikan bni_vm_id. Baris yang pernah dikembalikan BNI VM
-- memakai id BNI VM sebagai id barisnya, jadi nilainya bisa diturunkan.
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = current_schema()
               and table_name = 'members' and column_name = 'bni_vm_seen_at') then
    update members set bni_vm_id = id
      where bni_vm_seen_at is not null and bni_vm_id is null;
    alter table members drop column bni_vm_seen_at;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- fee_settings — baris tunggal id = 'default'
-- ---------------------------------------------------------------------------
create table if not exists fee_settings (
  id               text primary key default 'default',
  -- Harga yang berlaku sejak MOM 10 September 2026. Sebelumnya keduanya
  -- 1.500.000, angka contoh yang tidak pernah dipakai BNI. Basis data baru
  -- mulai dari angka itu tanpa peringatan apa pun, dan angka itulah yang
  -- tercetak di tagihan orang.
  registration_fee integer not null default 18000000,
  renewal_fee      integer not null default 12700000,
  currency         text not null default 'IDR',
  notes            text,
  updated_by       text,
  updated_at       timestamptz not null default now(),
  created_at       timestamptz not null default now()
);
insert into fee_settings (id) values ('default') on conflict do nothing;

-- ---------------------------------------------------------------------------
-- app_settings — konfigurasi key/value
--
-- Menyimpan kredensial (token BNI VM, secret Xendit), karena itu API
-- menyamarkan key yang namanya berbau rahasia — lihat domain.IsSecretKey.
-- ---------------------------------------------------------------------------
create table if not exists app_settings (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
-- Bawaan aman. `do nothing` menjaga instalasi yang sudah jalan: nilai yang
-- sudah diubah operator tidak ditimpa.
--
-- Kedua kunci paperid_send_* mengatur apakah Paper.id benar-benar mengantar
-- invoice ke member. Bawaannya NYALA: invoice yang tidak pernah sampai ke
-- member bukan hasil yang lebih ringan, melainkan kegagalan diam-diam yang
-- tetap dilaporkan sukses. Hanya nilai 'false' yang mematikannya, sehingga
-- mematikan kanal selalu keputusan seseorang.
insert into app_settings (key, value) values
  ('self_payment_mode',        'false'),
  ('invoice_draft_days_before','30'),
  ('invoice_due_days_after',   '3'),
  ('paperid_send_email',       'true'),
  ('paperid_send_whatsapp',    'true')
on conflict (key) do nothing;

-- Jatuh tempo invoice yang diterbitkan menjadi 3 hari (masukan Oktober 2026).
-- Hanya menimpa nilai bawaan lama yang belum pernah diubah siapa pun; angka
-- lain berarti seseorang sudah memilihnya.
update app_settings set value = '3'
 where key = 'invoice_due_days_after' and value = '30';

-- ---------------------------------------------------------------------------
-- invoices
-- ---------------------------------------------------------------------------
create table if not exists invoices (
  id                    uuid primary key default gen_random_uuid(),
  number                text not null unique,
  member_id             text not null references members(id),
  chapter_id            text not null references chapters(id),

  type                  invoice_type not null,
  amount                integer not null,
  currency              text not null default 'IDR',

  due_date              date not null,
  period_start          date not null,
  period_end            date not null,

  status                invoice_status not null default 'draft',

  -- Paper.id
  paper_id_invoice_id   text,
  paper_id_invoice_url  text,
  paper_id_payment_url  text,
  paper_id_sent_at      timestamptz,

  -- Xendit (Self Payment Mode)
  payment_provider      text,
  xendit_external_id    text,
  xendit_payment_id     text,
  xendit_payment_method text,
  xendit_va_bank        text,
  xendit_va_number      text,
  xendit_qris_string    text,
  xendit_payment_status text,
  xendit_expires_at     timestamptz,

  paid_at               timestamptz,
  paid_amount           integer,

  notes                 text,
  created_by            text,
  cancelled_by          text,
  cancelled_at          timestamptz,
  cancel_reason         text,

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create index if not exists idx_invoices_created_at         on invoices (created_at desc);
create index if not exists idx_invoices_chapter_created    on invoices (chapter_id, created_at desc);
create index if not exists idx_invoices_status_due         on invoices (status, due_date);
create index if not exists idx_invoices_member             on invoices (member_id);
create index if not exists idx_invoices_number_trgm        on invoices using gin (number gin_trgm_ops);
create index if not exists idx_invoices_xendit_external_id on invoices (xendit_external_id)
  where xendit_external_id is not null;

-- ---------------------------------------------------------------------------
-- payments
-- ---------------------------------------------------------------------------
create table if not exists payments (
  id                  uuid primary key default gen_random_uuid(),
  invoice_id          uuid not null references invoices(id),
  amount              integer not null,
  paid_at             timestamptz not null default now(),
  payment_method      text,
  paper_id_payment_id text,
  paper_id_status     text,
  xendit_payment_id   text,
  xendit_status       text,
  proof_url           text,
  note                text,
  created_at          timestamptz not null default now()
);

create index if not exists idx_payments_invoice on payments (invoice_id);
create index if not exists idx_payments_paid_at on payments (paid_at desc);
create index if not exists idx_payments_method  on payments (payment_method);

-- ---------------------------------------------------------------------------
-- invoice_audit_log
-- ---------------------------------------------------------------------------
create table if not exists invoice_audit_log (
  id         uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id),
  action     audit_action not null,
  old_status invoice_status,
  new_status invoice_status,
  actor_id   text,
  actor_name text,
  notes      text,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_invoice_created on invoice_audit_log (invoice_id, created_at desc);


-- Rekaman panggilan integrasi pihak ketiga (Paper.id, BNI VM) — kotak hitam.
--
-- Dulu hanya ring buffer di memori dan hilang saat restart. Itu cukup untuk
-- "apa yang barusan terjadi", tetapi tidak untuk pertanyaan yang sebenarnya
-- diajukan orang: "invoice ini dikirim kapan, dan waktu itu Paper.id menjawab
-- apa" — yang hampir selalu ditanyakan berhari-hari kemudian, setelah proses
-- sudah lama di-restart.
--
-- HANYA BODY, TIDAK PERNAH HEADER. Kredensial Paper.id (client_id/client_secret)
-- dan bearer token hidup di header, jadi secara konstruksi tidak bisa sampai ke
-- tabel ini. Perhatikan tetap: body permintaan Paper.id memuat nama, email, dan
-- telepon member, sehingga tabel ini menyimpan data pribadi dan hanya boleh
-- dibaca admin — sama seperti halaman yang menampilkannya.
-- Penghitung pengingat per invoice.
--
-- Paper.id membakar nomor invoice secara permanen: mengirim ulang dengan nomor
-- yang sama ditolak "nomor sudah dipakai". Pengingat karena itu memakai nomor
-- turunan — INV-2026-001-R1, -R2, dan seterusnya — sementara nomor kanonik di
-- sistem kita tidak berubah. Penghitung ini yang menentukan sufiksnya.
-- Pengingat adalah kejadian tersendiri di jejak audit, bukan penerbitan ulang.
-- Memakai 'sent' akan berbohong: riwayatnya terbaca seolah invoice diterbitkan
-- dua kali, padahal tagihannya satu dan hanya diingatkan.
do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'audit_action' and e.enumlabel = 'reminded'
  ) then
    alter type audit_action add value 'reminded';
  end if;
end $$;

-- Faktur pajak: satu berkas per invoice, hanya untuk invoice yang lunas.
-- URL-nya path berkas dari /api/v1/uploads, bukan tautan luar.
alter table invoices
  add column if not exists tax_invoice_url text,
  add column if not exists tax_invoice_at  timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'audit_action' and e.enumlabel = 'tax_invoice'
  ) then
    alter type audit_action add value 'tax_invoice';
  end if;
end $$;

alter table invoices
  add column if not exists paper_id_reminder_count integer not null default 0;


-- ---------------------------------------------------------------------------
-- Peran ST dan MC, dan lingkup chapter
--
-- ST (Secretary/Treasurer) dan MC (Membership Committee) adalah pengurus.
-- Lingkupnya disimpan di users.chapter_id terpisah dari peran: null berarti
-- nasional, terisi berarti hanya chapter itu. ST, MC, dan User masing-masing
-- boleh keduanya; admin selalu nasional (lihat domain.User.ValidateScope).
--
-- Perlu diketahui: TIDAK ADA row-level security yang menegakkan lingkup ini.
-- Backend menyambung sebagai satu peran tepercaya, jadi database melihat satu
-- identitas saja. Seluruh pembatasan ada di kode Go, dan tes batas akseslah
-- satu-satunya bukti bahwa ia benar-benar ada.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'user_role' and e.enumlabel = 'st'
  ) then
    alter type user_role add value 'st';
  end if;
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'user_role' and e.enumlabel = 'mc'
  ) then
    alter type user_role add value 'mc';
  end if;
end $$;

alter table users
  add column if not exists chapter_id text references chapters(id);

create index if not exists idx_users_chapter on users (chapter_id);


-- ---------------------------------------------------------------------------
-- renewal_requests — ST menanyakan, MC menjawab
--
-- Alurnya: ST membuka daftar member yang keanggotaannya segera jatuh tempo dan
-- menekan "minta konfirmasi". Tiap member menghasilkan satu baris di sini,
-- ter-tag ke MC chapter itu. MC menjawab per member, lalu ST menerbitkan invoice
-- HANYA untuk yang menjawab akan memperpanjang.
--
-- SATU BARIS PER MEMBER PER PERIODE, dijaga indeks unik. Tanpa itu, ST yang
-- menekan tombolnya dua kali menghasilkan dua permintaan untuk orang yang sama,
-- dan MC melihat pekerjaan ganda yang tidak bisa ia bedakan.
--
-- Periode berisi id baris renewal_periods. Yang membedakan satu permintaan dari
-- permintaan berikutnya adalah periode keanggotaannya, bukan tanggal persis
-- kapan ST menanyakannya.
-- ---------------------------------------------------------------------------
do $$ begin
  create type renewal_answer as enum ('pending', 'will_renew', 'will_not', 'unsure');
exception when duplicate_object then null; end $$;

create table if not exists renewal_requests (
  id           uuid primary key default gen_random_uuid(),
  member_id    text not null references members(id),
  -- chapter_id disalin dari membernya, bukan dibaca lewat join setiap kali.
  -- Batas chapter ditegakkan di klausa WHERE tiap query; kolom di tabel ini
  -- membuat batas itu bisa dipasang tanpa join, dan query yang lebih sederhana
  -- lebih kecil kemungkinannya kehilangan batasnya saat diubah nanti.
  chapter_id   text not null references chapters(id),
  period       text not null,
  requested_by text,
  requested_at timestamptz not null default now(),
  assigned_mc  uuid references users(id),
  answer       renewal_answer not null default 'pending',
  answered_by  uuid references users(id),
  answered_at  timestamptz,
  note         text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create unique index if not exists idx_renewal_member_period
  on renewal_requests (member_id, period);
create index if not exists idx_renewal_chapter_answer
  on renewal_requests (chapter_id, answer);
create index if not exists idx_renewal_assigned
  on renewal_requests (assigned_mc, answer);


-- ---------------------------------------------------------------------------
-- renewal_periods: master data periode konfirmasi renewal
--
-- Periode dulu berupa teks bebas di renewal_requests.period, dan daftar
-- pilihannya dihitung halaman dari tanggal hari ini. Akibatnya admin tidak bisa
-- menambah periode sesudah ujung daftar itu. Sekarang tiap periode satu baris
-- di sini, dengan nama dan rentang tanggal yang diatur admin.
--
-- id-nya tetap teks yang sama dengan isi renewal_requests.period, supaya baris
-- lama dan tautan ?periode= di email yang sudah terkirim tetap berlaku.
-- ---------------------------------------------------------------------------
create table if not exists renewal_periods (
  id         text primary key,
  name       text not null,
  start_date date not null,
  end_date   date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint renewal_periods_rentang check (end_date >= start_date)
);

-- Isi awal: enam semester mulai semester berjalan, sama dengan daftar yang
-- dulu dihitung halaman. Hanya saat tabelnya kosong, supaya periode yang
-- dihapus admin tidak muncul lagi di deploy berikutnya.
insert into renewal_periods (id, name, start_date, end_date)
select to_char(d, 'YYYY') || case when extract(month from d) = 1 then '-S1' else '-S2' end,
       to_char(d, 'YYYY') || case when extract(month from d) = 1 then ' · Jan–Jun' else ' · Jul–Des' end,
       d::date,
       (d + interval '6 months' - interval '1 day')::date
from (select date_trunc('year', now()::timestamp)
             + case when extract(month from now()) > 6 then interval '6 months' else interval '0' end as awal) s,
     generate_series(s.awal, s.awal + interval '30 months', interval '6 months') as d
where not exists (select 1 from renewal_periods);

-- Periode yang sudah dipakai permintaan lama ikut masuk. Bentuk lama berupa
-- tahun saja ("2027") menjadi periode setahun. Teks yang bukan keduanya
-- memakai tahun permintaan pertamanya, dan admin bisa membetulkannya.
insert into renewal_periods (id, name, start_date, end_date)
select p,
       case when p ~ '^[12][0-9]{3}-S1$' then left(p, 4) || ' · Jan–Jun'
            when p ~ '^[12][0-9]{3}-S2$' then left(p, 4) || ' · Jul–Des'
            else p end,
       case when p ~ '^[12][0-9]{3}-S2$'     then make_date(left(p, 4)::int, 7, 1)
            when p ~ '^[12][0-9]{3}(-S1)?$' then make_date(left(p, 4)::int, 1, 1)
            else date_trunc('year', awal)::date end,
       case when p ~ '^[12][0-9]{3}-S1$'     then make_date(left(p, 4)::int, 6, 30)
            when p ~ '^[12][0-9]{3}(-S2)?$' then make_date(left(p, 4)::int, 12, 31)
            else (date_trunc('year', awal) + interval '1 year' - interval '1 day')::date end
from (select period as p, min(requested_at) as awal from renewal_requests group by period) lama
on conflict (id) do nothing;

-- Dipasang sesudah isi awal, supaya baris lama sudah punya periodenya.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'renewal_requests_period_fkey') then
    alter table renewal_requests add constraint renewal_requests_period_fkey
      foreign key (period) references renewal_periods(id) on update cascade;
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- reminder_log — penjaga agar satu pengingat tidak pernah terkirim dua kali
--
-- INI TABEL YANG PALING MENENTUKAN DI SELURUH FITUR PENGINGAT, dan alasannya
-- bukan kerapian data.
--
-- Setiap pengiriman ke Paper.id membakar nomor invoice secara PERMANEN. Worker
-- yang restart — deploy, crash, kontainer dijadwal ulang — akan melihat kembali
-- seluruh invoice yang jatuh tempo dan mengirim ulang semuanya. Tanpa baris di
-- sini, satu restart berarti setiap member menerima pengingat ganda, dan tidak
-- ada cara menariknya kembali.
--
-- Kuncinya (invoice_id, offset_hari): satu invoice boleh diingatkan pada H-7,
-- H-3, dan H-1, tapi masing-masing HANYA SEKALI.
--
-- Baris ditulis SEBELUM memanggil Paper.id, bukan sesudah. Urutan itu disengaja
-- dan arahnya dipilih sadar: kalau panggilannya gagal setelah baris tercatat,
-- satu pengingat terlewat — merugikan tapi bisa dikirim manual. Kalau barisnya
-- ditulis sesudah dan proses mati di antaranya, pengingatnya terkirim tanpa
-- tercatat, dan restart berikutnya mengirimnya lagi. Kelalaian lebih murah
-- daripada duplikat yang membakar nomor.
-- ---------------------------------------------------------------------------
create table if not exists reminder_log (
  invoice_id  uuid not null references invoices(id) on delete cascade,
  offset_hari integer not null,
  sent_at     timestamptz not null default now(),
  berhasil    boolean not null default false,
  error       text,
  primary key (invoice_id, offset_hari)
);

create index if not exists idx_reminder_log_sent on reminder_log (sent_at desc);


-- ---------------------------------------------------------------------------
-- Pengaturan pengingat dan notifikasi
--
-- reminder_offsets berisi daftar hari SEBELUM jatuh tempo, dipisah koma.
-- "7,3,1" berarti tiga pengingat: H-7, H-3, dan H-1.
--
-- notifications_enabled adalah sakelar induk. Dimatikan, tidak ada satu pun
-- pengingat terkirim — dipakai saat memindahkan lingkungan atau menguji, ketika
-- pesan yang telanjur keluar tidak bisa ditarik kembali.
--
-- reminder_worker_enabled terpisah dari sakelar induk dengan sengaja: yang satu
-- mematikan SELURUH notifikasi termasuk pengiriman manual, yang lain hanya
-- menghentikan worker otomatis sambil membiarkan orang mengirim sendiri.
-- ---------------------------------------------------------------------------
insert into app_settings (key, value) values
  ('notifications_enabled',    'true'),
  ('reminder_worker_enabled',  'false'),
  ('reminder_offsets',         '7,3,1'),
  ('reminder_worker_interval', '1h')
on conflict (key) do nothing;


-- ---------------------------------------------------------------------------
-- Status invoice `terminated`
--
-- Berbeda dari `cancelled`, dan bedanya bukan kosmetik: `cancelled` adalah
-- pembatalan biasa — salah terbit, member menunda, tagihan ditarik kembali.
-- `terminated` menandai tagihan yang gugur karena keanggotaannya diputus.
-- Menyatukan keduanya membuat laporan tidak bisa lagi membedakan tagihan yang
-- batal dari hubungan yang berakhir.
--
-- Idempoten, mengikuti pola audit_action di atas.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'invoice_status' and e.enumlabel = 'terminated'
  ) then
    alter type invoice_status add value 'terminated';
  end if;
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'audit_action' and e.enumlabel = 'terminated'
  ) then
    alter type audit_action add value 'terminated';
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- Status member `visitor`
--
-- Visitor adalah tamu yang datang ke pertemuan chapter tapi BELUM menjadi
-- anggota. Ia perlu tercatat — namanya, chapternya, kontaknya — supaya bisa
-- diundang lagi dan diikuti sampai mendaftar. Yang tidak boleh terjadi adalah
-- ia ikut tertagih.
--
-- Dibuat sebagai status, bukan tabel terpisah, karena perjalanannya satu arah
-- dan sering: visitor yang mendaftar menjadi member, dan seluruh riwayat
-- kunjungannya harus ikut. Tabel terpisah menuntut pemindahan baris — dan
-- pemindahan baris kehilangan id, yang berarti kehilangan tautan ke apa pun
-- yang pernah menunjuk orang itu.
--
-- YANG MENJAGA AGAR VISITOR TIDAK TERTAGIH: dua query yang memanen member
-- untuk renewal menyaring `status = 'active'` (internal/member/repository.go
-- RenewalDue dan internal/dashboard/repository.go), jadi visitor terlewat
-- dengan sendirinya. Pembuatan permintaan renewal yang memakai daftar id
-- pilihan operator dijaga terpisah di internal/renewal — di sana visitor
-- dilewati secara eksplisit, karena di sana tidak ada penyaring status.
--
-- Idempoten, mengikuti pola invoice_status di atas.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'member_status' and e.enumlabel = 'visitor'
  ) then
    alter type member_status add value 'visitor';
  end if;
end $$;

-- new_member: sudah membayar (atau baru dibuat sebagai) anggota baru, belum
-- pernah memperpanjang. Menjadi active saat invoice renewal pertamanya lunas.
do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'member_status' and e.enumlabel = 'new_member'
  ) then
    alter type member_status add value 'new_member';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Harga pendaftaran dan renewal
--
-- Nilai bawaan kolomnya sudah benar di atas, tapi itu hanya menolong basis
-- data BARU. Yang sudah terlanjur berisi baris `default` membawa 1.500.000
-- selamanya, dan tidak ada yang memberi tahu: halaman Pengaturan menampilkan
-- angka itu sebagai fakta, dan invoice pertama yang terbit memakainya.
--
-- Diperbarui HANYA bila kedua kolomnya masih persis pasangan lama. Pasangan
-- itu adalah tanda "belum pernah disentuh orang": 1.500.000 bukan harga BNI
-- mana pun, dan menyamakan keduanya adalah ciri nilai bawaan, bukan pilihan.
-- Yang sudah pernah mengisi harganya sendiri tidak ikut tertimpa.
-- ---------------------------------------------------------------------------
update fee_settings
   set registration_fee = 18000000,
       renewal_fee      = 12700000,
       updated_at       = now()
 where id = 'default'
   and registration_fee = 1500000
   and renewal_fee      = 1500000;

-- ---------------------------------------------------------------------------
-- Pengaturan denda keterlambatan
--
-- HANYA DITAMPILKAN, tidak pernah ditagih otomatis, dan itu keputusan yang
-- membuat fiturnya kecil. Denda yang menempel dan tumbuh di invoice memaksa
-- nominalnya berubah seiring waktu — dan setiap perubahan nominal pada invoice
-- yang sudah terkirim ke Paper.id menghasilkan tagihan yang tidak lagi cocok
-- dengan yang diterima member.
--
-- Nilainya dihitung saat dibaca: hari telat x denda_per_hari, dibatasi
-- denda_maks_hari supaya tagihan lama tidak menumbuhkan angka tak berhingga.
-- ---------------------------------------------------------------------------
insert into app_settings (key, value) values
  ('denda_aktif',       'false'),
  ('denda_per_hari',    '0'),
  ('denda_maks_hari',   '90')
on conflict (key) do nothing;


-- ---------------------------------------------------------------------------
-- Kolom uang dilebarkan ke bigint
--
-- Go menyimpan seluruh nominal sebagai int64, Postgres menerimanya sebagai
-- integer (int4, maksimum 2.147.483.647). Selisih itu tidak pernah terlihat
-- sampai ada yang memasukkan angka lebih besar — lalu API menjawab 500
-- "terjadi kesalahan pada server":
--
--   unable to encode 9223372036854775807 into binary format for int4 (OID 23)
--
-- Salah ketik menambah satu nol sudah cukup, dan pesannya menyuruh orang
-- mencari kerusakan server yang tidak pernah ada. Kedua sisi disamakan di sini,
-- ke tipe yang memang dipakai kodenya.
-- ---------------------------------------------------------------------------
--
-- Hanya dijalankan bila tipenya belum bigint. Berkas ini diterapkan ulang pada
-- setiap deploy, dan ALTER ... TYPE ditolak Postgres begitu ada view yang
-- membaca kolomnya, walau tipenya tidak berubah:
--
--   cannot alter type of a column used by a view or rule
--
-- View laporan di akhir berkas membaca invoices.amount dan payments.amount.
-- Tanpa syarat ini, deploy kedua setelah view itu ada akan berhenti di sini.
do $$
declare
  k record;
begin
  for k in
    select * from (values
      ('invoices', 'amount'), ('invoices', 'paid_amount'), ('payments', 'amount'),
      ('fee_settings', 'registration_fee'), ('fee_settings', 'renewal_fee')
    ) as t(tabel, kolom)
  loop
    if (select data_type from information_schema.columns
        where table_schema = current_schema() and table_name = k.tabel and column_name = k.kolom) <> 'bigint' then
      execute format('alter table %I alter column %I type bigint', k.tabel, k.kolom);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Harga dasar dalam Dollar
--
-- BNI menetapkan harganya dalam USD; yang ditagihkan ke member tetap Rupiah.
-- Kolom Rupiah di atas TETAP menjadi angka yang ditagihkan, dan server yang
-- menghitungnya: Rupiah = bulat(USD × kurs) setiap kali USD atau kurs
-- berubah. Dengan begitu pembuatan invoice, denda, dan laporan tidak perlu
-- tahu Dollar sama sekali.
--
-- Nilai bawaan dipilih supaya cocok persis dengan Rupiah bawaan di atas:
-- 1.125,00 × 16.000 = 18.000.000 dan 793,75 × 16.000 = 12.700.000.
-- ---------------------------------------------------------------------------
alter table fee_settings add column if not exists registration_fee_usd numeric(12,2) not null default 1125.00;
alter table fee_settings add column if not exists renewal_fee_usd      numeric(12,2) not null default 793.75;
alter table fee_settings add column if not exists usd_rate             bigint        not null default 16000;

-- ---------------------------------------------------------------------------
-- Rincian biaya per komponen
--
--   Pendaftaran  Registration Fee + Membership Fee + VAT + Online Training
--   Renewal      Membership Fee + VAT
--
-- Nilai bawaannya dari lembar klien 19 November 2026, tetapi rincian_aktif
-- bawaannya FALSE: sampai admin menyimpan rincian dari halaman Pengaturan,
-- harga tetap dihitung dari satu harga Dollar per tipe seperti sebelumnya.
-- Menambah kolom ini lewat deploy tidak boleh mengubah harga yang ditagihkan.
--
-- biaya_training dalam Rupiah dan tidak kena VAT.
-- ---------------------------------------------------------------------------
alter table fee_settings add column if not exists rincian_aktif            boolean       not null default false;
alter table fee_settings add column if not exists komponen_pendaftaran_usd numeric(12,2) not null default 180.00;
alter table fee_settings add column if not exists komponen_keanggotaan_usd numeric(12,2) not null default 648.83;
alter table fee_settings add column if not exists ppn_persen               numeric(5,2)  not null default 11.00;
alter table fee_settings add column if not exists biaya_training           bigint        not null default 500000;

-- Rincian yang berlaku SAAT invoice dibuat, sebagai larik {kode, nama, jumlah}.
-- Disimpan per invoice supaya perubahan harga sesudahnya tidak mengubah
-- tagihan yang sudah ada. NULL berarti invoice satu baris: dibuat sebelum
-- rincian aktif, atau nominalnya diketik sendiri.
alter table invoices add column if not exists rincian jsonb;


-- ---------------------------------------------------------------------------
-- Alur renewal dari klien (24 November 2026)
--
--   1. BNI Global mengirim email ke MC dan ST berisi member yang jatuh tempo.
--   2. ST meminta konfirmasi, MC menjawab (renewal_requests).
--   3. ST meminta invoice ke finance nasional. Sejak 30 November 2026 invoice
--      terbit otomatis saat MC menjawab Diterima, dan kolom invoice_requested_*
--      tidak dipakai lagi. Kolomnya dibiarkan supaya migrasi tidak membuang data.
--   4. Finance menerbitkan invoice dan mengirimnya ke member.
--   5. ST mengirim bukti bayar, finance memverifikasinya (payment_proofs).
--   6. Finance mengajukan renewal ke BNI Global (renewal_submitted_*).
--
-- ST tidak menerbitkan invoice dan tidak menandai lunas sendiri. Kolom dan
-- tabel di bawah mencatat serah terima antara ST dan finance.
-- ---------------------------------------------------------------------------
alter table renewal_requests
  add column if not exists invoice_requested_at timestamptz,
  add column if not exists invoice_requested_by text;

drop index if exists idx_renewal_invoice_requested;

alter table invoices
  add column if not exists renewal_submitted_at timestamptz,
  add column if not exists renewal_submitted_by text;

do $$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'audit_action' and e.enumlabel = 'renewal_submitted'
  ) then
    alter type audit_action add value 'renewal_submitted';
  end if;
end $$;

-- Daftar "lunas, belum diajukan" adalah pekerjaan finance yang harus habis.
create index if not exists idx_invoices_renewal_belum_diajukan
  on invoices (paid_at) where type = 'renewal' and status = 'paid' and renewal_submitted_at is null;

-- Pengajuan perpanjangan member (masukan klien 30 November 2026): admin
-- menandai member yang jatuh temponya dekat sebagai sudah diajukan. Tanda
-- berlaku untuk jatuh tempo saat ditandai (extension_submitted_for), jadi
-- otomatis kosong lagi begitu renewal lunas memajukan renewal_date.
alter table members
  add column if not exists extension_submitted_for date,
  add column if not exists extension_submitted_at  date,
  add column if not exists extension_submitted_by  text;

-- Bukti bayar yang dikirim ST dan menunggu verifikasi finance. Pembayaran baru
-- tercatat di tabel payments saat finance menyetujuinya, jadi angka laporan
-- tidak memuat bukti yang belum diperiksa.
create table if not exists payment_proofs (
  id                uuid primary key default gen_random_uuid(),
  invoice_id        uuid not null references invoices(id),
  -- Disalin dari invoicenya, supaya batas chapter ST cukup satu klausa WHERE.
  chapter_id        text not null references chapters(id),
  amount            bigint not null check (amount > 0),
  paid_at           date not null,
  payment_method    text,
  proof_url         text not null,
  note              text,
  status            text not null default 'pending'
                    check (status in ('pending', 'approved', 'rejected')),
  submitted_by      text,
  submitted_at      timestamptz not null default now(),
  reviewed_by       text,
  reviewed_at       timestamptz,
  review_note       text,
  payment_id        uuid references payments(id)
);

-- Satu bukti menunggu per invoice. Bukti kedua sebelum yang pertama diperiksa
-- membuat finance memverifikasi pembayaran yang sama dua kali.
create unique index if not exists idx_payment_proofs_satu_menunggu
  on payment_proofs (invoice_id) where status = 'pending';
create index if not exists idx_payment_proofs_status
  on payment_proofs (status, submitted_at desc);
create index if not exists idx_payment_proofs_chapter
  on payment_proofs (chapter_id, status);


-- ---------------------------------------------------------------------------
-- Masukan klien 30 November 2026
-- ---------------------------------------------------------------------------

-- Invoice bisa ditagihkan atas nama pribadi member atau perusahaannya. Admin
-- memilihnya saat mengirim; bawaannya pribadi.
alter table invoices
  add column if not exists billed_to text not null default 'personal';
do $$ begin
  alter table invoices add constraint invoices_billed_to_check
    check (billed_to in ('personal', 'company'));
exception when duplicate_object then null; end $$;

-- Master data bidang usaha, untuk pilihan di formulir member. Kolom
-- members.business_field tetap teks: nilai lama yang belum ada di master data
-- tidak hilang, dan mengganti nama bidang tidak menulis ulang member.
create table if not exists business_fields (
  id         bigserial primary key,
  name       text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists idx_business_fields_name on business_fields (lower(name));

-- Isi awal dari bidang usaha yang sudah dipakai member, satu kali saat tabelnya kosong.
insert into business_fields (name)
select distinct on (lower(trim(business_field))) trim(business_field)
from members
where nullif(trim(business_field), '') is not null
  and not exists (select 1 from business_fields)
order by lower(trim(business_field)), trim(business_field);


create table if not exists integration_calls (
  id          bigserial   primary key,
  occurred_at timestamptz not null default now(),
  integration text        not null,
  direction   text        not null,
  method      text        not null,
  url         text        not null,
  request     jsonb,
  response    jsonb,
  status      integer     not null default 0,
  success     boolean     not null,
  duration_ms bigint      not null default 0,
  error       text
);

-- Halaman blackbox selalu membaca terbaru-dulu, dan pemangkasan retensi
-- memakai urutan yang sama.
create index if not exists idx_integration_calls_recent
  on integration_calls (occurred_at desc, id desc);

-- Penyaringan per integrasi dan "gagal saja" adalah dua filter yang dipakai
-- saat menelusuri masalah.
create index if not exists idx_integration_calls_integration
  on integration_calls (integration, occurred_at desc);
create index if not exists idx_integration_calls_failed
  on integration_calls (occurred_at desc) where not success;


-- =============================================================================
-- 2. AKUN AWAL — hanya bila tabel users masih kosong
--
-- Emailnya sengaja sama persis dengan akun demo pada mode Data Contoh
-- (src/services/mock/authRepository.ts), sehingga berpindah antara Data Contoh
-- dan Backend API tidak menuntut kredensial berbeda — dan skenario QA AUTH-01
-- berjalan di kedua mode.
--
--     admin@bni-finance.com   admin123   peran admin
--     user@bni-finance.com    user123    peran user
--
-- Hash dibangkitkan oleh auth.HashPassword: pbkdf2_sha256, 600.000 iterasi.
-- =============================================================================

insert into users (email, password_hash, name, role)
select * from (values
  ('admin@bni-finance.com', 'pbkdf2_sha256$600000$pcdAmM7g/k6c76RFc0wInw$zb0Xz7WyApNl4/U8yrSUwrIVf1bsC0AZljajOhe2Z+o', 'Admin Nasional', 'admin'::user_role),
  ('user@bni-finance.com',  'pbkdf2_sha256$600000$vdiDsSUR+cMP1RrISviV5Q$7j279skDDr8+vTXfB2dXOf16bNU+9JBfYhcoYG1lDh4', 'User Business Network International',       'user'::user_role)
) as awal(email, password_hash, name, role)
where not exists (select 1 from users);


-- =============================================================================
-- 3. DATA CONTOH — hanya bila tabel members masih kosong
-- =============================================================================

do $$
begin
  if exists (select 1 from members) then
    raise notice 'members sudah berisi data — bagian data contoh dilewati';
    return;
  end if;
  
  insert into chapters (id, name, display_name, area_name, city_name) values
    ('ch-garuda',   'Garuda',   'Business Network International Garuda',   'Jakarta Pusat',  'Jakarta'),
    ('ch-nusantara','Nusantara','Business Network International Nusantara','Jakarta Selatan','Jakarta'),
    ('ch-merdeka',  'Merdeka',  'Business Network International Merdeka',  'Bandung Kota',   'Bandung'),
    ('ch-samudra',  'Samudra',  'Business Network International Samudra',  'Surabaya Timur', 'Surabaya')
  on conflict (id) do nothing;
  
  -- Semua member memakai NOMOR DAN EMAIL YANG SAMA, dan itu disengaja.
  --
  -- Menerbitkan invoice dengan kanal WhatsApp/email menyala membuat Paper.id
  -- benar-benar mengirim ke nomor dan alamat yang tertulis di sini. Data karangan
  -- yang berbeda-beda berarti pesan uji coba mendarat di ponsel atau kotak masuk
  -- orang lain yang kebetulan memilikinya. Dengan satu kontak milik tim, uji coba
  -- hanya sampai ke kita sendiri.
  --
  -- Ganti bila kontak ujinya berganti — jangan dikembalikan menjadi acak.
  insert into members (id, chapter_id, name, email, phone, company, business_field, status, joined_date, renewal_date) values
    ('mem-001','ch-garuda',   'Budi Santoso',   'muhfahmifm@gmail.com', '082240274833','PT Maju Bersama',   'Konstruksi',  'active',  current_date - 340, current_date + 25),
    ('mem-002','ch-garuda',   'Siti Rahayu',    'fahmi@wit.id',         '082240274833','CV Karya Abadi',    'Kuliner',     'active',  current_date - 300, current_date + 65),
    ('mem-003','ch-nusantara','Andi Wijaya',    'muhfahmifm@gmail.com', '082240274833','PT Sinar Terang',   'Properti',    'active',  current_date - 355, current_date + 10),
    ('mem-004','ch-nusantara','Dewi Lestari',   'fahmi@wit.id',         '082240274833','Lestari Group',     'Retail',      'active',  current_date - 120, current_date + 245),
    ('mem-005','ch-merdeka',  'Rudi Hartono',   'muhfahmifm@gmail.com', '082240274833','PT Cipta Karya',    'Manufaktur',  'active',  current_date - 200, current_date + 165),
    ('mem-006','ch-merdeka',  'Maya Puspita',   'fahmi@wit.id',         '082240274833','Puspita Consulting','Jasa',        'pending', null,               null),
    ('mem-007','ch-samudra',  'Hendra Gunawan', 'muhfahmifm@gmail.com', '082240274833','PT Bahari Jaya',    'Logistik',    'active',  current_date - 60,  current_date + 305),
    ('mem-008','ch-samudra',  'Rina Kartika',   'fahmi@wit.id',         '082240274833','Kartika Digital',   'Teknologi',   'inactive',current_date - 400, current_date - 35)
  on conflict (id) do nothing;
  
  -- Invoice contoh yang mencakup setiap status, supaya dashboard dan filter
  -- punya sesuatu untuk ditampilkan sejak awal.
  insert into invoices (number, member_id, chapter_id, type, amount, due_date, period_start, period_end, status, paid_at, paid_amount, created_at)
  select * from (values
    ('INV-2026-001','mem-001','ch-garuda',   'renewal'::invoice_type,      1500000, current_date + 25, current_date + 25, current_date + 390, 'sent'::invoice_status,      null::timestamptz, null::integer, now() - interval '5 days'),
    ('INV-2026-002','mem-002','ch-garuda',   'renewal'::invoice_type,      1500000, current_date - 10, current_date + 65, current_date + 430, 'overdue'::invoice_status,   null,              null,          now() - interval '40 days'),
    ('INV-2026-003','mem-003','ch-nusantara','renewal'::invoice_type,      1500000, current_date + 10, current_date + 10, current_date + 375, 'paid'::invoice_status,      now() - interval '2 days', 1500000, now() - interval '12 days'),
    ('INV-2026-004','mem-004','ch-nusantara','registration'::invoice_type, 2000000, current_date + 30, current_date,      current_date + 365, 'draft'::invoice_status,     null,              null,          now() - interval '1 day'),
    ('INV-2026-005','mem-005','ch-merdeka',  'renewal'::invoice_type,      1500000, current_date + 45, current_date + 45, current_date + 410, 'paid'::invoice_status,      now() - interval '20 days',1500000, now() - interval '45 days'),
    ('INV-2026-006','mem-007','ch-samudra',  'registration'::invoice_type, 2000000, current_date + 20, current_date,      current_date + 365, 'cancelled'::invoice_status, null,              null,          now() - interval '8 days')
  ) as v(number, member_id, chapter_id, type, amount, due_date, period_start, period_end, status, paid_at, paid_amount, created_at)
  where not exists (select 1 from invoices where invoices.number = v.number);
  
  -- Pembayaran untuk invoice yang sudah lunas.
  insert into payments (invoice_id, amount, paid_at, payment_method)
  select i.id, i.amount, i.paid_at, 'bank_transfer'
  from invoices i
  where i.status = 'paid'
    and not exists (select 1 from payments p where p.invoice_id = i.id);
  
  -- Jejak audit awal, supaya timeline tidak kosong.
  insert into invoice_audit_log (invoice_id, action, new_status, actor_name, created_at)
  select i.id, 'created'::audit_action, 'draft'::invoice_status, 'Seed', i.created_at
  from invoices i
  where not exists (select 1 from invoice_audit_log a where a.invoice_id = i.id);
end
$$;

-- ---------------------------------------------------------------------------
-- View laporan
--
-- Dua "saved query" yang dibaca endpoint /api/v1/reports/* dan bisa dibuka
-- langsung dari psql atau alat BI. Aturan laporan ditulis di sini SATU kali:
--
--   ditagih   invoice yang terbit, kecuali draft dan batal. Draft belum
--             pernah dikirim ke member, jadi belum ditagih.
--   diterima  pembayaran yang masuk, apa pun status invoicenya sekarang.
--
-- View biasa, bukan materialized: hasilnya selalu segar. Angka uang yang
-- tertinggal sampai penyegaran berikutnya adalah kesalahan yang paling mahal
-- di aplikasi ini.
--
-- Periode TIDAK disaring di sini. View tidak menerima parameter, jadi rentang
-- tanggal dan tipe dikirim pemanggilnya sebagai WHERE.
--
-- Kolom baru hanya boleh ditambah di AKHIR: create or replace view menolak
-- kolom yang digeser atau diganti tipenya.
-- ---------------------------------------------------------------------------
create or replace view v_laporan_invoice as
select i.id,
       i.number,
       i.member_id,
       m.name          as member_name,
       i.chapter_id,
       c.display_name  as chapter_name,
       i.type,
       i.status,
       i.amount,
       i.due_date,
       i.created_at,
       -- Tanggal terbit menurut zona waktu sesi, untuk dibaca manusia. Endpoint
       -- menyaring lewat created_at supaya indeksnya terpakai.
       i.created_at::date as tanggal_terbit,
       -- Awal masa keanggotaan, untuk saringan periode renewal.
       i.period_start
from invoices i
left join members  m on m.id = i.member_id
left join chapters c on c.id = i.chapter_id
where i.status not in ('draft', 'cancelled');

create or replace view v_laporan_pembayaran as
select p.id,
       p.invoice_id,
       p.amount,
       p.paid_at,
       p.paid_at::date as tanggal_bayar,
       -- Metode kosong dikelompokkan sebagai "other", sama dengan tampilannya.
       coalesce(nullif(p.payment_method, ''), 'other') as metode,
       i.type,
       i.chapter_id,
       i.member_id,
       i.period_start
from payments p
join invoices i on i.id = p.invoice_id;
