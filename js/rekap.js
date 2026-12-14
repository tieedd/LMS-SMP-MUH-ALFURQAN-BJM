import {
  collection,
  doc,
  setDoc,
  query,
  where,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  getFirebaseServices,
  OperationType,
  handleFirestoreError,
  pesanRamahError
} from './firebase.js';
import { APP_NAME } from './config.js';
import {
  escapeHtml,
  bulanIni,
  tanggalHariIni,
  formatTanggalIndonesia,
  formatBulanIndonesia,
  getDaftarSiswaAktif,
  getDaftarKelasMaster,
  getDaftarMapelMaster,
  getDaftarAkunMaster,
  isAkunSudahDimuat,
  getProfilPengguna,
  getPeranPengguna,
  getKelasYangDiizinkan,
  getMapelYangDiizinkan,
  getMapelInputDiizinkan,
  getKelasPerwalian,
  getPeriodeAktif,
  perbaruiTampilanPeriodeHeader,
  punyaKelasPerwalian,
  adalahWaliSaja,
  isAdmin,
  tampilkanSukses,
  tampilkanError,
  konfirmasiAksi,
  bukaModal,
  tutupModal,
  ambilDanResetRefreshRekap,
  pastikanSiswaKelas,
  pastikanSemuaSiswaAdmin
} from './ui.js';
import {
  exportRekapAbsenExcel,
  exportRekapNilaiPerKelasExcel
} from './excel.js';
import { bacaDoc, bacaDocs, hitungDokumen, jalankanDenganAksi } from './ukurBaca.js';
import { ambilCache, simpanCache, hapusCachePrefix } from './cacheData.js';

const KKM_STORAGE_KEY = 'al_furqan_rekap_kkm';

const cacheRekapAbsenPerFilter = new Map();
let cacheRekapAbsen = [];
let cacheAbsensiFallback = [];
let menggunakanFallbackAbsensi = false;
let jumlahDokumenRekapDibaca = 0;

const cacheRekapNilaiPerFilter = new Map();
let cacheNilai = [];
let tabRekapAktif = 'absen';
let kkmSudahDimuatDariServer = false;

function isIndexRequiredError(error) {
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || '').toLowerCase();
  return code === 'failed-precondition' || msg.includes('requires an index');
}

function getNilaiKkmSaatIni() {
  const input = document.getElementById('rekap-nilai-kkm');
  const raw = Number(input?.value ?? 75);
  if (Number.isNaN(raw)) return 75;
  return Math.max(0, Math.min(100, Math.round(raw * 10) / 10));
}

function predikatNilai(angka) {
  if (angka === null || angka === undefined || angka === '') return 'Belum ada nilai';
  const n = Number(angka);
  if (Number.isNaN(n)) return 'Belum ada nilai';
  if (n >= 90) return 'Sangat Baik';
  if (n >= 80) return 'Baik';
  if (n >= 70) return 'Cukup';
  return 'Perlu Bimbingan';
}

// ==========================================================================
// Pengaturan KKM (Default Sekolah di Firestore pengaturan/kkm + Ubah Langsung)
// ==========================================================================

async function muatKkmAwal(paksa = false) {
  const input = document.getElementById('rekap-nilai-kkm');
  const btnSimpan = document.getElementById('btn-simpan-kkm');
  if (btnSimpan) {
    btnSimpan.hidden = !isAdmin();
  }

  if (!paksa && kkmSudahDimuatDariServer) return;

  if (!paksa) {
    const cachedKkm = ambilCache('kkm');
    if (typeof cachedKkm === 'number' && !Number.isNaN(cachedKkm) && cachedKkm >= 0 && cachedKkm <= 100) {
      kkmSudahDimuatDariServer = true;
      if (input) input.value = String(cachedKkm);
      return;
    }
  }

  kkmSudahDimuatDariServer = true;

  let kkmTerpilih = 75;
  try {
    const { db } = getFirebaseServices();
    const snap = await bacaDoc(doc(db, 'pengaturan', 'kkm'), {
      aksi: tabRekapAktif === 'nilai' ? 'rekap-nilai' : 'rekap-absen',
      koleksi: 'pengaturan'
    });
    if (snap.exists()) {
      const val = Number(snap.data().kkm);
      if (!Number.isNaN(val) && val >= 0 && val <= 100) {
        kkmTerpilih = val;
      }
    } else {
      const savedLocal = window.localStorage.getItem(KKM_STORAGE_KEY);
      if (savedLocal !== null) {
        const valLocal = Number(savedLocal);
        if (!Number.isNaN(valLocal) && valLocal >= 0 && valLocal <= 100) {
          kkmTerpilih = valLocal;
        }
      }
    }
    simpanCache('kkm', kkmTerpilih);
  } catch {
    const savedLocal = window.localStorage.getItem(KKM_STORAGE_KEY);
    if (savedLocal !== null) {
      const valLocal = Number(savedLocal);
      if (!Number.isNaN(valLocal) && valLocal >= 0 && valLocal <= 100) {
        kkmTerpilih = valLocal;
      }
    }
  }

  if (input) {
    input.value = String(kkmTerpilih);
  }
}

async function simpanKkmSekolah() {
  if (!isAdmin()) return;
  const input = document.getElementById('rekap-nilai-kkm');
  const raw = Number(input?.value);

  if (Number.isNaN(raw) || raw < 0 || raw > 100) {
    tampilkanError('Nilai KKM harus berupa angka antara 0 sampai 100.');
    return;
  }

  const kkm = Math.round(raw * 10) / 10;
  const btn = document.getElementById('btn-simpan-kkm');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
  }

  try {
    const { db } = getFirebaseServices();
    await setDoc(doc(db, 'pengaturan', 'kkm'), {
      kkm,
      updatedAt: serverTimestamp()
    });
    kkmSudahDimuatDariServer = true;
    simpanCache('kkm', kkm);
    window.localStorage.setItem(KKM_STORAGE_KEY, String(kkm));
    tampilkanSukses(`KKM sekolah (${kkm}) berhasil disimpan.`);
    renderRekapNilai();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, 'pengaturan/kkm');
    } catch (wrapped) {
      tampilkanError(pesanRamahError(wrapped));
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Simpan KKM Sekolah';
    }
  }
}

// ==========================================================================
// Rekap Absen (Hemat Pembacaan Firestore lewat koleksi rekapAbsen)
// ==========================================================================

function isiOpsiTahunAbsen() {
  const select = document.getElementById('rekap-absen-tahun');
  if (!select) return;
  const tahunIni = new Date().getFullYear();
  const prev = select.value;

  select.innerHTML = '';
  [tahunIni - 1, tahunIni, tahunIni + 1].forEach((th) => {
    const opt = document.createElement('option');
    opt.value = String(th);
    opt.textContent = `Tahun ${th}`;
    select.appendChild(opt);
  });

  select.value = prev && Array.from(select.options).some((o) => o.value === prev)
    ? prev
    : String(tahunIni);
}

function getPeriodeAbsenTerpilih() {
  const mode = document.getElementById('rekap-absen-periode')?.value || 'bulan';
  const bulan = document.getElementById('rekap-absen-bulan')?.value || bulanIni();
  const tahun = document.getElementById('rekap-absen-tahun')?.value || String(new Date().getFullYear());

  if (mode === 'ganjil') {
    return {
      mode,
      months: ['07', '08', '09', '10', '11', '12'].map((m) => `${tahun}-${m}`),
      label: `Semester Ganjil ${tahun} (Juli–Desember)`
    };
  }
  if (mode === 'genap') {
    return {
      mode,
      months: ['01', '02', '03', '04', '05', '06'].map((m) => `${tahun}-${m}`),
      label: `Semester Genap ${tahun} (Januari–Juni)`
    };
  }
  return {
    mode: 'bulan',
    months: [bulan],
    label: formatBulanIndonesia(bulan)
  };
}

function sinkronVisibilitasFilterAbsen() {
  const mode = document.getElementById('rekap-absen-periode')?.value || 'bulan';
  const wrapBulan = document.getElementById('wrap-rekap-absen-bulan');
  const wrapTahun = document.getElementById('wrap-rekap-absen-tahun');
  if (wrapBulan) wrapBulan.hidden = mode !== 'bulan';
  if (wrapTahun) wrapTahun.hidden = mode === 'bulan';
}

