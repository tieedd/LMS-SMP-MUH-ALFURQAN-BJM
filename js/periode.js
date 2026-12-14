import {
  collection,
  doc,
  setDoc,
  updateDoc,
  query,
  where,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  getFirebaseServices,
  OperationType,
  handleFirestoreError,
  pesanRamahError,
  buatIdAman
} from './firebase.js';
import {
  escapeHtml,
  isAdmin,
  getPeriodeAktif,
  setPeriodeAktifLokal,
  muatPeriodeAktif,
  getDaftarSiswaAktif,
  getDaftarKelas,
  getDaftarKelasMaster,
  muatDataSiswa,
  pastikanSemuaSiswaAdmin,
  cadangkanSemuaDataExcel,
  apakahCadanganPromosiSudahDiunduh,
  resetStatusCadanganPromosi,
  tampilkanSukses,
  tampilkanSuksesBesar,
  tampilkanError,
  tampilkanInfo,
  konfirmasiAksi,
  tandaiRekapPerluRefresh
} from './ui.js';
import { resetCacheNilaiUntukPeriodeBaru } from './nilai.js';
import { bacaDoc, bacaDocs } from './ukurBaca.js';
import { ambilCache, simpanCache, hapusCache, hapusCachePrefix } from './cacheData.js';

const PROMOSI_BATCH_SIZE = 5;
const TAHUN_AJARAN_RE = /^\d{4}-\d{4}$/;
const KELAS_ID_RE = /^[a-zA-Z0-9_-]{1,20}$/;

let riwayatCache = [];
let riwayatSudahDimuat = false;
let sedangProsesPeriode = false;
let pilihanPromosiPerKelas = new Map(); // kelasAsal -> { checkedNis: Set<string>, targetValue: string, customTarget: string }
let targetTahunAjaranInput = '';
let pratinjauPromosiAktif = null;

function hitungTahunAjaranBerikutnya(tahunAjaran) {
  const m = String(tahunAjaran || '').match(/^(\d{4})-(\d{4})$/);
  if (!m) {
    const y = new Date().getFullYear();
    return `${y}-${y + 1}`;
  }
  const y1 = Number(m[1]) + 1;
  const y2 = Number(m[2]) + 1;
  return `${y1}-${y2}`;
}

function validasiFormatTahunAjaran(val) {
  const teks = String(val || '').trim();
  if (!TAHUN_AJARAN_RE.test(teks)) {
    return {
      ok: false,
      error: 'Format Tahun Ajaran harus 4 angka-4 angka, contoh: 2026-2027.'
    };
  }
  const [awal, akhir] = teks.split('-').map(Number);
  if (akhir !== awal + 1) {
    return {
      ok: false,
      error: 'Tahun kedua pada Tahun Ajaran harus tepat 1 tahun setelah tahun pertama (contoh: 2026-2027).'
    };
  }
  return { ok: true, value: teks };
}

function tebakKelasTujuan(kelasAsal) {
  const teks = String(kelasAsal || '').trim();
  const m = teks.match(/^(\d+)(.*)$/);
  if (!m) return teks;
  const tingkat = Number(m[1]);
  const akhiran = m[2] || '';
  if (tingkat === 7) return `8${akhiran}`;
  if (tingkat === 8) return `9${akhiran}`;
  if (tingkat === 9) return '__LULUS__';
  return teks;
}

function formatWaktuRiwayat(ts) {
  if (!ts) return '-';
  try {
    const date = typeof ts.toDate === 'function' ? ts.toDate() : new Date(ts);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '-';
  }
}

function labelJenisRiwayat(jenis) {
  if (jenis === 'atur_awal') return 'Pengaturan Awal';
  if (jenis === 'lanjut_semester') return 'Lanjut Semester';
  if (jenis === 'naik_kelas') return 'Tahun Ajaran Baru & Naik Kelas';
  return jenis || '-';
}

async function muatRiwayatPeriode(paksa = false) {
  if (!isAdmin()) return [];
  if (!paksa) {
    if (riwayatSudahDimuat) return riwayatCache;
    const cached = ambilCache('riwayatPeriode');
    if (Array.isArray(cached)) {
      riwayatCache = cached;
      riwayatSudahDimuat = true;
      return riwayatCache;
    }
  }

  const { db } = getFirebaseServices();
  try {
    const snap = await bacaDocs(collection(db, 'riwayatPeriode'), {
      koleksi: 'riwayatPeriode'
    });
    const list = [];
    snap.forEach((d) => {
      const data = d.data() || {};
      list.push({
        id: d.id,
        ...data,
        createdAtMs: typeof data.createdAt?.toMillis === 'function' ? data.createdAt.toMillis() : Number(data.createdAtMs || 0)
      });
    });
    list.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    riwayatCache = list;
    riwayatSudahDimuat = true;
    simpanCache('riwayatPeriode', list);
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.LIST, 'riwayatPeriode');
    } catch (wrapped) {
      tampilkanError(pesanRamahError(wrapped));
    }
  }
  return riwayatCache;
}

function kelompokkanSiswaAktifPerKelas() {
  const siswaAktif = getDaftarSiswaAktif();
  const grupMap = new Map();

  siswaAktif.forEach((s) => {
    const k = String(s.kelas || '').trim();
    if (!k) return;
    if (!grupMap.has(k)) grupMap.set(k, []);
    grupMap.get(k).push(s);
  });

  const kelasSorted = Array.from(grupMap.keys()).sort((a, b) =>
    a.localeCompare(b, 'id', { numeric: true })
  );

  return kelasSorted.map((kelas) => ({
    kelas,
    siswaList: grupMap
      .get(kelas)
      .slice()
      .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'))
  }));
}

function pastikanStatePromosiLengkap(grupList) {
  const periode = getPeriodeAktif();
  if (!targetTahunAjaranInput || targetTahunAjaranInput === periode.tahunAjaran) {
    targetTahunAjaranInput = hitungTahunAjaranBerikutnya(periode.tahunAjaran);
  }

  const kelasAktifSet = new Set(grupList.map((g) => g.kelas));
  Array.from(pilihanPromosiPerKelas.keys()).forEach((k) => {
    if (!kelasAktifSet.has(k)) pilihanPromosiPerKelas.delete(k);
  });

  grupList.forEach(({ kelas, siswaList }) => {
    const existing = pilihanPromosiPerKelas.get(kelas);
    if (!existing) {
      pilihanPromosiPerKelas.set(kelas, {
        checkedNis: new Set(siswaList.map((s) => s.nis)),
        targetValue: tebakKelasTujuan(kelas),
        customTarget: ''
      });
    } else {
      const validNis = new Set(siswaList.map((s) => s.nis));
      const filtered = new Set();
      existing.checkedNis.forEach((nis) => {
        if (validNis.has(nis)) filtered.add(nis);
      });
      existing.checkedNis = filtered;
    }
  });
}

