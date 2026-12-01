#!/usr/bin/env bash
#
# Mengisi kredensial Paper.id PRODUKSI ke backend/.env.production, lalu
# mengenkripsinya ulang menjadi backend/.env.production.gpg.
#
#   ./scripts/setup-paperid.sh
#
# Ambil nilainya dari dashboard Paper.id produksi (https://paper.id/webappv1/,
# akun berperan owner): ikon gerigi -> API Integration -> generate API Key untuk
# Client ID dan Client Secret. Company ID ada di pengaturan callback, lewat
# centang "Kirim paper company id".
#
# Nilai ditanyakan tanpa ditampilkan dan tidak pernah dicetak. Yang ikut
# ter-commit hanya berkas .gpg. PAPER_ID_CALLBACK_OPEN dimatikan, karena selama
# menyala siapa pun yang tahu alamat webhook bisa menandai invoice lunas.

set -euo pipefail
cd "$(dirname "$0")/../backend"

ENV=.env.production
[ -f "$ENV" ] || { echo "backend/$ENV belum ada. Jalankan ./secrets.sh unlock dulu." >&2; exit 1; }

tanya() {
  local nilai
  read -rsp "$1: " nilai
  echo >&2
  [ -n "$nilai" ] || { echo "$1 tidak boleh kosong." >&2; exit 1; }
  printf '%s' "$nilai"
}

CLIENT_ID=$(tanya "Client ID")
CLIENT_SECRET=$(tanya "Client Secret")
COMPANY_ID=$(tanya "Company ID")

python3 - "$ENV" "$CLIENT_ID" "$CLIENT_SECRET" "$COMPANY_ID" <<'PY'
import sys
path, cid, secret, company = sys.argv[1:5]
nilai = {
    'PAPER_ID_BASE_URL': 'https://open-api.paper.id',
    'PAPER_ID_CLIENT_ID': cid,
    'PAPER_ID_CLIENT_SECRET': secret,
    'PAPER_ID_COMPANY_ID': company,
    'PAPER_ID_CALLBACK_OPEN': 'false',
}
baris = open(path).read().splitlines()
tersisa = dict(nilai)
for i, b in enumerate(baris):
    kunci = b.split('=', 1)[0]
    if kunci in tersisa:
        baris[i] = f'{kunci}={tersisa.pop(kunci)}'
baris += [f'{k}={v}' for k, v in tersisa.items()]
open(path, 'w').write('\n'.join(baris) + '\n')
PY

echo "backend/$ENV diperbarui: Paper.id produksi (https://open-api.paper.id), callback terbuka dimatikan."
./secrets.sh lock
echo "Selesai. Commit backend/.env.production.gpg, lalu deploy ulang."