async function muatDataRekapAbsen(paksaMuatUlang = false) {
  const kelasDiizinkanAwal = getKelasYangDiizinkan();
  const kelasDipilihAwal = document.getElementById('rekap-absen-kelas')?.value || '';
  const jumlahKelasTarget = kelasDipilihAwal
    ? 1
    : Array.isArray(kelasDiizinkanAwal)
    ? new Set(kelasDiizinkanAwal.filter(Boolean)).size
    : 0;
  const subAksi = jumlahKelasTarget === 1 ? 'kelas' : 'semua';

  return await jalankanDenganAksi(
    'rekap-absen',
    async () => {
      if (ambilDanResetRefreshRekap('absen')) {
        cacheRekapAbsenPerFilter.clear();
        hapusCachePrefix('rekap_absen:');
      }

    const { db } = getFirebaseServices();
    const role = getPeranPengguna();
    const kelasDiizinkan = getKelasYangDiizinkan();
    const kelasDipilih = document.getElementById('rekap-absen-kelas')?.value || '';
    const { months } = getPeriodeAbsenTerpilih();

    if (
      (Array.isArray(kelasDiizinkan) && kelasDiizinkan.length === 0) ||
      (!isAdmin() &&
        kelasDipilih &&
        Array.isArray(kelasDiizinkan) &&
        !kelasDiizinkan.includes(kelasDipilih))
    ) {
      cacheRekapAbsen = [];
      cacheAbsensiFallback = [];
      menggunakanFallbackAbsensi = false;
      jumlahDokumenRekapDibaca = 0;
      renderRekapAbsen();
      return;
    }

    const targetKelas = kelasDipilih
      ? [kelasDipilih]
      : Array.isArray(kelasDiizinkan)
      ? Array.from(new Set(kelasDiizinkan.filter(Boolean)))
      : null;

    if (!targetKelas && role !== 'admin') {
      cacheRekapAbsen = [];
      cacheAbsensiFallback = [];
      menggunakanFallbackAbsensi = false;
      jumlahDokumenRekapDibaca = 0;
      renderRekapAbsen();
      return;
    }

    // Muat siswa hanya untuk kelas yang dipilih (atau kelas guru yang sudah di-cache saat login)
    if (kelasDipilih) {
      await pastikanSiswaKelas(kelasDipilih, { paksa: paksaMuatUlang, aksi: 'rekap-absen' });
    } else if (targetKelas && targetKelas.length > 0) {
      await Promise.all(
        targetKelas.map((k) => pastikanSiswaKelas(k, { paksa: paksaMuatUlang, aksi: 'rekap-absen' }))
      );
    }

    const filterKey = `${targetKelas ? targetKelas.join(',') : 'ALL'}|${months.join(',')}`;
    if (!paksaMuatUlang && cacheRekapAbsenPerFilter.has(filterKey)) {
      const tersimpan = cacheRekapAbsenPerFilter.get(filterKey);
      cacheRekapAbsen = tersimpan.rekapDocs;
      cacheAbsensiFallback = tersimpan.fallbackDocs;
      menggunakanFallbackAbsensi = tersimpan.menggunakanFallback;
      jumlahDokumenRekapDibaca = tersimpan.jumlahDibaca;
      renderRekapAbsen();
      return;
    }
    if (!paksaMuatUlang) {
      const cachedSession = ambilCache(`rekap_absen:${filterKey}`);
      if (cachedSession) {
        cacheRekapAbsenPerFilter.set(filterKey, cachedSession);
        cacheRekapAbsen = cachedSession.rekapDocs || [];
        cacheAbsensiFallback = cachedSession.fallbackDocs || [];
        menggunakanFallbackAbsensi = Boolean(cachedSession.menggunakanFallback);
        jumlahDokumenRekapDibaca = Number(cachedSession.jumlahDibaca || 0);
        renderRekapAbsen();
        return;
      }
    }

    cacheRekapAbsen = [];
    cacheAbsensiFallback = [];
    menggunakanFallbackAbsensi = false;
    jumlahDokumenRekapDibaca = 0;

    try {
      const monthsSet = new Set(months);

      // 1. Baca dari koleksi ringkasan rekapAbsen (diperketat bulan jika 1 bulan)
      const rekapMap = new Map();
      if (targetKelas) {
        const snaps = await Promise.all(
          targetKelas.map((k) => {
            const q =
              months.length === 1
                ? query(
                    collection(db, 'rekapAbsen'),
                    where('kelas', '==', k),
                    where('bulan', '==', months[0])
                  )
                : query(collection(db, 'rekapAbsen'), where('kelas', '==', k));
            return bacaDocs(q, { aksi: 'rekap-absen', koleksi: 'rekapAbsen' });
          })
        );
        snaps.forEach((snap) => {
          snap.forEach((d) => {
            const data = d.data();
            if (monthsSet.has(data.bulan)) {
              rekapMap.set(d.id, { id: d.id, ...data });
            }
          });
        });
      } else if (role === 'admin') {
        const qRekap =
          months.length === 1
            ? query(collection(db, 'rekapAbsen'), where('bulan', '==', months[0]))
            : query(collection(db, 'rekapAbsen'), where('bulan', 'in', months));
        const rekapSnap = await bacaDocs(qRekap, { aksi: 'rekap-absen', koleksi: 'rekapAbsen' });
        rekapSnap.forEach((d) => {
          const data = d.data();
          if (monthsSet.has(data.bulan)) {
            rekapMap.set(d.id, { id: d.id, ...data });
          }
        });
      }
      cacheRekapAbsen = Array.from(rekapMap.values());
      jumlahDokumenRekapDibaca = cacheRekapAbsen.length;

      // 2. Fallback ringan berbatas tanggal: hanya dijalankan bila ringkasan rekapAbsen kosong
      if (cacheRekapAbsen.length === 0) {
        const awalBulan = `${months[0]}-01`;
        const akhirBulan = `${months[months.length - 1]}-31`;
        const absMap = new Map();

        try {
          if (targetKelas) {
            const absSnaps = await Promise.all(
              targetKelas.map((k) =>
                bacaDocs(
                  query(
                    collection(db, 'absensi'),
                    where('kelas', '==', k),
                    where('tanggal', '>=', awalBulan),
                    where('tanggal', '<=', akhirBulan)
                  ),
                  { aksi: 'rekap-absen', koleksi: 'absensi' }
                )
              )
            );
            absSnaps.forEach((snap) => {
              snap.forEach((d) => {
                const data = d.data();
                const ym = String(data.tanggal || '').slice(0, 7);
                if (monthsSet.has(ym)) {
                  absMap.set(d.id, { id: d.id, ...data });
                }
              });
            });
          } else if (role === 'admin') {
            const qAbs = query(
              collection(db, 'absensi'),
              where('tanggal', '>=', awalBulan),
              where('tanggal', '<=', akhirBulan)
            );
            const absSnap = await bacaDocs(qAbs, { aksi: 'rekap-absen', koleksi: 'absensi' });
            absSnap.forEach((d) => {
              const data = d.data();
              const ym = String(data.tanggal || '').slice(0, 7);
              if (monthsSet.has(ym)) {
                absMap.set(d.id, { id: d.id, ...data });
              }
            });
          }
        } catch (idxErr) {
          if (isIndexRequiredError(idxErr)) {
            tampilkanError(
              'Indeks Firestore untuk absensi (kelas + tanggal) belum dibuat. Hubungi Admin untuk membuatnya lewat tautan di Console atau panduan README.'
            );
          } else {
            throw idxErr;
          }
        }

        cacheAbsensiFallback = Array.from(absMap.values());
        if (cacheAbsensiFallback.length > 0) {
          menggunakanFallbackAbsensi = true;
        }
      }

      const payload = {
        rekapDocs: cacheRekapAbsen,
        fallbackDocs: cacheAbsensiFallback,
        menggunakanFallback: menggunakanFallbackAbsensi,
        jumlahDibaca: jumlahDokumenRekapDibaca
      };
      cacheRekapAbsenPerFilter.set(filterKey, payload);
      simpanCache(`rekap_absen:${filterKey}`, payload);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.LIST, 'rekapAbsen');
      } catch (wrapped) {
        tampilkanError(pesanRamahError(wrapped));
      }
    }

    renderRekapAbsen();
    },
    { subAksi }
  );
}

function hitungRekapAbsen() {
  const kelas = document.getElementById('rekap-absen-kelas')?.value || '';
  const { months } = getPeriodeAbsenTerpilih();
  const monthsSet = new Set(months);

  const semuaSiswa = getDaftarSiswaAktif();
  const siswaTerfilter = kelas ? semuaSiswa.filter((s) => s.kelas === kelas) : semuaSiswa;

  // Gabungkan siswa aktif yang sudah dimuat dengan entri siswa di rekapAbsen agar mode Admin "Semua Kelas" tetap lengkap tanpa membaca koleksi siswa
  const siswaGabungMap = new Map();
  siswaTerfilter.forEach((s) => {
    if (s.nis && s.kelas) {
      siswaGabungMap.set(`${s.kelas}\u0000${s.nis}`, {
        nis: s.nis,
        nama: s.nama,
        kelas: s.kelas
      });
    }
  });

  // Indeks dokumen rekapAbsen per kelas
  const rekapPerKelas = new Map();
  cacheRekapAbsen.forEach((docItem) => {
    if (!monthsSet.has(docItem.bulan)) return;
    if (kelas && docItem.kelas !== kelas) return;
    if (!rekapPerKelas.has(docItem.kelas)) {
      rekapPerKelas.set(docItem.kelas, []);
    }
    const ringkasan = docItem.ringkasan || {};
    rekapPerKelas.get(docItem.kelas).push(ringkasan);

    if (!kelas || siswaTerfilter.length === 0) {
      Object.entries(ringkasan).forEach(([nis, entry]) => {
        const key = `${docItem.kelas}\u0000${nis}`;
        if (!siswaGabungMap.has(key)) {
          siswaGabungMap.set(key, {
            nis,
            nama: entry?.nama || nis,
            kelas: docItem.kelas
          });
        }
      });
    }
  });

  if ((!kelas || siswaTerfilter.length === 0) && cacheAbsensiFallback.length > 0) {
    cacheAbsensiFallback.forEach((a) => {
      if (kelas && a.kelas !== kelas) return;
      const ym = String(a.tanggal || '').slice(0, 7);
      if (!monthsSet.has(ym)) return;
      Object.keys(a.records || {}).forEach((nis) => {
        const key = `${a.kelas}\u0000${nis}`;
        if (!siswaGabungMap.has(key)) {
          siswaGabungMap.set(key, {
            nis,
            nama: nis,
            kelas: a.kelas
          });
        }
      });
    });
  }

  const siswaList = Array.from(siswaGabungMap.values()).sort((a, b) => {
    const cmpK = String(a.kelas).localeCompare(String(b.kelas), 'id', { numeric: true });
    if (cmpK !== 0) return cmpK;
    return String(a.nama).localeCompare(String(b.nama), 'id');
  });

  const rows = siswaList.map((s) => {
    let H = 0;
    let S = 0;
    let I = 0;
    let A = 0;

    const ringkasanList = rekapPerKelas.get(s.kelas) || [];
    if (ringkasanList.length > 0) {
      ringkasanList.forEach((ringkasan) => {
        const entry = ringkasan[s.nis];
        if (entry) {
          H += Number(entry.H || 0);
          S += Number(entry.S || 0);
          I += Number(entry.I || 0);
          A += Number(entry.A || 0);
        }
      });
    } else if (cacheAbsensiFallback.length > 0) {
      cacheAbsensiFallback.forEach((a) => {
        if (a.kelas !== s.kelas) return;
        const ym = String(a.tanggal || '').slice(0, 7);
        if (!monthsSet.has(ym)) return;
        const st = a.records?.[s.nis];
        if (st === 'H') H += 1;
        else if (st === 'S') S += 1;
        else if (st === 'I') I += 1;
        else if (st === 'A') A += 1;
      });
    }

    const total = H + S + I + A;
    const persen = total > 0 ? Math.round((H / total) * 100) : null;
    const kurangDari80 = total > 0 && persen < 80;

    return {
      nis: s.nis,
      nama: s.nama,
      kelas: s.kelas,
      H,
      S,
      I,
      A,
      total,
      persen: persen ?? 0,
      kurangDari80
    };
  });

  const siswaAdaAbsen = rows.filter((r) => r.total > 0);
  const rataPersen =
    siswaAdaAbsen.length > 0
      ? Math.round(siswaAdaAbsen.reduce((acc, r) => acc + r.persen, 0) / siswaAdaAbsen.length)
      : null;
  const siswaKurang80 = rows.filter((r) => r.kurangDari80);

  return {
    rows,
    stats: {
      totalSiswa: rows.length,
      siswaTercatat: siswaAdaAbsen.length,
      rataPersen,
      jumlahKurang80: siswaKurang80.length,
      daftarKurang80: siswaKurang80
    }
  };
}

