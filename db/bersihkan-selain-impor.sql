-- =============================================================================
-- Menghapus seluruh data bisnis KECUALI member hasil Impor Data di chapter Grow
-- dan Rise (keputusan klien 1 Desember 2026).
--
-- Yang dihapus: chapter lain, member lain (termasuk member Grow/Rise yang bukan
-- hasil impor), invoice, pembayaran, bukti bayar, jejak audit invoice, log
-- pengingat, permintaan konfirmasi renewal, dan akun ST/MC milik chapter yang
-- dihapus.
--
-- Yang TIDAK disentuh: akun admin dan user nasional, app_settings, fee_settings,
-- master periode renewal, master bidang usaha, dan log integrasi.
--
-- Member hasil impor dikenali dari awalan id "bc-" yang ditulis importer BNI
-- Connect (importer.idBNI).
--
-- TIDAK BISA DIBATALKAN. Backup lebih dulu:
--
--   pg_dump "$DATABASE_URL" -Fc -f backup-sebelum-bersihkan.dump
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/bersihkan-selain-impor.sql
--
-- Seluruhnya satu transaksi. Skrip berhenti tanpa mengubah apa pun bila belum
-- ada member hasil impor di Grow dan Rise, supaya tidak ada yang menjalankannya
-- sebelum impor dan berakhir dengan basis data kosong.
--
-- Berkas bukti bayar di UPLOAD_DIR tidak ikut terhapus; hapus foldernya bila
-- perlu setelah skrip ini berhasil.
-- =============================================================================

begin;

create temp table simpan_member on commit drop as
  select id from members
   where chapter_id in ('ch-grow', 'ch-rise') and id like 'bc-%';

do $$
begin
  if not exists (select 1 from simpan_member) then
    raise exception 'Belum ada member hasil impor di chapter Grow atau Rise. Impor laporannya lewat Impor Data dulu; tidak ada yang diubah.';
  end if;
end $$;

create temp table buang_invoice on commit drop as
  select id from invoices where member_id not in (select id from simpan_member);

delete from payment_proofs  where invoice_id in (select id from buang_invoice);
delete from invoice_audit_log where invoice_id in (select id from buang_invoice);
delete from reminder_log    where invoice_id in (select id from buang_invoice);
delete from payments        where invoice_id in (select id from buang_invoice);
delete from invoices        where id in (select id from buang_invoice);

delete from renewal_requests where member_id not in (select id from simpan_member);
delete from members          where id not in (select id from simpan_member);

-- Akun ST dan MC ikut chapternya. Tidak di-NULL-kan: chapter_id kosong berarti
-- pengguna nasional, jadi mengosongkannya justru memperluas hak akses.
update renewal_requests set assigned_mc = null
 where assigned_mc in (select id from users where chapter_id is not null and chapter_id not in ('ch-grow', 'ch-rise'));
update renewal_requests set answered_by = null
 where answered_by in (select id from users where chapter_id is not null and chapter_id not in ('ch-grow', 'ch-rise'));
delete from users where chapter_id is not null and chapter_id not in ('ch-grow', 'ch-rise');

delete from chapters where id not in ('ch-grow', 'ch-rise');

do $$
declare
  c int; m int; i int;
begin
  select count(*) into c from chapters;
  select count(*) into m from members;
  select count(*) into i from invoices;
  raise notice 'tersisa: % chapter, % member hasil impor, % invoice', c, m, i;
end $$;

commit;
