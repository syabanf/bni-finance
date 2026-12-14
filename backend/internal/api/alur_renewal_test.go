package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/syabanf/bni-finance/backend/internal/domain"
	"github.com/syabanf/bni-finance/backend/internal/testdb"
)

// Alur renewal dari klien lewat HTTP di atas Postgres: ST meminta konfirmasi,
// MC menjawab Diterima dan invoice terbit otomatis, ST mengirim bukti bayar,
// finance memverifikasi, lalu finance mengajukan renewal ke BNI Global.
//
// Setiap langkah juga memeriksa tahap yang tampil di Konfirmasi Renewal.
func TestAlurRenewalKlien(t *testing.T) {
	s := newLiveServer(t)

	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-alur","name":"Alur","displayName":"BNI Alur","cityName":"Jakarta"}`, http.StatusCreated)
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-lain","name":"Lain","displayName":"BNI Lain","cityName":"Bandung"}`, http.StatusCreated)
	var m domain.Member
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-alur","name":"Anggota Alur","renewalDate":"`+inDays(20)+`"}`,
		http.StatusCreated), &m)

	st := s.tokenPeran(t, domain.RoleST, "ch-alur")
	stLain := s.tokenPeran(t, domain.RoleST, "ch-lain")
	mc := s.tokenPeran(t, domain.RoleMC, "ch-alur")

	periode := "uji-alur"
	testdb.Periode(t, s.pool, periode)
	// MC menyusun daftar konfirmasi chapternya; ST hanya memantau. MC boleh
	// membaca laporan BNI Connect tetapi tidak menerapkan impor.
	s.reqAs(t, st, http.MethodPost, "/api/v1/import/members", "x", http.StatusForbidden)
	s.reqAs(t, mc, http.MethodPost, "/api/v1/import/members?terapkan=true", "x", http.StatusForbidden)
	s.reqAs(t, mc, http.MethodPost, "/api/v1/import/chapters", "x", http.StatusForbidden)
	s.reqAs(t, mc, http.MethodPost, "/api/v1/import/members", "id,name,chapter_id\nm-lain,Orang Lain,ch-lain\n", http.StatusForbidden)
	daftar := `{"memberIds":["` + m.ID + `"],"period":"` + periode + `"}`
	s.reqAs(t, st, http.MethodPost, "/api/v1/renewal-requests", daftar, http.StatusForbidden)
	s.reqAs(t, mc, http.MethodPost, "/api/v1/renewal-requests", daftar, http.StatusCreated)

	permintaan := func() domain.RenewalRequest {
		t.Helper()
		var out struct{ Data []domain.RenewalRequest }
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/renewal-requests?chapterId=ch-alur", "", http.StatusOK), &out)
		if len(out.Data) != 1 {
			t.Fatalf("permintaan konfirmasi: dapat %d baris, mau 1", len(out.Data))
		}
		return out.Data[0]
	}
	tahap := func(mau domain.RenewalStage) {
		t.Helper()
		if dapat := permintaan().Stage; dapat != mau {
			t.Fatalf("tahap: dapat %q, mau %q", dapat, mau)
		}
	}
	tahap(domain.RenewalStage(domain.RenewalPending))
	idKonfirmasi := permintaan().ID
	s.req(t, http.MethodGet, "/api/v1/renewal-requests?stage=ngawur", "", http.StatusBadRequest)

	// Langkah 3 dan 4 (sejak 30 November 2026). ST tidak bisa menjawab. MC
	// menjawab Diterima dan invoice renewal terbit otomatis. Paper.id tidak
	// dikonfigurasi di tes ini, jadi invoicenya tersimpan sebagai draft dan
	// MC menerima alasannya.
	terima := `{"answer":"will_renew"}`
	s.reqAs(t, st, http.MethodPatch, "/api/v1/renewal-requests/"+idKonfirmasi, terima, http.StatusForbidden)
	var jawab struct {
		Answer  domain.RenewalAnswer
		Tagihan struct {
			InvoiceID, Number, Pesan string
			Terkirim                 bool
		}
	}
	mustJSON(t, s.reqAs(t, mc, http.MethodPatch, "/api/v1/renewal-requests/"+idKonfirmasi, terima, http.StatusOK), &jawab)
	if jawab.Answer != domain.RenewalWillRenew || jawab.Tagihan.InvoiceID == "" || jawab.Tagihan.Terkirim ||
		!strings.Contains(jawab.Tagihan.Pesan, "belum terkirim") {
		t.Fatalf("jawaban Diterima: %+v", jawab)
	}
	tahap(domain.StageInvoiceDraft)
	var inv domain.Invoice
	mustJSON(t, s.req(t, http.MethodGet, "/api/v1/invoices/"+jawab.Tagihan.InvoiceID, "", http.StatusOK), &inv)
	if inv.Type != domain.TypeRenewal || inv.Amount <= 0 || inv.BilledTo != "personal" ||
		inv.PeriodStart.Format(domain.DateLayout) != inDays(20) {
		t.Fatalf("invoice otomatis: tipe %s, nominal %d, atas nama %q, mulai %s",
			inv.Type, inv.Amount, inv.BilledTo, inv.PeriodStart)
	}

	// Menjawab Diterima lagi tidak menerbitkan invoice kedua.
	jawab.Tagihan.InvoiceID, jawab.Tagihan.Pesan = "", ""
	mustJSON(t, s.reqAs(t, mc, http.MethodPatch, "/api/v1/renewal-requests/"+idKonfirmasi, terima, http.StatusOK), &jawab)
	if jawab.Tagihan.InvoiceID != "" || !strings.Contains(jawab.Tagihan.Pesan, "belum dibayar ("+inv.Number+")") {
		t.Fatalf("jawaban Diterima kedua: %+v", jawab.Tagihan)
	}

	// ST tidak menerbitkan dan tidak mengirim invoice.
	badan := `{"memberId":"` + m.ID + `","chapterId":"ch-alur","type":"renewal","amount":11523200,` +
		`"dueDate":"` + inDays(30) + `","periodStart":"` + inDays(0) + `","periodEnd":"` + inDays(365) + `"}`
	s.reqAs(t, st, http.MethodPost, "/api/v1/invoices", badan, http.StatusForbidden)
	s.reqAs(t, st, http.MethodPost, "/api/v1/invoices/send-bulk", `{"invoiceIds":["`+inv.ID+`"]}`, http.StatusForbidden)
	s.req(t, http.MethodPatch, "/api/v1/invoices/"+inv.ID, `{"status":"sent"}`, http.StatusOK)
	tahap(domain.StageInvoiced)

	// Langkah 5. ST mengirim bukti, dan tidak bisa menandai lunas sendiri.
	bukti := `{"invoiceId":"` + inv.ID + `","amount":11523200,"paidAt":"` + inDays(0) +
		`","paymentMethod":"bank_transfer","proofUrl":"/uploads/20261124-bukti.jpg"}`
	s.reqAs(t, st, http.MethodPost, "/api/v1/payments", `{"invoiceId":"`+inv.ID+`","amount":1}`, http.StatusForbidden)
	s.reqAs(t, stLain, http.MethodPost, "/api/v1/payment-proofs", bukti, http.StatusNotFound)
	s.reqAs(t, st, http.MethodPost, "/api/v1/payment-proofs",
		`{"invoiceId":"`+inv.ID+`","amount":1,"paidAt":"`+inDays(0)+`","proofUrl":"https://luar.invalid/a.jpg"}`,
		http.StatusBadRequest)
	var p1 domain.PaymentProof
	mustJSON(t, s.reqAs(t, st, http.MethodPost, "/api/v1/payment-proofs", bukti, http.StatusCreated), &p1)
	s.reqAs(t, st, http.MethodPost, "/api/v1/payment-proofs", bukti, http.StatusConflict)
	tahap(domain.StageProofPending)

	// ST tidak memverifikasi. Finance yang menolak tanpa alasan mendapat 400.
	// Dengan alasan, bukti ditolak dan invoice tetap belum lunas.
	s.reqAs(t, st, http.MethodPost, "/api/v1/payment-proofs/"+p1.ID+"/approve", `{}`, http.StatusForbidden)
	s.req(t, http.MethodPost, "/api/v1/payment-proofs/"+p1.ID+"/reject", `{}`, http.StatusBadRequest)
	var ditolak domain.PaymentProof
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/payment-proofs/"+p1.ID+"/reject",
		`{"note":"nominal tidak terbaca"}`, http.StatusOK), &ditolak)
	if ditolak.Status != domain.ProofRejected || ditolak.ReviewNote == nil {
		t.Fatalf("bukti ditolak: %+v", ditolak)
	}
	s.req(t, http.MethodPost, "/api/v1/payment-proofs/"+p1.ID+"/approve", `{}`, http.StatusConflict)
	tahap(domain.StageInvoiced)

	// Bukti kedua bisa ditarik ST selama belum diperiksa, lalu dikirim lagi.
	var p2 domain.PaymentProof
	mustJSON(t, s.reqAs(t, st, http.MethodPost, "/api/v1/payment-proofs", bukti, http.StatusCreated), &p2)
	s.reqAs(t, stLain, http.MethodDelete, "/api/v1/payment-proofs/"+p2.ID, "", http.StatusNotFound)
	s.reqAs(t, st, http.MethodDelete, "/api/v1/payment-proofs/"+p2.ID, "", http.StatusNoContent)
	var p3 domain.PaymentProof
	mustJSON(t, s.reqAs(t, st, http.MethodPost, "/api/v1/payment-proofs", bukti, http.StatusCreated), &p3)

	// Saringan dan batas chapter pada daftar bukti: ST chapter lain tidak
	// melihat apa pun, dan tiap saringan mengembalikan himpunan yang tepat.
	jumlahBukti := func(token, q string) int {
		t.Helper()
		var out struct{ Meta struct{ Total int } }
		mustJSON(t, s.reqAs(t, token, http.MethodGet, "/api/v1/payment-proofs"+q, "", http.StatusOK), &out)
		return out.Meta.Total
	}
	for _, k := range []struct {
		nama, token, q string
		mau            int
	}{
		{"ST chapter lain", stLain, "", 0},
		{"ST chapter lain, saring chapter orang", stLain, "?chapterId=ch-alur", 0},
		{"ST sendiri", st, "", 2},
		{"menunggu", st, "?status=pending", 1},
		{"ditolak", st, "?status=rejected", 1},
		{"disetujui", st, "?status=approved", 0},
		{"per invoice", s.token, "?invoiceId=" + inv.ID, 2},
		{"chapter lain oleh admin", s.token, "?chapterId=ch-lain", 0},
	} {
		if dapat := jumlahBukti(k.token, k.q); dapat != k.mau {
			t.Errorf("daftar bukti %s: dapat %d, mau %d", k.nama, dapat, k.mau)
		}
	}
	s.req(t, http.MethodGet, "/api/v1/payment-proofs?status=ngawur", "", http.StatusBadRequest)
	s.reqAs(t, stLain, http.MethodGet, "/api/v1/payment-proofs/"+p3.ID, "", http.StatusNotFound)

	var disetujui domain.PaymentProof
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/payment-proofs/"+p3.ID+"/approve", `{}`, http.StatusOK), &disetujui)
	if disetujui.Status != domain.ProofApproved || disetujui.PaymentID == nil || disetujui.InvoiceStatus != domain.StatusPaid {
		t.Fatalf("bukti disetujui: %+v", disetujui)
	}
	s.reqAs(t, st, http.MethodDelete, "/api/v1/payment-proofs/"+p3.ID, "", http.StatusConflict)
	var bayar struct{ Data []domain.Payment }
	mustJSON(t, s.req(t, http.MethodGet, "/api/v1/payments?invoiceId="+inv.ID, "", http.StatusOK), &bayar)
	if len(bayar.Data) != 1 || bayar.Data[0].ProofURL == nil {
		t.Fatalf("pembayaran dari bukti: %+v", bayar.Data)
	}
	tahap(domain.StagePaid)

	// Langkah 6. ST tidak mengajukan. Finance menandai, dan tanda kedua dilewati.
	var belum struct{ Meta struct{ Total int } }
	mustJSON(t, s.req(t, http.MethodGet, "/api/v1/invoices?submission=pending", "", http.StatusOK), &belum)
	if belum.Meta.Total != 1 {
		t.Fatalf("lunas belum diajukan: %d, mau 1", belum.Meta.Total)
	}
	ajukan := `{"ids":["` + inv.ID + `"]}`
	s.reqAs(t, st, http.MethodPost, "/api/v1/invoices/renewal-submissions", ajukan, http.StatusForbidden)
	s.req(t, http.MethodPost, "/api/v1/invoices/renewal-submissions",
		`{"ids":["`+inv.ID+`"],"submittedAt":"`+inDays(2)+`"}`, http.StatusBadRequest)
	var tanda struct{ Ditandai, Dilewati int }
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices/renewal-submissions", ajukan, http.StatusOK), &tanda)
	if tanda.Ditandai != 1 {
		t.Fatalf("pengajuan: %+v", tanda)
	}
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices/renewal-submissions", ajukan, http.StatusOK), &tanda)
	if tanda.Ditandai != 0 || tanda.Dilewati != 1 {
		t.Fatalf("pengajuan ulang: %+v", tanda)
	}
	tahap(domain.StageSubmitted)

	// Batas chapter pada daftar konfirmasi dan saringan pengajuan.
	for _, k := range []struct {
		nama, token, path string
		mau               int
	}{
		{"konfirmasi, ST chapter lain", stLain, "/api/v1/renewal-requests", 0},
		{"konfirmasi, ST sendiri", st, "/api/v1/renewal-requests", 1},
		{"tahap diajukan", st, "/api/v1/renewal-requests?stage=submitted", 1},
		{"tahap lunas", st, "/api/v1/renewal-requests?stage=paid", 0},
		{"sudah diajukan, ST chapter lain", stLain, "/api/v1/invoices?submission=done", 0},
		{"sudah diajukan, ST sendiri", st, "/api/v1/invoices?submission=done", 1},
		{"belum diajukan", s.token, "/api/v1/invoices?submission=pending", 0},
	} {
		var out struct{ Meta struct{ Total int } }
		mustJSON(t, s.reqAs(t, k.token, http.MethodGet, k.path, "", http.StatusOK), &out)
		if out.Meta.Total != k.mau {
			t.Errorf("%s: dapat %d, mau %d", k.nama, out.Meta.Total, k.mau)
		}
	}

	var jejak struct{ Data []domain.AuditEntry }
	mustJSON(t, s.req(t, http.MethodGet, "/api/v1/invoices/"+inv.ID+"/audit", "", http.StatusOK), &jejak)
	adaPengajuan := false
	for _, e := range jejak.Data {
		adaPengajuan = adaPengajuan || e.Action == domain.AuditRenewalSubmitted
	}
	if !adaPengajuan {
		t.Fatalf("jejak audit tanpa pengajuan renewal: %+v", jejak.Data)
	}

	// Laporan renewal: MC melihat jawabannya, ST melihat lunas dan belum, dan
	// ST chapter lain tidak melihat angka chapter ini.
	laporan := func(token string) domain.LaporanRenewal {
		t.Helper()
		var out domain.LaporanRenewal
		mustJSON(t, s.reqAs(t, token, http.MethodGet, "/api/v1/reports/renewal?period="+periode, "", http.StatusOK), &out)
		return out
	}
	lap := laporan(st)
	if len(lap.PerPeriode) != 1 || len(lap.PerChapter) != 1 {
		t.Fatalf("laporan ST: %+v", lap)
	}
	if p := lap.PerPeriode[0]; p.Kunci != periode || p.Diminta != 1 || p.Diterima != 1 || p.Ditolak != 0 ||
		p.Lunas != 1 || p.BelumBayar != 0 || p.NominalLunas != inv.Amount {
		t.Errorf("ringkasan periode: %+v", p)
	}
	if lain := laporan(stLain); len(lain.PerPeriode) != 0 || len(lain.PerChapter) != 0 {
		t.Errorf("ST chapter lain melihat laporan chapter ini: %+v", lain)
	}

	// Tanda yang salah pasang bisa dibatalkan, dan pembatalan kedua ditolak.
	s.req(t, http.MethodDelete, "/api/v1/invoices/"+inv.ID+"/renewal-submission", "", http.StatusOK)
	s.req(t, http.MethodDelete, "/api/v1/invoices/"+inv.ID+"/renewal-submission", "", http.StatusConflict)
	tahap(domain.StagePaid)
}

