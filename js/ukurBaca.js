import {
  getDoc,
  getDocs,
  getCountFromServer
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { getBatasAnggaranBaca } from './config.js';

export const DAFTAR_AKSI_BACA = [
  'login',
  'akun-guru',
  'buka-absen',
  'simpan-absen',
  'hitung-rekap-bulan',
  'buka-nilai',
  'simpan-nilai',
  'rekap-absen',
  'rekap-nilai',
  'ekspor',
  'cadangan',
  'lainnya'
];

const LABEL_AKSI = {
  login: 'Login & Muat Awal',
  'login:guru': 'Login Guru / Wali',
  'login:admin': 'Login Admin',
  'login:cache': 'Login (Cache Sesi)',
  'akun-guru': 'Akun Guru',
  'buka-absen': 'Buka Absen',
  'simpan-absen': 'Simpan Absen',
  'hitung-rekap-bulan': 'Hitung Ulang Rekap Bulan',
  'buka-nilai': 'Buka Nilai',
  'simpan-nilai': 'Simpan Nilai',
  'rekap-absen': 'Rekap Absen',
  'rekap-absen:kelas': 'Rekap Absen (Per Kelas)',
  'rekap-absen:semua': 'Rekap Absen (Semua Kelas)',
  'rekap-nilai': 'Rekap Nilai',
  'rekap-nilai:mapel': 'Rekap Nilai (Per Mapel)',
  'rekap-nilai:kelas': 'Rekap Nilai (Per Kelas)',
  'rekap-nilai:semua': 'Rekap Nilai (Semua Kelas)',
  ekspor: 'Ekspor Excel',
  'ekspor:kelas': 'Ekspor Excel (Per Kelas)',
  'ekspor:semua': 'Ekspor Excel (Semua Kelas)',
  cadangan: 'Cadangan & Restore',
  lainnya: 'Lainnya'
};

function buatStateAwal() {
  return {
    mulaiPada: Date.now(),
    totalDocReads: 0,
    totalDocsReturned: 0,
    totalGetDoc: 0,
    totalQuery: 0,
    totalCount: 0,
    perAksi: {},
    perKoleksi: {},
    puncakPerAksi: {},
    pelanggaran: []
  };
}

let state = buatStateAwal();
let konteksPengguna = { uid: '', peran: '' };
const aksiStack = [];
const listeners = new Set();

function escapeHtmlStat(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function ekstrakKoleksiDariRef(ref, fallback = 'lainnya') {
  try {
    if (typeof ref?.path === 'string' && ref.path) {
      return ref.path.split('/')[0] || fallback;
    }
    const segments = ref?._query?.path?.segments || ref?._path?.segments;
    if (Array.isArray(segments) && segments.length > 0) {
      return String(segments[0] || fallback);
    }
  } catch {
    // Abaikan jika properti internal SDK berbeda
  }
  return fallback;
}

function normalisasiAksi(aksi) {
  const kandidat = String(aksi || '').trim();
  if (kandidat && DAFTAR_AKSI_BACA.includes(kandidat)) {
    return kandidat;
  }
  if (aksiStack.length > 0) {
    return aksiStack[aksiStack.length - 1];
  }
  return 'lainnya';
}

function pastikanBucket(peta, kunci) {
  if (!peta[kunci]) {
    peta[kunci] = {
      docReads: 0,
      docsReturned: 0,
      getDocCalls: 0,
      queryCalls: 0,
      countCalls: 0
    };
  }
  return peta[kunci];
}

function catatBaca({ aksi, koleksi, docReads, docsReturned, tipe }) {
  const aksiFinal = normalisasiAksi(aksi);
  const koleksiFinal = String(koleksi || 'lainnya').trim() || 'lainnya';
  const reads = Math.max(0, Number(docReads) || 0);
  const returned = Math.max(0, Number(docsReturned) || 0);

  state.totalDocReads += reads;
  state.totalDocsReturned += returned;
  if (tipe === 'getDoc') state.totalGetDoc += 1;
  else if (tipe === 'getDocs') state.totalQuery += 1;
  else if (tipe === 'count') state.totalCount += 1;

  const bucketAksi = pastikanBucket(state.perAksi, aksiFinal);
  bucketAksi.docReads += reads;
  bucketAksi.docsReturned += returned;
  if (tipe === 'getDoc') bucketAksi.getDocCalls += 1;
  else if (tipe === 'getDocs') bucketAksi.queryCalls += 1;
  else if (tipe === 'count') bucketAksi.countCalls += 1;

  const bucketKoleksi = pastikanBucket(state.perKoleksi, koleksiFinal);
  bucketKoleksi.docReads += reads;
  bucketKoleksi.docsReturned += returned;
  if (tipe === 'getDoc') bucketKoleksi.getDocCalls += 1;
  else if (tipe === 'getDocs') bucketKoleksi.queryCalls += 1;
  else if (tipe === 'count') bucketKoleksi.countCalls += 1;

  kabariListener();
}

function kabariListener() {
  const snapshot = getStatistikBaca();
  listeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {
      // Abaikan listener error
    }
  });
  const panel = document.getElementById('cadangan-read-stats-box');
  const halamanCadangan = document.getElementById('halaman-cadangan');
  if (panel && halamanCadangan && !halamanCadangan.hidden) {
    renderPanelStatistikBaca();
  }
}

