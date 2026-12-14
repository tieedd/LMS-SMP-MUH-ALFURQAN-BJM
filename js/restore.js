import {
  collection,
  doc,
  writeBatch,
  Timestamp,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  getFirebaseServices,
  pesanRamahError
} from './firebase.js';
import { parseBackupExcelFile } from './excel.js';
import {
  escapeHtml,
  isAdmin,
  tampilkanSukses,
  tampilkanSuksesBesar,
  tampilkanError,
  tampilkanInfo,
  konfirmasiAksi,
  bukaModal,
  tutupModal,
  muatPeriodeAktif,
  muatDataSiswa,
  muatDaftarAkun,
  tandaiRekapPerluRefresh,
  perkiraanPembacaanSemuaKoleksi
} from './ui.js';
import { resetCacheNilaiUntukPeriodeBaru } from './nilai.js';
import { resetStateAplikasi as resetPeriodeState } from './periode.js';
import { bacaDoc, bacaDocs, jalankanDenganAksi } from './ukurBaca.js';
import { hapusSemuaCacheSesi } from './cacheData.js';

const RESTORE_BATCH_SIZE = 5;
const LAST_RESTORE_READ_TS_KEY = 'al_furqan_last_restore_read_ts';

const URUTAN_KOLEKSI_RESTORE = [
  { key: 'pengaturan', label: 'Pengaturan Sekolah' },
  { key: 'kelas', label: 'Daftar Kelas' },
  { key: 'mapel', label: 'Mata Pelajaran' },
  { key: 'undanganGuru', label: 'Undangan Guru' },
  { key: 'users', label: 'Akun Pengguna' },
  { key: 'siswa', label: 'Data Siswa' },
  { key: 'absensi', label: 'Absensi Harian' },
  { key: 'rekapAbsen', label: 'Rekap Absen Bulanan' },
  { key: 'nilai', label: 'Nilai Siswa' },
  { key: 'arsipKelas', label: 'Arsip Kelas' },
  { key: 'riwayatPeriode', label: 'Riwayat Periode' }
];

let restorePreviewState = null;
let sedangProsesRestore = false;

function stableStringify(val) {
  if (val === null || val === undefined) return JSON.stringify(val ?? null);
  if (Array.isArray(val)) {
    return `[${val.map(stableStringify).join(',')}]`;
  }
  if (typeof val === 'object') {
    const keys = Object.keys(val).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(val[k])}`).join(',')}}`;
  }
  return JSON.stringify(val);
}