function getTujuanKelasGrup(kelasAsal) {
  const st = pilihanPromosiPerKelas.get(kelasAsal);
  if (!st) return { valid: false, error: `Pengaturan kelas ${kelasAsal} belum ditemukan.` };

  if (st.targetValue === '__LULUS__') {
    return { valid: true, mode: 'lulus', targetKelas: kelasAsal };
  }

  if (st.targetValue === '__CUSTOM__') {
    const raw = String(st.customTarget || '')
      .trim()
      .replace(/\s+/g, '')
      .toUpperCase();
    if (!KELAS_ID_RE.test(raw)) {
      return {
        valid: false,
        error: `Nama kelas tujuan untuk ${kelasAsal} hanya boleh huruf, angka, - atau _ (maks. 20 karakter).`
      };
    }
    return { valid: true, mode: 'pindah', targetKelas: raw };
  }

  const target = String(st.targetValue || '').trim();
  if (!KELAS_ID_RE.test(target)) {
    return {
      valid: false,
      error: `Pilih kelas tujuan yang valid untuk kelas ${kelasAsal}.`
    };
  }
  return { valid: true, mode: 'pindah', targetKelas: target };
}

function buatRencanaPromosi(grupList, dariTahunAjaran, keTahunAjaran) {
  const kelasMasterSet = new Set(
    getDaftarKelasMaster().map((k) => String(k.nama || k.id).trim()).filter(Boolean)
  );
  const rencanaPindah = {};
  const kelasBaruSet = new Set();
  const ringkasanPerKelas = [];

  for (const { kelas, siswaList } of grupList) {
    const st = pilihanPromosiPerKelas.get(kelas);
    const checkedNis = st?.checkedNis || new Set();
    const tujuan = getTujuanKelasGrup(kelas);
    if (!tujuan.valid) {
      return { ok: false, error: tujuan.error };
    }

    let jumlahPindah = 0;
    let jumlahLulus = 0;
    let jumlahTetap = 0;

    siswaList.forEach((s) => {
      const dipilih = checkedNis.has(s.nis);
      if (!dipilih) {
        jumlahTetap += 1;
        return;
      }

      if (tujuan.mode === 'lulus') {
        jumlahLulus += 1;
        rencanaPindah[s.nis] = {
          ka: s.kelas,
          kt: s.kelas,
          st: 'lulus',
          lt: dariTahunAjaran
        };
        if (!kelasMasterSet.has(s.kelas)) {
          kelasBaruSet.add(s.kelas);
        }
      } else {
        if (tujuan.targetKelas === s.kelas) {
          jumlahTetap += 1;
          return;
        }
        jumlahPindah += 1;
        rencanaPindah[s.nis] = {
          ka: s.kelas,
          kt: tujuan.targetKelas,
          st: 'aktif',
          lt: ''
        };
        if (!kelasMasterSet.has(tujuan.targetKelas)) {
          kelasBaruSet.add(tujuan.targetKelas);
        }
      }
    });

    ringkasanPerKelas.push({
      kelasAsal: kelas,
      mode: tujuan.mode,
      targetKelas: tujuan.targetKelas,
      jumlahPindah,
      jumlahLulus,
      jumlahTetap
    });
  }

  return {
    ok: true,
    dariTahunAjaran,
    keTahunAjaran,
    rencanaPindah,
    kelasBaru: Array.from(kelasBaruSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true })),
    ringkasanPerKelas,
    totalBerubah: Object.keys(rencanaPindah).length
  };
}

function renderOpsiSelectTujuan(kelasAsal, selectedValue) {
  const semuaKelasSet = new Set(getDaftarKelas());
  const saran = tebakKelasTujuan(kelasAsal);
  if (saran && saran !== '__LULUS__') {
    semuaKelasSet.add(saran);
  }
  const daftarOpsiKelas = Array.from(semuaKelasSet)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

  const adaDiOpsi =
    selectedValue === '__LULUS__' ||
    selectedValue === '__CUSTOM__' ||
    daftarOpsiKelas.includes(selectedValue);

  const opsiKelasHtml = daftarOpsiKelas
    .map((k) => {
      const label = k === kelasAsal ? `Tetap di Kelas ${k}` : `Naik ke Kelas ${k}`;
      return `<option value="${escapeHtml(k)}" ${
        selectedValue === k ? 'selected' : ''
      }>${escapeHtml(label)}</option>`;
    })
    .join('');

  return `
    ${opsiKelasHtml}
    <option value="__LULUS__" ${selectedValue === '__LULUS__' ? 'selected' : ''}>
      Lulus / Alumni (data tetap tersimpan)
    </option>
    <option value="__CUSTOM__" ${
      selectedValue === '__CUSTOM__' || !adaDiOpsi ? 'selected' : ''
    }>
      Kelas tujuan lain...
    </option>
  `;
}

function perbaruiIndikatorGrup(kelasAsal) {
  const card = document.querySelector(`[data-promosi-kelas="${CSS.escape(kelasAsal)}"]`);
  if (!card) return;

  const st = pilihanPromosiPerKelas.get(kelasAsal);
  const checkboxes = Array.from(card.querySelectorAll('input[data-promosi-nis]'));
  const total = checkboxes.length;
  const checkedCount = checkboxes.filter((cb) => cb.checked).length;

  const selectAll = card.querySelector('input[data-promosi-select-all]');
  if (selectAll) {
    selectAll.checked = total > 0 && checkedCount === total;
    selectAll.indeterminate = checkedCount > 0 && checkedCount < total;
  }

  const counterEl = card.querySelector('[data-promosi-count]');
  if (counterEl) {
    counterEl.textContent = `${checkedCount} dari ${total} dipilih`;
  }

  if (st) {
    const customInput = card.querySelector('[data-promosi-custom-input]');
    if (customInput) {
      customInput.hidden = st.targetValue !== '__CUSTOM__';
    }
  }
}

function perbaruiStatusGerbangCadangan() {
  const siap = apakahCadanganPromosiSudahDiunduh();
  const gateEl = document.getElementById('promosi-backup-gate');
  const gateTextEl = document.getElementById('promosi-backup-status-text');
  const btnPreview = document.getElementById('btn-pratinjau-promosi');

  if (gateEl) gateEl.classList.toggle('is-ready', siap);
  if (gateTextEl) {
    gateTextEl.textContent = siap
      ? 'Cadangan Excel sudah diunduh di sesi ini. Anda dapat membuat pratinjau dan menjalankan Tahun Ajaran Baru.'
      : 'Wajib unduh cadangan Excel semua data sekolah terlebih dahulu sebelum tombol Tahun Ajaran Baru & Naik Kelas dapat dijalankan.';
  }
  if (btnPreview) {
    btnPreview.disabled = !siap || sedangProsesPeriode;
  }
}