// tokenPeran menandatangani token ST atau MC yang terikat ke satu chapter.
func (s *liveStack) tokenPeran(t *testing.T, peran domain.UserRole, chapterID string) string {
	t.Helper()
	// Akunnya dibuat sungguhan: jawaban MC menulis answered_by yang menunjuk
	// ke tabel users lewat foreign key.
	u := domain.User{Email: string(peran) + "-" + chapterID + "@example.com",
		Name: string(peran) + " " + chapterID, Role: peran, ChapterID: &chapterID}
	if err := s.pool.QueryRow(context.Background(), `
		INSERT INTO users (email, password_hash, name, role, chapter_id) VALUES ($1, '-', $2, $3, $4)
		ON CONFLICT (lower(email)) DO UPDATE SET name = excluded.name
		RETURNING id::text`, u.Email, u.Name, peran, chapterID).Scan(&u.ID); err != nil {
		t.Fatalf("buat akun %s: %v", peran, err)
	}
	t.Cleanup(func() { _, _ = s.pool.Exec(context.Background(), "DELETE FROM users WHERE id = $1", u.ID) })
	token, _, err := s.signer.Sign(u, time.Now())
	if err != nil {
		t.Fatalf("tanda tangani token ST: %v", err)
	}
	return token
}

func mustJSON(t *testing.T, b []byte, v any) {
	t.Helper()
	if err := json.Unmarshal(b, v); err != nil {
		t.Fatalf("decode %s: %v", b, err)
	}
}

