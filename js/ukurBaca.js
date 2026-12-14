import {
  getDoc,
  getDocs,
  getCountFromServer
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

export const DAFTAR_AKSI_BACA = [
  'login',
  'buka-absen',
  'simpan-absen',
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
  'buka-absen': 'Buka Absen',
  'simpan-absen': 'Simpan Absen',
  'buka-nilai': 'Buka Nilai',
  'simpan-nilai': 'Simpan Nilai',
  'rekap-absen': 'Rekap Absen',
  'rekap-nilai': 'Rekap Nilai',
  ekspor: 'Ekspor Excel',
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
    perKoleksi: {}
  };
}

let state = buatStateAwal();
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

export async function jalankanDenganAksi(aksi, fn) {
  const clean = DAFTAR_AKSI_BACA.includes(aksi) ? aksi : 'lainnya';
  aksiStack.push(clean);
  try {
    return await fn();
  } finally {
    const idx = aksiStack.lastIndexOf(clean);
    if (idx !== -1) aksiStack.splice(idx, 1);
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
    perKoleksi: JSON.parse(JSON.stringify(state.perKoleksi))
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

  console.info(
    `[ukurBaca] Total pembacaan sesi ini: ${snap.totalDocReads} dokumen (${snap.totalDocsReturned} dokumen diterima, ${snap.totalGetDoc} getDoc, ${snap.totalQuery} query, ${snap.totalCount} count).`
  );
  if (rowsAksi.length > 0) {
    console.table(rowsAksi);
  }
  if (rowsKoleksi.length > 0) {
    console.table(rowsKoleksi);
  }
  return snap;
}

export function renderPanelStatistikBaca({ tampilkan = true } = {}) {
  const box = document.getElementById('cadangan-read-stats-box');
  if (!box) return;

  if (!tampilkan) {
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
