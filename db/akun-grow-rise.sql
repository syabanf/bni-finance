-- =============================================================================
-- Akun awal Grow dan Rise (permintaan klien 1 Desember 2026)
--
--   admin@bnisystem.id     Admin BNI   admin  nasional
--   st.grow@bnisystem.id   ST Grow     st     ch-grow
--   mc.grow@bnisystem.id   MC Grow     mc     ch-grow
--   st.rise@bnisystem.id   ST Rise     st     ch-rise
--   mc.rise@bnisystem.id   MC Rise     mc     ch-rise
--
-- Semua akun memakai kata sandi bawaan yang ditetapkan klien. Kata sandinya
-- sengaja tidak ditulis di repo publik ini, hanya hash PBKDF2-SHA256-nya
-- (format auth.HashPassword). Minta setiap pemilik akun menggantinya setelah
-- masuk pertama kali, lewat Profil atau "Lupa kata sandi".
--
-- Berbeda dari db/seeds/, berkas ini boleh dijalankan di produksi, SETELAH
-- laporan Grow dan Rise diimpor: akun ST dan MC hanya dibuat bila chapternya
-- sudah ada. Idempoten; akun yang emailnya sudah terdaftar tidak disentuh,
-- termasuk kata sandinya.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/akun-grow-rise.sql
-- =============================================================================

begin;

insert into users (email, password_hash, name, role, chapter_id)
select email, password_hash, name, role, chapter_id from (values
  ('admin@bnisystem.id', 'pbkdf2_sha256$600000$8E91nkEOwfXCSO3KhLt2Yw$MGzQwN9hvF8jH9bxi4mED9Xv4C8dn4auh1hiEHrb3rQ', 'Admin BNI', 'admin'::user_role, null)
) as v(email, password_hash, name, role, chapter_id)
on conflict (email) do nothing;

insert into users (email, password_hash, name, role, chapter_id)
select v.email, v.password_hash, v.name, v.role, v.chapter_id from (values
  ('st.grow@bnisystem.id', 'pbkdf2_sha256$600000$WkiYhVIIQpoiZep65WoaEA$7mqzD99QJr4VIUL7RfUcJawBsCGT8RdxaN9egYsglys', 'ST Grow', 'st'::user_role, 'ch-grow'),
  ('mc.grow@bnisystem.id', 'pbkdf2_sha256$600000$+NysF30+fATa2tJi4E8tCA$D2OCdMFXC1wkp7GoBdt8AsAL8ZNsQkDa3WmYtIoMG5M', 'MC Grow', 'mc'::user_role, 'ch-grow'),
  ('st.rise@bnisystem.id', 'pbkdf2_sha256$600000$WbQFs3j2NJpl+apqJ9y7fA$wnfCluEALdw/5owXxOjXzZqFQSOrPvrZ8Dv8uDvaZcY', 'ST Rise', 'st'::user_role, 'ch-rise'),
  ('mc.rise@bnisystem.id', 'pbkdf2_sha256$600000$rTF2J2AV/JzUouffdYv1pA$a3HNKArNXm9wyLzxsvtYLY5a2iJ5t5myeS2yC6JbU0I', 'MC Rise', 'mc'::user_role, 'ch-rise')
) as v(email, password_hash, name, role, chapter_id)
join chapters c on c.id = v.chapter_id
on conflict (email) do nothing;

commit;

do $$
declare
  ada int; tanpa_chapter text;
begin
  select count(*) into ada from users where email like '%@bnisystem.id';
  select string_agg(x, ', ') into tanpa_chapter
    from unnest(array['ch-grow', 'ch-rise']) as x
   where not exists (select 1 from chapters where id = x);
  if tanpa_chapter is not null then
    raise warning 'chapter % belum ada; akun ST dan MC-nya dilewati. Impor laporannya dulu, lalu jalankan berkas ini lagi.', tanpa_chapter;
  end if;
  raise notice 'akun @bnisystem.id terdaftar: %', ada;
end $$;