// Void massal tanpa alasan: draft dan invoice terkirim batal, invoice lunas
// dilaporkan gagal, dan ST tidak bisa memakainya.
func TestVoidMassal(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-void","name":"Void","displayName":"BNI Void","cityName":"Jakarta"}`, http.StatusCreated)
	// Satu member per invoice: member hanya boleh punya satu invoice pendaftaran.
	buat := func(status string) string {
		t.Helper()
		var m domain.Member
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
			`{"chapterId":"ch-void","name":"Anggota `+status+`","status":"pending"}`, http.StatusCreated), &m)
		var inv domain.Invoice
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices",
			`{"memberId":"`+m.ID+`","chapterId":"ch-void","type":"registration","amount":1000,`+
				`"dueDate":"`+inDays(30)+`","periodStart":"`+inDays(0)+`","periodEnd":"`+inDays(365)+`"}`,
			http.StatusCreated), &inv)
		for _, st := range strings.Split(status, ",") {
			if st != "draft" {
				s.req(t, http.MethodPatch, "/api/v1/invoices/"+inv.ID, `{"status":"`+st+`"}`, http.StatusOK)
			}
		}
		return inv.ID
	}
	draft, terkirim, lunas := buat("draft"), buat("sent"), buat("sent,paid")
	badan := `{"invoiceIds":["` + draft + `","` + terkirim + `","` + lunas + `"]}`

	s.reqAs(t, s.tokenPeran(t, domain.RoleST, "ch-void"), http.MethodPost, "/api/v1/invoices/void", badan, http.StatusForbidden)
	var hasil struct {
		Berhasil, Gagal int
		Baris           []struct {
			InvoiceID string
			Berhasil  bool
			Status    int
		}
	}
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices/void", badan, http.StatusOK), &hasil)
	if hasil.Berhasil != 2 || hasil.Gagal != 1 {
		t.Fatalf("void massal: %+v", hasil)
	}
	for _, b := range hasil.Baris {
		if b.InvoiceID == lunas && (b.Berhasil || b.Status != http.StatusConflict) {
			t.Errorf("invoice lunas ikut di-void: %+v", b)
		}
	}
	for _, id := range []string{draft, terkirim} {
		var inv domain.Invoice
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/invoices/"+id, "", http.StatusOK), &inv)
		if inv.Status != domain.StatusCancelled || inv.CancelReason == nil || *inv.CancelReason != "Void" {
			t.Errorf("invoice %s sesudah void: status %s", id, inv.Status)
		}
	}
	// Invoice yang dihapus tidak tampil di daftar mana pun (8 Desember 2026),
	// tetapi detailnya masih bisa dibuka lewat id.
	for _, q := range []string{"", "&status=cancelled", "&status=void"} {
		var daftar struct{ Data []domain.Invoice }
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/invoices?chapterId=ch-void"+q, "", http.StatusOK), &daftar)
		for _, inv := range daftar.Data {
			if inv.ID == draft || inv.ID == terkirim {
				t.Errorf("invoice yang dihapus masih tampil di daftar%s", q)
			}
		}
	}
	// Void kedua atas invoice yang sudah dihapus ditolak per baris, tidak 500.
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices/void", `{"invoiceIds":["`+draft+`"]}`, http.StatusOK), &hasil)
	if hasil.Gagal != 1 {
		t.Fatalf("void ulang: %+v", hasil)
	}

	// Invoice Dibatalkan juga bisa dihapus (masukan klien 8 Desember 2026):
	// pindah ke Dihapus, dan alasan pembatalan lamanya tercatat di riwayat.
	batal := buat("sent")
	s.req(t, http.MethodPatch, "/api/v1/invoices/"+batal, `{"status":"cancelled","cancelReason":"salah nominal"}`, http.StatusOK)
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices/void", `{"invoiceIds":["`+batal+`"]}`, http.StatusOK), &hasil)
	if hasil.Berhasil != 1 {
		t.Fatalf("hapus invoice dibatalkan: %+v", hasil)
	}
	var catatan string
	if err := s.pool.QueryRow(context.Background(),
		`SELECT notes FROM invoice_audit_log WHERE invoice_id = $1 ORDER BY created_at DESC LIMIT 1`, batal).Scan(&catatan); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(catatan, "sebelumnya dibatalkan: salah nominal") {
		t.Errorf("catatan riwayat: %q", catatan)
	}
}