function renderPratinjauPromosi() {
  const box = document.getElementById('promosi-preview-box');
  if (!box) return;

  if (!pratinjauPromosiAktif) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }

  const { dariTahunAjaran, keTahunAjaran, kelasBaru, ringkasanPerKelas, totalBerubah } =
    pratinjauPromosiAktif;

  const itemsHtml = ringkasanPerKelas
    .map((item) => {
      const bagian = [];
      if (item.jumlahPindah > 0) {
        bagian.push(`<strong>${item.jumlahPindah}</strong> siswa pindah ke <strong>Kelas ${escapeHtml(item.targetKelas)}</strong>`);
      }
      if (item.jumlahLulus > 0) {
        bagian.push(`<strong>${item.jumlahLulus}</strong> siswa ditandai <strong>Lulus (${escapeHtml(dariTahunAjaran)})</strong>`);
      }
      if (item.jumlahTetap > 0) {
        bagian.push(`<strong>${item.jumlahTetap}</strong> siswa tetap di <strong>Kelas ${escapeHtml(item.kelasAsal)}</strong>`);
      }
      return `<li><strong>Kelas ${escapeHtml(item.kelasAsal)}:</strong> ${bagian.join(', ') || 'Tidak ada siswa'}</li>`;
    })
    .join('');

  box.hidden = false;
  box.innerHTML = `
    <h3 class="section-subtitle" style="margin:0 0 6px;">Pratinjau Perubahan Tahun Ajaran Baru</h3>
    <p class="section-hint" style="margin:0 0 8px;">
      Periode aktif akan berpindah dari <strong>TA ${escapeHtml(dariTahunAjaran)}</strong> menjadi
      <strong>TA ${escapeHtml(keTahunAjaran)} · Semester Ganjil</strong>.
      Total <strong>${totalBerubah} siswa</strong> akan berubah kelas/status.
    </p>
    ${
      kelasBaru.length > 0
        ? `<p class="section-hint" style="margin:0 0 8px; color:#0b5336;">
            Kelas baru yang akan dibuat otomatis: <strong>${kelasBaru.map((k) => escapeHtml(k)).join(', ')}</strong>.
          </p>`
        : ''
    }
    ${
      ringkasanPerKelas.length > 0
        ? `<ul class="promosi-preview-list">${itemsHtml}</ul>`
        : '<p class="section-hint">Belum ada siswa aktif. Hanya tahun ajaran aktif yang akan diperbarui.</p>'
    }
    <p class="section-hint" style="margin:0 0 12px;">
      Data nilai dan absensi tahun ajaran sebelumnya tetap tersimpan aman dan tidak dihapus.
    </p>
    <div id="promosi-progress-text" class="section-hint" style="font-weight:700; color:var(--accent-primary);" hidden></div>
    <div class="button-pair">
      <button type="button" id="btn-batal-promosi" class="btn btn-secondary" ${
        sedangProsesPeriode ? 'disabled' : ''
      }>
        Tutup Pratinjau
      </button>
      <button type="button" id="btn-jalankan-promosi" class="btn btn-primary" ${
        sedangProsesPeriode || !apakahCadanganPromosiSudahDiunduh() ? 'disabled' : ''
      }>
        Jalankan Tahun Ajaran Baru &amp; Naik Kelas
      </button>
    </div>
  `;

  box.querySelector('#btn-batal-promosi')?.addEventListener('click', () => {
    pratinjauPromosiAktif = null;
    renderPratinjauPromosi();
  });

  box.querySelector('#btn-jalankan-promosi')?.addEventListener('click', jalankanTahunAjaranBaru);
}

async function simpanPengaturanPeriodeAwal(tahunAjaranRaw, semesterRaw) {
  if (!isAdmin() || sedangProsesPeriode) return;

  const cekTa = validasiFormatTahunAjaran(tahunAjaranRaw);
  if (!cekTa.ok) {
    tampilkanError(cekTa.error);
    return;
  }
  const tahunAjaran = cekTa.value;
  const semester = semesterRaw === 'Genap' ? 'Genap' : 'Ganjil';

  const yakin = await konfirmasiAksi({
    title: 'Simpan Periode Aktif Awal?',
    message: `Periode aktif akan ditetapkan ke TA ${tahunAjaran} Semester ${semester}. Tahun Awal (${tahunAjaran}) akan dikunci untuk membaca data nilai lama yang belum memiliki tahun ajaran.`,
    confirmLabel: 'Ya, Simpan Periode Aktif'
  });
  if (!yakin) return;

  sedangProsesPeriode = true;
  try {
    const { db } = getFirebaseServices();
    const periodeRef = doc(db, 'pengaturan', 'periodeAktif');
    const existingSnap = await bacaDoc(periodeRef, { koleksi: 'pengaturan' });
    const tahunAwal = existingSnap.exists()
      ? existingSnap.data()?.tahunAwal || tahunAjaran
      : tahunAjaran;

    await setDoc(periodeRef, {
      tahunAjaran,
      semester,
      tahunAwal,
      updatedAt: serverTimestamp()
    });

    const riwayatId = buatIdAman(`riwayat_${Date.now()}_atur_awal`);
    await setDoc(doc(db, 'riwayatPeriode', riwayatId), {
      jenis: 'atur_awal',
      dariTahunAjaran: tahunAjaran,
      dariSemester: semester,
      keTahunAjaran: tahunAjaran,
      keSemester: semester,
      statusProses: 'selesai',
      ringkasan: `Periode aktif awal diatur ke TA ${tahunAjaran} Semester ${semester} (Tahun Awal: ${tahunAwal}).`,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    hapusCache('riwayatPeriode');
    setPeriodeAktifLokal({ tahunAjaran, semester, tahunAwal, sudahDiatur: true });
    resetCacheNilaiUntukPeriodeBaru();
    targetTahunAjaranInput = hitungTahunAjaranBerikutnya(tahunAjaran);
    await muatRiwayatPeriode(true);
    tampilkanSuksesBesar(`Periode aktif diatur: TA ${tahunAjaran} · Semester ${semester} ✓`);
    renderHalamanPeriode();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, 'pengaturan/periodeAktif');
    } catch (wrapped) {
      tampilkanError(pesanRamahError(wrapped));
    }
  } finally {
    sedangProsesPeriode = false;
  }
}