function renderRekapAbsen() {
  const container = document.getElementById('rekap-absen-container');
  const statsEl = document.getElementById('rekap-absen-stats');
  const warnBanner = document.getElementById('rekap-absen-warn-banner');
  const sourceNoteEl = document.getElementById('rekap-absen-source-note');
  const printHeaderEl = document.getElementById('rekap-absen-print-header');
  if (!container) return;

  const kelas = document.getElementById('rekap-absen-kelas')?.value || '';
  const { label: periodeLabel } = getPeriodeAbsenTerpilih();
  const { rows, stats } = hitungRekapAbsen();

  if (sourceNoteEl) {
    if (menggunakanFallbackAbsensi) {
      sourceNoteEl.textContent =
        'Data dihitung dari catatan absen harian karena ringkasan bulanan belum tersimpan untuk periode ini.';
    } else if (jumlahDokumenRekapDibaca > 0) {
      sourceNoteEl.textContent = `Menampilkan ringkasan absen bulanan (${jumlahDokumenRekapDibaca} berkas ringkasan).`;
    } else {
      sourceNoteEl.textContent =
        'Ringkasan bulanan belum tersedia untuk pilihan kelas dan periode ini.';
    }
  }

  if (statsEl) {
    statsEl.innerHTML =
      rows.length === 0
        ? ''
        : `
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Jumlah Siswa</span>
        <span class="rekap-stat-value num">${stats.totalSiswa}</span>
        <span class="rekap-stat-sub">${stats.siswaTercatat} siswa punya catatan absen</span>
      </div>
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Rata-rata Kehadiran</span>
        <span class="rekap-stat-value num">${
          stats.rataPersen !== null ? `${stats.rataPersen}%` : '-'
        }</span>
        <span class="rekap-stat-sub">${escapeHtml(periodeLabel)}</span>
      </div>
      <div class="rekap-stat-card ${stats.jumlahKurang80 > 0 ? 'rekap-stat-card--warn' : ''}">
        <span class="rekap-stat-label">Kehadiran &lt; 80%</span>
        <span class="rekap-stat-value num">${stats.jumlahKurang80} siswa</span>
        <span class="rekap-stat-sub">${
          stats.jumlahKurang80 > 0 ? 'Perlu perhatian wali kelas' : 'Semua baik'
        }</span>
      </div>
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Kelas Ditampilkan</span>
        <span class="rekap-stat-value">${kelas ? `Kelas ${escapeHtml(kelas)}` : 'Semua'}</span>
        <span class="rekap-stat-sub">Target kehadiran minimal 80%</span>
      </div>
    `;
  }

  if (warnBanner) {
    if (stats.jumlahKurang80 > 0) {
      const contohNama = stats.daftarKurang80
        .slice(0, 5)
        .map((r) => `${r.nama} (${r.persen}%)`)
        .join(', ');
      const sisa =
        stats.jumlahKurang80 > 5 ? ` dan ${stats.jumlahKurang80 - 5} siswa lainnya` : '';
      warnBanner.innerHTML = `<p><strong>Perhatian:</strong> Ada ${stats.jumlahKurang80} siswa dengan kehadiran di bawah 80%: ${escapeHtml(
        contohNama + sisa
      )}.</p>`;
      warnBanner.hidden = false;
    } else {
      warnBanner.hidden = true;
      warnBanner.innerHTML = '';
    }
  }

  if (printHeaderEl) {
    printHeaderEl.innerHTML = `
      <p class="print-school">${escapeHtml(APP_NAME)}</p>
      <p class="print-title">LAPORAN REKAP KEHADIRAN SISWA</p>
      <p class="print-meta">
        Kelas: ${kelas ? `Kelas ${escapeHtml(kelas)}` : 'Semua Kelas'} &nbsp;|&nbsp;
        Periode: ${escapeHtml(periodeLabel)} &nbsp;|&nbsp;
        Tanggal Cetak: ${escapeHtml(formatTanggalIndonesia(tanggalHariIni()))}
      </p>
      <p class="print-meta">
        Rata-rata Kehadiran: ${
          stats.rataPersen !== null ? `${stats.rataPersen}%` : '-'
        } &nbsp;|&nbsp; Kehadiran di bawah 80%: ${stats.jumlahKurang80} siswa
      </p>
    `;
  }

  if (rows.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2 class="empty-title">Belum Ada Data Rekap Absen</h2>
        <p class="empty-desc">
          Belum ada data siswa atau catatan absen pada kelas dan periode yang dipilih.
        </p>
      </div>
    `;
    return;
  }

  const cardsHtml = rows
    .map((r) => {
      const badge =
        r.total === 0
          ? '<span class="status-badge status-badge--muted">Belum ada absen</span>'
          : r.kurangDari80
          ? '<span class="status-badge status-badge--warn">Di bawah 80%</span>'
          : '<span class="status-badge status-badge--ok">Baik</span>';

      return `
      <article class="student-card ${r.kurangDari80 ? 'student-card--warn' : ''}">
        <div class="student-card-top">
          <div>
            <h3 class="student-name">${escapeHtml(r.nama)}</h3>
            <p class="student-meta num">NIS ${escapeHtml(r.nis)} · Kelas ${escapeHtml(r.kelas)}</p>
          </div>
          ${badge}
        </div>
        <div class="rekap-metrics-grid">
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">Hadir (H)</span>
            <span class="rekap-metric-value">${r.H}</span>
          </div>
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">Sakit (S)</span>
            <span class="rekap-metric-value">${r.S}</span>
          </div>
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">Izin (I)</span>
            <span class="rekap-metric-value">${r.I}</span>
          </div>
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">Alpa (A)</span>
            <span class="rekap-metric-value">${r.A}</span>
          </div>
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">Total Hari</span>
            <span class="rekap-metric-value">${r.total}</span>
          </div>
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">Kehadiran</span>
            <span class="rekap-metric-value">${r.total > 0 ? `${r.persen}%` : '-'}</span>
          </div>
        </div>
      </article>
    `;
    })
    .join('');

  const tableRowsHtml = rows
    .map((r, idx) => {
      const badge =
        r.total === 0
          ? '<span class="status-badge status-badge--muted">Belum ada data</span>'
          : r.kurangDari80
          ? '<span class="status-badge status-badge--warn">Di bawah 80%</span>'
          : '<span class="status-badge status-badge--ok">Baik</span>';

      return `
      <tr class="${r.kurangDari80 ? 'row-warn' : ''}">
        <td class="td-center">${idx + 1}</td>
        <td class="num">${escapeHtml(r.nis)}</td>
        <td><strong>${escapeHtml(r.nama)}</strong></td>
        <td>Kelas ${escapeHtml(r.kelas)}</td>
        <td class="td-num">${r.H}</td>
        <td class="td-num">${r.S}</td>
        <td class="td-num">${r.I}</td>
        <td class="td-num">${r.A}</td>
        <td class="td-num">${r.total}</td>
        <td class="td-num"><strong>${r.total > 0 ? `${r.persen}%` : '-'}</strong></td>
        <td>${badge}</td>
      </tr>
    `;
    })
    .join('');

  container.innerHTML = `
    <div class="card-list">${cardsHtml}</div>
    <div class="desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th class="td-center">No</th>
            <th>NIS</th>
            <th>Nama Siswa</th>
            <th>Kelas</th>
            <th class="td-num">H</th>
            <th class="td-num">S</th>
            <th class="td-num">I</th>
            <th class="td-num">A</th>
            <th class="td-num">Total</th>
            <th class="td-num">Kehadiran</th>
            <th>Keterangan</th>
          </tr>
        </thead>
        <tbody>${tableRowsHtml}</tbody>
      </table>
    </div>
    <div class="print-only-header print-sign-row" style="border-bottom:none; margin-top:24px;">
      <div class="print-sign-box">
        <p>Mengetahui,<br />Wali Kelas / Guru</p>
        <div class="print-sign-space"></div>
        <p>( ________________________ )</p>
      </div>
    </div>
  `;
}

// ==========================================================================
// Rekap Nilai (Peringkat, Rata-rata, Tertinggi, Terendah, KKM)
// ==========================================================================

function sinkronDropdownMapelRekap() {
  const select = document.getElementById('rekap-nilai-mapel');
  if (!select) return;

  const prev = select.value;
  const kelasDipilih = document.getElementById('rekap-nilai-kelas')?.value || '';
  const waliKelas = getKelasPerwalian();
  const mapelInput = getMapelInputDiizinkan();
  const bolehSemuaMapel =
    isAdmin() ||
    adalahWaliSaja() ||
    (punyaKelasPerwalian() && (!kelasDipilih || kelasDipilih === waliKelas));

  const mapelSet = new Set();
  if (bolehSemuaMapel) {
    const { tahunAjaran, semester, tahunAwal } = getPeriodeAktif();
    cacheNilai.forEach((n) => {
      const effTahun = n.tahunAjaran || tahunAwal;
      if (effTahun === tahunAjaran && n.semester === semester && n.mapel) {
        mapelSet.add(n.mapel);
      }
    });
    getDaftarMapelMaster().forEach((m) => {
      if (m.nama) mapelSet.add(m.nama);
    });
    if (Array.isArray(mapelInput)) {
      mapelInput.forEach((m) => mapelSet.add(m));
    }
  } else {
    const daftarGuru = Array.isArray(mapelInput) ? mapelInput : [];
    daftarGuru.forEach((m) => mapelSet.add(m));
  }

  const mapelList = Array.from(mapelSet)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'id'));

  select.innerHTML = '<option value="">Semua Mata Pelajaran</option>';
  mapelList.forEach((m) => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    select.appendChild(opt);
  });

  if (prev && mapelList.includes(prev)) {
    select.value = prev;
  } else {
    select.value = '';
  }
}

function rataRata(arr) {
  const nums = arr
    .filter((v) => v !== null && v !== undefined && v !== '')
    .map((v) => Number(v))
    .filter((n) => !Number.isNaN(n));
  if (!nums.length) return null;
  const sum = nums.reduce((acc, n) => acc + n, 0);
  return Math.round((sum / nums.length) * 10) / 10;
}

function ambilPetaWaliKelas() {
  const peta = new Map();
  if (isAdmin()) {
    if (isAkunSudahDimuat()) {
      getDaftarAkunMaster().forEach((u) => {
        if (u.aktif === false) return;
        if (u.role !== 'wali_kelas' && u.role !== 'guru') return;
        const wk = String(u.waliKelas || '').trim();
        const nama = String(u.nama || '').trim();
        if (wk && nama && !peta.has(wk)) {
          peta.set(wk, nama);
        }
      });
    }
    getDaftarKelasMaster().forEach((k) => {
      const namaKelas = String(k?.nama || k?.id || '').trim();
      const waliNama = String(k?.waliKelas || '').trim();
      if (namaKelas && waliNama && !peta.has(namaKelas)) {
        peta.set(namaKelas, waliNama);
      }
    });
  } else {
    const profil = getProfilPengguna();
    const wk = getKelasPerwalian(profil);
    const nama = String(profil?.nama || '').trim();
    if (
      profil &&
      profil.aktif !== false &&
      (profil.role === 'wali_kelas' || profil.role === 'guru') &&
      wk &&
      nama
    ) {
      peta.set(wk, nama);
    }
    getDaftarKelasMaster().forEach((k) => {
      const namaKelas = String(k?.nama || k?.id || '').trim();
      const waliNama = String(k?.waliKelas || '').trim();
      if (namaKelas && waliNama && !peta.has(namaKelas)) {
        peta.set(namaKelas, waliNama);
      }
    });
  }
  return peta;
}

async function muatDataRekapNilai(paksaMuatUlang = false) {
  const kelasDipilihAwal = document.getElementById('rekap-nilai-kelas')?.value || '';
  const mapelDipilihAwal = document.getElementById('rekap-nilai-mapel')?.value || '';
  const kelasDiizinkanAwal = getKelasYangDiizinkan();
  const singleKelas =
    Boolean(kelasDipilihAwal) ||
    (Array.isArray(kelasDiizinkanAwal) &&
      new Set(kelasDiizinkanAwal.filter(Boolean)).size === 1);
  const subAksi = !singleKelas
    ? 'semua'
    : mapelDipilihAwal
    ? 'mapel'
    : 'kelas';

  return await jalankanDenganAksi(
    'rekap-nilai',
    async () => {
      const perluRefresh = ambilDanResetRefreshRekap('nilai');
      if (perluRefresh) {
        cacheRekapNilaiPerFilter.clear();
        hapusCachePrefix('rekap_nilai:');
      }

      const { db } = getFirebaseServices();
      const role = getPeranPengguna();
      const kelasDiizinkan = getKelasYangDiizinkan();
      const mapelDiizinkan = getMapelYangDiizinkan();
      const kelasDipilih = document.getElementById('rekap-nilai-kelas')?.value || '';
      const mapelDipilih = document.getElementById('rekap-nilai-mapel')?.value || '';
      const { tahunAjaran, semester, tahunAwal } = getPeriodeAktif();

      if (
        (Array.isArray(kelasDiizinkan) && kelasDiizinkan.length === 0) ||
        (!isAdmin() &&
          kelasDipilih &&
          Array.isArray(kelasDiizinkan) &&
          !kelasDiizinkan.includes(kelasDipilih))
      ) {
        cacheNilai = [];
        sinkronDropdownMapelRekap();
        renderRekapNilai();
        return;
      }

      // Admin WAJIB memilih kelas terlebih dahulu; jangan pernah membaca seluruh koleksi 'nilai'
      if (role === 'admin' && !kelasDipilih) {
        cacheNilai = [];
        sinkronDropdownMapelRekap();
        renderRekapNilai();
        return;
      }

      const scopeKelas =
        role === 'admin'
          ? kelasDipilih
          : kelasDipilih || '__SEMUA_DIIZINKAN__';
      const filterKey = `${tahunAjaran}|${semester}|${scopeKelas}|${mapelDipilih}`;
      const allMapelsKey = `${tahunAjaran}|${semester}|${scopeKelas}|`;

      const ambilDariCacheRekap = (key) => {
        if (cacheRekapNilaiPerFilter.has(key)) {
          return cacheRekapNilaiPerFilter.get(key);
        }
        const sess = ambilCache(`rekap_nilai:${key}`);
        if (Array.isArray(sess)) {
          cacheRekapNilaiPerFilter.set(key, sess);
          return sess;
        }
        return null;
      };

      const pastikanSiswaUntukFilter = async () => {
        if (kelasDipilih) {
          await pastikanSiswaKelas(kelasDipilih, { aksi: 'rekap-nilai' });
        } else if (Array.isArray(kelasDiizinkan) && kelasDiizinkan.length > 0) {
          await Promise.all(
            Array.from(new Set(kelasDiizinkan.filter(Boolean))).map((k) =>
              pastikanSiswaKelas(k, { aksi: 'rekap-nilai' })
            )
          );
        }
      };

      if (!paksaMuatUlang) {
        const cached = ambilDariCacheRekap(filterKey);
        if (cached) {
          cacheNilai = cached;
          await pastikanSiswaUntukFilter();
          sinkronDropdownMapelRekap();
          renderRekapNilai();
          return;
        }
        if (mapelDipilih) {
          const cachedAllMapel = ambilDariCacheRekap(allMapelsKey);
          if (cachedAllMapel) {
            cacheNilai = cachedAllMapel;
            await pastikanSiswaUntukFilter();
            sinkronDropdownMapelRekap();
            renderRekapNilai();
            return;
          }
        }
      }

    try {
      cacheNilai = [];
      const sertakanTahunAjaran = Boolean(tahunAjaran && tahunAjaran !== tahunAwal);

      if (role === 'admin') {
        await pastikanSiswaKelas(kelasDipilih, { paksa: paksaMuatUlang, aksi: 'rekap-nilai' });
        const constraints = [
          where('kelas', '==', kelasDipilih),
          where('semester', '==', semester)
        ];
        if (sertakanTahunAjaran) {
          constraints.push(where('tahunAjaran', '==', tahunAjaran));
        }
        if (mapelDipilih) {
          constraints.push(where('mapel', '==', mapelDipilih));
        }
        const snap = await bacaDocs(query(collection(db, 'nilai'), ...constraints), {
          aksi: 'rekap-nilai',
          koleksi: 'nilai'
        });
        snap.forEach((d) => cacheNilai.push({ id: d.id, ...d.data() }));
      } else if (adalahWaliSaja() && kelasDiizinkan.length > 0) {
        const kelasTarget = kelasDipilih || kelasDiizinkan[0];
        await pastikanSiswaKelas(kelasTarget, { paksa: paksaMuatUlang, aksi: 'rekap-nilai' });
        const constraints = [
          where('kelas', '==', kelasTarget),
          where('semester', '==', semester)
        ];
        if (sertakanTahunAjaran) {
          constraints.push(where('tahunAjaran', '==', tahunAjaran));
        }
        if (mapelDipilih) {
          constraints.push(where('mapel', '==', mapelDipilih));
        }
        const snap = await bacaDocs(query(collection(db, 'nilai'), ...constraints), {
          aksi: 'rekap-nilai',
          koleksi: 'nilai'
        });
        snap.forEach((d) => cacheNilai.push({ id: d.id, ...d.data() }));
      } else if (role === 'guru') {
        const profil = getProfilPengguna();
        const waliKelas = getKelasPerwalian(profil);
        const mapelRules = Array.isArray(profil?.mapelDiampu)
          ? profil.mapelDiampu
          : Array.isArray(mapelDiizinkan)
          ? mapelDiizinkan
          : [];
        const kelasUnik = kelasDipilih
          ? [kelasDipilih]
          : Array.from(new Set((kelasDiizinkan || []).filter(Boolean)));
        const mapelUnik = Array.from(new Set(mapelRules.filter(Boolean)));

        if (kelasUnik.length > 0) {
          await Promise.all(
            kelasUnik.map((k) => pastikanSiswaKelas(k, { paksa: paksaMuatUlang, aksi: 'rekap-nilai' }))
          );

          const daftarQuery = [];
          kelasUnik.forEach((kelas) => {
            if (waliKelas && kelas === waliKelas) {
              const constraints = [
                where('kelas', '==', kelas),
                where('semester', '==', semester)
              ];
              if (sertakanTahunAjaran) {
                constraints.push(where('tahunAjaran', '==', tahunAjaran));
              }
              if (mapelDipilih) {
                constraints.push(where('mapel', '==', mapelDipilih));
              }
              daftarQuery.push(
                bacaDocs(query(collection(db, 'nilai'), ...constraints), {
                  aksi: 'rekap-nilai',
                  koleksi: 'nilai'
                })
              );
            } else {
              const mapelTarget =
                mapelDipilih && mapelUnik.includes(mapelDipilih) ? [mapelDipilih] : mapelUnik;
              mapelTarget.forEach((mapel) => {
                const constraints = [
                  where('kelas', '==', kelas),
                  where('mapel', '==', mapel),
                  where('semester', '==', semester)
                ];
                if (sertakanTahunAjaran) {
                  constraints.push(where('tahunAjaran', '==', tahunAjaran));
                }
                daftarQuery.push(
                  bacaDocs(query(collection(db, 'nilai'), ...constraints), {
                    aksi: 'rekap-nilai',
                    koleksi: 'nilai'
                  })
                );
              });
            }
          });

          if (daftarQuery.length > 0) {
            const snaps = await Promise.all(daftarQuery);
            const nilaiMap = new Map();
            snaps.forEach((snap) => {
              snap.forEach((d) => nilaiMap.set(d.id, { id: d.id, ...d.data() }));
            });
            cacheNilai = Array.from(nilaiMap.values());
          }
        }
      }

      cacheRekapNilaiPerFilter.set(filterKey, cacheNilai);
      simpanCache(`rekap_nilai:${filterKey}`, cacheNilai);
      sinkronDropdownMapelRekap();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.LIST, 'nilai');
      } catch (wrapped) {
        tampilkanError(pesanRamahError(wrapped));
      }
    }

    renderRekapNilai();
    },
    { subAksi }
  );
}

function hitungRekapNilai() {
  const kelas = document.getElementById('rekap-nilai-kelas')?.value || '';
  const mapel = document.getElementById('rekap-nilai-mapel')?.value || '';
  const { tahunAjaran, semester, tahunAwal } = getPeriodeAktif();
  const urut = document.getElementById('rekap-nilai-urut')?.value || 'rank';
  const kkm = getNilaiKkmSaatIni();

  const semuaSiswa = getDaftarSiswaAktif();
  const siswaList = kelas ? semuaSiswa.filter((s) => s.kelas === kelas) : semuaSiswa;

  const rawRows = siswaList.map((s) => {
    const records = cacheNilai.filter((n) => {
      const cocokSiswa = n.nis === s.nis;
      const cocokMapel = !mapel || n.mapel === mapel;
      const effTahun = n.tahunAjaran || tahunAwal;
      const cocokPeriode = effTahun === tahunAjaran && n.semester === semester;
      return cocokSiswa && cocokMapel && cocokPeriode;
    });

    if (records.length === 1 && mapel && semester) {
      const rec = records[0];
      const akhirVal =
        rec.akhir !== null && rec.akhir !== undefined && rec.akhir !== '' ? Number(rec.akhir) : null;
      return {
        nis: s.nis,
        nama: s.nama,
        kelas: s.kelas,
        mapel: rec.mapel,
        semester: rec.semester,
        tugas: rec.tugas ?? null,
        asas: rec.asas ?? null,
        akhir: akhirVal,
        predikat: predikatNilai(akhirVal),
        diBawahKkm: akhirVal !== null && akhirVal < kkm,
        peringkat: null
      };
    }

    const tugas = rataRata(records.map((r) => r.tugas));
    const asas = rataRata(records.map((r) => r.asas));
    const akhir = rataRata(records.map((r) => r.akhir));

    return {
      nis: s.nis,
      nama: s.nama,
      kelas: s.kelas,
      mapel: mapel || 'Semua Mapel',
      semester: semester || 'Semua',
      tugas,
      asas,
      akhir,
      predikat: predikatNilai(akhir),
      diBawahKkm: akhir !== null && akhir < kkm,
      peringkat: null
    };
  });

  // Hitung peringkat (competition ranking: 1, 2, 2, 4) untuk siswa yang sudah punya nilai akhir
  const dinilai = rawRows
    .filter((r) => r.akhir !== null && !Number.isNaN(r.akhir))
    .sort((a, b) => b.akhir - a.akhir || a.nama.localeCompare(b.nama, 'id'));

  let prevNilai = null;
  let prevRank = 0;
  dinilai.forEach((item, idx) => {
    if (prevNilai !== null && item.akhir === prevNilai) {
      item.peringkat = prevRank;
    } else {
      item.peringkat = idx + 1;
      prevRank = item.peringkat;
      prevNilai = item.akhir;
    }
  });

  // Hitung statistik kelas
  let rataRataKelas = null;
  let tertinggi = null;
  let terendah = null;
  let namaTertinggi = '-';
  let namaTerendah = '-';

  if (dinilai.length > 0) {
    const sum = dinilai.reduce((acc, r) => acc + r.akhir, 0);
    rataRataKelas = Math.round((sum / dinilai.length) * 10) / 10;
    tertinggi = dinilai[0].akhir;
    terendah = dinilai[dinilai.length - 1].akhir;
    namaTertinggi = dinilai
      .filter((r) => r.akhir === tertinggi)
      .slice(0, 2)
      .map((r) => r.nama)
      .join(', ');
    namaTerendah = dinilai
      .filter((r) => r.akhir === terendah)
      .slice(0, 2)
      .map((r) => r.nama)
      .join(', ');
  }

  const diBawahKkmList = rawRows.filter((r) => r.diBawahKkm);

  // Urutkan sesuai pilihan guru
  const rows = [...rawRows];
  if (urut === 'rank') {
    rows.sort((a, b) => {
      if (a.peringkat !== null && b.peringkat !== null) {
        if (a.peringkat !== b.peringkat) return a.peringkat - b.peringkat;
        return a.nama.localeCompare(b.nama, 'id');
      }
      if (a.peringkat !== null) return -1;
      if (b.peringkat !== null) return 1;
      return a.nama.localeCompare(b.nama, 'id');
    });
  } else {
    rows.sort((a, b) => {
      const cmpK = String(a.kelas).localeCompare(String(b.kelas), 'id');
      if (cmpK !== 0) return cmpK;
      return a.nama.localeCompare(b.nama, 'id');
    });
  }

  return {
    rows,
    kkm,
    stats: {
      totalSiswa: rows.length,
      jumlahDinilai: dinilai.length,
      rataRata: rataRataKelas,
      tertinggi,
      terendah,
      namaTertinggi,
      namaTerendah,
      jumlahDiBawahKkm: diBawahKkmList.length,
      daftarDiBawahKkm: diBawahKkmList
    }
  };
}

function renderRekapNilai() {
  const container = document.getElementById('rekap-nilai-container');
  const statsEl = document.getElementById('rekap-nilai-stats');
  const kkmBanner = document.getElementById('rekap-nilai-kkm-banner');
  const printHeaderEl = document.getElementById('rekap-nilai-print-header');
  if (!container) return;

  const kelas = document.getElementById('rekap-nilai-kelas')?.value || '';
  const mapel = document.getElementById('rekap-nilai-mapel')?.value || '';
  const { tahunAjaran, semester } = getPeriodeAktif();

  if (isAdmin() && !kelas) {
    if (statsEl) statsEl.innerHTML = '';
    if (kkmBanner) {
      kkmBanner.hidden = true;
      kkmBanner.innerHTML = '';
    }
    if (printHeaderEl) printHeaderEl.innerHTML = '';
    container.innerHTML = `
      <div class="empty-state">
        <h2 class="empty-title">Pilih Kelas untuk Menampilkan Rekap Nilai</h2>
        <p class="empty-desc">
          Silakan pilih kelas pada kotak di atas untuk memuat dan menampilkan rekap nilai siswa.
          Untuk mengunduh semua kelas sekaligus ke Excel, gunakan tombol <strong>Unduh Rekap Nilai Semua Kelas</strong>.
        </p>
      </div>
    `;
    return;
  }

  const { rows, kkm, stats } = hitungRekapNilai();

  if (statsEl) {
    statsEl.innerHTML =
      rows.length === 0
        ? ''
        : `
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Rata-rata Kelas</span>
        <span class="rekap-stat-value num">${stats.rataRata !== null ? stats.rataRata : '-'}</span>
        <span class="rekap-stat-sub">Dari ${stats.jumlahDinilai} siswa dinilai</span>
      </div>
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Nilai Tertinggi</span>
        <span class="rekap-stat-value num">${stats.tertinggi !== null ? stats.tertinggi : '-'}</span>
        <span class="rekap-stat-sub">${escapeHtml(stats.namaTertinggi)}</span>
      </div>
      <div class="rekap-stat-card">
        <span class="rekap-stat-label">Nilai Terendah</span>
        <span class="rekap-stat-value num">${stats.terendah !== null ? stats.terendah : '-'}</span>
        <span class="rekap-stat-sub">${escapeHtml(stats.namaTerendah)}</span>
      </div>
      <div class="rekap-stat-card ${stats.jumlahDiBawahKkm > 0 ? 'rekap-stat-card--danger' : ''}">
        <span class="rekap-stat-label">Di Bawah KKM (${kkm})</span>
        <span class="rekap-stat-value num">${stats.jumlahDiBawahKkm} siswa</span>
        <span class="rekap-stat-sub">${
          stats.jumlahDiBawahKkm > 0 ? 'Perlu remedial / bimbingan' : 'Semua nilai tuntas'
        }</span>
      </div>
    `;
  }

  if (kkmBanner) {
    if (stats.jumlahDiBawahKkm > 0) {
      const contoh = stats.daftarDiBawahKkm
        .slice(0, 6)
        .map((r) => `${r.nama} (${r.akhir})`)
        .join(', ');
      const sisa =
        stats.jumlahDiBawahKkm > 6 ? ` dan ${stats.jumlahDiBawahKkm - 6} siswa lainnya` : '';
      kkmBanner.innerHTML = `<p><strong>Siswa di bawah KKM (${kkm}):</strong> ${escapeHtml(
        contoh + sisa
      )}.</p>`;
      kkmBanner.hidden = false;
    } else {
      kkmBanner.hidden = true;
      kkmBanner.innerHTML = '';
    }
  }

  if (printHeaderEl) {
    printHeaderEl.innerHTML = `
      <p class="print-school">${escapeHtml(APP_NAME)}</p>
      <p class="print-title">LAPORAN REKAP NILAI SISWA</p>
      <p class="print-meta">
        Kelas: ${kelas ? `Kelas ${escapeHtml(kelas)}` : 'Semua Kelas'} &nbsp;|&nbsp;
        Mapel: ${escapeHtml(mapel || 'Semua Mata Pelajaran')} &nbsp;|&nbsp;
        Periode: TA ${escapeHtml(tahunAjaran)} · Semester ${escapeHtml(semester)} &nbsp;|&nbsp;
        KKM: ${kkm} &nbsp;|&nbsp;
        Tanggal Cetak: ${escapeHtml(formatTanggalIndonesia(tanggalHariIni()))}
      </p>
      <p class="print-meta">
        Rata-rata: ${stats.rataRata !== null ? stats.rataRata : '-'} &nbsp;|&nbsp;
        Tertinggi: ${stats.tertinggi !== null ? stats.tertinggi : '-'} &nbsp;|&nbsp;
        Terendah: ${stats.terendah !== null ? stats.terendah : '-'} &nbsp;|&nbsp;
        Di Bawah KKM: ${stats.jumlahDiBawahKkm} siswa
      </p>
    `;
  }

  if (rows.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2 class="empty-title">Belum Ada Data Rekap Nilai</h2>
        <p class="empty-desc">
          Belum ada data siswa atau nilai pada kelas yang dipilih.
        </p>
      </div>
    `;
    return;
  }

  const tampilAngka = (val) => (val === null || val === undefined ? '-' : String(val));

  const cardsHtml = rows
    .map((r) => {
      const kkmBadge =
        r.akhir === null
          ? '<span class="status-badge status-badge--muted">Belum dinilai</span>'
          : r.diBawahKkm
          ? `<span class="status-badge status-badge--danger">Di Bawah KKM (&lt; ${kkm})</span>`
          : '<span class="status-badge status-badge--ok">Tuntas</span>';
      const rankChip =
        r.peringkat !== null ? `<span class="rank-badge">#${r.peringkat}</span>` : '';

      return `
      <article class="student-card ${r.diBawahKkm ? 'student-card--error' : ''}">
        <div class="student-card-top">
          <div>
            <h3 class="student-name">${rankChip} ${escapeHtml(r.nama)}</h3>
            <p class="student-meta num">
              NIS ${escapeHtml(r.nis)} · Kelas ${escapeHtml(r.kelas)} · ${escapeHtml(r.predikat)}
            </p>
          </div>
          ${kkmBadge}
        </div>
        <div class="rekap-metrics-grid">
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">Tugas</span>
            <span class="rekap-metric-value">${tampilAngka(r.tugas)}</span>
          </div>
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">ASAS</span>
            <span class="rekap-metric-value">${tampilAngka(r.asas)}</span>
          </div>
          <div class="rekap-metric-item">
            <span class="rekap-metric-label">Nilai Akhir</span>
            <span class="rekap-metric-value">${tampilAngka(r.akhir)}</span>
          </div>
        </div>
      </article>
    `;
    })
    .join('');

  const tableRowsHtml = rows
    .map((r) => {
      const kkmBadge =
        r.akhir === null
          ? '<span class="status-badge status-badge--muted">Belum dinilai</span>'
          : r.diBawahKkm
          ? `<span class="status-badge status-badge--danger">Di Bawah KKM</span>`
          : '<span class="status-badge status-badge--ok">Tuntas</span>';

      return `
      <tr class="${r.diBawahKkm ? 'row-error' : ''}">
        <td class="td-center num">
          ${r.peringkat !== null ? `<span class="rank-badge">${r.peringkat}</span>` : '-'}
        </td>
        <td class="num">${escapeHtml(r.nis)}</td>
        <td><strong>${escapeHtml(r.nama)}</strong></td>
        <td>Kelas ${escapeHtml(r.kelas)}</td>
        <td class="td-num">${tampilAngka(r.tugas)}</td>
        <td class="td-num">${tampilAngka(r.asas)}</td>
        <td class="td-num"><strong>${tampilAngka(r.akhir)}</strong></td>
        <td>${escapeHtml(r.predikat)}</td>
        <td>${kkmBadge}</td>
      </tr>
    `;
    })
    .join('');

  container.innerHTML = `
    <div class="card-list">${cardsHtml}</div>
    <div class="desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th class="td-center">Peringkat</th>
            <th>NIS</th>
            <th>Nama Siswa</th>
            <th>Kelas</th>
            <th class="td-num">Tugas</th>
            <th class="td-num">ASAS</th>
            <th class="td-num">Akhir</th>
            <th>Predikat</th>
            <th>Status KKM (${kkm})</th>
          </tr>
        </thead>
        <tbody>${tableRowsHtml}</tbody>
      </table>
    </div>
    <div class="print-only-header print-sign-row" style="border-bottom:none; margin-top:24px;">
      <div class="print-sign-box">
        <p>Mengetahui,<br />Guru Mata Pelajaran / Wali Kelas</p>
        <div class="print-sign-space"></div>
        <p>( ________________________ )</p>
      </div>
    </div>
  `;
}