// Master data bidang usaha: semua peran membaca, admin mengubah, nama ganda
// ditolak, dan mengganti nama ikut mengganti bidang usaha member.
func TestBidangUsaha(t *testing.T) {
	s := newLiveServer(t)
	_, _ = s.pool.Exec(context.Background(), "DELETE FROM business_fields")
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-bidang","name":"Bidang","displayName":"BNI Bidang","cityName":"Jakarta"}`, http.StatusCreated)
	st := s.tokenPeran(t, domain.RoleST, "ch-bidang")

	var b domain.BusinessField
	s.reqAs(t, st, http.MethodPost, "/api/v1/business-fields", `{"name":"Kuliner"}`, http.StatusForbidden)
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/business-fields", `{"name":"  Kuliner  "}`, http.StatusCreated), &b)
	if b.Name != "Kuliner" {
		t.Fatalf("nama tidak dirapikan: %q", b.Name)
	}
	s.req(t, http.MethodPost, "/api/v1/business-fields", `{"name":"kuliner"}`, http.StatusConflict)
	s.req(t, http.MethodPost, "/api/v1/business-fields", `{"name":" "}`, http.StatusBadRequest)

	s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-bidang","name":"Pemilik Warung","businessField":"Kuliner"}`, http.StatusCreated)
	mustJSON(t, s.req(t, http.MethodPatch, "/api/v1/business-fields/"+strconv.FormatInt(b.ID, 10),
		`{"name":"Makanan dan Minuman"}`, http.StatusOK), &b)
	if b.Name != "Makanan dan Minuman" || b.MemberCount != 1 {
		t.Fatalf("ganti nama: %+v", b)
	}
	var daftar struct{ Data []domain.BusinessField }
	mustJSON(t, s.reqAs(t, st, http.MethodGet, "/api/v1/business-fields", "", http.StatusOK), &daftar)
	if len(daftar.Data) != 1 {
		t.Fatalf("daftar bidang usaha: %+v", daftar.Data)
	}
	s.req(t, http.MethodDelete, "/api/v1/business-fields/"+strconv.FormatInt(b.ID, 10), "", http.StatusNoContent)
	s.req(t, http.MethodDelete, "/api/v1/business-fields/"+strconv.FormatInt(b.ID, 10), "", http.StatusNotFound)
	s.req(t, http.MethodDelete, "/api/v1/business-fields/abc", "", http.StatusNotFound)
}

// Saringan periode pada invoice dan pembayaran memakai awal masa keanggotaan.
func TestSaringPeriode(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-periode","name":"Periode","displayName":"BNI Periode","cityName":"Jakarta"}`, http.StatusCreated)
	var m domain.Member
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-periode","name":"Anggota Periode","status":"pending"}`, http.StatusCreated), &m)
	var inv domain.Invoice
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices",
		`{"memberId":"`+m.ID+`","chapterId":"ch-periode","type":"registration","amount":1000,`+
			`"dueDate":"2026-07-10","periodStart":"2026-07-15","periodEnd":"2027-07-15"}`, http.StatusCreated), &inv)
	s.req(t, http.MethodPost, "/api/v1/payments", `{"invoiceId":"`+inv.ID+`","amount":1000}`, http.StatusCreated)

	jumlah := func(path string) int {
		t.Helper()
		var out struct{ Meta struct{ Total int } }
		mustJSON(t, s.req(t, http.MethodGet, path, "", http.StatusOK), &out)
		return out.Meta.Total
	}
	for _, k := range []struct {
		q   string
		mau int
	}{
		{"periodFrom=2026-07-01&periodTo=2026-12-31", 1},
		{"periodFrom=2026-01-01&periodTo=2026-06-30", 0},
		{"periodFrom=2026-07-15", 1},
		{"periodTo=2026-07-14", 0},
	} {
		if n := jumlah("/api/v1/invoices?chapterId=ch-periode&" + k.q); n != k.mau {
			t.Errorf("invoice %s: dapat %d, mau %d", k.q, n, k.mau)
		}
		if n := jumlah("/api/v1/payments?chapterId=ch-periode&" + k.q); n != k.mau {
			t.Errorf("pembayaran %s: dapat %d, mau %d", k.q, n, k.mau)
		}
	}
	// Dashboard, laporan, dan bukti bayar memakai sumbu yang sama.
	var dasbor struct{ Total struct{ Count int } }
	for _, k := range []struct {
		q   string
		mau int
	}{{"periodFrom=2026-07-01&periodTo=2026-12-31", 1}, {"periodFrom=2027-01-01", 0}} {
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/dashboard/summary?"+k.q, "", http.StatusOK), &dasbor)
		if dasbor.Total.Count != k.mau {
			t.Errorf("dashboard %s: %d, mau %d", k.q, dasbor.Total.Count, k.mau)
		}
		var lap struct{ Count int }
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/reports/summary?"+k.q, "", http.StatusOK), &lap)
		if lap.Count != k.mau {
			t.Errorf("laporan %s: %d, mau %d", k.q, lap.Count, k.mau)
		}
		if n := jumlah("/api/v1/payment-proofs?" + k.q); n != 0 {
			t.Errorf("bukti bayar %s: %d, mau 0", k.q, n)
		}
	}
	s.req(t, http.MethodGet, "/api/v1/dashboard/summary?periodTo=x", "", http.StatusBadRequest)
	s.req(t, http.MethodGet, "/api/v1/reports/summary?periodFrom=x", "", http.StatusBadRequest)
	s.req(t, http.MethodGet, "/api/v1/payment-proofs?periodFrom=x", "", http.StatusBadRequest)
	s.req(t, http.MethodGet, "/api/v1/invoices?periodFrom=kemarin", "", http.StatusBadRequest)
	s.req(t, http.MethodGet, "/api/v1/payments?periodTo=2026-13-40", "", http.StatusBadRequest)
}

