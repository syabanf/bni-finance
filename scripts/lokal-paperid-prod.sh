#!/usr/bin/env bash
#
# Menjalankan aplikasi di lokal dengan Paper.id PRODUKSI, untuk menguji
# pengiriman invoice sungguhan dari basis data lokal.
#
#   ./scripts/lokal-paperid-prod.sh            # backend :8124 + frontend :5174
#   DB=bni_finance_test ./scripts/lokal-paperid-prod.sh
#   HANYA_API=1 ./scripts/lokal-paperid-prod.sh  # backend saja
#
# Kunci dibaca dari backend/.env.production (isi lewat ./scripts/setup-paperid.sh)
# dan tidak pernah dicetak. Alamat API dipaksa ke https://open-api.paper.id.
# Sebelum menyala, kunci diuji ke Paper.id produksi dengan permintaan kosong
# yang tidak membuat invoice; kunci yang ditolak menghentikan skrip.
#
# Invoice yang dikirim dari sini adalah tagihan SUNGGUHAN: Paper.id mengirimkan
# email dan WhatsApp ke kontak member. Callback pembayaran tetap mengarah ke
# alamat yang terdaftar di dashboard Paper.id, jadi status lunas tidak kembali
# ke basis data lokal.

set -euo pipefail
cd "$(dirname "$0")/.."

ENV=backend/.env.production
DB=${DB:-bni_finance_dev}
BASE=https://open-api.paper.id
[ -f "$ENV" ] || { echo "$ENV belum ada. Jalankan: cd backend && ./secrets.sh unlock" >&2; exit 1; }

baca() { grep -E "^$1=" "$ENV" | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
PAPER_ID_CLIENT_ID=$(baca PAPER_ID_CLIENT_ID)
PAPER_ID_CLIENT_SECRET=$(baca PAPER_ID_CLIENT_SECRET)
PAPER_ID_COMPANY_ID=$(baca PAPER_ID_COMPANY_ID)

kode=$(curl -s -o /dev/null -m 20 -w '%{http_code}' -X POST "$BASE/api/v1/store-invoice" \
  -H "client_id: $PAPER_ID_CLIENT_ID" -H "client_secret: $PAPER_ID_CLIENT_SECRET" \
  -H 'Content-Type: application/json' -d '{}' || true)
case "$kode" in
  401|403) echo "Paper.id produksi menolak kunci di $ENV (HTTP $kode). Isi kunci produksi lewat ./scripts/setup-paperid.sh." >&2; exit 1 ;;
  000)     echo "Paper.id produksi tidak terjangkau dari sini." >&2; exit 1 ;;
esac
echo "Kunci diterima Paper.id produksi (HTTP $kode untuk permintaan kosong). Basis data: $DB"

export PAPER_ID_CLIENT_ID PAPER_ID_CLIENT_SECRET PAPER_ID_COMPANY_ID
export PAPER_ID_BASE_URL=$BASE PAPER_ID_CALLBACK_OPEN=false
export PORT=8124 DATABASE_URL="postgresql://${PGUSER:-$USER}@localhost:5432/$DB"
export ALLOWED_ORIGINS=http://localhost:5174
export AUTH_QUICK_LOGIN=${AUTH_QUICK_LOGIN:-admin@bnisystem.id,mc.grow@bnisystem.id,st.grow@bnisystem.id,mc.rise@bnisystem.id,st.rise@bnisystem.id}
export RESEND_API_KEY= MAIL_FROM= BNI_VM_TOKEN= REDIS_URL=

# HANYA_API=1 menjalankan backend saja (dipakai konfigurasi .claude/launch.json).
if [ "${HANYA_API:-}" = 1 ]; then cd backend && exec go run ./cmd/api; fi

(cd backend && go run ./cmd/api) &
api=$!
trap 'kill $api 2>/dev/null' EXIT
VITE_API_URL=http://localhost:8124 npx vite --port 5174 --strictPort