export function setKonteksUkurBaca({ uid = '', peran = '' } = {}) {
  konteksPengguna = {
    uid: String(uid || '').trim(),
    peran: String(peran || '').trim()
  };
}

export function setAksiAktif(aksi) {
  const clean = String(aksi || '').trim();
  if (!clean) {
    aksiStack.length = 0;
    return;
  }
  aksiStack.push(clean);
  if (aksiStack.length > 20) {
    aksiStack.shift();
  }
}

export async function jalankanDenganAksi(aksi, fn, { subAksi = '' } = {}) {
  const clean = DAFTAR_AKSI_BACA.includes(aksi) ? aksi : 'lainnya';
  const cleanSub = String(subAksi || '').trim();
  const kunciAnggaran = cleanSub ? `${clean}:${cleanSub}` : clean;
  const batas = getBatasAnggaranBaca(clean, cleanSub);
  const bacaSebelum = state.totalDocReads;

  aksiStack.push(clean);
  try {
    return await fn();
  } finally {
    const idx = aksiStack.lastIndexOf(clean);
    if (idx !== -1) aksiStack.splice(idx, 1);

    const dipakai = Math.max(0, state.totalDocReads - bacaSebelum);
    const melebihi = batas !== null && dipakai > batas;
    const prevPuncak = state.puncakPerAksi[kunciAnggaran];

    if (!prevPuncak || dipakai >= prevPuncak.terpakai) {
      state.puncakPerAksi[kunciAnggaran] = {
        kunci: kunciAnggaran,
        aksi: clean,
        subAksi: cleanSub,
        terpakai: prevPuncak ? Math.max(prevPuncak.terpakai, dipakai) : dipakai,
        batas,
        melebihi: prevPuncak ? Boolean(prevPuncak.melebihi || melebihi) : melebihi,
        terakhirPada: Date.now()
      };
    }

    if (melebihi) {
      console.warn(
        `[ukurBaca] MELEBIHI anggaran: ${kunciAnggaran} (${dipakai} > ${batas}) [peran: ${
          konteksPengguna.peran || '-'
        }]`
      );
      state.pelanggaran.push({
        waktu: Date.now(),
        aksi: clean,
        subAksi: cleanSub,
        kunci: kunciAnggaran,
        terpakai: dipakai,
        batas,
        peran: konteksPengguna.peran || '',
        uid: konteksPengguna.uid || ''
      });
      if (state.pelanggaran.length > 100) {
        state.pelanggaran.shift();
      }
    }

    kabariListener();
  }
}