// Invoice renewal yang diterbitkan SEBELUM konfirmasinya diminta tetap
// menahan invoice otomatis: tanpa penjaga ini member tertagih dua kali, sekali
// untuk tahun ini dan sekali lagi untuk tahun berikutnya.
func TestInvoiceOtomatisTidakMenggandakan(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-ganda","name":"Ganda","displayName":"BNI Ganda","cityName":"Jakarta"}`, http.StatusCreated)
	var m domain.Member
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-ganda","name":"Anggota Lama","renewalDate":"`+inDays(10)+`"}`, http.StatusCreated), &m)

	// Invoice lama dari alur sebelumnya: konfirmasi lama, lalu invoice terkirim.
	konfirmasiRenewal(t, s.pool, m.ID)
	var lama domain.Invoice
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices",
		`{"memberId":"`+m.ID+`","chapterId":"ch-ganda","type":"renewal","amount":1000,`+
			`"dueDate":"`+inDays(10)+`","periodStart":"`+inDays(10)+`","periodEnd":"`+inDays(375)+`"}`,
		http.StatusCreated), &lama)
	s.req(t, http.MethodPatch, "/api/v1/invoices/"+lama.ID, `{"status":"sent"}`, http.StatusOK)

	// Konfirmasi baru, lalu MC menerima.
	periode := "uji-ganda"
	testdb.Periode(t, s.pool, periode)
	s.req(t, http.MethodPost, "/api/v1/renewal-requests", `{"memberIds":["`+m.ID+`"],"period":"`+periode+`"}`, http.StatusCreated)
	var daftar struct{ Data []domain.RenewalRequest }
	mustJSON(t, s.req(t, http.MethodGet, "/api/v1/renewal-requests?period="+periode, "", http.StatusOK), &daftar)
	var jawab struct {
		Tagihan struct{ InvoiceID, Pesan string }
	}
	mustJSON(t, s.reqAs(t, s.tokenPeran(t, domain.RoleMC, "ch-ganda"), http.MethodPatch,
		"/api/v1/renewal-requests/"+daftar.Data[0].ID, `{"answer":"will_renew"}`, http.StatusOK), &jawab)
	if jawab.Tagihan.InvoiceID != "" || !strings.Contains(jawab.Tagihan.Pesan, lama.Number) {
		t.Fatalf("invoice otomatis tetap dibuat di atas %s yang belum dibayar: %+v", lama.Number, jawab.Tagihan)
	}
}

// Pengaturan alur renewal (masukan klien 30 November 2026): invoice otomatis
// bisa dimatikan atau dibatasi ke draft, dan void bisa tidak menghapus dokumen
// Paper.id.
func TestPengaturanAlurRenewal(t *testing.T) {
	s := newLiveServer(t)
	setel := func(kunci, nilai string) {
		t.Helper()
		s.req(t, http.MethodPut, "/api/v1/app-settings/"+kunci, `{"value":"`+nilai+`"}`, http.StatusOK)
		t.Cleanup(func() { _, _ = s.pool.Exec(context.Background(), "DELETE FROM app_settings WHERE key = $1", kunci) })
	}
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-setel","name":"Setel","displayName":"BNI Setel","cityName":"Jakarta"}`, http.StatusCreated)
	mc := s.tokenPeran(t, domain.RoleMC, "ch-setel")
	periode := "uji-setel"
	testdb.Periode(t, s.pool, periode)

	terima := func(nama string) (jawab struct {
		Tagihan *struct{ InvoiceID, Mode, Pesan string }
	}) {
		t.Helper()
		var m domain.Member
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
			`{"chapterId":"ch-setel","name":"`+nama+`","renewalDate":"`+inDays(15)+`"}`, http.StatusCreated), &m)
		s.req(t, http.MethodPost, "/api/v1/renewal-requests", `{"memberIds":["`+m.ID+`"],"period":"`+periode+`"}`, http.StatusCreated)
		var daftar struct{ Data []domain.RenewalRequest }
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/renewal-requests?period="+periode, "", http.StatusOK), &daftar)
		for _, r := range daftar.Data {
			if r.MemberID == m.ID {
				mustJSON(t, s.reqAs(t, mc, http.MethodPatch, "/api/v1/renewal-requests/"+r.ID,
					`{"answer":"will_renew"}`, http.StatusOK), &jawab)
			}
		}
		return jawab
	}

	setel("renewal_invoice_otomatis", "mati")
	if j := terima("Anggota Mati"); j.Tagihan != nil {
		t.Fatalf("invoice otomatis mati tetap menagih: %+v", j.Tagihan)
	}
	setel("renewal_invoice_otomatis", "draft")
	j := terima("Anggota Draft")
	if j.Tagihan == nil || j.Tagihan.Mode != "draft" || j.Tagihan.InvoiceID == "" {
		t.Fatalf("mode draft: %+v", j.Tagihan)
	}
	var inv domain.Invoice
	mustJSON(t, s.req(t, http.MethodGet, "/api/v1/invoices/"+j.Tagihan.InvoiceID, "", http.StatusOK), &inv)
	if inv.Status != domain.StatusDraft {
		t.Fatalf("mode draft membuat invoice berstatus %s", inv.Status)
	}

	// Void tanpa menghapus di Paper.id: invoice yang punya dokumen Paper.id
	// tetap bisa di-void walau Paper.id tidak dikonfigurasi.
	s.req(t, http.MethodPatch, "/api/v1/invoices/"+inv.ID, `{"status":"sent"}`, http.StatusOK)
	if _, err := s.pool.Exec(context.Background(),
		"UPDATE invoices SET paper_id_invoice_id = 'pp-uji' WHERE id = $1", inv.ID); err != nil {
		t.Fatal(err)
	}
	var hasil struct{ Berhasil, Gagal int }
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices/void", `{"invoiceIds":["`+inv.ID+`"]}`, http.StatusOK), &hasil)
	if hasil.Gagal != 1 {
		t.Fatalf("void dengan Paper.id yang tidak dikonfigurasi harus gagal: %+v", hasil)
	}
	setel("void_hapus_paperid", "false")
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices/void", `{"invoiceIds":["`+inv.ID+`"]}`, http.StatusOK), &hasil)
	if hasil.Berhasil != 1 {
		t.Fatalf("void tanpa hapus Paper.id: %+v", hasil)
	}
}

// Pelunasan memperpanjang keanggotaan: pendaftaran lunas mengisi tanggal
// bergabung dan jatuh tempo, renewal lunas memajukan jatuh temponya setahun.
func TestLunasMemperpanjangKeanggotaan(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters", `{"id":"ch-lunas","name":"Lunas"}`, http.StatusCreated)
	var m domain.Member
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-lunas","name":"Calon Member","status":"visitor"}`, http.StatusCreated), &m)

	bayar := func(tipe, mulai, akhir string) {
		var inv domain.Invoice
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices",
			`{"memberId":"`+m.ID+`","chapterId":"ch-lunas","type":"`+tipe+`","amount":1000,`+
				`"dueDate":"`+mulai+`","periodStart":"`+mulai+`","periodEnd":"`+akhir+`"}`,
			http.StatusCreated), &inv)
		s.req(t, http.MethodPost, "/api/v1/payments", `{"invoiceId":"`+inv.ID+`","amount":1000}`, http.StatusCreated)
	}
	cek := func(status, bergabung, jatuhTempo string) {
		t.Helper()
		var gabung, tempo string
		var st string
		err := s.pool.QueryRow(context.Background(),
			`SELECT status::text, coalesce(joined_date::text,''), coalesce(renewal_date::text,'') FROM members WHERE id = $1`,
			m.ID).Scan(&st, &gabung, &tempo)
		if err != nil {
			t.Fatal(err)
		}
		if st != status || gabung != bergabung || tempo != jatuhTempo {
			t.Errorf("member = %s/%s/%s, mau %s/%s/%s", st, gabung, tempo, status, bergabung, jatuhTempo)
		}
	}

	bayar("registration", "2026-01-10", "2027-01-10")
	cek("new_member", "2026-01-10", "2027-01-10")

	konfirmasiRenewal(t, s.pool, m.ID)
	bayar("renewal", "2027-01-11", "2028-01-10")
	cek("active", "2026-01-10", "2028-01-10")
}

