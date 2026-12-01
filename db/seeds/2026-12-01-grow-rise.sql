-- =============================================================================
-- Seed 2026-12-01 — chapter Grow dan Rise
--
-- Disusun dari laporan BNI Connect (Chapter Roster dan Membership Dues) chapter
-- Grow dan Rise per 1 Desember 2026: jumlah member, industri, status, dan
-- jatuh tempo sama dengan laporan. NAMA, PERUSAHAAN, DAN KONTAK FIKTIF. Repo
-- ini publik, dan laporan aslinya berisi data pribadi member, jadi laporan itu
-- hanya diimpor lewat Impor Data ke basis data lokal, tidak pernah ke sini.
--
-- Jangan terapkan seed ini ke basis data yang juga menerima impor laporan
-- asli: impor mencocokkan chapter lewat nama, jadi member asli akan bercampur
-- dengan member fiktif di chapter yang sama.
--
-- Jatuh temponya sengaja tersebar dalam 12 bulan: seluruh member Rise dan
-- empat member Grow jatuh tempo paling lambat 6 bulan lagi, jadi tab Pengajuan
-- Perpanjangan langsung terisi.
--
-- Berdiri sendiri dan idempoten — aman dijalankan berulang kali.
--
--   make db-seed-baru
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/seeds/2026-12-01-grow-rise.sql
-- =============================================================================

begin;

insert into chapters (id, name, display_name, area_name, city_name) values
  ('ch-grow', 'Grow', 'BNI Grow', 'Jakarta Barat', 'Jakarta'),
  ('ch-rise', 'Rise', 'BNI Rise', 'Bandung',       'Bandung')
on conflict (id) do nothing;

-- Kontak sengaja sama untuk semuanya, mengikuti aturan seed lain: menerbitkan
-- invoice dengan kanal WhatsApp/email menyala membuat Paper.id benar-benar
-- mengirim ke kontak yang tertulis di sini.
--
-- Laporan tidak memuat tanggal bergabung, jadi joined_date diisi jatuh tempo
-- dikurangi satu tahun, sama dengan cara seed Data Contoh menghitungnya.
insert into members (id, chapter_id, name, email, phone, company, business_field, status, joined_date, renewal_date) values
  -- BNI Grow — Jakarta Barat
  ('mem-041','ch-grow','Arief Gunadi',   'muhfahmifm@gmail.com','082240274833','Gunadi Wisata',        'Travel Agent',                   'active', date '2026-02-01', date '2027-02-01'),
  ('mem-042','ch-grow','Clarissa Tan',   'fahmi@wit.id',        '082240274833','Tan & Rekan HKI',      'Intellectual Property Law',      'active', date '2026-02-01', date '2027-02-01'),
  ('mem-043','ch-grow','Hanum Safitri',  'muhfahmifm@gmail.com','082240274833','Dapur Hanum',          'Caterer',                        'active', date '2026-02-01', date '2027-02-01'),
  ('mem-044','ch-grow','Bima Oktavian', 'fahmi@wit.id',        '082240274833','Oktavian Coaching',    'Sales Training/Coach',           'active', date '2026-02-01', date '2027-02-01'),
  ('mem-045','ch-grow','Galih Ramadhan', 'muhfahmifm@gmail.com','082240274833','PT Jaringan Nusa',     'IT & Networks',                  'active', date '2026-12-01', date '2027-12-01'),

  -- BNI Rise — Bandung
  ('mem-046','ch-rise','Indira Kusnadi', 'fahmi@wit.id',        '082240274833','Kusnadi HR Partner',   'Human Resources',                'active', date '2025-12-01', date '2026-12-01'),
  ('mem-047','ch-rise','Teguh Santika',  'muhfahmifm@gmail.com','082240274833','Santika Proteksi',     'Health Insurance',               'active', date '2026-03-01', date '2027-03-01'),
  ('mem-048','ch-rise','Wulan Pertiwi',  'fahmi@wit.id',        '082240274833','Kopi Pertiwi',         'Beverages',                      'active', date '2026-04-01', date '2027-04-01'),
  ('mem-049','ch-rise','Fikri Hamdani',  'muhfahmifm@gmail.com','082240274833','Hamdani Solusi Digital','IT Consultants',                'active', date '2026-05-01', date '2027-05-01'),
  ('mem-050','ch-rise','Sekar Ayuningtyas','fahmi@wit.id',      '082240274833','Taman Sekar Studio',   'Garden and Landscape Architect', 'active', date '2026-05-01', date '2027-05-01')
on conflict (id) do nothing;

commit;

do $$
declare
  jumlah int;
begin
  select count(*) into jumlah from members where chapter_id in ('ch-grow', 'ch-rise');
  raise notice 'seed 2026-12-01: chapter Grow dan Rise, % member', jumlah;
end $$;
