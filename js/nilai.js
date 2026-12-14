import {
  collection,
  doc,
  setDoc,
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
import { SEKOLAH } from './config.js';
import {
  DAFTAR_MAPEL_STANDAR,
  escapeHtml,
  getDaftarSiswaAktif,
  getDaftarMapelMaster,
  getKelasInputDiizinkan,
  getMapelInputDiizinkan,
  getPeriodeAktif,
  perbaruiTampilanPeriodeHeader,
  isAdmin,
  isGuru,
  tampilkanSukses,
  tampilkanSuksesBesar,
  tampilkanError,
  tampilkanInfo,
  aturMenuAktif,
  isiDataContohSiswa,
  bukaModal,
  tutupModal,
  tandaiRekapPerluRefresh,
  pastikanSiswaKelas
} from './ui.js';
import { downloadTemplateNilaiExcel, parseNilaiExcelFile } from './excel.js';
import { bacaDoc, bacaDocs, jalankanDenganAksi } from './ukurBaca.js';
import { ambilCache, simpanCache, hapusCachePrefix } from './cacheData.js';

const NILAI_BATCH_SIZE = 5;

let bobotNilai = { tugas: 60, asas: 40 };
let bobotSudahDimuat = false;
const cacheNilaiPerScope = new Map();
let semuaNilaiCache = [];
let nilaiDraft = new Map(); // nis -> { tugas, asas, akhir, exists, docId, hasTahunAjaran }
let previewNilaiState = null;

function cocokPeriodeNilai(record, tahunAjaran, semester, tahunAwal) {
  const effTahun = record?.tahunAjaran || tahunAwal;
  return effTahun === tahunAjaran && record?.semester === semester;
}

function cariDokumenNilaiCocok(daftar, { nis, kelas, mapel, semester, tahunAjaran, tahunAwal }) {
  const kandidat = daftar.filter(
    (n) =>
      n.nis === nis &&
      n.kelas === kelas &&
      n.mapel === mapel &&
      cocokPeriodeNilai(n, tahunAjaran, semester, tahunAwal)
  );
  if (kandidat.length === 0) return null;
  return kandidat.find((n) => n.tahunAjaran === tahunAjaran) || kandidat[0];
}

function isPermissionDeniedError(error) {
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

function buatBatchNilai(db, list, mapel, semester, tahunAjaran) {
  const batch = writeBatch(db);
  list.forEach((item) => {
    const nilaiId = item.docId || buatIdAman(`${item.nis}_${mapel}_${semester}_${tahunAjaran}`);
    const ref = doc(db, 'nilai', nilaiId);

    if (item.exists) {
      batch.update(ref, {
        tugas: item.tugas,
        asas: item.asas,
        akhir: item.akhir,
        updatedAt: serverTimestamp()
      });
    } else {
      batch.set(ref, {
        nis: item.nis,
        kelas: item.kelas,
        mapel,
        semester,
        tahunAjaran,
        tugas: item.tugas,
        asas: item.asas,
        akhir: item.akhir,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
  });
  return batch;
}

async function simpanNilaiBertahap({ db, items, mapel, semester, tahunAjaran, onProgress }) {
  const total = items.length;
  const succeededItems = [];
  const failedItems = [];
  let processed = 0;

  for (let i = 0; i < total; i += NILAI_BATCH_SIZE) {
    const chunk = items.slice(i, i + NILAI_BATCH_SIZE);
    const targetProgress = Math.min(i + chunk.length, total);
    if (typeof onProgress === 'function') {
      onProgress(targetProgress, total);
    }

    try {
      await buatBatchNilai(db, chunk, mapel, semester, tahunAjaran).commit();
      succeededItems.push(...chunk);
      processed += chunk.length;
    } catch (chunkErr) {
      if (isPermissionDeniedError(chunkErr) && chunk.length > 1) {
        for (const singleItem of chunk) {
          processed += 1;
          if (typeof onProgress === 'function') {
            onProgress(processed, total);
          }
          const nilaiId =
            singleItem.docId || buatIdAman(`${singleItem.nis}_${mapel}_${semester}_${tahunAjaran}`);
          try {
            await buatBatchNilai(db, [singleItem], mapel, semester, tahunAjaran).commit();
            succeededItems.push(singleItem);
          } catch (singleErr) {
            console.error('Gagal menyimpan nilai siswa:', {
              nis: singleItem.nis,
              nama: singleItem.nama,
              docId: nilaiId,
              code: singleErr?.code || 'unknown',
              message: singleErr?.message || String(singleErr)
            });
            failedItems.push({ item: singleItem, docId: nilaiId, error: singleErr });
          }
        }
      } else {
        for (const singleItem of chunk) {
          const nilaiId =
            singleItem.docId || buatIdAman(`${singleItem.nis}_${mapel}_${semester}_${tahunAjaran}`);
          console.error('Gagal menyimpan nilai siswa:', {
            nis: singleItem.nis,
            nama: singleItem.nama,
            docId: nilaiId,
            code: chunkErr?.code || 'unknown',
            message: chunkErr?.message || String(chunkErr)
          });
          failedItems.push({ item: singleItem, docId: nilaiId, error: chunkErr });
        }
        processed += chunk.length;
      }
    }
  }

  return { total, succeededItems, failedItems };
}

function perbaruiDraftUntukSiswaBerhasil(succeededItems, mapel, semester, tahunAjaran) {
  succeededItems.forEach((item) => {
    const tugasStr = item.tugas !== null && item.tugas !== undefined ? String(item.tugas) : '';
    const asasStr = item.asas !== null && item.asas !== undefined ? String(item.asas) : '';
    nilaiDraft.set(item.nis, {
      tugas: tugasStr,
      asas: asasStr,
      akhir: hitungAkhir(tugasStr, asasStr),
      exists: true,
      docId: item.docId || buatIdAman(`${item.nis}_${mapel}_${semester}_${tahunAjaran}`),
      hasTahunAjaran: item.exists ? Boolean(item.hasTahunAjaran) : true
    });
  });
}

function getNilaiScopeKey(tahunAjaran, semester, kelas, mapel) {
  return `${tahunAjaran}|${semester}|${kelas}|${mapel}`;
}

function perbaruiCacheNilaiSetelahSimpan(kelas, mapel, semester, tahunAjaran, daftarTersimpan) {
  const scopeKey = getNilaiScopeKey(tahunAjaran, semester, kelas, mapel);
  const baseList = [...(cacheNilaiPerScope.get(scopeKey) || semuaNilaiCache)];
  const mapById = new Map(baseList.map((n) => [n.id, n]));

  daftarTersimpan.forEach((item) => {
    const nilaiId = item.docId || buatIdAman(`${item.nis}_${mapel}_${semester}_${tahunAjaran}`);
    const existingRec = mapById.get(nilaiId);
    const nextRec = {
      id: nilaiId,
      nis: item.nis,
      kelas,
      mapel,
      semester,
      tugas: item.tugas,
      asas: item.asas,
      akhir: item.akhir
    };
    if (existingRec?.tahunAjaran) {
      nextRec.tahunAjaran = existingRec.tahunAjaran;
    } else if (!item.exists || item.hasTahunAjaran) {
      nextRec.tahunAjaran = tahunAjaran;
    }
    mapById.set(nilaiId, nextRec);
  });

  const updated = Array.from(mapById.values());
  cacheNilaiPerScope.set(scopeKey, updated);
  simpanCache(`nilai_scope:${scopeKey}`, updated);
  semuaNilaiCache = updated;
  tandaiRekapPerluRefresh('nilai');
}

function perbaruiTampilanBobot() {
  const labelEl = document.getElementById('nilai-bobot-label');
  const btnAtur = document.getElementById('btn-atur-bobot-nilai');
  if (labelEl) {
    labelEl.textContent = `Bobot Nilai Akhir: Tugas ${bobotNilai.tugas}% · ASAS ${bobotNilai.asas}%`;
  }
  if (btnAtur) {
    btnAtur.hidden = !isAdmin();
  }
}

async function muatBobotNilai(paksa = false) {
  if (!paksa && bobotSudahDimuat) {
    perbaruiTampilanBobot();
    return;
  }
  if (!paksa) {
    const cached = ambilCache('bobotNilai');
    if (
      cached &&
      typeof cached.tugas === 'number' &&
      typeof cached.asas === 'number' &&
      cached.tugas >= 0 &&
      cached.asas >= 0 &&
      cached.tugas + cached.asas === 100
    ) {
      bobotNilai = { tugas: cached.tugas, asas: cached.asas };
      bobotSudahDimuat = true;
      perbaruiTampilanBobot();
      return;
    }
  }
  const { db } = getFirebaseServices();
  try {
    const snap = await bacaDoc(doc(db, 'pengaturan', 'bobotNilai'), {
      aksi: 'buka-nilai',
      koleksi: 'pengaturan'
    });
    if (snap.exists()) {
      const d = snap.data() || {};
      const hanyaFieldBaru = Object.keys(d).every((k) =>
        ['tugas', 'asas', 'updatedAt'].includes(k)
      );
      if (
        hanyaFieldBaru &&
        typeof d.tugas === 'number' &&
        typeof d.asas === 'number' &&
        d.tugas >= 0 &&
        d.asas >= 0 &&
        d.tugas + d.asas === 100
      ) {
        bobotNilai = { tugas: d.tugas, asas: d.asas };
      }
    }
    simpanCache('bobotNilai', bobotNilai);
    bobotSudahDimuat = true;
  } catch {
    // Gunakan default 60/40 jika pengaturan belum ada
  }
  perbaruiTampilanBobot();
}

function bukaModalBobotNilai() {
  if (!isAdmin()) return;

  const form = document.createElement('form');
  form.className = 'email-form';
  form.style.marginTop = '0';

  form.innerHTML = `
    <p style="margin:0; color:var(--text-secondary);">
      Atur persentase bobot untuk menghitung Nilai Akhir otomatis dari nilai <strong>Tugas</strong>
      dan <strong>ASAS</strong> (Asesmen Sumatif Akhir Semester). Jumlah kedua bobot harus tepat
      <strong>100%</strong>.
    </p>
    <div class="filter-grid">
      <div class="form-group">
        <label for="modal-bobot-tugas" class="form-label">Tugas (%)</label>
        <input
          type="number"
          id="modal-bobot-tugas"
          class="form-input"
          min="0"
          max="100"
          step="1"
          required
          value="${bobotNilai.tugas}"
        />
      </div>
      <div class="form-group">
        <label for="modal-bobot-asas" class="form-label">ASAS (%)</label>
        <input
          type="number"
          id="modal-bobot-asas"
          class="form-input"
          min="0"
          max="100"
          step="1"
          required
          value="${bobotNilai.asas}"
        />
      </div>
    </div>
    <p id="modal-bobot-total" style="margin:4px 0 0; font-weight:700;">
      Total Bobot: 100%
    </p>
    <div class="modal-footer">
      <button type="button" id="btn-batal-bobot" class="btn btn-secondary">Batal</button>
      <button type="submit" id="btn-simpan-bobot" class="btn btn-primary">Simpan Bobot</button>
    </div>
  `;

  const inputT = form.querySelector('#modal-bobot-tugas');
  const inputA = form.querySelector('#modal-bobot-asas');
  const totalEl = form.querySelector('#modal-bobot-total');

  function perbaruiTotal() {
    const sum = Number(inputT.value || 0) + Number(inputA.value || 0);
    totalEl.textContent = `Total Bobot: ${sum}%`;
    totalEl.style.color = sum === 100 ? '#15803d' : '#b91c1c';
  }

  [inputT, inputA].forEach((inp) => inp.addEventListener('input', perbaruiTotal));
  perbaruiTotal();

  form.querySelector('#btn-batal-bobot').addEventListener('click', tutupModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tugas = Number(inputT.value);
    const asas = Number(inputA.value);

    if (
      Number.isNaN(tugas) ||
      Number.isNaN(asas) ||
      tugas < 0 ||
      asas < 0 ||
      tugas + asas !== 100
    ) {
      tampilkanError('Jumlah bobot Tugas + ASAS harus tepat 100%.');
      return;
    }

    const submitBtn = form.querySelector('#btn-simpan-bobot');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Menyimpan...';

    const { db } = getFirebaseServices();
    try {
      await setDoc(doc(db, 'pengaturan', 'bobotNilai'), {
        tugas,
        asas,
        updatedAt: serverTimestamp()
      });
      bobotNilai = { tugas, asas };
      bobotSudahDimuat = true;
      simpanCache('bobotNilai', bobotNilai);
      perbaruiTampilanBobot();
      isiDraftDariFilterSaatIni();
      tutupModal();
      tampilkanSukses(`Bobot nilai berhasil diatur: Tugas ${tugas}%, ASAS ${asas}%.`);
    } catch (error) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Simpan Bobot';
      try {
        handleFirestoreError(error, OperationType.WRITE, 'pengaturan/bobotNilai');
      } catch (wrapped) {
        tampilkanError(pesanRamahError(wrapped));
      }
    }
  });

  bukaModal({
    title: 'Atur Bobot Nilai Akhir',
    bodyElement: form
  });
}

function sinkronkanDropdownMapelInput() {
  const select = document.getElementById('nilai-mapel');
  if (!select) return;

  const prev = select.value;
  const mapelDiizinkan = getMapelInputDiizinkan();
  const masterMapel = getDaftarMapelMaster().map((m) => m.nama).filter(Boolean);

  select.innerHTML = '';

  let opsi = [];
  if (Array.isArray(mapelDiizinkan)) {
    opsi = mapelDiizinkan;
  } else {
    opsi = masterMapel.length > 0 ? masterMapel : DAFTAR_MAPEL_STANDAR;
  }

  if (opsi.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Belum ada mapel tersedia';
    select.appendChild(opt);
    return;
  }

  opsi.forEach((m) => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    select.appendChild(opt);
  });

  if (prev && opsi.includes(prev)) {
    select.value = prev;
  } else if (opsi.length > 0) {
    select.value = opsi[0];
  }
}

function getSiswaKelasNilai() {
  const kelas = document.getElementById('nilai-kelas')?.value || '';
  if (!kelas) return [];
  return getDaftarSiswaAktif().filter((s) => s.kelas === kelas);
}

function isSkorValidString(raw) {
  const teks = String(raw ?? '').trim();
  if (teks === '') return true;
  const n = Number(teks);
  return !Number.isNaN(n) && n >= 0 && n <= 100;
}

function hitungAkhir(tugasStr, asasStr) {
  const pasangan = [
    { raw: tugasStr, w: bobotNilai.tugas },
    { raw: asasStr, w: bobotNilai.asas }
  ]
    .map((p) => ({ teks: String(p.raw ?? '').trim(), w: p.w }))
    .filter((p) => p.teks !== '')
    .map((p) => ({ num: Number(p.teks), w: p.w }))
    .filter((p) => !Number.isNaN(p.num) && p.num >= 0 && p.num <= 100);

  if (pasangan.length === 0) return '';
  const totalBobot = pasangan.reduce((acc, p) => acc + p.w, 0);
  if (totalBobot <= 0) {
    const sum = pasangan.reduce((acc, p) => acc + p.num, 0);
    return Math.round((sum / pasangan.length) * 10) / 10;
  }
  const weighted = pasangan.reduce((acc, p) => acc + p.num * p.w, 0);
  return Math.round((weighted / totalBobot) * 10) / 10;
}

function hitungPredikatSingkat(akhirVal) {
  if (akhirVal === '' || akhirVal === null || akhirVal === undefined) return '-';
  const angka = Number(akhirVal);
  if (Number.isNaN(angka)) return '-';
  if (angka >= 90) return 'A (Sangat Baik)';
  if (angka >= 80) return 'B (Baik)';
  if (angka >= 70) return 'C (Cukup)';
  return 'D (Perlu Bimbingan)';
}

function sinkronInputNilai(nis, field, value) {
  const prev = nilaiDraft.get(nis) || { tugas: '', asas: '', akhir: '', exists: false };
  const next = { ...prev, [field]: value };
  next.akhir = hitungAkhir(next.tugas, next.asas);
  nilaiDraft.set(nis, next);

  const valid = isSkorValidString(value);

  document
    .querySelectorAll(`input[data-nilai-field="${field}"][data-nilai-nis="${CSS.escape(nis)}"]`)
    .forEach((input) => {
      if (input.value !== value) input.value = value;
      input.classList.toggle('input-invalid', !valid);
    });

  document
    .querySelectorAll(`[data-nilai-error="${CSS.escape(nis)}"]`)
    .forEach((el) => {
      const errList = [];
      if (!isSkorValidString(next.tugas)) errList.push('Tugas harus antara 0 sampai 100');
      if (!isSkorValidString(next.asas)) errList.push('ASAS harus antara 0 sampai 100');
      el.textContent = errList.join(' · ');
      el.hidden = errList.length === 0;
    });

  document
    .querySelectorAll(`[data-nilai-akhir="${CSS.escape(nis)}"]`)
    .forEach((el) => {
      el.textContent = next.akhir === '' ? '-' : String(next.akhir);
    });

  document
    .querySelectorAll(`[data-nilai-predikat="${CSS.escape(nis)}"]`)
    .forEach((el) => {
      el.textContent = hitungPredikatSingkat(next.akhir);
    });
}

function renderInputNilai() {
  const container = document.getElementById('nilai-container');
  const saveBar = document.getElementById('nilai-save-bar');
  const excelActions = document.getElementById('nilai-excel-actions');
  if (!container) return;

  const kelasDiizinkan = getKelasInputDiizinkan();
  const mapelDiizinkan = getMapelInputDiizinkan();

  if (
    (Array.isArray(kelasDiizinkan) && kelasDiizinkan.length === 0) ||
    (Array.isArray(mapelDiizinkan) && mapelDiizinkan.length === 0)
  ) {
    if (saveBar) saveBar.hidden = true;
    if (excelActions) excelActions.hidden = true;
    container.innerHTML = `
      <div class="empty-state">
        <h2 class="empty-title">Kelas atau Mata Pelajaran Belum Diatur</h2>
        <p class="empty-desc">
          Admin sekolah belum mengatur kelas yang diajar atau mata pelajaran yang Anda ampu. Silakan
          hubungi Admin ${escapeHtml(SEKOLAH)}.
        </p>
      </div>
    `;
    return;
  }

  const kelas = document.getElementById('nilai-kelas')?.value || '';
  const mapel = document.getElementById('nilai-mapel')?.value || '';
  if (!kelas || !mapel) {
    if (saveBar) saveBar.hidden = true;
    if (excelActions) excelActions.hidden = true;
    container.innerHTML = `
      <div class="empty-state">
        <h2 class="empty-title">Pilih Kelas &amp; Mata Pelajaran</h2>
        <p class="empty-desc">
          Pilih kelas dan mata pelajaran pada kotak di atas untuk mengisi nilai Tugas dan ASAS.
        </p>
      </div>
    `;
    return;
  }

  const siswaList = getSiswaKelasNilai();
  if (siswaList.length === 0) {
    if (saveBar) saveBar.hidden = true;
    if (excelActions) excelActions.hidden = true;
    const semuaSiswa = getDaftarSiswaAktif();
    if (semuaSiswa.length === 0 && isAdmin()) {
      container.innerHTML = `
        <div class="empty-state">
          <h2 class="empty-title">Belum Ada Siswa di Kelas ${escapeHtml(kelas)}</h2>
          <p class="empty-desc">
            Tambahkan siswa terlebih dahulu di menu Data Siswa agar Anda dapat menginput nilai mereka.
          </p>
          <div class="empty-actions">
            <button type="button" id="btn-nilai-ke-siswa" class="btn btn-primary">
              Buka Menu Data Siswa
            </button>
            <button type="button" id="btn-nilai-contoh" class="btn btn-secondary">
              Isi 10 Siswa Contoh
            </button>
          </div>
        </div>
      `;
      container
        .querySelector('#btn-nilai-ke-siswa')
        ?.addEventListener('click', () => aturMenuAktif('data-siswa'));
      container
        .querySelector('#btn-nilai-contoh')
        ?.addEventListener('click', isiDataContohSiswa);
    } else if (!isAdmin() && semuaSiswa.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h2 class="empty-title">Belum Ada Siswa di Kelas Anda</h2>
          <p class="empty-desc">
            Admin sekolah belum memasukkan daftar siswa untuk kelas yang Anda ajar.
          </p>
        </div>
      `;
    } else {
      container.innerHTML = `
        <div class="empty-state">
          <h2 class="empty-title">Tidak Ada Siswa di Kelas ${escapeHtml(kelas)}</h2>
          <p class="empty-desc">
            Silakan pilih kelas lain atau tambahkan siswa ke kelas ini.
          </p>
        </div>
      `;
    }
    return;
  }

  if (saveBar) saveBar.hidden = false;
  if (excelActions) excelActions.hidden = false;

  const cardsHtml = siswaList
    .map((s) => {
      const d = nilaiDraft.get(s.nis) || { tugas: '', asas: '', akhir: '' };
      return `
        <article class="student-card">
          <div class="student-card-top">
            <div>
              <h3 class="student-name">${escapeHtml(s.nama)}</h3>
              <p class="student-meta num">
                NIS ${escapeHtml(s.nis)} · Kelas ${escapeHtml(s.kelas)} · Akhir:
                <strong data-nilai-akhir="${escapeHtml(s.nis)}">${
        d.akhir === '' ? '-' : escapeHtml(d.akhir)
      }</strong>
                (<span data-nilai-predikat="${escapeHtml(s.nis)}">${escapeHtml(
        hitungPredikatSingkat(d.akhir)
      )}</span>)
              </p>
            </div>
          </div>
          <div class="nilai-inputs-grid">
            <div class="form-group">
              <label class="form-label">Tugas</label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.1"
                inputmode="decimal"
                class="form-input score-input ${isSkorValidString(d.tugas) ? '' : 'input-invalid'}"
                data-nilai-field="tugas"
                data-nilai-nis="${escapeHtml(s.nis)}"
                placeholder="0-100"
                value="${escapeHtml(d.tugas)}"
              />
            </div>
            <div class="form-group">
              <label class="form-label">ASAS</label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.1"
                inputmode="decimal"
                class="form-input score-input ${isSkorValidString(d.asas) ? '' : 'input-invalid'}"
                data-nilai-field="asas"
                data-nilai-nis="${escapeHtml(s.nis)}"
                placeholder="0-100"
                value="${escapeHtml(d.asas)}"
              />
            </div>
          </div>
          <p class="field-error-hint" data-nilai-error="${escapeHtml(s.nis)}" hidden></p>
        </article>
      `;
    })
    .join('');

  const rowsHtml = siswaList
    .map((s, idx) => {
      const d = nilaiDraft.get(s.nis) || { tugas: '', asas: '', akhir: '' };
      return `
        <tr>
          <td class="td-center">${idx + 1}</td>
          <td class="num">${escapeHtml(s.nis)}</td>
          <td>
            <strong>${escapeHtml(s.nama)}</strong>
            <p class="field-error-hint" data-nilai-error="${escapeHtml(s.nis)}" hidden></p>
          </td>
          <td>
            <input
              type="number"
              min="0"
              max="100"
              step="0.1"
              inputmode="decimal"
              class="form-input score-input ${isSkorValidString(d.tugas) ? '' : 'input-invalid'}"
              style="width: 104px"
              data-nilai-field="tugas"
              data-nilai-nis="${escapeHtml(s.nis)}"
              placeholder="0-100"
              value="${escapeHtml(d.tugas)}"
            />
          </td>
          <td>
            <input
              type="number"
              min="0"
              max="100"
              step="0.1"
              inputmode="decimal"
              class="form-input score-input ${isSkorValidString(d.asas) ? '' : 'input-invalid'}"
              style="width: 104px"
              data-nilai-field="asas"
              data-nilai-nis="${escapeHtml(s.nis)}"
              placeholder="0-100"
              value="${escapeHtml(d.asas)}"
            />
          </td>
          <td class="td-num">
            <strong data-nilai-akhir="${escapeHtml(s.nis)}">${
        d.akhir === '' ? '-' : escapeHtml(d.akhir)
      }</strong>
          </td>
          <td data-nilai-predikat="${escapeHtml(s.nis)}">${escapeHtml(
        hitungPredikatSingkat(d.akhir)
      )}</td>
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
            <th>Tugas (${bobotNilai.tugas}%)</th>
            <th>ASAS (${bobotNilai.asas}%)</th>
            <th class="td-num">Akhir</th>
            <th>Predikat</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;

  container.querySelectorAll('input[data-nilai-field]').forEach((input) => {
    input.addEventListener('input', () => {
      sinkronInputNilai(input.dataset.nilaiNis, input.dataset.nilaiField, input.value);
    });
  });
}

function isiDraftDariFilterSaatIni() {
  const kelas = document.getElementById('nilai-kelas')?.value || '';
  const mapel = document.getElementById('nilai-mapel')?.value || '';
  const { tahunAjaran, semester, tahunAwal } = getPeriodeAktif();

  const semSelect = document.getElementById('nilai-semester');
  if (semSelect) semSelect.value = semester;

  const siswaList = getSiswaKelasNilai();
  nilaiDraft = new Map();

  siswaList.forEach((s) => {
    const cocok = cariDokumenNilaiCocok(semuaNilaiCache, {
      nis: s.nis,
      kelas,
      mapel,
      semester,
      tahunAjaran,
      tahunAwal
    });
    if (cocok) {
      const tugas = cocok.tugas !== null && cocok.tugas !== undefined ? String(cocok.tugas) : '';
      const asas = cocok.asas !== null && cocok.asas !== undefined ? String(cocok.asas) : '';
      const akhir = hitungAkhir(tugas, asas);
      nilaiDraft.set(s.nis, {
        tugas,
        asas,
        akhir,
        exists: true,
        docId: cocok.id,
        hasTahunAjaran: Boolean(cocok.tahunAjaran)
      });
    } else {
      nilaiDraft.set(s.nis, {
        tugas: '',
        asas: '',
        akhir: '',
        exists: false,
        docId: buatIdAman(`${s.nis}_${mapel}_${semester}_${tahunAjaran}`),
        hasTahunAjaran: true
      });
    }
  });

  tutupPratinjauImportNilai();
  renderInputNilai();
}

// ==========================================================================
// Pratinjau Impor Nilai Excel + Simpan Batch
// ==========================================================================

function tutupPratinjauImportNilai() {
  previewNilaiState = null;
  const panel = document.getElementById('nilai-import-preview-panel');
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = '';
  }
}

function renderPratinjauImportNilai() {
  const panel = document.getElementById('nilai-import-preview-panel');
  if (!panel) return;

  if (!previewNilaiState) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }

  const { fileName, kelas, mapel, semester, tahunAjaran, allRows, validRows, invalidRows } = previewNilaiState;
  panel.hidden = false;

  const tampilAngka = (val) => (val === null || val === undefined || val === '' ? '-' : String(val));

  const cardsHtml = allRows
    .map(
      (r) => `
      <article class="student-card ${r.valid ? '' : 'student-card--error'}">
        <div>
          <h3 class="student-name">
            Baris ${r.barisKe}: ${escapeHtml(r.nama)} (NIS ${escapeHtml(r.nis || '-')})
          </h3>
          <p class="student-meta num">
            Tugas: ${escapeHtml(tampilAngka(r.tugas))} · ASAS: ${escapeHtml(
        tampilAngka(r.asas)
      )} · Akhir: ${escapeHtml(tampilAngka(r.akhir))}
          </p>
          <p class="${r.valid ? 'ok-reason-text' : 'error-reason-text'}" style="margin:6px 0 0">
            ${r.valid ? 'Siap disimpan' : escapeHtml(r.alasanError)}
          </p>
        </div>
      </article>
    `
    )
    .join('');

  const rowsHtml = allRows
    .map(
      (r) => `
      <tr class="${r.valid ? '' : 'row-error'}">
        <td class="td-center num">${r.barisKe}</td>
        <td class="num">${escapeHtml(r.nis || '-')}</td>
        <td><strong>${escapeHtml(r.nama)}</strong></td>
        <td class="td-num">${escapeHtml(tampilAngka(r.tugas))}</td>
        <td class="td-num">${escapeHtml(tampilAngka(r.asas))}</td>
        <td class="td-num"><strong>${escapeHtml(tampilAngka(r.akhir))}</strong></td>
        <td>
          ${
            r.valid
              ? '<span class="ok-reason-text">Siap disimpan</span>'
              : `<span class="error-reason-text">${escapeHtml(r.alasanError)}</span>`
          }
        </td>
      </tr>
    `
    )
    .join('');

  panel.innerHTML = `
    <div class="preview-header">
      <div>
        <h2 class="section-subtitle">Pratinjau Impor Nilai: ${escapeHtml(fileName)}</h2>
        <p class="section-hint">
          Kelas ${escapeHtml(kelas)} · ${escapeHtml(mapel)} · TA ${escapeHtml(
    tahunAjaran || getPeriodeAktif().tahunAjaran
  )} · Semester ${escapeHtml(semester)}
        </p>
      </div>
      <div class="button-pair">
        <button type="button" id="btn-batal-preview-nilai" class="btn btn-secondary">
          Batal
        </button>
        <button
          type="button"
          id="btn-simpan-preview-nilai"
          class="btn btn-primary"
          ${validRows.length === 0 ? 'disabled' : ''}
        >
          Simpan (${validRows.length} Nilai Valid)
        </button>
      </div>
    </div>

    <div class="preview-summary-chips">
      <span class="preview-stat">Total Baris: ${allRows.length}</span>
      <span class="preview-stat preview-stat--ok">Valid: ${validRows.length}</span>
      <span class="preview-stat preview-stat--err">Bermasalah (Merah): ${invalidRows.length}</span>
    </div>

    ${
      invalidRows.length > 0
        ? `<p class="section-hint" style="margin:0 0 12px; color:#b91c1c;">
            Baris bertanda merah tidak akan disimpan. Perbaiki di Excel lalu unggah ulang, atau klik Simpan untuk menyimpan nilai yang valid saja.
          </p>`
        : ''
    }

    <div class="card-list">${cardsHtml}</div>
    <div class="desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th class="td-center">Baris</th>
            <th>NIS</th>
            <th>Nama</th>
            <th class="td-num">Tugas</th>
            <th class="td-num">ASAS</th>
            <th class="td-num">Akhir</th>
            <th>Keterangan</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;

  panel.querySelector('#btn-batal-preview-nilai')?.addEventListener('click', tutupPratinjauImportNilai);
  panel
    .querySelector('#btn-simpan-preview-nilai')
    ?.addEventListener('click', simpanHasilImportNilaiBatch);
}

async function simpanHasilImportNilaiBatch() {
  return await jalankanDenganAksi('simpan-nilai', async () => {
    if (!previewNilaiState || previewNilaiState.validRows.length === 0) return;

  const { kelas, mapel, semester, validRows } = previewNilaiState;
  const periode = getPeriodeAktif();
  const tahunAjaran = previewNilaiState.tahunAjaran || periode.tahunAjaran;
  const tahunAwal = periode.tahunAwal;

  const btn = document.getElementById('btn-simpan-preview-nilai');
  if (btn) {
    btn.disabled = true;
    btn.textContent = `Menyimpan 0 dari ${validRows.length} siswa...`;
  }

  const { db } = getFirebaseServices();
  const itemsToSave = validRows.map((row) => {
    const cocok = cariDokumenNilaiCocok(semuaNilaiCache, {
      nis: row.nis,
      kelas,
      mapel,
      semester,
      tahunAjaran,
      tahunAwal
    });
    return {
      nis: row.nis,
      nama: row.nama,
      kelas,
      tugas: row.tugas,
      asas: row.asas,
      akhir: row.akhir,
      exists: Boolean(cocok),
      docId: cocok ? cocok.id : buatIdAman(`${row.nis}_${mapel}_${semester}_${tahunAjaran}`),
      hasTahunAjaran: Boolean(cocok?.tahunAjaran)
    };
  });

  try {
    const { total, succeededItems, failedItems } = await simpanNilaiBertahap({
      db,
      items: itemsToSave,
      mapel,
      semester,
      tahunAjaran,
      onProgress: (done, totalCount) => {
        if (btn) {
          btn.textContent = `Menyimpan ${done} dari ${totalCount} siswa...`;
        }
      }
    });

    if (succeededItems.length > 0) {
      perbaruiCacheNilaiSetelahSimpan(kelas, mapel, semester, tahunAjaran, succeededItems);
      perbaruiDraftUntukSiswaBerhasil(succeededItems, mapel, semester, tahunAjaran);
    }

    if (failedItems.length === 0) {
      tampilkanSuksesBesar('Berhasil disimpan ✓');
      tutupPratinjauImportNilai();
      isiDraftDariFilterSaatIni();
    } else {
      const succeededNisSet = new Set(succeededItems.map((item) => item.nis));
      const remainingValidRows = validRows.filter((r) => !succeededNisSet.has(r.nis));
      const remainingAllRows = previewNilaiState.allRows.filter(
        (r) => !r.valid || !succeededNisSet.has(r.nis)
      );

      previewNilaiState = {
        ...previewNilaiState,
        allRows: remainingAllRows,
        validRows: remainingValidRows
      };
      renderPratinjauImportNilai();
      renderInputNilai();

      const daftarGagal = failedItems.map((f) => f.item.nama).join(', ');
      tampilkanError(
        `Tersimpan ${succeededItems.length} dari ${total} siswa. Belum tersimpan: ${daftarGagal}. Coba simpan lagi; jika tetap gagal, hubungi Admin.`
      );
    }
  } catch (error) {
    console.error('Gagal memproses impor nilai:', {
      code: error?.code || 'unknown',
      message: error?.message || String(error)
    });
    try {
      handleFirestoreError(error, OperationType.WRITE, 'nilai');
    } catch (wrapped) {
      tampilkanError(pesanRamahError(wrapped));
    }
  } finally {
    const currentBtn = document.getElementById('btn-simpan-preview-nilai');
    if (currentBtn) {
      const sisaValid = previewNilaiState?.validRows?.length ?? 0;
      currentBtn.disabled = sisaValid === 0;
      currentBtn.textContent = `Simpan (${sisaValid} Nilai Valid)`;
    }
  }
  });
}

async function muatNilaiUntukFilterSaatIni(paksaMuatUlang = false) {
  return await jalankanDenganAksi('buka-nilai', async () => {
    const adminMode = isAdmin();
    const guruMode = isGuru();
    if (!adminMode && !guruMode) {
      semuaNilaiCache = [];
      isiDraftDariFilterSaatIni();
      return;
    }

    const kelasDiizinkan = getKelasInputDiizinkan();
    const mapelDiizinkan = getMapelInputDiizinkan();
    const kelas = document.getElementById('nilai-kelas')?.value || '';
    const mapel = document.getElementById('nilai-mapel')?.value || '';

    if (
      (Array.isArray(kelasDiizinkan) && kelasDiizinkan.length === 0) ||
      (Array.isArray(mapelDiizinkan) && mapelDiizinkan.length === 0) ||
      !kelas ||
      !mapel ||
      (guruMode &&
        ((Array.isArray(kelasDiizinkan) && !kelasDiizinkan.includes(kelas)) ||
          (Array.isArray(mapelDiizinkan) && !mapelDiizinkan.includes(mapel))))
    ) {
      semuaNilaiCache = [];
      isiDraftDariFilterSaatIni();
      return;
    }

    await pastikanSiswaKelas(kelas, { paksa: paksaMuatUlang, aksi: 'buka-nilai' });

    const { tahunAjaran, semester, tahunAwal } = getPeriodeAktif();
    const scopeKey = getNilaiScopeKey(tahunAjaran, semester, kelas, mapel);
    if (!paksaMuatUlang && cacheNilaiPerScope.has(scopeKey)) {
      semuaNilaiCache = cacheNilaiPerScope.get(scopeKey) || [];
      isiDraftDariFilterSaatIni();
      return;
    }
    if (!paksaMuatUlang) {
      const cachedScope = ambilCache(`nilai_scope:${scopeKey}`);
      if (Array.isArray(cachedScope)) {
        cacheNilaiPerScope.set(scopeKey, cachedScope);
        semuaNilaiCache = cachedScope;
        isiDraftDariFilterSaatIni();
        return;
      }
    }

    const { db } = getFirebaseServices();

    try {
      const items = [];
      const constraints = [
        where('kelas', '==', kelas),
        where('mapel', '==', mapel),
        where('semester', '==', semester)
      ];
      if (tahunAjaran && tahunAjaran !== tahunAwal) {
        constraints.push(where('tahunAjaran', '==', tahunAjaran));
      }
      const q = query(collection(db, 'nilai'), ...constraints);
      const snap = await bacaDocs(q, { aksi: 'buka-nilai', koleksi: 'nilai' });
      snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
      cacheNilaiPerScope.set(scopeKey, items);
      simpanCache(`nilai_scope:${scopeKey}`, items);
      semuaNilaiCache = items;
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.LIST, 'nilai');
      } catch (wrapped) {
        tampilkanError(pesanRamahError(wrapped));
      }
    }

    isiDraftDariFilterSaatIni();
  });
}

export async function muatHalamanNilai() {
  return await jalankanDenganAksi('buka-nilai', async () => {
    perbaruiTampilanPeriodeHeader();
    await muatBobotNilai();
    sinkronkanDropdownMapelInput();
    await muatNilaiUntukFilterSaatIni();
  });
}

export function resetCacheNilaiUntukPeriodeBaru() {
  bobotSudahDimuat = false;
  cacheNilaiPerScope.clear();
  hapusCachePrefix('nilai_scope:');
  semuaNilaiCache = [];
  nilaiDraft = new Map();
  previewNilaiState = null;
  const panel = document.getElementById('nilai-import-preview-panel');
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = '';
  }
  perbaruiTampilanPeriodeHeader();
  tandaiRekapPerluRefresh('nilai');
}

function parseSkorOpsional(raw, namaSiswa, labelKomponen) {
  const teks = String(raw ?? '').trim();
  if (teks === '') return { ok: true, value: null };
  const angka = Number(teks);
  if (Number.isNaN(angka) || angka < 0 || angka > 100) {
    return {
      ok: false,
      error: `${labelKomponen} untuk ${namaSiswa} harus antara 0 sampai 100 (saat ini: "${teks}").`
    };
  }
  return { ok: true, value: Math.round(angka * 10) / 10 };
}

async function simpanSemuaNilai() {
  return await jalankanDenganAksi('simpan-nilai', async () => {
  const kelas = document.getElementById('nilai-kelas')?.value || '';
  const mapel = document.getElementById('nilai-mapel')?.value || '';
  const { tahunAjaran, semester } = getPeriodeAktif();

  if (!kelas) {
    tampilkanError('Silakan pilih kelas terlebih dahulu.');
    return;
  }
  if (!mapel) {
    tampilkanError('Silakan pilih mata pelajaran terlebih dahulu.');
    return;
  }

  const siswaList = getSiswaKelasNilai();
  const dataUntukSimpan = [];

  for (const s of siswaList) {
    const draft = nilaiDraft.get(s.nis);
    if (!draft) continue;

    const cekTugas = parseSkorOpsional(draft.tugas, s.nama, 'Tugas');
    if (!cekTugas.ok) {
      tampilkanError(cekTugas.error);
      return;
    }
    const cekAsas = parseSkorOpsional(draft.asas, s.nama, 'ASAS');
    if (!cekAsas.ok) {
      tampilkanError(cekAsas.error);
      return;
    }

    if (cekTugas.value === null && cekAsas.value === null) {
      continue;
    }

    const akhir = hitungAkhir(draft.tugas, draft.asas);
    dataUntukSimpan.push({
      siswa: s,
      tugas: cekTugas.value,
      asas: cekAsas.value,
      akhir: Number(akhir),
      exists: Boolean(draft.exists),
      docId: draft.docId || buatIdAman(`${s.nis}_${mapel}_${semester}_${tahunAjaran}`),
      hasTahunAjaran: Boolean(draft.hasTahunAjaran)
    });
  }

  if (dataUntukSimpan.length === 0) {
    tampilkanError('Isi minimal satu nilai (Tugas atau ASAS) sebelum menyimpan.');
    return;
  }

  const btn = document.getElementById('btn-simpan-nilai');
  if (btn) {
    btn.disabled = true;
    btn.textContent = `Menyimpan 0 dari ${dataUntukSimpan.length} siswa...`;
  }

  const { db } = getFirebaseServices();
  const itemsToSave = dataUntukSimpan.map((item) => ({
    nis: item.siswa.nis,
    nama: item.siswa.nama,
    kelas: item.siswa.kelas,
    tugas: item.tugas,
    asas: item.asas,
    akhir: item.akhir,
    exists: item.exists,
    docId: item.docId,
    hasTahunAjaran: item.hasTahunAjaran
  }));

  try {
    const { total, succeededItems, failedItems } = await simpanNilaiBertahap({
      db,
      items: itemsToSave,
      mapel,
      semester,
      tahunAjaran,
      onProgress: (done, totalCount) => {
        if (btn) {
          btn.textContent = `Menyimpan ${done} dari ${totalCount} siswa...`;
        }
      }
    });

    if (succeededItems.length > 0) {
      perbaruiCacheNilaiSetelahSimpan(kelas, mapel, semester, tahunAjaran, succeededItems);
      perbaruiDraftUntukSiswaBerhasil(succeededItems, mapel, semester, tahunAjaran);
      renderInputNilai();
    }

    if (failedItems.length === 0) {
      tampilkanSuksesBesar('Berhasil disimpan ✓');
    } else {
      const daftarGagal = failedItems.map((f) => f.item.nama).join(', ');
      tampilkanError(
        `Tersimpan ${succeededItems.length} dari ${total} siswa. Belum tersimpan: ${daftarGagal}. Coba simpan lagi; jika tetap gagal, hubungi Admin.`
      );
    }
  } catch (error) {
    console.error('Gagal menyimpan nilai kelas:', {
      code: error?.code || 'unknown',
      message: error?.message || String(error)
    });
    try {
      handleFirestoreError(error, OperationType.WRITE, 'nilai');
    } catch (wrapped) {
      tampilkanError(pesanRamahError(wrapped));
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Simpan Semua Nilai';
    }
  }
  });
}

export function initHalamanNilai() {
  document.getElementById('nilai-kelas')?.addEventListener('change', () => muatNilaiUntukFilterSaatIni());
  document.getElementById('nilai-mapel')?.addEventListener('change', () => muatNilaiUntukFilterSaatIni());
  document.getElementById('btn-simpan-nilai')?.addEventListener('click', simpanSemuaNilai);
  document.getElementById('btn-atur-bobot-nilai')?.addEventListener('click', bukaModalBobotNilai);

  document.getElementById('btn-template-nilai-excel')?.addEventListener('click', () => {
    const kelas = document.getElementById('nilai-kelas')?.value || '';
    const mapel = document.getElementById('nilai-mapel')?.value || '';
    const { tahunAjaran, semester } = getPeriodeAktif();
    const siswaList = getSiswaKelasNilai();
    if (!kelas || !mapel || siswaList.length === 0) {
      tampilkanError('Pilih kelas yang memiliki siswa dan mata pelajaran terlebih dahulu.');
      return;
    }
    try {
      const fileName = downloadTemplateNilaiExcel({
        siswaList,
        kelasLabel: kelas,
        mapelLabel: mapel,
        semesterLabel: `${semester}_${tahunAjaran}`
      });
      tampilkanSukses(`Template nilai "${fileName}" berhasil diunduh.`);
    } catch (err) {
      tampilkanError(pesanRamahError(err));
    }
  });

  document.getElementById('input-import-nilai-excel')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const kelas = document.getElementById('nilai-kelas')?.value || '';
    const mapel = document.getElementById('nilai-mapel')?.value || '';
    const { tahunAjaran, semester } = getPeriodeAktif();
    const siswaList = getSiswaKelasNilai();

    if (!kelas || !mapel || siswaList.length === 0) {
      tampilkanError('Pilih kelas yang memiliki siswa dan mata pelajaran sebelum mengimpor Excel.');
      return;
    }

    try {
      tampilkanInfo('Sedang membaca dan memeriksa file Excel nilai...');
      const siswaKelasMap = new Map(siswaList.map((s) => [s.nis, s]));
      const { allRows, validRows, invalidRows } = await parseNilaiExcelFile(file, {
        siswaKelasMap,
        bobot: bobotNilai
      });

      previewNilaiState = {
        fileName: file.name,
        kelas,
        mapel,
        semester,
        tahunAjaran,
        allRows,
        validRows,
        invalidRows
      };
      renderPratinjauImportNilai();
    } catch (error) {
      tampilkanError(pesanRamahError(error));
    }
  });
}

export function resetStateAplikasi() {
  bobotNilai = { tugas: 60, asas: 40 };
  bobotSudahDimuat = false;
  cacheNilaiPerScope.clear();
  hapusCachePrefix('nilai_scope:');
  semuaNilaiCache = [];
  nilaiDraft = new Map();
  previewNilaiState = null;

  const panel = document.getElementById('nilai-import-preview-panel');
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = '';
  }
  const container = document.getElementById('nilai-container');
  if (container) container.innerHTML = '';
  const saveBar = document.getElementById('nilai-save-bar');
  if (saveBar) saveBar.hidden = true;
  const excelActions = document.getElementById('nilai-excel-actions');
  if (excelActions) excelActions.hidden = true;
  const kelasSelect = document.getElementById('nilai-kelas');
  if (kelasSelect) kelasSelect.value = '';
  const mapelSelect = document.getElementById('nilai-mapel');
  if (mapelSelect) mapelSelect.innerHTML = '<option value="">Pilih Mata Pelajaran</option>';
  perbaruiTampilanBobot();
}