// Saringan kota memilih chapter lewat chapters.city_name di setiap daftar dan
// laporan yang juga menyaring chapter.
func TestSaringKota(t *testing.T) {
	s := newLiveServer(t)
	buat := func(chapter, kota string) {
		s.req(t, http.MethodPost, "/api/v1/chapters",
			`{"id":"`+chapter+`","name":"`+chapter+`","cityName":"`+kota+`"}`, http.StatusCreated)
		var m domain.Member
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
			`{"chapterId":"`+chapter+`","name":"Anggota `+chapter+`","status":"pending"}`, http.StatusCreated), &m)
		var inv domain.Invoice
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices",
			`{"memberId":"`+m.ID+`","chapterId":"`+chapter+`","type":"registration","amount":1000,`+
				`"dueDate":"2026-07-10","periodStart":"2026-07-15","periodEnd":"2027-07-15"}`, http.StatusCreated), &inv)
		s.req(t, http.MethodPost, "/api/v1/payments", `{"invoiceId":"`+inv.ID+`","amount":1000}`, http.StatusCreated)
	}
	buat("ch-jkt-1", "Jakarta")
	buat("ch-jkt-2", "Jakarta")
	buat("ch-bdg", "Bandung")

	jumlah := func(path string) int {
		t.Helper()
		var out struct{ Meta struct{ Total int } }
		mustJSON(t, s.req(t, http.MethodGet, path, "", http.StatusOK), &out)
		return out.Meta.Total
	}
	for _, k := range []struct {
		kota string
		mau  int
	}{{"Jakarta", 2}, {"Bandung", 1}, {"Medan", 0}} {
		for _, daftar := range []string{"invoices", "payments", "members"} {
			if n := jumlah("/api/v1/" + daftar + "?city=" + k.kota); n != k.mau {
				t.Errorf("%s kota %s: dapat %d, mau %d", daftar, k.kota, n, k.mau)
			}
		}
		var lap struct {
			Count    int
			Chapters []struct{ ID string }
		}
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/reports/summary?city="+k.kota, "", http.StatusOK), &lap)
		if lap.Count != k.mau || len(lap.Chapters) != k.mau {
			t.Errorf("laporan kota %s: %d invoice, %d chapter, mau %d", k.kota, lap.Count, len(lap.Chapters), k.mau)
		}
	}
	s.req(t, http.MethodGet, "/api/v1/payment-proofs?city=Jakarta", "", http.StatusOK)
	s.req(t, http.MethodGet, "/api/v1/reports/renewal?city=Jakarta", "", http.StatusOK)
}

// Pengajuan perpanjangan memakai jatuh tempo member dari impor: member aktif
// yang jatuh tempo dalam 6 bulan masuk daftar, tanda berlaku untuk jatuh tempo
// itu saja, dan renewal yang lunas memajukannya sehingga tandanya gugur.
func TestPengajuanPerpanjangan(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters", `{"id":"ch-aju","name":"Aju"}`, http.StatusCreated)
	buat := func(nama, status, jatuhTempo string) domain.Member {
		var m domain.Member
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
			`{"chapterId":"ch-aju","name":"`+nama+`","status":"`+status+`","renewalDate":"`+jatuhTempo+`"}`,
			http.StatusCreated), &m)
		return m
	}
	dekat := buat("Dekat", "active", inDays(40))
	buat("Jauh", "active", inDays(250))
	buat("Nonaktif", "inactive", inDays(40))
	lewat := buat("Lewat", "active", inDays(-10))

	daftar := func(q string) []string {
		t.Helper()
		var out struct{ Data []domain.Member }
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/members?chapterId=ch-aju&extension="+q, "", http.StatusOK), &out)
		nama := []string{}
		for _, m := range out.Data {
			nama = append(nama, m.Name)
		}
		return nama
	}
	if got := strings.Join(daftar("pending"), ","); got != "Dekat,Lewat" && got != "Lewat,Dekat" {
		t.Fatalf("belum diajukan = %q, mau Dekat dan Lewat", got)
	}

	st := s.tokenPeran(t, domain.RoleST, "ch-aju")
	aju := `{"memberIds":["` + dekat.ID + `","` + dekat.ID + `"]}`
	s.reqAs(t, st, http.MethodPost, "/api/v1/members/extension-submissions", aju, http.StatusForbidden)
	var hasil domain.HasilPengajuan
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members/extension-submissions", aju, http.StatusOK), &hasil)
	if hasil.Ditandai != 1 || hasil.Dilewati != 0 {
		t.Fatalf("hasil = %+v, mau 1 ditandai", hasil)
	}
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members/extension-submissions", aju, http.StatusOK), &hasil)
	if hasil.Ditandai != 0 || hasil.Dilewati != 1 {
		t.Fatalf("pengajuan ulang = %+v, mau dilewati", hasil)
	}
	s.req(t, http.MethodPost, "/api/v1/members/extension-submissions",
		`{"memberIds":["`+lewat.ID+`"],"submittedAt":"2999-01-01"}`, http.StatusBadRequest)
	if got := daftar("done"); len(got) != 1 || got[0] != "Dekat" {
		t.Fatalf("sudah diajukan = %v", got)
	}

	// Batalkan lalu ajukan lagi, kemudian renewal lunas memajukan jatuh tempo.
	s.req(t, http.MethodDelete, "/api/v1/members/"+dekat.ID+"/extension-submission", "", http.StatusNoContent)
	if got := daftar("done"); len(got) != 0 {
		t.Fatalf("setelah batal, sudah diajukan = %v", got)
	}
	s.req(t, http.MethodPost, "/api/v1/members/extension-submissions", aju, http.StatusOK)
	_, err := s.pool.Exec(context.Background(), `UPDATE members SET renewal_date = renewal_date + 365 WHERE id = $1`, dekat.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got := daftar("done"); len(got) != 0 {
		t.Fatalf("jatuh tempo maju, tanda lama masih dihitung: %v", got)
	}
	s.req(t, http.MethodGet, "/api/v1/members?extension=ngawur", "", http.StatusBadRequest)
}

// Dialog Ubah peran juga mengubah email (masukan klien 2 Desember 2026), dalam
// transaksi yang sama dengan peran dan chapter.
func TestUbahEmailPengguna(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters", `{"id":"ch-akun","name":"Akun"}`, http.StatusCreated)
	var a domain.AuthUser
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/users",
		`{"email":"st.lama@uji.test","password":"rahasia-uji-123","name":"ST Uji","role":"st","chapterId":"ch-akun"}`,
		http.StatusCreated), &a)
	s.req(t, http.MethodPost, "/api/v1/users",
		`{"email":"mc.lain@uji.test","password":"rahasia-uji-123","name":"MC Uji","role":"mc","chapterId":"ch-akun"}`,
		http.StatusCreated)

	var ubah domain.AuthUser
	mustJSON(t, s.req(t, http.MethodPatch, "/api/v1/users/"+a.ID+"/role",
		`{"role":"mc","chapterId":"ch-akun","email":" ST.Baru@Uji.Test "}`, http.StatusOK), &ubah)
	if ubah.Email != "st.baru@uji.test" || ubah.Role != domain.RoleMC {
		t.Fatalf("email dan peran harus berubah bersama: %+v", ubah)
	}
	s.req(t, http.MethodPost, "/api/v1/auth/login", `{"email":"st.baru@uji.test","password":"rahasia-uji-123"}`, http.StatusOK)

	// Tanpa email: email tetap.
	mustJSON(t, s.req(t, http.MethodPatch, "/api/v1/users/"+a.ID+"/role",
		`{"role":"st","chapterId":"ch-akun"}`, http.StatusOK), &ubah)
	if ubah.Email != "st.baru@uji.test" || ubah.Name != "ST Uji" {
		t.Errorf("tanpa email dan nama, keduanya tidak boleh berubah: %+v", ubah)
	}

	// Nama ikut diubah dari dialog yang sama (masukan klien 11 Desember 2026).
	mustJSON(t, s.req(t, http.MethodPatch, "/api/v1/users/"+a.ID+"/role",
		`{"role":"st","chapterId":"ch-akun","name":"  ST Rise  "}`, http.StatusOK), &ubah)
	if ubah.Name != "ST Rise" || ubah.Email != "st.baru@uji.test" {
		t.Errorf("nama harus berubah dan dirapikan, email tetap: %+v", ubah)
	}
	s.req(t, http.MethodPatch, "/api/v1/users/"+a.ID+"/role",
		`{"role":"st","chapterId":"ch-akun","email":"mc.lain@uji.test"}`, http.StatusConflict)
	s.req(t, http.MethodPatch, "/api/v1/users/"+a.ID+"/role",
		`{"role":"st","chapterId":"ch-akun","email":"bukan-email"}`, http.StatusBadRequest)
}