// ==========================================================================
// Tab Switching, Muat Halaman, Ekspor Excel, & Cetak
// ==========================================================================

function aturTabRekap(tab) {
  tabRekapAktif = tab;
  const tabAbsen = document.getElementById('tab-rekap-absen');
  const tabNilai = document.getElementById('tab-rekap-nilai');
  const panelAbsen = document.getElementById('panel-rekap-absen');
  const panelNilai = document.getElementById('panel-rekap-nilai');

  if (tabAbsen) {
    tabAbsen.classList.toggle('is-active', tab === 'absen');
    tabAbsen.setAttribute('aria-selected', String(tab === 'absen'));
  }
  if (tabNilai) {
    tabNilai.classList.toggle('is-active', tab === 'nilai');
    tabNilai.setAttribute('aria-selected', String(tab === 'nilai'));
  }
  if (panelAbsen) panelAbsen.hidden = tab !== 'absen';
  if (panelNilai) panelNilai.hidden = tab !== 'nilai';
}

export async function muatHalamanRekap() {
  perbaruiTampilanPeriodeHeader();
  await muatKkmAwal();
  if (tabRekapAktif === 'absen') {
    await muatDataRekapAbsen();
  } else {
    await muatDataRekapNilai();
  }
}

export function initHalamanRekap() {
  const bulanInput = document.getElementById('rekap-absen-bulan');
  if (bulanInput && !bulanInput.value) {
    bulanInput.value = bulanIni();
  }
  isiOpsiTahunAbsen();
  sinkronVisibilitasFilterAbsen();

  document.getElementById('tab-rekap-absen')?.addEventListener('click', () => {
    aturTabRekap('absen');
    muatDataRekapAbsen();
  });

  document.getElementById('tab-rekap-nilai')?.addEventListener('click', () => {
    aturTabRekap('nilai');
    muatDataRekapNilai();
  });

  // Filter Rekap Absen: memuat ulang dari cache atau ringkasan bulanan
  document.getElementById('btn-refresh-rekap-absen')?.addEventListener('click', () => {
    muatDataRekapAbsen(true);
  });
  document.getElementById('rekap-absen-kelas')?.addEventListener('change', () => muatDataRekapAbsen());
  document.getElementById('rekap-absen-periode')?.addEventListener('change', () => {
    sinkronVisibilitasFilterAbsen();
    muatDataRekapAbsen();
  });
  document.getElementById('rekap-absen-bulan')?.addEventListener('change', () => muatDataRekapAbsen());
  document.getElementById('rekap-absen-tahun')?.addEventListener('change', () => muatDataRekapAbsen());

  // Filter Rekap Nilai
  document.getElementById('rekap-nilai-kelas')?.addEventListener('change', async () => {
    sinkronDropdownMapelRekap();
    await muatDataRekapNilai();
  });
  document.getElementById('rekap-nilai-mapel')?.addEventListener('change', () => muatDataRekapNilai());
  document.getElementById('rekap-nilai-semester')?.addEventListener('change', () => muatDataRekapNilai());
  document.getElementById('rekap-nilai-urut')?.addEventListener('change', renderRekapNilai);
  document.getElementById('rekap-nilai-kkm')?.addEventListener('input', () => {
    const val = getNilaiKkmSaatIni();
    window.localStorage.setItem(KKM_STORAGE_KEY, String(val));
    renderRekapNilai();
  });
  document.getElementById('btn-simpan-kkm')?.addEventListener('click', simpanKkmSekolah);

  // Unduh Excel Rekap Absen
  document.getElementById('btn-export-rekap-absen')?.addEventListener('click', () => {
    try {
      const { rows, stats } = hitungRekapAbsen();
      if (!rows.length) {
        tampilkanError('Belum ada data siswa untuk diunduh ke Excel.');
        return;
      }
      const kelas = document.getElementById('rekap-absen-kelas')?.value || '';
      const mode = document.getElementById('rekap-absen-periode')?.value || 'bulan';
      const bulan = document.getElementById('rekap-absen-bulan')?.value || bulanIni();
      const tahun =
        document.getElementById('rekap-absen-tahun')?.value || String(new Date().getFullYear());
      const { label: periodeLabel } = getPeriodeAbsenTerpilih();
      const fileName = exportRekapAbsenExcel({
        rows,
        kelasRaw: kelas,
        kelasLabel: kelas ? `Kelas ${kelas}` : 'Semua Kelas',
        periodeLabel,
        periodeMode: mode,
        bulanRaw: bulan,
        tahunRaw: tahun,
        tanggalCetakLabel: formatTanggalIndonesia(tanggalHariIni()),
        stats
      });
      tampilkanSukses(`File Excel "${fileName}" berhasil diunduh.`);
    } catch (err) {
      tampilkanError(pesanRamahError(err));
    }
  });

  // Cetak Rekap Absen
  document.getElementById('btn-cetak-rekap-absen')?.addEventListener('click', () => {
    const { rows } = hitungRekapAbsen();
    if (!rows.length) {
      tampilkanError('Belum ada data Rekap Absen untuk dicetak.');
      return;
    }
    window.print();
  });

  // Unduh Excel Rekap Nilai (1 sheet per kelas, kolom mapel berisi nilai akhir)
  document.getElementById('btn-export-rekap-nilai')?.addEventListener('click', () => {
    const kelasAwal = document.getElementById('rekap-nilai-kelas')?.value || '';
    const kelasDiizinkanAwal = getKelasYangDiizinkan();
    const singleKelas =
      Boolean(kelasAwal) ||
      (Array.isArray(kelasDiizinkanAwal) &&
        new Set(kelasDiizinkanAwal.filter(Boolean)).size === 1);
    const subAksi = singleKelas ? 'kelas' : 'semua';

    jalankanDenganAksi(
      'ekspor',
      async () => {
      const btn = document.getElementById('btn-export-rekap-nilai');
      const labelAwal = btn ? btn.textContent : 'Unduh Excel';

      try {
        const kelas = document.getElementById('rekap-nilai-kelas')?.value || '';
        if (isAdmin() && !kelas) {
          tampilkanError(
            'Pilih kelas terlebih dahulu untuk Unduh Excel, atau tekan tombol Unduh Rekap Nilai Semua Kelas.'
          );
          return;
        }

        const { rows, kkm } = hitungRekapNilai();
        if (!rows.length) {
          tampilkanError('Belum ada data siswa untuk diunduh ke Excel.');
          return;
        }

        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Menyusun Excel...';
        }

        const mapel = document.getElementById('rekap-nilai-mapel')?.value || '';
        const { tahunAjaran, semester, tahunAwal } = getPeriodeAktif();

        let mapelList = [];
        if (mapel) {
          mapelList = [mapel];
        } else {
          const mapelSet = new Set();
          getDaftarMapelMaster().forEach((m) => {
            const nama = String(m?.nama || '').trim();
            if (nama) mapelSet.add(nama);
          });
          cacheNilai.forEach((n) => {
            const effTahun = n.tahunAjaran || tahunAwal;
            const namaMapel = String(n.mapel || '').trim();
            if (effTahun === tahunAjaran && n.semester === semester && namaMapel) {
              mapelSet.add(namaMapel);
            }
          });

          const mapelDiizinkan = getMapelYangDiizinkan();
          if (mapelDiizinkan !== null) {
            const allowedSet = new Set(mapelDiizinkan.filter(Boolean));
            mapelList = Array.from(mapelSet).filter((m) => allowedSet.has(m));
          } else {
            mapelList = Array.from(mapelSet);
          }
          mapelList.sort((a, b) => a.localeCompare(b, 'id'));
        }

        const semuaSiswaAktif = getDaftarSiswaAktif();
        const siswaTerfilter = kelas
          ? semuaSiswaAktif.filter((s) => s.kelas === kelas)
          : semuaSiswaAktif;

        const siswaPerKelas = new Map();
        siswaTerfilter.forEach((s) => {
          if (!s.kelas) return;
          if (!siswaPerKelas.has(s.kelas)) siswaPerKelas.set(s.kelas, []);
          siswaPerKelas.get(s.kelas).push({ nis: s.nis, nama: s.nama });
        });

        const kelasUrut = Array.from(siswaPerKelas.keys()).sort((a, b) =>
          String(a).localeCompare(String(b), 'id', { numeric: true })
        );

        if (!kelasUrut.length) {
          tampilkanError('Belum ada data siswa untuk diunduh ke Excel.');
          return;
        }

        const petaWaliKelas = ambilPetaWaliKelas();
        const mapelListSet = new Set(mapelList);

        const classSheets = kelasUrut.map((namaKelas) => {
          const siswaList = [...(siswaPerKelas.get(namaKelas) || [])].sort((a, b) =>
            String(a.nama || '').localeCompare(String(b.nama || ''), 'id')
          );

          const bucketNilai = new Map();
          cacheNilai.forEach((n) => {
            const effTahun = n.tahunAjaran || tahunAwal;
            if (
              n.kelas === namaKelas &&
              effTahun === tahunAjaran &&
              n.semester === semester &&
              n.nis &&
              n.mapel &&
              mapelListSet.has(n.mapel)
            ) {
              const key = `${n.nis}\u0000${n.mapel}`;
              if (!bucketNilai.has(key)) bucketNilai.set(key, []);
              bucketNilai.get(key).push(n.akhir);
            }
          });

          const nilaiMap = new Map();
          bucketNilai.forEach((arr, key) => {
            const avg = rataRata(arr);
            if (avg !== null) {
              nilaiMap.set(key, avg);
            }
          });

          return {
            kelas: namaKelas,
            waliKelas: petaWaliKelas.get(namaKelas) || '',
            siswaList,
            nilaiMap
          };
        });

        const fileName = exportRekapNilaiPerKelasExcel({
          kelasRaw: kelas,
          kelasLabel: kelas ? `Kelas ${kelas}` : 'Semua Kelas',
          mapelRaw: mapel,
          mapelLabel: mapel || 'Semua Mata Pelajaran',
          tahunAjaran,
          semester,
          kkm,
          mapelList,
          classSheets,
          tanggalCetakLabel: formatTanggalIndonesia(tanggalHariIni())
        });
        tampilkanSukses(`File Excel "${fileName}" berhasil diunduh.`);
      } catch (err) {
        tampilkanError(pesanRamahError(err));
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = labelAwal;
        }
      }
      },
      { subAksi }
    );
  });

  // Unduh Rekap Nilai Semua Kelas (Khusus Admin)
  document
    .getElementById('btn-export-rekap-semua-kelas')
    ?.addEventListener('click', bukaModalRekapNilaiSemuaKelas);

  // Cetak Rekap Nilai
  document.getElementById('btn-cetak-rekap-nilai')?.addEventListener('click', () => {
    const { rows } = hitungRekapNilai();
    if (!rows.length) {
      tampilkanError('Belum ada data Rekap Nilai untuk dicetak.');
      return;
    }
    window.print();
  });

  aturTabRekap(tabRekapAktif);
}

