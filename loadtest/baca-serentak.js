// Uji beban baca serentak: banyak pengguna membuka aplikasi bersamaan.
//
//   BASE_URL=http://127.0.0.1:8130 ADMIN_EMAIL=… VUS=10000 \
//     k6 run loadtest/baca-serentak.js
//
// BASE_URLS (dipisah koma) membagi pengguna ke beberapa instance backend,
// menggantikan load balancer saat menguji beberapa replika tanpa nginx.
//
// Meniru pagi hari saat admin, ST, dan MC dari banyak chapter membuka
// Finance Hub bersamaan: setiap pengguna virtual (VU) memilih satu peran lalu
// membuka halaman baca yang dipakai peran itu, dengan jeda baca 1–3 detik
// seperti manusia. Tidak ada yang ditulis, jadi aman diulang.
//
// Login lewat quick-login di setup(), sekali per peran. 10.000 login sungguhan
// berarti 10.000 PBKDF2, dan yang terukur jadi hashing, bukan aplikasi. Karena
// itu backend uji harus memasukkan ketiga email ke AUTH_QUICK_LOGIN.
//
// JANGAN arahkan ke production: tujuannya mencari batas, dan batas itu dicari
// dengan membuat layanan kewalahan.

import http from 'k6/http';
import { check, fail, sleep } from 'k6';

const BASES = (__ENV.BASE_URLS || __ENV.BASE_URL || 'http://127.0.0.1:8130').split(',');
const BASE = BASES[0];
const ADMIN = __ENV.ADMIN_EMAIL;
const ST = __ENV.ST_EMAIL || 'st.beban@uji.local';
const MC = __ENV.MC_EMAIL || 'mc.beban@uji.local';
const VUS = Number(__ENV.VUS || 10000);

export const options = {
  scenarios: {
    serentak: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: VUS },
        { duration: '60s', target: VUS },
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  // Batas "jelas rusak", sama seperti api.js. Lantai volume mencegah run yang
  // tidak mengirim apa-apa terbaca lulus.
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<2000'],
    checks: ['rate>0.99'],
    http_reqs: ['count>1000'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const JSONH = { headers: { 'Content-Type': 'application/json' } };

function masuk(email) {
  const r = http.post(`${BASE}/api/v1/auth/quick-login`, JSON.stringify({ email }), JSONH);
  if (r.status !== 200) fail(`quick-login ${email} gagal (${r.status}): ${r.body}`);
  return r.json('token');
}

export function setup() {
  if (!ADMIN) fail('set ADMIN_EMAIL (akun nasional yang juga ada di AUTH_QUICK_LOGIN)');
  const admin = masuk(ADMIN);
  const auth = { headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' } };
  const chapter = http.get(`${BASE}/api/v1/chapters`, auth).json('data.0.id');
  if (!chapter) fail('tidak ada chapter: muat db/init.sql dan db/seeds dulu');
  // Akun ST dan MC uji; 409 berarti sudah ada dari run sebelumnya.
  for (const [email, role] of [[ST, 'st'], [MC, 'mc']]) {
    const r = http.post(`${BASE}/api/v1/users`, JSON.stringify({
      email, role, chapterId: chapter, name: `Uji beban ${role}`, password: 'uji-beban-0123456789',
    }), auth);
    if (r.status !== 201 && r.status !== 409) fail(`buat akun ${role} gagal (${r.status}): ${r.body}`);
  }
  return { admin, st: masuk(ST), mc: masuk(MC) };
}

// Halaman yang dibuka tiap peran saat bekerja.
const HALAMAN = {
  admin: [
    '/api/v1/dashboard/summary',
    '/api/v1/invoices?limit=25',
    '/api/v1/invoices?status=outstanding&limit=25',
    '/api/v1/members?limit=25&summary=true',
    '/api/v1/payments?limit=25',
    '/api/v1/chapters',
    '/api/v1/renewal-requests?limit=50',
    '/api/v1/reports/renewal',
  ],
  st: [
    '/api/v1/dashboard/summary',
    '/api/v1/invoices?limit=25',
    '/api/v1/renewal-requests?limit=50',
    '/api/v1/reports/renewal',
  ],
  mc: [
    '/api/v1/renewal-requests?limit=50',
    '/api/v1/members?limit=25',
    '/api/v1/reports/renewal',
  ],
};

// 10% admin, 45% ST, 45% MC: satu admin pusat melayani banyak chapter.
export default function (token) {
  const x = __VU % 20;
  const peran = x < 2 ? 'admin' : x < 11 ? 'st' : 'mc';
  const daftar = HALAMAN[peran];
  const path = daftar[Math.floor(Math.random() * daftar.length)];
  const r = http.get(BASES[__VU % BASES.length] + path, {
    headers: { Authorization: `Bearer ${token[peran]}` },
    tags: { peran, halaman: path.split('?')[0] },
  });
  check(r, { 'status 200': (res) => res.status === 200 });
  sleep(1 + Math.random() * 2);
}