// Buat invoice langsung dari baris Konfirmasi Renewal (masukan klien 3
// Desember 2026). Berlaku walau invoice otomatis dimatikan, hanya untuk admin,
// dan hanya sekali per konfirmasi.
func TestBuatInvoiceDariKonfirmasi(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPut, "/api/v1/app-settings/renewal_invoice_otomatis", `{"value":"mati"}`, http.StatusOK)
	t.Cleanup(func() {
		_, _ = s.pool.Exec(context.Background(), "DELETE FROM app_settings WHERE key = 'renewal_invoice_otomatis'")
	})
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-langsung","name":"Langsung","displayName":"BNI Langsung","cityName":"Jakarta"}`, http.StatusCreated)
	var m domain.Member
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-langsung","name":"Anggota Langsung","renewalDate":"`+inDays(20)+`"}`, http.StatusCreated), &m)
	periode := "uji-langsung"
	testdb.Periode(t, s.pool, periode)
	s.req(t, http.MethodPost, "/api/v1/renewal-requests", `{"memberIds":["`+m.ID+`"],"period":"`+periode+`"}`, http.StatusCreated)
	var daftar struct{ Data []domain.RenewalRequest }
	mustJSON(t, s.req(t, http.MethodGet, "/api/v1/renewal-requests?period="+periode, "", http.StatusOK), &daftar)
	id := daftar.Data[0].ID
	jalur := "/api/v1/renewal-requests/" + id + "/invoice"
	mc := s.tokenPeran(t, domain.RoleMC, "ch-langsung")

	// Belum dijawab: belum bisa ditagih.
	s.req(t, http.MethodPost, jalur, "", http.StatusBadRequest)

	var jawab struct{ Tagihan *struct{ InvoiceID string } }
	mustJSON(t, s.reqAs(t, mc, http.MethodPatch, "/api/v1/renewal-requests/"+id, `{"answer":"will_renew"}`, http.StatusOK), &jawab)
	if jawab.Tagihan != nil {
		t.Fatalf("invoice otomatis mati tetap menagih: %+v", jawab.Tagihan)
	}

	s.reqAs(t, mc, http.MethodPost, jalur, "", http.StatusForbidden)

	// Paper.id tidak dikonfigurasi di tes ini: invoice terbit sebagai draft
	// dan alasannya ikut dilaporkan.
	var hasil struct {
		Stage   domain.RenewalStage
		Tagihan struct {
			InvoiceID, Number, Mode, Pesan string
			Terkirim                       bool
		}
	}
	mustJSON(t, s.req(t, http.MethodPost, jalur, "", http.StatusOK), &hasil)
	if hasil.Tagihan.InvoiceID == "" || hasil.Tagihan.Mode != "kirim" || hasil.Tagihan.Terkirim ||
		!strings.Contains(hasil.Tagihan.Pesan, "belum terkirim") || hasil.Stage != domain.StageInvoiceDraft {
		t.Fatalf("buat invoice: %+v", hasil)
	}

	// Tombol yang ditekan dua kali tidak menerbitkan invoice kedua.
	s.req(t, http.MethodPost, jalur, "", http.StatusConflict)
}

// Hapus member mengarsipkan (masukan klien 7 Desember 2026): member hilang
// dari daftar dan tidak bisa ditagih, invoice lunasnya tetap ada, invoice yang
// belum selesai menahan pengarsipan, dan Pulihkan mengembalikannya.
func TestArsipMember(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-arsip","name":"Arsip","displayName":"BNI Arsip","cityName":"Jakarta"}`, http.StatusCreated)
	var m domain.Member
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-arsip","name":"Anggota Arsip","status":"active","renewalDate":"`+inDays(20)+`"}`, http.StatusCreated), &m)
	konfirmasiRenewal(t, s.pool, m.ID)
	var inv domain.Invoice
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices",
		`{"memberId":"`+m.ID+`","chapterId":"ch-arsip","type":"renewal","amount":1000,`+
			`"dueDate":"`+inDays(10)+`","periodStart":"`+inDays(20)+`","periodEnd":"`+inDays(385)+`"}`,
		http.StatusCreated), &inv)

	// Invoice draft yang belum selesai menahan pengarsipan.
	s.req(t, http.MethodDelete, "/api/v1/members/"+m.ID, "", http.StatusConflict)
	s.req(t, http.MethodPatch, "/api/v1/invoices/"+inv.ID, `{"status":"sent"}`, http.StatusOK)
	s.req(t, http.MethodPatch, "/api/v1/invoices/"+inv.ID, `{"status":"paid"}`, http.StatusOK)

	s.req(t, http.MethodDelete, "/api/v1/members/"+m.ID, "", http.StatusNoContent)
	ada := func(q string) bool {
		var daftar struct{ Data []domain.Member }
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/members?chapterId=ch-arsip"+q, "", http.StatusOK), &daftar)
		return len(daftar.Data) == 1
	}
	if ada("") || !ada("&archived=true") {
		t.Fatal("member arsip harus hilang dari daftar biasa dan tampil di daftar arsip")
	}
	var detail domain.Member
	mustJSON(t, s.req(t, http.MethodGet, "/api/v1/members/"+m.ID, "", http.StatusOK), &detail)
	if detail.ArchivedAt == nil {
		t.Error("detail member arsip tidak menyebut archivedAt")
	}
	s.req(t, http.MethodGet, "/api/v1/invoices/"+inv.ID, "", http.StatusOK)
	s.req(t, http.MethodPost, "/api/v1/invoices",
		`{"memberId":"`+m.ID+`","chapterId":"ch-arsip","type":"renewal","amount":1000,`+
			`"dueDate":"`+inDays(10)+`","periodStart":"`+inDays(400)+`","periodEnd":"`+inDays(765)+`"}`,
		http.StatusBadRequest)

	s.reqAs(t, s.tokenPeran(t, domain.RoleST, "ch-arsip"), http.MethodPost, "/api/v1/members/"+m.ID+"/restore", "", http.StatusForbidden)
	s.req(t, http.MethodPost, "/api/v1/members/"+m.ID+"/restore", "", http.StatusOK)
	if !ada("") {
		t.Error("member yang dipulihkan tidak kembali ke daftar")
	}
}