export async function bacaDoc(docRef, { aksi = '', koleksi = '' } = {}) {
  const koleksiNama = koleksi || ekstrakKoleksiDariRef(docRef);
  let snap = null;
  let berhasil = false;
  try {
    snap = await getDoc(docRef);
    berhasil = true;
    return snap;
  } finally {
    catatBaca({
      aksi,
      koleksi: koleksiNama,
      docReads: 1,
      docsReturned: berhasil && snap?.exists() ? 1 : 0,
      tipe: 'getDoc'
    });
  }
}

export async function bacaDocs(queryOrColRef, { aksi = '', koleksi = '' } = {}) {
  const koleksiNama = koleksi || ekstrakKoleksiDariRef(queryOrColRef);
  let snap = null;
  let berhasil = false;
  try {
    snap = await getDocs(queryOrColRef);
    berhasil = true;
    return snap;
  } finally {
    const jumlah = berhasil && snap ? Number(snap.size || 0) : 0;
    // Firestore menagih minimal 1 read untuk query yang mengembalikan 0 dokumen
    const billable = berhasil ? Math.max(1, jumlah) : 1;
    catatBaca({
      aksi,
      koleksi: koleksiNama,
      docReads: billable,
      docsReturned: jumlah,
      tipe: 'getDocs'
    });
  }
}

export async function hitungDokumen(queryOrColRef, { aksi = '', koleksi = '' } = {}) {
  const koleksiNama = koleksi || ekstrakKoleksiDariRef(queryOrColRef);
  let snap = null;
  let berhasil = false;
  try {
    snap = await getCountFromServer(queryOrColRef);
    berhasil = true;
    return Number(snap.data()?.count || 0);
  } finally {
    const count = berhasil && snap ? Number(snap.data()?.count || 0) : 0;
    // Firestore count() menagih 1 read per 1.000 entri indeks (minimal 1 read)
    const billable = Math.max(1, Math.ceil(count / 1000));
    catatBaca({
      aksi,
      koleksi: koleksiNama,
      docReads: billable,
      docsReturned: 0,
      tipe: 'count'
    });
  }
}

export function getStatistikBaca() {
  return {
    mulaiPada: state.mulaiPada,
    totalDocReads: state.totalDocReads,
    totalDocsReturned: state.totalDocsReturned,
    totalGetDoc: state.totalGetDoc,
    totalQuery: state.totalQuery,
    totalCount: state.totalCount,
    perAksi: JSON.parse(JSON.stringify(state.perAksi)),
    perKoleksi: JSON.parse(JSON.stringify(state.perKoleksi)),
    puncakPerAksi: JSON.parse(JSON.stringify(state.puncakPerAksi)),
    pelanggaran: JSON.parse(JSON.stringify(state.pelanggaran))
  };
}

export function resetStatistikBaca() {
  state = buatStateAwal();
  kabariListener();
}