function normalisasiArrayTeks(arr) {
  if (!Array.isArray(arr)) return [];
  return Array.from(new Set(arr.map((x) => String(x || '').trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'id')
  );
}

function normalisasiDataUntukBanding(colKey, raw = {}) {
  switch (colKey) {
    case 'pengaturan': {
      if (Object.prototype.hasOwnProperty.call(raw, 'tugas')) {
        return { tugas: Number(raw.tugas), asas: Number(raw.asas) };
      }
      if (Object.prototype.hasOwnProperty.call(raw, 'kkm')) {
        return { kkm: Number(raw.kkm) };
      }
      return {
        tahunAjaran: String(raw.tahunAjaran || ''),
        semester: String(raw.semester || ''),
        tahunAwal: String(raw.tahunAwal || '')
      };
    }
    case 'kelas':
      return {
        nama: String(raw.nama || ''),
        waliKelas: String(raw.waliKelas || ''),
        tahunAjaran: String(raw.tahunAjaran || '')
      };
    case 'mapel':
      return {
        nama: String(raw.nama || '')
      };
    case 'undanganGuru':
      return {
        email: String(raw.email || '').toLowerCase(),
        nama: String(raw.nama || ''),
        role: String(raw.role || ''),
        kelasDiampu: normalisasiArrayTeks(raw.kelasDiampu),
        mapelDiampu: normalisasiArrayTeks(raw.mapelDiampu),
        waliKelas: String(raw.waliKelas || '')
      };
    case 'users':
      return {
        uid: String(raw.uid || ''),
        nama: String(raw.nama || ''),
        email: String(raw.email || ''),
        role: String(raw.role || ''),
        kelasDiampu: normalisasiArrayTeks(raw.kelasDiampu),
        mapelDiampu: normalisasiArrayTeks(raw.mapelDiampu),
        waliKelas: String(raw.waliKelas || ''),
        aktif: raw.aktif !== false
      };
    case 'siswa':
      return {
        nama: String(raw.nama || ''),
        kelas: String(raw.kelas || ''),
        jk: String(raw.jk || ''),
        status: raw.status === 'lulus' ? 'lulus' : 'aktif',
        lulusTahun: raw.status === 'lulus' && typeof raw.lulusTahun === 'string' ? raw.lulusTahun : ''
      };
    case 'absensi': {
      const recs = {};
      if (raw.records && typeof raw.records === 'object') {
        Object.keys(raw.records)
          .sort()
          .forEach((k) => {
            recs[k] = String(raw.records[k] || '');
          });
      }
      return {
        tanggal: String(raw.tanggal || ''),
        kelas: String(raw.kelas || ''),
        records: recs
      };
    }
    case 'rekapAbsen': {
      const ring = {};
      if (raw.ringkasan && typeof raw.ringkasan === 'object') {
        Object.keys(raw.ringkasan)
          .sort()
          .forEach((k) => {
            const it = raw.ringkasan[k] || {};
            const H = Number(it.H || 0);
            const S = Number(it.S || 0);
            const I = Number(it.I || 0);
            const A = Number(it.A || 0);
            ring[k] = {
              nama: String(it.nama || k),
              H,
              S,
              I,
              A,
              total: Number(it.total ?? H + S + I + A)
            };
          });
      }
      return {
        kelas: String(raw.kelas || ''),
        bulan: String(raw.bulan || ''),
        ringkasan: ring
      };
    }
    case 'nilai':
      return {
        nis: String(raw.nis || ''),
        kelas: String(raw.kelas || ''),
        mapel: String(raw.mapel || ''),
        semester: String(raw.semester || ''),
        tahunAjaran: String(raw.tahunAjaran || ''),
        tugas: raw.tugas === null || raw.tugas === undefined || raw.tugas === '' ? null : Number(raw.tugas),
        asas: raw.asas === null || raw.asas === undefined || raw.asas === '' ? null : Number(raw.asas),
        akhir: Number(raw.akhir)
      };
    case 'arsipKelas': {
      const siswaArr = Array.isArray(raw.siswa)
        ? raw.siswa
            .map((s) => ({ nis: String(s?.nis || ''), nama: String(s?.nama || '') }))
            .sort((a, b) => a.nis.localeCompare(b.nis))
        : [];
      return {
        tahunAjaran: String(raw.tahunAjaran || ''),
        kelas: String(raw.kelas || ''),
        siswa: siswaArr
      };
    }
    case 'riwayatPeriode': {
      const rencana = {};
      if (raw.rencanaPindah && typeof raw.rencanaPindah === 'object') {
        Object.keys(raw.rencanaPindah)
          .sort()
          .forEach((nis) => {
            const d = raw.rencanaPindah[nis] || {};
            rencana[nis] = {
              ka: String(d.ka || ''),
              kt: String(d.kt || ''),
              st: String(d.st || 'aktif'),
              lt: String(d.lt || '')
            };
          });
      }
      return {
        jenis: String(raw.jenis || ''),
        dariTahunAjaran: String(raw.dariTahunAjaran || ''),
        dariSemester: String(raw.dariSemester || ''),
        keTahunAjaran: String(raw.keTahunAjaran || ''),
        keSemester: String(raw.keSemester || ''),
        statusProses: String(raw.statusProses || ''),
        ringkasan: String(raw.ringkasan || ''),
        kelasBaru: normalisasiArrayTeks(raw.kelasBaru),
        rencanaPindah: rencana
      };
    }
    default:
      return raw;
  }
}

function apakahDokumenSama(colKey, incomingData, existingData) {
  const normIn = normalisasiDataUntukBanding(colKey, incomingData);
  const normEx = normalisasiDataUntukBanding(colKey, existingData);
  return stableStringify(normIn) === stableStringify(normEx);
}

async function muatPetaServerUntukRestore(db) {
  const serverMaps = new Map();
  URUTAN_KOLEKSI_RESTORE.forEach(({ key }) => serverMaps.set(key, new Map()));

  const [
    bobotSnap,
    kkmSnap,
    periodeSnap,
    kelasSnap,
    mapelSnap,
    undanganSnap,
    usersSnap,
    siswaSnap,
    absensiSnap,
    rekapSnap,
    nilaiSnap,
    arsipSnap,
    riwayatSnap
  ] = await Promise.all([
    bacaDoc(doc(db, 'pengaturan', 'bobotNilai'), { aksi: 'cadangan', koleksi: 'pengaturan' }),
    bacaDoc(doc(db, 'pengaturan', 'kkm'), { aksi: 'cadangan', koleksi: 'pengaturan' }),
    bacaDoc(doc(db, 'pengaturan', 'periodeAktif'), { aksi: 'cadangan', koleksi: 'pengaturan' }),
    bacaDocs(collection(db, 'kelas'), { aksi: 'cadangan', koleksi: 'kelas' }),
    bacaDocs(collection(db, 'mapel'), { aksi: 'cadangan', koleksi: 'mapel' }),
    bacaDocs(collection(db, 'undanganGuru'), { aksi: 'cadangan', koleksi: 'undanganGuru' }),
    bacaDocs(collection(db, 'users'), { aksi: 'cadangan', koleksi: 'users' }),
    bacaDocs(collection(db, 'siswa'), { aksi: 'cadangan', koleksi: 'siswa' }),
    bacaDocs(collection(db, 'absensi'), { aksi: 'cadangan', koleksi: 'absensi' }),
    bacaDocs(collection(db, 'rekapAbsen'), { aksi: 'cadangan', koleksi: 'rekapAbsen' }),
    bacaDocs(collection(db, 'nilai'), { aksi: 'cadangan', koleksi: 'nilai' }),
    bacaDocs(collection(db, 'arsipKelas'), { aksi: 'cadangan', koleksi: 'arsipKelas' }),
    bacaDocs(collection(db, 'riwayatPeriode'), { aksi: 'cadangan', koleksi: 'riwayatPeriode' })
  ]);

  const pengMap = serverMaps.get('pengaturan');
  if (bobotSnap.exists()) pengMap.set('bobotNilai', bobotSnap.data());
  if (kkmSnap.exists()) pengMap.set('kkm', kkmSnap.data());
  if (periodeSnap.exists()) pengMap.set('periodeAktif', periodeSnap.data());

  const isiMap = (key, snap) => {
    const m = serverMaps.get(key);
    snap.forEach((d) => m.set(d.id, d.data()));
  };
  isiMap('kelas', kelasSnap);
  isiMap('mapel', mapelSnap);
  isiMap('undanganGuru', undanganSnap);
  isiMap('users', usersSnap);
  isiMap('siswa', siswaSnap);
  isiMap('absensi', absensiSnap);
  isiMap('rekapAbsen', rekapSnap);
  isiMap('nilai', nilaiSnap);
  isiMap('arsipKelas', arsipSnap);
  isiMap('riwayatPeriode', riwayatSnap);

  return serverMaps;
}

function susunRencanaRestore(parsed, serverMaps, currentUser) {
  const currentUid = String(currentUser?.uid || '').trim();
  const currentEmail = String(currentUser?.email || '').trim().toLowerCase();

  const rencanaPerKoleksi = [];
  const totals = {
    totalFile: 0,
    baru: 0,
    berbeda: 0,
    sama: 0,
    dilindungi: 0
  };

  URUTAN_KOLEKSI_RESTORE.forEach(({ key, label }) => {
    const items = parsed.collections[key] || [];
    const existingMap = serverMaps.get(key) || new Map();

    const baruItems = [];
    const berbedaItems = [];
    const samaItems = [];
    const dilindungiItems = [];

    items.forEach((item) => {
      if (key === 'users') {
        const itemEmail = String(item.data?.email || '').trim().toLowerCase();
        const isCurrentAdmin =
          (currentUid && (item.id === currentUid || item.data?.uid === currentUid)) ||
          (currentEmail && itemEmail === currentEmail);
        if (isCurrentAdmin) {
          dilindungiItems.push(item);
          return;
        }
      }

      if (!existingMap.has(item.id)) {
        baruItems.push(item);
      } else {
        const existingData = existingMap.get(item.id);
        if (apakahDokumenSama(key, item.data, existingData)) {
          samaItems.push(item);
        } else {
          berbedaItems.push({ ...item, existingData });
        }
      }
    });

    totals.totalFile += items.length;
    totals.baru += baruItems.length;
    totals.berbeda += berbedaItems.length;
    totals.sama += samaItems.length;
    totals.dilindungi += dilindungiItems.length;

    rencanaPerKoleksi.push({
      key,
      label,
      total: items.length,
      baruItems,
      berbedaItems,
      samaItems,
      dilindungiItems
    });
  });

  return {
    fileName: parsed.fileName,
    mode: 'tambah',
    rencanaPerKoleksi,
    totals,
    invalidRows: parsed.invalidRows || []
  };
}

function renderProgressRestore(langkahList, selesaiDoc, totalDoc, teksStatus, hasilAkhir = null) {
  const box = document.getElementById('restore-progress-box');
  if (!box) return;

  box.hidden = false;
  const persen = totalDoc > 0 ? Math.min(100, Math.round((selesaiDoc / totalDoc) * 100)) : 100;

  const itemsHtml = langkahList
    .map((item) => {
      const cls =
        item.state === 'loading'
          ? 'backup-progress-item--loading'
          : item.state === 'ok'
          ? 'backup-progress-item--ok'
          : item.state === 'err'
          ? 'backup-progress-item--err'
          : '';
      return `
        <li class="backup-progress-item ${cls}">
          <span>${escapeHtml(item.label)}</span>
          <span class="num">${escapeHtml(item.statusText)}</span>
        </li>
      `;
    })
    .join('');

  let failedHtml = '';
  if (hasilAkhir && Array.isArray(hasilAkhir.failedItems) && hasilAkhir.failedItems.length > 0) {
    const rowsHtml = hasilAkhir.failedItems
      .map(
        (f) => `
        <tr>
          <td>${escapeHtml(f.sheet)}</td>
          <td class="num">${escapeHtml(String(f.barisKe || '-'))}</td>
          <td class="num">${escapeHtml(f.id || '-')}</td>
          <td>${escapeHtml(f.pesan)}</td>
        </tr>
      `
      )
      .join('');
    failedHtml = `
      <div class="alert-banner alert-banner--error" style="margin-top:8px;">
        <p><strong>Daftar Baris / Data yang Gagal (${hasilAkhir.failedItems.length}):</strong></p>
        <div class="desktop-table-wrap" style="display:block; max-height:240px; overflow:auto; margin-top:8px; background:#fff;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Sheet / Koleksi</th>
                <th>Baris</th>
                <th>ID / Kunci</th>
                <th>Penyebab</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  const resultHtml = hasilAkhir
    ? `<p class="backup-progress-result ${
        hasilAkhir.warning ? 'backup-progress-result--warn' : 'backup-progress-result--ok'
      }">${escapeHtml(hasilAkhir.message)}</p>${failedHtml}`
    : '';

  box.innerHTML = `
    <p class="backup-progress-warning">
      Proses pemulihan sedang berjalan, jangan tutup halaman sebelum selesai.
    </p>
    <div class="backup-progress-head">
      <span>${escapeHtml(teksStatus)}</span>
      <span class="num">${selesaiDoc}/${totalDoc} dokumen (${persen}%)</span>
    </div>
    <div class="backup-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${persen}">
      <div class="backup-progress-fill" style="width:${persen}%"></div>
    </div>
    <ul class="backup-progress-list">${itemsHtml}</ul>
    ${resultHtml}
  `;
}

function renderPratinjauRestore() {
  const panel = document.getElementById('restore-preview-panel');
  if (!panel) return;

  if (!restorePreviewState) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }

  const { fileName, mode, rencanaPerKoleksi, totals, invalidRows } = restorePreviewState;
  const jumlahAkanDitulis = mode === 'timpa' ? totals.baru + totals.berbeda : totals.baru;

  const tableRowsHtml = rencanaPerKoleksi
    .map(
      (k) => `
      <tr>
        <td><strong>${escapeHtml(k.label)}</strong></td>
        <td class="td-num num">${k.total}</td>
        <td class="td-num num"><strong>${k.baruItems.length}</strong></td>
        <td class="td-num num">${k.berbedaItems.length}</td>
        <td class="td-num num">${k.samaItems.length}</td>
      </tr>
    `
    )
    .join('');

  const invalidHtml =
    invalidRows.length > 0
      ? `
      <div class="alert-banner alert-banner--warning" style="margin-top:12px;">
        <p>
          <strong>${invalidRows.length} baris pada file Excel gagal validasi</strong> dan akan dilewati:
        </p>
        <div class="desktop-table-wrap" style="display:block; max-height:200px; overflow:auto; margin-top:8px; background:#fff;">
          <table class="data-table">
            <thead>
              <tr>
                <th>Sheet</th>
                <th>Baris</th>
                <th>ID / Kunci</th>
                <th>Alasan</th>
              </tr>
            </thead>
            <tbody>
              ${invalidRows
                .map(
                  (r) => `
                <tr>
                  <td>${escapeHtml(r.sheet)}</td>
                  <td class="num">${escapeHtml(String(r.barisKe || '-'))}</td>
                  <td class="num">${escapeHtml(r.id || '-')}</td>
                  <td>${escapeHtml(r.pesan)}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `
      : '';

  panel.hidden = false;
  panel.innerHTML = `
    <div class="preview-header">
      <div>
        <h3 class="section-subtitle" style="margin:0 0 4px;">
          Pratinjau Restore: ${escapeHtml(fileName)}
        </h3>
        <p class="section-hint" style="margin:0;">
          Perbandingan isi file cadangan dengan data yang ada saat ini (belum ada data yang ditulis).
        </p>
      </div>
      <button type="button" id="btn-batal-restore" class="btn btn-secondary btn-sm" ${
        sedangProsesRestore ? 'disabled' : ''
      }>
        Tutup Pratinjau
      </button>
    </div>

    <div class="rekap-stats-grid" style="margin-top:12px;">
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Data Baru (Hilang)</span>
        <span class="rekap-stat-value num">${totals.baru}</span>
        <span class="rekap-stat-sub">Belum ada di database</span>
      </div>
      <div class="rekap-stat-card ${totals.berbeda > 0 ? 'rekap-stat-card--warn' : ''}">
        <span class="rekap-stat-label">Data Berbeda</span>
        <span class="rekap-stat-value num">${totals.berbeda}</span>
        <span class="rekap-stat-sub">Sudah ada dengan isi berbeda</span>
      </div>
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Data Sama</span>
        <span class="rekap-stat-value num">${totals.sama}</span>
        <span class="rekap-stat-sub">Sudah identik, dilewati</span>
      </div>
      <div class="rekap-stat-card ${invalidRows.length > 0 ? 'rekap-stat-card--danger' : ''}">
        <span class="rekap-stat-label">Baris Tidak Valid</span>
        <span class="rekap-stat-value num">${invalidRows.length}</span>
        <span class="rekap-stat-sub">${
          totals.dilindungi > 0
            ? `${totals.dilindungi} akun admin aktif dilindungi`
            : 'Gagal validasi kolom/format'
        }</span>
      </div>
    </div>

    <div class="desktop-table-wrap" style="display:block; margin-top:12px;">
      <table class="data-table">
        <thead>
          <tr>
            <th>Koleksi</th>
            <th class="td-num">Di File</th>
            <th class="td-num">Baru</th>
            <th class="td-num">Berbeda</th>
            <th class="td-num">Sama</th>
          </tr>
        </thead>
        <tbody>${tableRowsHtml}</tbody>
      </table>
    </div>

    <div class="alert-banner alert-banner--info" style="margin-top:12px;">
      <p>
        <strong>Perlindungan Data:</strong> Restore tidak pernah menghapus data yang sudah ada,
        tidak menyentuh koleksi <code>admins</code>, dan melewati akun Admin yang sedang Anda gunakan saat ini.
      </p>
    </div>

    ${invalidHtml}

    <div class="panel" style="margin-top:14px; background:var(--bg-subtle);">
      <p class="form-label" style="margin:0 0 8px;">Pilih Mode Restore</p>
      <div style="display:flex; flex-direction:column; gap:8px;">
        <label style="display:flex; align-items:flex-start; gap:10px; cursor:pointer;">
          <input type="radio" name="restore-mode" value="tambah" ${
            mode === 'tambah' ? 'checked' : ''
          } style="margin-top:4px;" />
          <span>
            <strong>Hanya tambah data yang hilang (Disarankan)</strong><br />
            <span class="section-hint">Menambahkan ${totals.baru} data baru tanpa mengubah ${totals.berbeda} data berbeda yang sudah ada.</span>
          </span>
        </label>
        <label style="display:flex; align-items:flex-start; gap:10px; cursor:pointer;">
          <input type="radio" name="restore-mode" value="timpa" ${
            mode === 'timpa' ? 'checked' : ''
          } style="margin-top:4px;" />
          <span>
            <strong>Timpa data yang berbeda</strong><br />
            <span class="section-hint">Menambahkan ${totals.baru} data baru DAN menimpa ${totals.berbeda} data yang berbeda (memerlukan ketik konfirmasi <strong>PULIHKAN</strong>).</span>
          </span>
        </label>
      </div>
    </div>

    <div class="button-pair" style="margin-top:14px; justify-content:flex-end;">
      <button type="button" id="btn-batal-restore-bawah" class="btn btn-secondary" ${
        sedangProsesRestore ? 'disabled' : ''
      }>
        Batal
      </button>
      <button type="button" id="btn-jalankan-restore" class="btn ${
        mode === 'timpa' ? 'btn-danger' : 'btn-primary'
      }" ${sedangProsesRestore || jumlahAkanDitulis === 0 ? 'disabled' : ''}>
        ${
          jumlahAkanDitulis === 0
            ? 'Tidak Ada Data yang Perlu Dipulihkan'
            : mode === 'timpa'
            ? `Pulihkan & Timpa (${jumlahAkanDitulis} data)`
            : `Tambahkan Data Baru (${jumlahAkanDitulis} data)`
        }
      </button>
    </div>
  `;

  panel.querySelector('#btn-batal-restore')?.addEventListener('click', () => {
    restorePreviewState = null;
    renderPratinjauRestore();
  });
  panel.querySelector('#btn-batal-restore-bawah')?.addEventListener('click', () => {
    restorePreviewState = null;
    renderPratinjauRestore();
  });

  panel.querySelectorAll('input[name="restore-mode"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (!restorePreviewState) return;
      restorePreviewState.mode = radio.value === 'timpa' ? 'timpa' : 'tambah';
      renderPratinjauRestore();
    });
  });

  panel.querySelector('#btn-jalankan-restore')?.addEventListener('click', jalankanRestore);
}

function konfirmasiKetikPulihkan(jumlahBaru, jumlahTimpa) {
  return new Promise((resolve) => {
    let resolved = false;
    const selesai = (val) => {
      if (resolved) return;
      resolved = true;
      tutupModal();
      resolve(val);
    };

    const wrap = document.createElement('form');
    wrap.className = 'email-form';
    wrap.style.marginTop = '0';
    wrap.innerHTML = `
      <div class="alert-banner alert-banner--warning" style="margin:0;">
        <p>
          Anda memilih mode <strong>Timpa data</strong>. Sebanyak <strong>${jumlahBaru}</strong> data baru akan ditambahkan dan <strong>${jumlahTimpa}</strong> data yang berbeda akan ditimpa sesuai file cadangan. Data yang tidak ada di cadangan tidak akan dihapus.
        </p>
      </div>
      <div class="form-group">
        <label for="input-konfirmasi-pulihkan" class="form-label">
          Ketik <strong>PULIHKAN</strong> dengan huruf kapital untuk melanjutkan:
        </label>
        <input
          type="text"
          id="input-konfirmasi-pulihkan"
          class="form-input"
          autocomplete="off"
          placeholder="PULIHKAN"
        />
      </div>
      <div class="modal-footer">
        <button type="button" id="btn-batal-ketik-pulihkan" class="btn btn-secondary">Batal</button>
        <button type="submit" id="btn-submit-ketik-pulihkan" class="btn btn-danger" disabled>
          Timpa &amp; Pulihkan Data
        </button>
      </div>
    `;

    const inputEl = wrap.querySelector('#input-konfirmasi-pulihkan');
    const submitBtn = wrap.querySelector('#btn-submit-ketik-pulihkan');
    inputEl?.addEventListener('input', () => {
      if (submitBtn) {
        submitBtn.disabled = String(inputEl.value || '').trim() !== 'PULIHKAN';
      }
    });

    wrap.querySelector('#btn-batal-ketik-pulihkan')?.addEventListener('click', () => selesai(false));
    wrap.addEventListener('submit', (e) => {
      e.preventDefault();
      if (String(inputEl?.value || '').trim() === 'PULIHKAN') {
        selesai(true);
      }
    });

    bukaModal({
      title: 'Konfirmasi Timpa Data',
      bodyElement: wrap
    });

    const closeBtn = document.getElementById('btn-modal-close');
    const overlay = document.getElementById('modal-overlay');
    const onOverlayClick = (ev) => {
      if (ev.target === overlay) selesai(false);
    };
    closeBtn?.addEventListener('click', () => selesai(false), { once: true });
    overlay?.addEventListener('click', onOverlayClick, { once: true });
  });
}

function terapkanTulisKeBatch(batch, db, colKey, item, isOverwrite) {
  const ref = doc(db, colKey, item.id);
  const d = item.data;

  if (!isOverwrite) {
    const payload = { ...d, updatedAt: serverTimestamp() };
    if (colKey !== 'pengaturan' && colKey !== 'rekapAbsen') {
      payload.createdAt = item.createdAtDate
        ? Timestamp.fromDate(item.createdAtDate)
        : serverTimestamp();
    }
    batch.set(ref, payload);
    return;
  }

  switch (colKey) {
    case 'pengaturan':
      batch.set(ref, { ...d, updatedAt: serverTimestamp() });
      break;
    case 'kelas':
      batch.update(ref, {
        waliKelas: d.waliKelas,
        tahunAjaran: d.tahunAjaran,
        updatedAt: serverTimestamp()
      });
      break;
    case 'mapel':
      batch.update(ref, {
        nama: d.nama,
        updatedAt: serverTimestamp()
      });
      break;
    case 'undanganGuru':
      batch.update(ref, {
        nama: d.nama,
        role: d.role,
        kelasDiampu: d.kelasDiampu,
        mapelDiampu: d.mapelDiampu,
        waliKelas: d.waliKelas,
        updatedAt: serverTimestamp()
      });
      break;
    case 'users':
      batch.update(ref, {
        nama: d.nama,
        email: d.email,
        role: d.role,
        kelasDiampu: d.kelasDiampu,
        mapelDiampu: d.mapelDiampu,
        waliKelas: d.waliKelas,
        aktif: d.aktif,
        updatedAt: serverTimestamp()
      });
      break;
    case 'siswa':
      batch.update(ref, {
        nama: d.nama,
        kelas: d.kelas,
        jk: d.jk,
        status: d.status,
        lulusTahun: d.lulusTahun,
        updatedAt: serverTimestamp()
      });
      break;
    case 'absensi':
      batch.update(ref, {
        tanggal: d.tanggal,
        kelas: d.kelas,
        records: d.records,
        updatedAt: serverTimestamp()
      });
      break;
    case 'rekapAbsen':
      batch.update(ref, {
        ringkasan: d.ringkasan,
        updatedAt: serverTimestamp()
      });
      break;
    case 'nilai':
      batch.update(ref, {
        nis: d.nis,
        kelas: d.kelas,
        mapel: d.mapel,
        semester: d.semester,
        tahunAjaran: d.tahunAjaran,
        tugas: d.tugas,
        asas: d.asas,
        akhir: d.akhir,
        updatedAt: serverTimestamp()
      });
      break;
    case 'arsipKelas':
      batch.update(ref, {
        siswa: d.siswa,
        updatedAt: serverTimestamp()
      });
      break;
    case 'riwayatPeriode': {
      const upd = {
        statusProses: d.statusProses,
        ringkasan: d.ringkasan,
        updatedAt: serverTimestamp()
      };
      if (Array.isArray(d.kelasBaru)) upd.kelasBaru = d.kelasBaru;
      if (d.rencanaPindah) upd.rencanaPindah = d.rencanaPindah;
      batch.update(ref, upd);
      break;
    }
    default:
      break;
  }
}

async function jalankanRestore() {
  if (!isAdmin() || sedangProsesRestore || !restorePreviewState) return;

  const { mode, rencanaPerKoleksi, totals, invalidRows } = restorePreviewState;
  const jumlahTimpa = mode === 'timpa' ? totals.berbeda : 0;
  const totalTarget = totals.baru + jumlahTimpa;

  if (totalTarget === 0) {
    tampilkanInfo('Semua data pada file cadangan sudah sesuai dengan database saat ini.');
    return;
  }

  let dikonfirmasi = false;
  if (mode === 'timpa') {
    dikonfirmasi = await konfirmasiKetikPulihkan(totals.baru, jumlahTimpa);
  } else {
    dikonfirmasi = await konfirmasiAksi({
      title: 'Jalankan Restore (Tambah Data Baru)?',
      message: `Sebanyak ${totals.baru} data yang belum ada akan ditambahkan ke database. Data yang sudah ada (${totals.berbeda} berbeda, ${totals.sama} sama) tidak akan diubah atau dihapus.`,
      confirmLabel: 'Ya, Pulihkan Data Baru'
    });
  }
  if (!dikonfirmasi) return;

  sedangProsesRestore = true;
  const btn = document.getElementById('btn-jalankan-restore');
  if (btn) btn.disabled = true;

  const { db } = getFirebaseServices();
  const langkahList = rencanaPerKoleksi.map((k) => {
    const jml = k.baruItems.length + (mode === 'timpa' ? k.berbedaItems.length : 0);
    return {
      key: k.key,
      label: k.label,
      state: jml === 0 ? 'ok' : 'wait',
      statusText: jml === 0 ? 'Tidak ada perubahan' : `Menunggu (${jml})`
    };
  });

  const failedItems = [...invalidRows];
  let selesaiCount = 0;
  let berhasilTambah = 0;
  let berhasilTimpa = 0;

  renderProgressRestore(langkahList, selesaiCount, totalTarget, 'Memulai proses restore...');

  try {
    for (let idx = 0; idx < rencanaPerKoleksi.length; idx += 1) {
      const colPlan = rencanaPerKoleksi[idx];
      const stepItem = langkahList[idx];

      const queue = [
        ...colPlan.baruItems.map((it) => ({ item: it, isOverwrite: false })),
        ...(mode === 'timpa'
          ? colPlan.berbedaItems.map((it) => ({ item: it, isOverwrite: true }))
          : [])
      ];

      if (queue.length === 0) continue;

      stepItem.state = 'loading';
      stepItem.statusText = `0/${queue.length}...`;
      renderProgressRestore(
        langkahList,
        selesaiCount,
        totalTarget,
        `Memulihkan ${colPlan.label}...`
      );

      let colTambahOk = 0;
      let colTimpaOk = 0;
      let colGagal = 0;

      for (let i = 0; i < queue.length; i += RESTORE_BATCH_SIZE) {
        const chunk = queue.slice(i, i + RESTORE_BATCH_SIZE);
        try {
          const batch = writeBatch(db);
          chunk.forEach(({ item, isOverwrite }) => {
            terapkanTulisKeBatch(batch, db, colPlan.key, item, isOverwrite);
          });
          await batch.commit();
          chunk.forEach(({ isOverwrite }) => {
            if (isOverwrite) colTimpaOk += 1;
            else colTambahOk += 1;
          });
          selesaiCount += chunk.length;
        } catch {
          for (const entry of chunk) {
            try {
              const singleBatch = writeBatch(db);
              terapkanTulisKeBatch(singleBatch, db, colPlan.key, entry.item, entry.isOverwrite);
              await singleBatch.commit();
              if (entry.isOverwrite) colTimpaOk += 1;
              else colTambahOk += 1;
            } catch (singleErr) {
              colGagal += 1;
              failedItems.push({
                sheet: colPlan.label,
                barisKe: entry.item.barisKe || '-',
                id: entry.item.id,
                pesan: pesanRamahError(singleErr)
              });
            }
            selesaiCount += 1;
          }
        }

        stepItem.statusText = `${colTambahOk + colTimpaOk}/${queue.length}${
          colGagal > 0 ? ` (${colGagal} gagal)` : ''
        }`;
        renderProgressRestore(
          langkahList,
          selesaiCount,
          totalTarget,
          `Memulihkan ${colPlan.label}...`
        );
      }

      berhasilTambah += colTambahOk;
      berhasilTimpa += colTimpaOk;
      if (colGagal > 0) {
        stepItem.state = 'err';
        stepItem.statusText = `${colTambahOk + colTimpaOk} berhasil, ${colGagal} gagal`;
      } else {
        stepItem.state = 'ok';
        stepItem.statusText = `${colTambahOk + colTimpaOk} dipulihkan`;
      }
      renderProgressRestore(
        langkahList,
        selesaiCount,
        totalTarget,
        `Selesai memproses ${colPlan.label}.`
      );
    }

    // Segarkan cache aplikasi agar seluruh menu langsung memakai data hasil restore
    hapusSemuaCacheSesi();
    resetPeriodeState();
    resetCacheNilaiUntukPeriodeBaru();
    tandaiRekapPerluRefresh('semua');
    await jalankanDenganAksi('cadangan', async () => {
      await muatPeriodeAktif({ paksa: true });
      await muatDataSiswa({ paksa: true });
      await muatDaftarAkun(false);
    });

    restorePreviewState = null;
    renderPratinjauRestore();

    const totalSukses = berhasilTambah + berhasilTimpa;
    const adaGagal = failedItems.length > 0;
    const ringkasanPesan = `Restore selesai: ${berhasilTambah} data baru ditambahkan, ${berhasilTimpa} data ditimpa${
      adaGagal ? `, ${failedItems.length} baris/data gagal diproses.` : '.'
    }`;

    renderProgressRestore(langkahList, totalTarget, totalTarget, 'Proses restore selesai.', {
      warning: adaGagal,
      message: ringkasanPesan,
      failedItems
    });

    if (adaGagal) {
      tampilkanError(ringkasanPesan);
    } else if (totalSukses > 0) {
      tampilkanSuksesBesar(ringkasanPesan);
    } else {
      tampilkanSukses('Tidak ada data yang diubah.');
    }
  } catch (error) {
    const pesan = pesanRamahError(error);
    renderProgressRestore(langkahList, selesaiCount, totalTarget, 'Proses restore terhenti.', {
      warning: true,
      message: pesan,
      failedItems
    });
    tampilkanError(pesan);
  } finally {
    sedangProsesRestore = false;
  }
}

export function initHalamanRestore() {
  const inputFile = document.getElementById('input-restore-excel');
  inputFile?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isAdmin()) {
      tampilkanError('Hanya Admin sekolah yang dapat memulihkan cadangan data.');
      return;
    }
    if (sedangProsesRestore) {
      tampilkanInfo('Proses restore masih berjalan. Tunggu hingga selesai.');
      return;
    }

    const progressBox = document.getElementById('restore-progress-box');
    if (progressBox) {
      progressBox.hidden = true;
      progressBox.innerHTML = '';
    }

    try {
      await jalankanDenganAksi('cadangan', async () => {
        tampilkanInfo('Sedang memvalidasi file cadangan...');
        const parsed = await parseBackupExcelFile(file);

        let estimasiTotal = 0;
        try {
          estimasiTotal = await perkiraanPembacaanSemuaKoleksi('cadangan');
        } catch {
          estimasiTotal = 0;
        }

        let lastTs = 0;
        try {
          lastTs = Number(window.localStorage?.getItem(LAST_RESTORE_READ_TS_KEY) || 0);
        } catch {
          lastTs = 0;
        }
        const baruSaja = lastTs > 0 && Date.now() - lastTs < 24 * 60 * 60 * 1000;
        const catatan24Jam = baruSaja
          ? ' Catatan: Pemuatan pembanding restore baru saja dijalankan dalam 24 jam terakhir.'
          : '';

        const yakin = await konfirmasiAksi({
          title: 'Bandingkan File Cadangan dengan Database?',
          message:
            (estimasiTotal > 0
              ? `Perkiraan pembacaan: ${estimasiTotal} dokumen. Jalankan hanya bila perlu.`
              : 'Sistem akan membaca seluruh koleksi database untuk menyusun pratinjau perbandingan.') +
            catatan24Jam,
          confirmLabel: 'Ya, Muat Pratinjau'
        });

        if (!yakin) {
          restorePreviewState = null;
          renderPratinjauRestore();
          return;
        }

        tampilkanInfo('Sedang membandingkan isi file cadangan dengan database...');
        const { db, auth } = getFirebaseServices();
        const serverMaps = await muatPetaServerUntukRestore(db);
        try {
          window.localStorage?.setItem(LAST_RESTORE_READ_TS_KEY, String(Date.now()));
        } catch {
          // abaikan
        }
        restorePreviewState = susunRencanaRestore(parsed, serverMaps, auth.currentUser);
        renderPratinjauRestore();
        tampilkanSukses(
          `File "${file.name}" siap ditinjau: ${restorePreviewState.totals.baru} baru, ${restorePreviewState.totals.berbeda} berbeda, ${restorePreviewState.totals.sama} sama.`
        );
      });
    } catch (error) {
      restorePreviewState = null;
      renderPratinjauRestore();
      tampilkanError(pesanRamahError(error));
    }
  });
}

export function resetStateAplikasi() {
  restorePreviewState = null;
  sedangProsesRestore = false;
  const preview = document.getElementById('restore-preview-panel');
  if (preview) {
    preview.hidden = true;
    preview.innerHTML = '';
  }
  const progressBox = document.getElementById('restore-progress-box');
  if (progressBox) {
    progressBox.hidden = true;
    progressBox.innerHTML = '';
  }
}