async function lanjutKeSemesterGenap() {
  if (!isAdmin() || sedangProsesPeriode) return;
  const periode = getPeriodeAktif();
  if (periode.semester !== 'Ganjil') {
    tampilkanInfo('Saat ini sudah berada di Semester Genap.');
    return;
  }

  const yakin = await konfirmasiAksi({
    title: 'Lanjut ke Semester Genap?',
    message: `Periode aktif akan berpindah dari Semester Ganjil ke Semester Genap (${periode.tahunAjaran}). Siswa, kelas, mata pelajaran, dan guru tetap terbawa otomatis, sedangkan input nilai Semester Genap mulai kosong dan nilai Ganjil tetap tersimpan aman.`,
    confirmLabel: 'Ya, Lanjut Semester Genap'
  });
  if (!yakin) return;

  sedangProsesPeriode = true;
  const btn = document.getElementById('btn-lanjut-semester-genap');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Memproses...';
  }

  try {
    const { db } = getFirebaseServices();
    const periodeRef = doc(db, 'pengaturan', 'periodeAktif');
    const existingSnap = await bacaDoc(periodeRef, { koleksi: 'pengaturan' });
    const tahunAwal = existingSnap.exists()
      ? existingSnap.data()?.tahunAwal || periode.tahunAwal || periode.tahunAjaran
      : periode.tahunAwal || periode.tahunAjaran;

    await setDoc(periodeRef, {
      tahunAjaran: periode.tahunAjaran,
      semester: 'Genap',
      tahunAwal,
      updatedAt: serverTimestamp()
    });

    const riwayatId = buatIdAman(`riwayat_${Date.now()}_lanjut_semester`);
    await setDoc(doc(db, 'riwayatPeriode', riwayatId), {
      jenis: 'lanjut_semester',
      dariTahunAjaran: periode.tahunAjaran,
      dariSemester: 'Ganjil',
      keTahunAjaran: periode.tahunAjaran,
      keSemester: 'Genap',
      statusProses: 'selesai',
      ringkasan: `Melanjutkan TA ${periode.tahunAjaran} dari Semester Ganjil ke Semester Genap.`,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    hapusCache('riwayatPeriode');
    setPeriodeAktifLokal({
      tahunAjaran: periode.tahunAjaran,
      semester: 'Genap',
      tahunAwal,
      sudahDiatur: true
    });
    resetCacheNilaiUntukPeriodeBaru();
    tandaiRekapPerluRefresh('nilai');
    await muatRiwayatPeriode(true);
    tampilkanSuksesBesar(`Berhasil beralih ke TA ${periode.tahunAjaran} · Semester Genap ✓`);
    renderHalamanPeriode();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, 'pengaturan/periodeAktif');
    } catch (wrapped) {
      tampilkanError(pesanRamahError(wrapped));
    }
  } finally {
    sedangProsesPeriode = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Lanjut ke Semester Genap';
    }
  }
}