export function subscribeStatistikBaca(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function cetakRingkasanBaca() {
  const snap = getStatistikBaca();
  const rowsAksi = Object.entries(snap.perAksi)
    .sort((a, b) => b[1].docReads - a[1].docReads)
    .map(([aksi, val]) => ({
      Aksi: `${LABEL_AKSI[aksi] || aksi} (${aksi})`,
      DokumenDibaca: val.docReads,
      DokumenKembali: val.docsReturned,
      GetDoc: val.getDocCalls,
      Query: val.queryCalls,
      Count: val.countCalls
    }));

  const rowsKoleksi = Object.entries(snap.perKoleksi)
    .sort((a, b) => b[1].docReads - a[1].docReads)
    .map(([koleksi, val]) => ({
      Koleksi: koleksi,
      DokumenDibaca: val.docReads,
      DokumenKembali: val.docsReturned,
      GetDoc: val.getDocCalls,
      Query: val.queryCalls,
      Count: val.countCalls
    }));

  const rowsAnggaran = Object.values(snap.puncakPerAksi || {})
    .sort((a, b) => Number(b.melebihi) - Number(a.melebihi) || b.terpakai - a.terpakai)
    .map((item) => ({
      Aksi: item.kunci,
      PemakaianTerbesar: item.terpakai,
      Batas: item.batas === null ? 'Tanpa batas' : item.batas,
      Status: item.melebihi ? 'Melebihi' : 'Aman'
    }));

  console.info(
    `[ukurBaca] Total pembacaan sesi ini: ${snap.totalDocReads} dokumen (${snap.totalDocsReturned} dokumen diterima, ${snap.totalGetDoc} getDoc, ${snap.totalQuery} query, ${snap.totalCount} count).`
  );
  if (rowsAksi.length > 0) {
    console.table(rowsAksi);
  }
  if (rowsKoleksi.length > 0) {
    console.table(rowsKoleksi);
  }
  if (rowsAnggaran.length > 0) {
    console.table(rowsAnggaran);
  }
  return snap;
}

export function renderPanelStatistikBaca({ tampilkan = true } = {}) {
  const box = document.getElementById('cadangan-read-stats-box');
  if (!box) return;

  if (!tampilkan || konteksPengguna.peran !== 'admin') {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }

  const snap = getStatistikBaca();
  const entriAksi = Object.entries(snap.perAksi).sort((a, b) => b[1].docReads - a[1].docReads);
  const entriKoleksi = Object.entries(snap.perKoleksi).sort(
    (a, b) => b[1].docReads - a[1].docReads
  );

  const waktuMulai = new Date(snap.mulaiPada).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });

  const entriAnggaran = Object.values(snap.puncakPerAksi || {}).sort(
    (a, b) => Number(b.melebihi) - Number(a.melebihi) || b.terpakai - a.terpakai
  );
  const jumlahPelanggaran = Array.isArray(snap.pelanggaran) ? snap.pelanggaran.length : 0;

  box.hidden = false;
  box.innerHTML = `
    <div class="panel-header-row">
      <div>
        <h2 class="section-subtitle">Pembacaan sesi ini</h2>
        <p class="section-hint">
          Pemantauan kuota baca Firestore sejak ${escapeHtmlStat(waktuMulai)} (${snap.totalGetDoc} getDoc · ${snap.totalQuery} query · ${snap.totalCount} hitung).
        </p>
      </div>
      <div class="button-pair">
        <button type="button" id="btn-cetak-ukur-baca" class="btn btn-secondary btn-sm">
          Cetak console.table
        </button>
        <button type="button" id="btn-reset-ukur-baca" class="btn btn-ghost btn-sm">
          Reset Penghitung
        </button>
      </div>
    </div>

    <div class="rekap-stats-grid">
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Total Pembacaan</span>
        <strong class="rekap-stat-value num">${snap.totalDocReads}</strong>
        <span class="rekap-stat-sub">estimasi tagihan baca</span>
      </div>
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Dokumen Diterima</span>
        <strong class="rekap-stat-value num">${snap.totalDocsReturned}</strong>
        <span class="rekap-stat-sub">dokumen nyata</span>
      </div>
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Jumlah Query / GetDoc</span>
        <strong class="rekap-stat-value num">${snap.totalQuery} / ${snap.totalGetDoc}</strong>
        <span class="rekap-stat-sub">getDocs / getDoc</span>
      </div>
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Hitung Server (Count)</span>
        <strong class="rekap-stat-value num">${snap.totalCount}</strong>
        <span class="rekap-stat-sub">getCountFromServer</span>
      </div>
    </div>

    <div class="read-stats-columns">
      <div class="read-stats-table-block">
        <h3 class="read-stats-heading">Per Aksi</h3>
        ${
          entriAksi.length === 0
            ? '<p class="section-hint">Belum ada pembacaan tercatat pada sesi ini.</p>'
            : `
              <table class="data-table data-table--compact">
                <thead>
                  <tr>
                    <th>Aksi</th>
                    <th class="td-num">Baca</th>
                    <th class="td-num">Query / Doc</th>
                  </tr>
                </thead>
                <tbody>
                  ${entriAksi
                    .map(
                      ([aksi, val]) => `
                        <tr>
                          <td>${escapeHtmlStat(LABEL_AKSI[aksi] || aksi)} <span class="read-stats-code">(${escapeHtmlStat(aksi)})</span></td>
                          <td class="td-num"><strong>${val.docReads}</strong></td>
                          <td class="td-num">${val.queryCalls}q / ${val.getDocCalls}d</td>
                        </tr>
                      `
                    )
                    .join('')}
                </tbody>
              </table>
            `
        }
      </div>

      <div class="read-stats-table-block">
        <h3 class="read-stats-heading">Per Koleksi</h3>
        ${
          entriKoleksi.length === 0
            ? '<p class="section-hint">Belum ada pembacaan koleksi tercatat.</p>'
            : `
              <table class="data-table data-table--compact">
                <thead>
                  <tr>
                    <th>Koleksi</th>
                    <th class="td-num">Baca</th>
                    <th class="td-num">Dokumen</th>
                  </tr>
                </thead>
                <tbody>
                  ${entriKoleksi
                    .map(
                      ([koleksi, val]) => `
                        <tr>
                          <td><code>${escapeHtmlStat(koleksi)}</code></td>
                          <td class="td-num"><strong>${val.docReads}</strong></td>
                          <td class="td-num">${val.docsReturned}</td>
                        </tr>
                      `
                    )
                    .join('')}
                </tbody>
              </table>
            `
        }
      </div>
    </div>

    <div class="read-budget-block">
      <h3 class="read-stats-heading">Anggaran baca</h3>
      ${
        jumlahPelanggaran > 0
          ? `<p class="read-budget-alert">Terdeteksi ${jumlahPelanggaran} kali pemakaian melebihi batas anggaran pada sesi ini.</p>`
          : ''
      }
      ${
        entriAnggaran.length === 0
          ? '<p class="section-hint">Belum ada aksi dengan anggaran tercatat pada sesi ini.</p>'
          : `
            <div class="read-stats-table-block">
              <table class="data-table data-table--compact">
                <thead>
                  <tr>
                    <th>Aksi</th>
                    <th class="td-num">Pemakaian Terbesar</th>
                    <th class="td-num">Batas</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${entriAnggaran
                    .map((item) => {
                      const label = LABEL_AKSI[item.kunci] || LABEL_AKSI[item.aksi] || item.kunci;
                      const batasTeks = item.batas === null ? 'Tanpa batas' : String(item.batas);
                      const statusHtml = item.melebihi
                        ? '<span class="status-badge status-badge--danger">Melebihi</span>'
                        : '<span class="status-badge status-badge--ok">Aman</span>';
                      return `
                        <tr class="${item.melebihi ? 'read-budget-row--exceeded' : ''}">
                          <td>${escapeHtmlStat(label)} <span class="read-stats-code">(${escapeHtmlStat(item.kunci)})</span></td>
                          <td class="td-num"><strong>${item.terpakai}</strong></td>
                          <td class="td-num">${escapeHtmlStat(batasTeks)}</td>
                          <td>${statusHtml}</td>
                        </tr>
                      `;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          `
      }
    </div>
  `;

  box.querySelector('#btn-cetak-ukur-baca')?.addEventListener('click', () => {
    cetakRingkasanBaca();
  });

  box.querySelector('#btn-reset-ukur-baca')?.addEventListener('click', () => {
    resetStatistikBaca();
  });
}

if (typeof window !== 'undefined') {
  window.__LMS_UKUR_BACA__ = {
    summary: cetakRingkasanBaca,
    stats: getStatistikBaca,
    reset: resetStatistikBaca
  };
}