async function bukaModalRekapNilaiSemuaKelas() {
  if (!isAdmin()) {
    tampilkanError('Hanya Admin sekolah yang dapat mengunduh rekap nilai semua kelas.');
    return;
  }

  const triggerBtn = document.getElementById('btn-export-rekap-semua-kelas');
  const labelAwal = triggerBtn ? triggerBtn.textContent : 'Unduh Rekap Nilai Semua Kelas';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Menyiapkan...';
  }

  const { db } = getFirebaseServices();
  const periodeAktif = getPeriodeAktif();

  const tahunSet = new Set();
  if (periodeAktif.tahunAjaran) tahunSet.add(periodeAktif.tahunAjaran);
  if (periodeAktif.tahunAwal) tahunSet.add(periodeAktif.tahunAwal);

  // Tambahkan rentang tahun antara tahunAwal hingga tahunAjaran tanpa membaca koleksi besar
  const matchAwal = String(periodeAktif.tahunAwal || '').match(/^(\d{4})-(\d{4})$/);
  const matchAktif = String(periodeAktif.tahunAjaran || '').match(/^(\d{4})-(\d{4})$/);
  if (matchAwal && matchAktif) {
    const startYear = Number(matchAwal[1]);
    const endYear = Number(matchAktif[1]);
    for (let y = startYear; y <= endYear && y - startYear <= 15; y += 1) {
      tahunSet.add(`${y}-${y + 1}`);
    }
  }

  // Ambil daftar tahun tambahan dari cache riwayatPeriode (atau muat riwayatPeriode saja bila belum di-cache)
  try {
    let riwayatList = ambilCache('riwayatPeriode');
    if (!Array.isArray(riwayatList)) {
      const snap = await bacaDocs(collection(db, 'riwayatPeriode'), {
        aksi: 'ekspor',
        koleksi: 'riwayatPeriode'
      });
      riwayatList = [];
      snap.forEach((d) => riwayatList.push({ id: d.id, ...(d.data() || {}) }));
      simpanCache('riwayatPeriode', riwayatList);
    }
    riwayatList.forEach((data) => {
      if (/^\d{4}-\d{4}$/.test(String(data.dariTahunAjaran || ''))) {
        tahunSet.add(data.dariTahunAjaran);
      }
      if (/^\d{4}-\d{4}$/.test(String(data.keTahunAjaran || ''))) {
        tahunSet.add(data.keTahunAjaran);
      }
    });
  } catch {
    // Tetap lanjut memakai tahunSet dari periodeAktif
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = labelAwal;
    }
  }

  const daftarTahun = Array.from(tahunSet).sort((a, b) => b.localeCompare(a, 'id'));

  const form = document.createElement('form');
  form.className = 'email-form';
  form.style.marginTop = '0';

  const opsiTahunHtml = daftarTahun
    .map(
      (ta) =>
        `<option value="${escapeHtml(ta)}" ${
          ta === periodeAktif.tahunAjaran ? 'selected' : ''
        }>TA ${escapeHtml(ta)}${ta === periodeAktif.tahunAjaran ? ' (Aktif)' : ''}</option>`
    )
    .join('');

  form.innerHTML = `
    <p style="margin:0; color:var(--text-secondary);">
      Unduh rekap nilai lengkap semua mata pelajaran dalam 1 file Excel (1 sheet per kelas).
      Untuk periode lama, daftar siswa dan kelas disusun sesuai arsip periode tersebut.
    </p>
    <div class="filter-grid">
      <div class="form-group">
        <label for="modal-rekap-semua-ta" class="form-label">Tahun Ajaran</label>
        <select id="modal-rekap-semua-ta" class="form-input" required>
          ${opsiTahunHtml}
        </select>
      </div>
      <div class="form-group">
        <label for="modal-rekap-semua-smt" class="form-label">Semester</label>
        <select id="modal-rekap-semua-smt" class="form-input" required>
          <option value="Ganjil" ${periodeAktif.semester === 'Ganjil' ? 'selected' : ''}>Ganjil</option>
          <option value="Genap" ${periodeAktif.semester === 'Genap' ? 'selected' : ''}>Genap</option>
        </select>
      </div>
    </div>
    <p id="modal-rekap-semua-info" class="section-hint" style="margin:0;"></p>
    <div class="modal-footer">
      <button type="button" id="btn-batal-rekap-semua" class="btn btn-secondary">Batal</button>
      <button type="submit" id="btn-submit-rekap-semua" class="btn btn-primary">
        Unduh File Excel
      </button>
    </div>
  `;

  const taSelect = form.querySelector('#modal-rekap-semua-ta');
  const smtSelect = form.querySelector('#modal-rekap-semua-smt');
  const infoEl = form.querySelector('#modal-rekap-semua-info');

  function perbaruiInfoModal() {
    if (!infoEl) return;
    const ta = taSelect?.value || '';
    if (ta === periodeAktif.tahunAjaran) {
      infoEl.textContent =
        'Hanya membaca data semester terpilih pada tahun ajaran berjalan.';
    } else {
      infoEl.textContent =
        'Menggunakan arsip daftar siswa per kelas dari periode lama yang dipilih.';
    }
  }

  taSelect?.addEventListener('change', perbaruiInfoModal);
  perbaruiInfoModal();

  form.querySelector('#btn-batal-rekap-semua')?.addEventListener('click', tutupModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await jalankanDenganAksi(
      'ekspor',
      async () => {
      const tahunAjaran = taSelect?.value || periodeAktif.tahunAjaran;
      const semester = smtSelect?.value === 'Genap' ? 'Genap' : 'Ganjil';
      const adalahTahunAktif = tahunAjaran === periodeAktif.tahunAjaran;
      const sertakanTahunAjaran = Boolean(tahunAjaran && tahunAjaran !== periodeAktif.tahunAwal);
      const submitBtn = form.querySelector('#btn-submit-rekap-semua');

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Menghitung data...';
      }

      try {
        const nilaiConstraints = [where('semester', '==', semester)];
        if (sertakanTahunAjaran) {
          nilaiConstraints.push(where('tahunAjaran', '==', tahunAjaran));
        }
        const qNilai = query(collection(db, 'nilai'), ...nilaiConstraints);

        let estimasiTotal = 0;
        try {
          const estNilai = await hitungDokumen(qNilai, { aksi: 'ekspor', koleksi: 'nilai' });
          let estRoster = 0;
          if (adalahTahunAktif) {
            if (!Array.isArray(ambilCache('siswa_all'))) {
              estRoster = await hitungDokumen(collection(db, 'siswa'), {
                aksi: 'ekspor',
                koleksi: 'siswa'
              });
            }
          } else {
            estRoster = await hitungDokumen(
              query(collection(db, 'arsipKelas'), where('tahunAjaran', '==', tahunAjaran)),
              { aksi: 'ekspor', koleksi: 'arsipKelas' }
            );
          }
          estimasiTotal = estNilai + estRoster;
        } catch {
          estimasiTotal = 0;
        }

        const yakin = await konfirmasiAksi({
          title: `Unduh Rekap TA ${tahunAjaran} (${semester})?`,
          message:
            estimasiTotal > 0
              ? `Perkiraan pembacaan: ${estimasiTotal} dokumen. Jalankan hanya bila perlu.`
              : 'Sistem akan membaca data nilai periode terpilih untuk menyusun file Excel.',
          confirmLabel: 'Ya, Unduh Excel'
        });
        if (!yakin) {
          return;
        }

        if (submitBtn) {
          submitBtn.textContent = 'Menyusun Excel...';
        }

        const nilaiSnap = await bacaDocs(qNilai, { aksi: 'ekspor', koleksi: 'nilai' });
        const nilaiPeriode = [];
        nilaiSnap.forEach((d) => {
          const data = { id: d.id, ...d.data() };
          const effTa = data.tahunAjaran || periodeAktif.tahunAwal;
          if (effTa === tahunAjaran && data.semester === semester) {
            nilaiPeriode.push(data);
          }
        });

        const mapelSet = new Set();
        getDaftarMapelMaster().forEach((m) => {
          if (m?.nama) mapelSet.add(String(m.nama).trim());
        });
        nilaiPeriode.forEach((n) => {
          if (n.mapel) mapelSet.add(String(n.mapel).trim());
        });
        const mapelList = Array.from(mapelSet)
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b, 'id'));

        if (mapelList.length === 0) {
          tampilkanError('Belum ada daftar mata pelajaran untuk disusun ke rekap Excel.');
          return;
        }

        const rosterPerKelas = new Map(); // kelas -> Map<nis, { nis, nama }>
        const tambahSiswaKeRoster = (kelas, nis, nama) => {
          if (!kelas || !nis) return;
          if (!rosterPerKelas.has(kelas)) rosterPerKelas.set(kelas, new Map());
          const m = rosterPerKelas.get(kelas);
          if (!m.has(nis)) {
            m.set(nis, { nis, nama: nama || nis });
          }
        };

        if (adalahTahunAktif) {
          getDaftarKelasMaster().forEach((k) => {
            const namaKelas = String(k?.nama || k?.id || '').trim();
            if (namaKelas && !rosterPerKelas.has(namaKelas)) {
              rosterPerKelas.set(namaKelas, new Map());
            }
          });
          const siswaAktif = (await pastikanSemuaSiswaAdmin()) || getDaftarSiswaAktif();
          siswaAktif.forEach((s) => {
            if (s.status === 'lulus') return;
            tambahSiswaKeRoster(s.kelas, s.nis, s.nama);
          });
        } else {
          const arsipPeriodeSnap = await bacaDocs(
            query(collection(db, 'arsipKelas'), where('tahunAjaran', '==', tahunAjaran)),
            { aksi: 'ekspor', koleksi: 'arsipKelas' }
          );
          if (!arsipPeriodeSnap.empty) {
            arsipPeriodeSnap.forEach((d) => {
              const data = d.data() || {};
              const kelas = String(data.kelas || '').trim();
              if (!kelas) return;
              if (!rosterPerKelas.has(kelas)) rosterPerKelas.set(kelas, new Map());
              const daftar = Array.isArray(data.siswa) ? data.siswa : [];
              daftar.forEach((item) => {
                tambahSiswaKeRoster(kelas, item?.nis, item?.nama);
              });
            });
          } else {
            // Fallback bila arsipKelas belum pernah tersimpan untuk periode lama
            nilaiPeriode.forEach((n) => {
              tambahSiswaKeRoster(n.kelas, n.nis, n.nis);
            });
          }
        }

        const kelasUrut = Array.from(rosterPerKelas.keys())
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

        if (kelasUrut.length === 0) {
          tampilkanError(
            `Belum ada data kelas atau arsip siswa untuk TA ${tahunAjaran} Semester ${semester}.`
          );
          return;
        }

        const petaWaliKelas = ambilPetaWaliKelas();

        const classSheets = kelasUrut.map((kelas) => {
          const siswaList = Array.from(rosterPerKelas.get(kelas).values()).sort((a, b) =>
            String(a.nama || '').localeCompare(String(b.nama || ''), 'id')
          );
          const bucketNilai = new Map();
          nilaiPeriode.forEach((n) => {
            if (n.kelas === kelas && n.nis && n.mapel) {
              const key = `${n.nis}\u0000${n.mapel}`;
              if (!bucketNilai.has(key)) bucketNilai.set(key, []);
              bucketNilai.get(key).push(n.akhir);
            }
          });
          const nilaiMap = new Map();
          bucketNilai.forEach((arr, key) => {
            const avg = rataRata(arr);
            if (avg !== null) {
              nilaiMap.set(key, avg);
            }
          });
          return {
            kelas,
            waliKelas: petaWaliKelas.get(kelas) || '',
            siswaList,
            nilaiMap
          };
        });

        const fileName = exportRekapNilaiPerKelasExcel({
          tahunAjaran,
          semester,
          kkm: getNilaiKkmSaatIni(),
          mapelList,
          classSheets,
          tanggalCetakLabel: formatTanggalIndonesia(tanggalHariIni()),
          semuaKelasAdmin: true
        });

        tutupModal();
        tampilkanSukses(`Rekap nilai semua kelas berhasil diunduh: "${fileName}".`);
      } catch (error) {
        try {
          handleFirestoreError(error, OperationType.LIST, 'arsipKelas/nilai');
        } catch (wrapped) {
          tampilkanError(pesanRamahError(wrapped));
        }
      } finally {
        if (submitBtn && submitBtn.isConnected) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Unduh File Excel';
        }
      }
      },
      { subAksi: 'semua' }
    );
  });

  bukaModal({
    title: 'Unduh Rekap Nilai Semua Kelas',
    bodyElement: form
  });
}