async function eksekusiRencanaPromosi({
  riwayatId,
  dariTahunAjaran,
  keTahunAjaran,
  rencanaPindah,
  kelasBaru = []
}) {
  const { db } = getFirebaseServices();
  const progressEl = document.getElementById('promosi-progress-text');
  const setProgress = (msg) => {
    if (progressEl) {
      progressEl.hidden = false;
      progressEl.textContent = msg;
    }
  };

  // 1. Pastikan semua kelas tujuan (termasuk kelas baru) ada di koleksi kelas (baca langsung dari server agar aman saat resume)
  const allKelasSnap = await bacaDocs(collection(db, 'kelas'), { koleksi: 'kelas' });
  const kelasExistingDocs = [];
  const kelasExistingSet = new Set();
  allKelasSnap.forEach((d) => {
    const data = d.data() || {};
    kelasExistingDocs.push({ id: d.id, ...data });
    if (d.id) kelasExistingSet.add(d.id);
    if (data.nama) kelasExistingSet.add(data.nama);
  });

  const perluDibuat = Array.from(
    new Set([
      ...kelasBaru,
      ...Object.values(rencanaPindah).map((r) => (r.st === 'lulus' ? r.ka : r.kt))
    ])
  ).filter((k) => k && !kelasExistingSet.has(k));

  if (perluDibuat.length > 0) {
    setProgress(`Membuat ${perluDibuat.length} kelas baru...`);
    for (let i = 0; i < perluDibuat.length; i += PROMOSI_BATCH_SIZE) {
      const chunk = perluDibuat.slice(i, i + PROMOSI_BATCH_SIZE);
      const batch = writeBatch(db);
      chunk.forEach((namaKelas) => {
        batch.set(doc(db, 'kelas', namaKelas), {
          nama: namaKelas,
          waliKelas: '',
          tahunAjaran: keTahunAjaran,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });
      await batch.commit();
    }
  }

  // 2. Hitung siswa yang masih perlu diperbarui berdasarkan data server saat ini (aman bila resume, tidak mempromosikan dua kali)
  const allSiswaSnap = await bacaDocs(collection(db, 'siswa'), { koleksi: 'siswa' });
  const allSiswaServerMap = new Map();
  allSiswaSnap.forEach((d) => {
    const data = d.data() || {};
    allSiswaServerMap.set(d.id, {
      nis: d.id,
      nama: data.nama || '',
      kelas: data.kelas || '',
      jk: data.jk || 'L',
      status: data.status === 'lulus' ? 'lulus' : 'aktif',
      lulusTahun: typeof data.lulusTahun === 'string' ? data.lulusTahun : ''
    });
  });

  const daftarUpdate = [];
  Object.entries(rencanaPindah).forEach(([nis, target]) => {
    const cur = allSiswaServerMap.get(nis);
    if (!cur) return;

    const sudahSesuai =
      cur.kelas === target.kt &&
      cur.status === target.st &&
      (target.st !== 'lulus' || cur.lulusTahun === (target.lt || dariTahunAjaran));
    if (sudahSesuai) return;

    daftarUpdate.push({
      nis,
      nama: cur.nama,
      jk: cur.jk || 'L',
      kelas: target.kt,
      status: target.st,
      lulusTahun: target.st === 'lulus' ? target.lt || dariTahunAjaran : ''
    });
  });

  const totalSiswa = daftarUpdate.length;
  for (let i = 0; i < totalSiswa; i += PROMOSI_BATCH_SIZE) {
    const chunk = daftarUpdate.slice(i, i + PROMOSI_BATCH_SIZE);
    setProgress(`Memproses siswa ${Math.min(i + chunk.length, totalSiswa)} dari ${totalSiswa}...`);
    const batch = writeBatch(db);
    chunk.forEach((item) => {
      batch.update(doc(db, 'siswa', item.nis), {
        nama: item.nama,
        kelas: item.kelas,
        jk: item.jk,
        status: item.status,
        lulusTahun: item.lulusTahun,
        updatedAt: serverTimestamp()
      });
    });
    await batch.commit();
  }

  // 3. Perbarui tahunAjaran pada master kelas yang sudah ada
  setProgress('Memperbarui tahun ajaran pada daftar kelas...');
  const semuaKelasMaster = kelasExistingDocs.filter((k) => k.tahunAjaran !== keTahunAjaran);
  for (let i = 0; i < semuaKelasMaster.length; i += PROMOSI_BATCH_SIZE) {
    const chunk = semuaKelasMaster.slice(i, i + PROMOSI_BATCH_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((k) => {
      batch.update(doc(db, 'kelas', k.id), {
        tahunAjaran: keTahunAjaran,
        updatedAt: serverTimestamp()
      });
    });
    await batch.commit();
  }

  // 4. Perbarui pengaturan/periodeAktif (pertahankan tahunAwal yang sudah ada)
  setProgress('Menyimpan periode aktif baru...');
  const periodeRef = doc(db, 'pengaturan', 'periodeAktif');
  const existingPeriodeSnap = await bacaDoc(periodeRef, { koleksi: 'pengaturan' });
  const tahunAwal = existingPeriodeSnap.exists()
    ? existingPeriodeSnap.data()?.tahunAwal || getPeriodeAktif().tahunAwal || dariTahunAjaran
    : getPeriodeAktif().tahunAwal || dariTahunAjaran;

  await setDoc(periodeRef, {
    tahunAjaran: keTahunAjaran,
    semester: 'Ganjil',
    tahunAwal,
    updatedAt: serverTimestamp()
  });

  // 5. Tandai riwayat selesai
  await updateDoc(doc(db, 'riwayatPeriode', riwayatId), {
    statusProses: 'selesai',
    updatedAt: serverTimestamp()
  });

  hapusCache('kelas');
  hapusCache('siswa_all');
  hapusCachePrefix('siswa_kelas:');
  hapusCache('riwayatPeriode');
  setPeriodeAktifLokal({
    tahunAjaran: keTahunAjaran,
    semester: 'Ganjil',
    tahunAwal,
    sudahDiatur: true
  });
  resetStatusCadanganPromosi();
  resetCacheNilaiUntukPeriodeBaru();
  tandaiRekapPerluRefresh('semua');
  pratinjauPromosiAktif = null;
  pilihanPromosiPerKelas.clear();
  targetTahunAjaranInput = hitungTahunAjaranBerikutnya(keTahunAjaran);

  await muatDataSiswa({ paksa: true, muatSemuaAdmin: true });
  await muatRiwayatPeriode(true);
}

async function simpanArsipKelasSebelumPromosi(dariTahunAjaran) {
  const { db } = getFirebaseServices();
  const [existingArsipSnap, allSiswaSnap, allKelasSnap] = await Promise.all([
    bacaDocs(query(collection(db, 'arsipKelas'), where('tahunAjaran', '==', dariTahunAjaran)), {
      koleksi: 'arsipKelas'
    }),
    bacaDocs(collection(db, 'siswa'), { koleksi: 'siswa' }),
    bacaDocs(collection(db, 'kelas'), { koleksi: 'kelas' })
  ]);

  const kelasSudahDiarsip = new Set();
  existingArsipSnap.forEach((d) => {
    const k = String(d.data()?.kelas || '').trim();
    if (k) kelasSudahDiarsip.add(k);
  });

  const grupSiswa = new Map();
  allKelasSnap.forEach((d) => {
    const namaKelas = String(d.data()?.nama || d.id || '').trim();
    if (namaKelas && !grupSiswa.has(namaKelas)) {
      grupSiswa.set(namaKelas, []);
    }
  });

  allSiswaSnap.forEach((d) => {
    const data = d.data() || {};
    if (data.status === 'lulus') return;
    const kelas = String(data.kelas || '').trim();
    if (!kelas) return;
    if (!grupSiswa.has(kelas)) grupSiswa.set(kelas, []);
    grupSiswa.get(kelas).push({
      nis: d.id,
      nama: String(data.nama || d.id).trim().slice(0, 100) || d.id
    });
  });

  const daftarArsipBaru = [];
  grupSiswa.forEach((siswaList, kelas) => {
    if (kelasSudahDiarsip.has(kelas)) return;
    const sorted = siswaList
      .slice()
      .sort((a, b) => String(a.nama).localeCompare(String(b.nama), 'id'))
      .slice(0, 100);
    daftarArsipBaru.push({
      id: buatIdAman(`${dariTahunAjaran}_${kelas}`),
      kelas,
      siswa: sorted
    });
  });

  for (let i = 0; i < daftarArsipBaru.length; i += PROMOSI_BATCH_SIZE) {
    const chunk = daftarArsipBaru.slice(i, i + PROMOSI_BATCH_SIZE);
    const batch = writeBatch(db);
    chunk.forEach((item) => {
      batch.set(doc(db, 'arsipKelas', item.id), {
        tahunAjaran: dariTahunAjaran,
        kelas: item.kelas,
        siswa: item.siswa,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });
    await batch.commit();
  }
}

async function jalankanTahunAjaranBaru() {
  if (!isAdmin() || sedangProsesPeriode || !pratinjauPromosiAktif) return;
  if (!apakahCadanganPromosiSudahDiunduh()) {
    tampilkanError('Unduh cadangan data Excel terlebih dahulu sebelum menjalankan Tahun Ajaran Baru.');
    return;
  }

  const { dariTahunAjaran, keTahunAjaran, rencanaPindah, kelasBaru, totalBerubah } =
    pratinjauPromosiAktif;
  const periodeSaatIni = getPeriodeAktif();

  const jumlahLulus = Object.values(rencanaPindah).filter((r) => r.st === 'lulus').length;
  const jumlahNaik = totalBerubah - jumlahLulus;

  const yakin = await konfirmasiAksi({
    title: 'Konfirmasi Tahun Ajaran Baru & Naik Kelas',
    message: `Periode aktif akan pindah ke TA ${keTahunAjaran} Semester Ganjil. Sebanyak ${jumlahNaik} siswa naik/pindah kelas dan ${jumlahLulus} siswa ditandai lulus. Lanjutkan?`,
    confirmLabel: 'Ya, Jalankan Sekarang'
  });
  if (!yakin) return;

  sedangProsesPeriode = true;
  const btn = document.getElementById('btn-jalankan-promosi');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Memproses...';
  }

  try {
    const { db } = getFirebaseServices();
    const progressEl = document.getElementById('promosi-progress-text');
    if (progressEl) {
      progressEl.hidden = false;
      progressEl.textContent = `Menyimpan arsip daftar siswa per kelas TA ${dariTahunAjaran}...`;
    }

    // Simpan arsip daftar siswa per kelas periode lama sebelum siswa dipindahkan
    await simpanArsipKelasSebelumPromosi(dariTahunAjaran);

    const riwayatId = buatIdAman(`riwayat_${Date.now()}_naik_kelas`);
    const ringkasan = `TA ${dariTahunAjaran} -> TA ${keTahunAjaran} (Ganjil): ${jumlahNaik} siswa pindah kelas, ${jumlahLulus} siswa lulus.`;

    // Simpan rencana & snapshot perpindahan sebelum mengubah dokumen siswa agar aman dilanjutkan jika terputus
    await setDoc(doc(db, 'riwayatPeriode', riwayatId), {
      jenis: 'naik_kelas',
      dariTahunAjaran,
      dariSemester: periodeSaatIni.semester,
      keTahunAjaran,
      keSemester: 'Ganjil',
      statusProses: 'berjalan',
      ringkasan: ringkasan.slice(0, 500),
      rencanaPindah,
      kelasBaru,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });

    await eksekusiRencanaPromosi({
      riwayatId,
      dariTahunAjaran,
      keTahunAjaran,
      rencanaPindah,
      kelasBaru
    });

    tampilkanSuksesBesar(
      `Tahun Ajaran Baru ${keTahunAjaran} Semester Ganjil berhasil dijalankan ✓`
    );
    renderHalamanPeriode();
  } catch (error) {
    await muatRiwayatPeriode(true);
    try {
      handleFirestoreError(error, OperationType.WRITE, 'siswa/riwayatPeriode');
    } catch (wrapped) {
      tampilkanError(
        `${pesanRamahError(wrapped)} Jika proses terhenti di tengah jalan, tekan tombol "Lanjutkan Proses yang Tertunda" di halaman ini.`
      );
    }
    renderHalamanPeriode();
  } finally {
    sedangProsesPeriode = false;
  }
}

async function lanjutkanPromosiTertunda(riwayatDoc) {
  if (!isAdmin() || sedangProsesPeriode || !riwayatDoc) return;

  const yakin = await konfirmasiAksi({
    title: 'Lanjutkan Proses Kenaikan Kelas?',
    message: `Melanjutkan proses yang sempat terhenti untuk ${riwayatDoc.dariTahunAjaran} -> ${riwayatDoc.keTahunAjaran}. Siswa yang sudah berpindah tidak akan dipindahkan dua kali.`,
    confirmLabel: 'Lanjutkan Proses'
  });
  if (!yakin) return;

  sedangProsesPeriode = true;
  const btn = document.getElementById('btn-resume-promosi');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Melanjutkan...';
  }

  try {
    await eksekusiRencanaPromosi({
      riwayatId: riwayatDoc.id,
      dariTahunAjaran: riwayatDoc.dariTahunAjaran,
      keTahunAjaran: riwayatDoc.keTahunAjaran,
      rencanaPindah: riwayatDoc.rencanaPindah || {},
      kelasBaru: Array.isArray(riwayatDoc.kelasBaru) ? riwayatDoc.kelasBaru : []
    });
    tampilkanSuksesBesar(
      `Proses kenaikan kelas ke TA ${riwayatDoc.keTahunAjaran} berhasil diselesaikan ✓`
    );
    renderHalamanPeriode();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, 'riwayatPeriode');
    } catch (wrapped) {
      tampilkanError(pesanRamahError(wrapped));
    }
  } finally {
    sedangProsesPeriode = false;
  }
}

export function renderHalamanPeriode() {
  const container = document.getElementById('periode-container');
  if (!container) return;

  if (!isAdmin()) {
    container.innerHTML = '';
    return;
  }

  const periode = getPeriodeAktif();
  const grupList = kelompokkanSiswaAktifPerKelas();
  pastikanStatePromosiLengkap(grupList);

  const prosesTertunda = riwayatCache.find((r) => r.statusProses === 'berjalan');
  const siapCadangan = apakahCadanganPromosiSudahDiunduh();

  const bannerTertundaHtml = prosesTertunda
    ? `
      <div class="alert-banner alert-banner--warning" style="margin-bottom:16px;">
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div>
            <strong>Ada Proses Kenaikan Kelas yang Belum Selesai:</strong>
            ${escapeHtml(prosesTertunda.ringkasan || `${prosesTertunda.dariTahunAjaran} -> ${prosesTertunda.keTahunAjaran}`)}
          </div>
          <div>
            <button type="button" id="btn-resume-promosi" class="btn btn-primary btn-sm">
              Lanjutkan Proses yang Tertunda
            </button>
          </div>
        </div>
      </div>
    `
    : '';

  const aturAwalHtml = !periode.sudahDiatur
    ? `
      <div class="panel panel-spaced">
        <h2 class="section-subtitle">Pengaturan Periode Aktif Awal</h2>
        <p class="section-hint">
          Simpan tahun ajaran dan semester aktif sekolah ke server. Nilai lama yang belum memiliki tahun ajaran akan otomatis dianggap milik Tahun Awal ini.
        </p>
        <div class="filter-grid filter-grid--3">
          <div class="form-group">
            <label for="input-periode-awal-ta" class="form-label">Tahun Ajaran Awal</label>
            <input
              type="text"
              id="input-periode-awal-ta"
              class="form-input num"
              placeholder="2026-2027"
              maxlength="9"
              value="${escapeHtml(periode.tahunAjaran)}"
            />
          </div>
          <div class="form-group">
            <label for="input-periode-awal-smt" class="form-label">Semester Aktif</label>
            <select id="input-periode-awal-smt" class="form-input">
              <option value="Ganjil" ${periode.semester === 'Ganjil' ? 'selected' : ''}>Ganjil</option>
              <option value="Genap" ${periode.semester === 'Genap' ? 'selected' : ''}>Genap</option>
            </select>
          </div>
          <div class="form-group form-group--end">
            <button type="button" id="btn-simpan-periode-awal" class="btn btn-primary">
              Simpan Periode Aktif Awal
            </button>
          </div>
        </div>
      </div>
    `
    : '';

  const lanjutSemesterHtml = `
    <div class="panel panel-spaced">
      <div class="backup-panel-inner">
        <div>
          <h2 class="section-subtitle">Lanjut Semester (Ganjil &rarr; Genap)</h2>
          <p class="section-hint">
            ${
              periode.semester === 'Ganjil'
                ? `Pindahkan TA ${escapeHtml(periode.tahunAjaran)} dari Semester Ganjil ke Semester Genap. Siswa, kelas, mapel, dan guru terbawa otomatis tanpa input ulang. Nilai Ganjil tetap tersimpan aman dan nilai Genap mulai kosong.`
                : `Saat ini periode aktif sudah berada di Semester Genap (${escapeHtml(
                    periode.tahunAjaran
                  )}). Untuk melanjutkan ke tahun ajaran berikutnya, gunakan menu Tahun Ajaran Baru &amp; Naik Kelas di bawah.`
            }
          </p>
        </div>
        <button
          type="button"
          id="btn-lanjut-semester-genap"
          class="btn btn-primary"
          ${periode.semester !== 'Ganjil' || sedangProsesPeriode ? 'disabled' : ''}
        >
          Lanjut ke Semester Genap
        </button>
      </div>
    </div>
  `;

  const grupHtml =
    grupList.length === 0
      ? `
        <div class="empty-state" style="margin-top:12px;">
          <h3 class="empty-title">Belum Ada Siswa Aktif</h3>
          <p class="empty-desc">
            Belum ada siswa aktif untuk dinaikkan kelasnya. Anda tetap dapat memperbarui Tahun Ajaran aktif setelah mengunduh cadangan Excel.
          </p>
        </div>
      `
      : `<div class="promosi-group-list">
          ${grupList
            .map(({ kelas, siswaList }) => {
              const st = pilihanPromosiPerKelas.get(kelas);
              const total = siswaList.length;
              const checkedCount = st.checkedNis.size;
              const semuaTerpilih = total > 0 && checkedCount === total;
              const isCustom = st.targetValue === '__CUSTOM__';

              const siswaItemsHtml = siswaList
                .map((s) => {
                  const checked = st.checkedNis.has(s.nis);
                  return `
                    <label class="promosi-student-item">
                      <input
                        type="checkbox"
                        data-promosi-kelas-item="${escapeHtml(kelas)}"
                        data-promosi-nis="${escapeHtml(s.nis)}"
                        ${checked ? 'checked' : ''}
                      />
                      <span class="promosi-student-info">
                        <strong>${escapeHtml(s.nama)}</strong>
                        <span class="num">NIS ${escapeHtml(s.nis)} · ${escapeHtml(s.jk || 'L')}</span>
                      </span>
                    </label>
                  `;
                })
                .join('');

              return `
                <article class="promosi-group-card" data-promosi-kelas="${escapeHtml(kelas)}">
                  <div class="promosi-group-head">
                    <div class="promosi-group-title-wrap">
                      <label class="promosi-select-all">
                        <input
                          type="checkbox"
                          data-promosi-select-all="${escapeHtml(kelas)}"
                          ${semuaTerpilih ? 'checked' : ''}
                        />
                        <span>Pilih semua Kelas ${escapeHtml(kelas)}</span>
                      </label>
                      <span class="badge-chip num" data-promosi-count>${checkedCount} dari ${total} dipilih</span>
                    </div>
                    <div class="promosi-target-wrap">
                      <label class="form-label" for="promosi-target-${escapeHtml(kelas)}">Tujuan yang dicentang:</label>
                      <select
                        id="promosi-target-${escapeHtml(kelas)}"
                        class="form-input promosi-target-select"
                        data-promosi-target="${escapeHtml(kelas)}"
                      >
                        ${renderOpsiSelectTujuan(kelas, st.targetValue)}
                      </select>
                      <input
                        type="text"
                        class="form-input promosi-custom-kelas"
                        data-promosi-custom-input="${escapeHtml(kelas)}"
                        placeholder="Misal: 8C"
                        maxlength="20"
                        value="${escapeHtml(st.customTarget || '')}"
                        ${isCustom ? '' : 'hidden'}
                      />
                    </div>
                  </div>
                  <div class="promosi-student-grid">
                    ${siswaItemsHtml}
                  </div>
                </article>
              `;
            })
            .join('')}
        </div>`;

  const riwayatHtml =
    riwayatCache.length === 0
      ? '<p class="section-hint">Belum ada riwayat perubahan periode atau kenaikan kelas.</p>'
      : `
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Jenis</th>
                <th>Perubahan Periode</th>
                <th>Ringkasan</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              ${riwayatCache
                .map(
                  (r) => `
                <tr>
                  <td class="num">${escapeHtml(formatWaktuRiwayat(r.createdAt))}</td>
                  <td>${escapeHtml(labelJenisRiwayat(r.jenis))}</td>
                  <td class="num">
                    TA ${escapeHtml(r.dariTahunAjaran)} (${escapeHtml(r.dariSemester)}) &rarr;
                    TA ${escapeHtml(r.keTahunAjaran)} (${escapeHtml(r.keSemester)})
                  </td>
                  <td>${escapeHtml(r.ringkasan || '-')}</td>
                  <td>
                    <span class="status-badge ${
                      r.statusProses === 'selesai' ? 'status-badge--ok' : 'status-badge--warn'
                    }">
                      ${r.statusProses === 'selesai' ? 'Selesai' : 'Tertunda'}
                    </span>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="card-list">
          ${riwayatCache
            .map(
              (r) => `
            <article class="student-card">
              <div class="student-card-top">
                <div>
                  <h3 class="student-name">${escapeHtml(labelJenisRiwayat(r.jenis))}</h3>
                  <p class="student-meta num">
                    ${escapeHtml(formatWaktuRiwayat(r.createdAt))} ·
                    TA ${escapeHtml(r.dariTahunAjaran)} (${escapeHtml(r.dariSemester)}) &rarr;
                    TA ${escapeHtml(r.keTahunAjaran)} (${escapeHtml(r.keSemester)})
                  </p>
                </div>
                <span class="status-badge ${
                  r.statusProses === 'selesai' ? 'status-badge--ok' : 'status-badge--warn'
                }">
                  ${r.statusProses === 'selesai' ? 'Selesai' : 'Tertunda'}
                </span>
              </div>
              <p class="student-meta" style="margin:4px 0 0;">${escapeHtml(r.ringkasan || '-')}</p>
            </article>
          `
            )
            .join('')}
        </div>
      `;

  container.innerHTML = `
    ${bannerTertundaHtml}

    <div class="panel">
      <h2 class="section-subtitle">Status Periode Aktif Saat Ini</h2>
      <div class="periode-summary-grid">
        <div class="periode-summary-item">
          <span class="periode-summary-label">Tahun Ajaran Aktif</span>
          <span class="periode-summary-val num">${escapeHtml(periode.tahunAjaran)}</span>
        </div>
        <div class="periode-summary-item">
          <span class="periode-summary-label">Semester Aktif</span>
          <span class="periode-summary-val">${escapeHtml(periode.semester)}</span>
        </div>
        <div class="periode-summary-item">
          <span class="periode-summary-label">Tahun Awal Data Lama</span>
          <span class="periode-summary-val num">${escapeHtml(periode.tahunAwal)}</span>
        </div>
      </div>
      ${
        !periode.sudahDiatur
          ? '<p class="section-hint" style="margin-top:10px; color:#92400e;">Periode aktif belum disimpan ke server. Simpan pengaturan awal di bawah ini atau jalankan aksi periode.</p>'
          : ''
      }
    </div>

    ${aturAwalHtml}
    ${lanjutSemesterHtml}

    <div class="panel panel-spaced">
      <h2 class="section-subtitle">Tahun Ajaran Baru &amp; Naik Kelas</h2>
      <p class="section-hint">
        Centang siswa yang naik kelas atau lulus. Siswa yang tidak dicentang akan tetap berada di kelasnya saat ini (tidak naik kelas).
        ${
          periode.semester === 'Ganjil'
            ? ' <strong>Catatan:</strong> Saat ini masih Semester Ganjil; biasanya kenaikan kelas dilakukan setelah Semester Genap selesai.'
            : ''
        }
      </p>

      <div id="promosi-backup-gate" class="promosi-backup-gate ${siapCadangan ? 'is-ready' : ''}">
        <div>
          <strong style="display:block; margin-bottom:2px;">Langkah Wajib Sebelum Naik Kelas</strong>
          <span id="promosi-backup-status-text" class="section-hint"></span>
        </div>
        <button type="button" id="btn-promosi-unduh-backup" class="btn btn-secondary">
          1. Unduh Cadangan Excel Terlebih Dahulu
        </button>
      </div>

      <div class="filter-grid">
        <div class="form-group">
          <label for="input-tahun-ajaran-baru" class="form-label">Tahun Ajaran Baru (Format: 2027-2028)</label>
          <input
            type="text"
            id="input-tahun-ajaran-baru"
            class="form-input num"
            placeholder="2027-2028"
            maxlength="9"
            value="${escapeHtml(targetTahunAjaranInput)}"
          />
        </div>
        <div class="form-group form-group--end">
          <button type="button" id="btn-pratinjau-promosi" class="btn btn-primary" ${
            !siapCadangan || sedangProsesPeriode ? 'disabled' : ''
          }>
            2. Pratinjau &amp; Konfirmasi
          </button>
        </div>
      </div>

      ${grupHtml}

      <div id="promosi-preview-box" class="promosi-preview-box" hidden></div>
    </div>

    <div class="panel panel-spaced">
      <h2 class="section-subtitle">Riwayat Periode &amp; Kenaikan Kelas</h2>
      ${riwayatHtml}
    </div>
  `;

  perbaruiStatusGerbangCadangan();
  grupList.forEach(({ kelas }) => perbaruiIndikatorGrup(kelas));
  renderPratinjauPromosi();

  container.querySelector('#btn-resume-promosi')?.addEventListener('click', () => {
    if (prosesTertunda) lanjutkanPromosiTertunda(prosesTertunda);
  });

  container.querySelector('#btn-simpan-periode-awal')?.addEventListener('click', () => {
    const ta = container.querySelector('#input-periode-awal-ta')?.value || '';
    const smt = container.querySelector('#input-periode-awal-smt')?.value || 'Ganjil';
    simpanPengaturanPeriodeAwal(ta, smt);
  });

  container
    .querySelector('#btn-lanjut-semester-genap')
    ?.addEventListener('click', lanjutKeSemesterGenap);

  container.querySelector('#btn-promosi-unduh-backup')?.addEventListener('click', async () => {
    const btn = container.querySelector('#btn-promosi-unduh-backup');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Menyiapkan Cadangan Excel...';
    }
    try {
      await cadangkanSemuaDataExcel();
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '1. Unduh Cadangan Excel Terlebih Dahulu';
      }
      perbaruiStatusGerbangCadangan();
      renderPratinjauPromosi();
    }
  });

  container.querySelector('#input-tahun-ajaran-baru')?.addEventListener('input', (e) => {
    targetTahunAjaranInput = e.target.value;
    pratinjauPromosiAktif = null;
    renderPratinjauPromosi();
  });

  container.querySelectorAll('input[data-promosi-select-all]').forEach((selectAllCb) => {
    selectAllCb.addEventListener('change', () => {
      const kelas = selectAllCb.dataset.promosiSelectAll;
      const st = pilihanPromosiPerKelas.get(kelas);
      if (!st) return;
      const items = container.querySelectorAll(
        `input[data-promosi-kelas-item="${CSS.escape(kelas)}"]`
      );
      st.checkedNis.clear();
      items.forEach((cb) => {
        cb.checked = selectAllCb.checked;
        if (selectAllCb.checked) st.checkedNis.add(cb.dataset.promosiNis);
      });
      perbaruiIndikatorGrup(kelas);
      pratinjauPromosiAktif = null;
      renderPratinjauPromosi();
    });
  });

  container.querySelectorAll('input[data-promosi-nis]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const kelas = cb.dataset.promosiKelasItem;
      const nis = cb.dataset.promosiNis;
      const st = pilihanPromosiPerKelas.get(kelas);
      if (!st) return;
      if (cb.checked) st.checkedNis.add(nis);
      else st.checkedNis.delete(nis);
      perbaruiIndikatorGrup(kelas);
      pratinjauPromosiAktif = null;
      renderPratinjauPromosi();
    });
  });

  container.querySelectorAll('select[data-promosi-target]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const kelas = sel.dataset.promosiTarget;
      const st = pilihanPromosiPerKelas.get(kelas);
      if (!st) return;
      st.targetValue = sel.value;
      perbaruiIndikatorGrup(kelas);
      pratinjauPromosiAktif = null;
      renderPratinjauPromosi();
    });
  });

  container.querySelectorAll('input[data-promosi-custom-input]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const kelas = inp.dataset.promosiCustomInput;
      const st = pilihanPromosiPerKelas.get(kelas);
      if (!st) return;
      st.customTarget = inp.value;
      pratinjauPromosiAktif = null;
      renderPratinjauPromosi();
    });
  });

  container.querySelector('#btn-pratinjau-promosi')?.addEventListener('click', () => {
    if (!apakahCadanganPromosiSudahDiunduh()) {
      tampilkanError('Unduh cadangan data Excel terlebih dahulu sebelum membuat pratinjau.');
      return;
    }

    const cekTa = validasiFormatTahunAjaran(targetTahunAjaranInput);
    if (!cekTa.ok) {
      tampilkanError(cekTa.error);
      return;
    }
    if (cekTa.value === periode.tahunAjaran) {
      tampilkanError(
        `Tahun Ajaran Baru harus berbeda dari periode aktif saat ini (${periode.tahunAjaran}).`
      );
      return;
    }

    const hasil = buatRencanaPromosi(grupList, periode.tahunAjaran, cekTa.value);
    if (!hasil.ok) {
      tampilkanError(hasil.error);
      return;
    }

    pratinjauPromosiAktif = hasil;
    renderPratinjauPromosi();
    document.getElementById('promosi-preview-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
}

export async function muatHalamanPeriode() {
  if (!isAdmin()) return;
  await Promise.all([
    muatPeriodeAktif(),
    pastikanSemuaSiswaAdmin(),
    muatRiwayatPeriode(false)
  ]);
  renderHalamanPeriode();
}

export function initHalamanPeriode() {
  // Event listener dipasang saat renderHalamanPeriode sesuai status periode dan grup kelas terbaru
}

export function resetStateAplikasi() {
  riwayatCache = [];
  riwayatSudahDimuat = false;
  sedangProsesPeriode = false;
  pilihanPromosiPerKelas.clear();
  targetTahunAjaranInput = '';
  pratinjauPromosiAktif = null;
  const container = document.getElementById('periode-container');
  if (container) container.innerHTML = '';
}