// Laporan renewal ke email ST: admin dan ST boleh, MC tidak, dan saringan
// tanpa konfirmasi dijawab 400. Email tidak dikonfigurasi di tes ini.
func TestKirimLaporanRenewalST(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters",
		`{"id":"ch-lapor","name":"Lapor","displayName":"BNI Lapor","cityName":"Jakarta"}`, http.StatusCreated)
	var m domain.Member
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-lapor","name":"Anggota Lapor","status":"active","renewalDate":"`+inDays(15)+`"}`, http.StatusCreated), &m)
	periode := "uji-lapor"
	testdb.Periode(t, s.pool, periode)
	badan := `{"period":"` + periode + `","chapterId":"ch-lapor"}`
	s.req(t, http.MethodPost, "/api/v1/reports/renewal/email", badan, http.StatusBadRequest)
	s.req(t, http.MethodPost, "/api/v1/renewal-requests", `{"memberIds":["`+m.ID+`"],"period":"`+periode+`"}`, http.StatusCreated)

	s.reqAs(t, s.tokenPeran(t, domain.RoleMC, "ch-lapor"), http.MethodPost, "/api/v1/reports/renewal/email", badan, http.StatusForbidden)
	var hasil struct{ BelumDikonfigurasi bool }
	mustJSON(t, s.reqAs(t, s.tokenPeran(t, domain.RoleST, "ch-lapor"), http.MethodPost, "/api/v1/reports/renewal/email", badan, http.StatusOK), &hasil)
	if !hasil.BelumDikonfigurasi {
		t.Error("tanpa email, hasil harus menyebut belumDikonfigurasi")
	}
	s.req(t, http.MethodPost, "/api/v1/reports/renewal/email", `{"period":"tidak-ada"}`, http.StatusBadRequest)
}

// Akun MC yang pernah ditugaskan atau menjawab konfirmasi renewal bisa dihapus.
// Permintaan dan jawabannya tetap ada, dan yang belum dijawab kembali terbuka
// untuk seluruh MC chapter itu.
func TestHapusAkunMCYangPernahMenjawab(t *testing.T) {
	s := newLiveServer(t)
	s.req(t, http.MethodPost, "/api/v1/chapters", `{"id":"ch-hapus-mc","name":"Hapus MC"}`, http.StatusCreated)
	var mc domain.AuthUser
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/users",
		`{"email":"mc.hapus@uji.test","password":"rahasia-uji-123","name":"MC Hapus","role":"mc","chapterId":"ch-hapus-mc"}`,
		http.StatusCreated), &mc)
	var m domain.Member
	mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
		`{"chapterId":"ch-hapus-mc","name":"Anggota MC","renewalDate":"`+inDays(20)+`"}`, http.StatusCreated), &m)
	testdb.Periode(t, s.pool, "uji-hapus-mc")
	s.req(t, http.MethodPost, "/api/v1/renewal-requests",
		`{"memberIds":["`+m.ID+`"],"period":"uji-hapus-mc","assignedMc":"`+mc.ID+`"}`, http.StatusCreated)

	baca := func() domain.RenewalRequest {
		t.Helper()
		var out struct{ Data []domain.RenewalRequest }
		mustJSON(t, s.req(t, http.MethodGet, "/api/v1/renewal-requests?period=uji-hapus-mc", "", http.StatusOK), &out)
		if len(out.Data) != 1 {
			t.Fatalf("dapat %d permintaan, mau 1", len(out.Data))
		}
		return out.Data[0]
	}
	if _, err := s.pool.Exec(context.Background(),
		"UPDATE renewal_requests SET answer = 'will_not', answered_by = $1, answered_at = now() WHERE id = $2", mc.ID, baca().ID); err != nil {
		t.Fatalf("siapkan jawaban: %v", err)
	}

	s.req(t, http.MethodDelete, "/api/v1/users/"+mc.ID, "", http.StatusNoContent)
	if r := baca(); r.AssignedMC != nil || r.AnsweredBy != nil || r.Answer != domain.RenewalWillNot {
		t.Errorf("permintaan sesudah akun MC dihapus: %+v", r)
	}
	s.req(t, http.MethodPost, "/api/v1/auth/login", `{"email":"mc.hapus@uji.test","password":"rahasia-uji-123"}`, http.StatusUnauthorized)
}

// Akun ST dan MC yang dipetakan ke satu chapter hanya melihat chapter itu
// sesudah login, dan akun tanpa chapter (nasional) melihat semuanya (masukan
// klien 14 Desember 2026). Lewat login sungguhan, supaya lingkup yang dibawa
// token ikut teruji.
func TestLoginTerfilterMenurutChapterAkun(t *testing.T) {
	s := newLiveServer(t)
	invoice := map[string]string{}
	for _, ch := range []string{"ch-peta-a", "ch-peta-b"} {
		s.req(t, http.MethodPost, "/api/v1/chapters", `{"id":"`+ch+`","name":"`+ch+`"}`, http.StatusCreated)
		var m domain.Member
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/members",
			`{"chapterId":"`+ch+`","name":"Petaan `+ch+`","status":"pending"}`, http.StatusCreated), &m)
		var inv domain.Invoice
		mustJSON(t, s.req(t, http.MethodPost, "/api/v1/invoices",
			`{"memberId":"`+m.ID+`","chapterId":"`+ch+`","type":"registration","amount":1000,`+
				`"dueDate":"`+inDays(30)+`","periodStart":"`+inDays(0)+`","periodEnd":"`+inDays(365)+`"}`,
			http.StatusCreated), &inv)
		invoice[ch] = inv.ID
	}

	for _, k := range []struct {
		nama, peran, chapter string
		lihatB               bool
	}{
		{"st", "st", `"ch-peta-a"`, false},
		{"mc", "mc", `"ch-peta-a"`, false},
		{"st-nasional", "st", "null", true},
		{"mc-nasional", "mc", "null", true},
		{"user-nasional", "user", "null", true},
	} {
		t.Run(k.nama, func(t *testing.T) {
			akun := `"email":"` + k.nama + `.peta@uji.test","password":"rahasia-uji-123"`
			s.req(t, http.MethodPost, "/api/v1/users",
				`{`+akun+`,"name":"`+k.nama+`","role":"`+k.peran+`","chapterId":`+k.chapter+`}`, http.StatusCreated)
			var masuk struct{ Token string }
			mustJSON(t, s.reqAs(t, "", http.MethodPost, "/api/v1/auth/login", `{`+akun+`}`, http.StatusOK), &masuk)

			mau := 1
			statusB := http.StatusNotFound
			if k.lihatB {
				mau, statusB = 2, http.StatusOK
			}
			var out struct{ Meta struct{ Total int } }
			mustJSON(t, s.reqAs(t, masuk.Token, http.MethodGet, "/api/v1/members?q=Petaan", "", http.StatusOK), &out)
			if out.Meta.Total != mau {
				t.Errorf("melihat %d member, mau %d", out.Meta.Total, mau)
			}
			s.reqAs(t, masuk.Token, http.MethodGet, "/api/v1/invoices/"+invoice["ch-peta-a"]+"/audit", "", http.StatusOK)
			for _, jalur := range []string{"", "/audit"} {
				s.reqAs(t, masuk.Token, http.MethodGet, "/api/v1/invoices/"+invoice["ch-peta-b"]+jalur, "", statusB)
			}
		})
	}
}