export function resetStateAplikasi() {
  cacheRekapAbsenPerFilter.clear();
  hapusCachePrefix('rekap_absen:');
  cacheRekapAbsen = [];
  cacheAbsensiFallback = [];
  menggunakanFallbackAbsensi = false;
  jumlahDokumenRekapDibaca = 0;
  cacheRekapNilaiPerFilter.clear();
  hapusCachePrefix('rekap_nilai:');
  cacheNilai = [];
  tabRekapAktif = 'absen';
  kkmSudahDimuatDariServer = false;

  aturTabRekap('absen');
  const warnBanner = document.getElementById('rekap-absen-warn-banner');
  if (warnBanner) {
    warnBanner.hidden = true;
    warnBanner.innerHTML = '';
  }
  const kkmBanner = document.getElementById('rekap-nilai-kkm-banner');
  if (kkmBanner) {
    kkmBanner.hidden = true;
    kkmBanner.innerHTML = '';
  }
  const absenStats = document.getElementById('rekap-absen-stats');
  if (absenStats) absenStats.innerHTML = '';
  const nilaiStats = document.getElementById('rekap-nilai-stats');
  if (nilaiStats) nilaiStats.innerHTML = '';
  const absenContainer = document.getElementById('rekap-absen-container');
  if (absenContainer) absenContainer.innerHTML = '';
  const nilaiContainer = document.getElementById('rekap-nilai-container');
  if (nilaiContainer) nilaiContainer.innerHTML = '';
  const absenKelas = document.getElementById('rekap-absen-kelas');
  if (absenKelas) absenKelas.value = '';
  const nilaiKelas = document.getElementById('rekap-nilai-kelas');
  if (nilaiKelas) nilaiKelas.value = '';
  const nilaiMapel = document.getElementById('rekap-nilai-mapel');
  if (nilaiMapel) nilaiMapel.innerHTML = '<option value="">Semua Mata Pelajaran</option>';
  const btnSimpanKkm = document.getElementById('btn-simpan-kkm');
  if (btnSimpanKkm) btnSimpanKkm.hidden = true;
}
