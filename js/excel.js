// ==========================================================================
// Modul Excel (SheetJS lokal)
// Mengurus unduh template siswa, validasi + pratinjau unggah Excel,
// serta unduh rekap absen dan rekap nilai.
// ==========================================================================

import { APP_NAME, APP_SHORT_NAME, SEKOLAH } from './config.js';

const MAX_EXCEL_SIZE_BYTES = 5 * 1024 * 1024;
const FORMAT_EXCEL_RE = /\.(xlsx|xls|csv)$/i;

export function resetStateAplikasi() {
  // Modul excel tidak menyimpan cache persisten antar-akun; disediakan agar pembersihan seragam
}

function buatErrorRamah(pesan) {
  const err = new Error(pesan);
  err.isFriendly = true;
  err.friendlyMessage = pesan;
  return err;
}

function validasiFileExcel(file) {
  if (!file) {
    throw buatErrorRamah('File belum dipilih. Silakan pilih file Excel terlebih dahulu.');
  }
  const namaFile = String(file.name || '').trim();
  if (!FORMAT_EXCEL_RE.test(namaFile)) {
    throw buatErrorRamah(
      'Format file tidak didukung. Gunakan file dengan akhiran .xlsx, .xls, atau .csv saja.'
    );
  }
  if (Number(file.size || 0) > MAX_EXCEL_SIZE_BYTES) {
    throw buatErrorRamah(
      'Ukuran file terlalu besar (lebih dari 5 MB). Kurangi isi atau ukuran file lalu unggah ulang.'
    );
  }
}

function bacaWorkbookAman(XLSX, buffer) {
  try {
    return XLSX.read(buffer, { type: 'array' });
  } catch {
    throw buatErrorRamah(
      'File tidak dapat dibaca sebagai tabel Excel. Pastikan file tidak rusak dan tidak dikunci kata sandi.'
    );
  }
}

function tulisWorkbookAman(XLSX, wb, fileName) {
  try {
    XLSX.writeFile(wb, fileName);
  } catch {
    throw buatErrorRamah('Gagal membuat atau mengunduh file Excel. Silakan coba lagi.');
  }
}

function pastikanSheetJS() {
  if (typeof window.XLSX === 'undefined') {
    throw buatErrorRamah(
      'Fitur Excel belum termuat sempurna. Silakan muat ulang halaman lalu coba lagi.'
    );
  }
  return window.XLSX;
}

const BULAN_SINGKAT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des'
];

function bersihkanNamaFile(teks) {
  return String(teks || 'data')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function formatTanggalCetakDefault() {
  const now = new Date();
  const bulanPanjang = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember'
  ];
  return `${now.getDate()} ${bulanPanjang[now.getMonth()] || ''} ${now.getFullYear()}`;
}

function formatKelasNamaFile(kelasRaw, kelasLabel) {
  const raw = String(kelasRaw || '').trim();
  if (raw) {
    return `Kelas${bersihkanNamaFile(raw)}`;
  }
  const label = String(kelasLabel || '').trim();
  if (label && !/semua/i.test(label)) {
    const cleaned = label.replace(/^kelas\s*/i, '');
    return `Kelas${bersihkanNamaFile(cleaned)}`;
  }
  return 'SemuaKelas';
}

function formatPeriodeAbsenNamaFile({ periodeMode, bulanRaw, tahunRaw, periodeLabel }) {
  if (periodeMode === 'ganjil') {
    return tahunRaw ? `Smt1_${bersihkanNamaFile(tahunRaw)}` : 'Smt1';
  }
  if (periodeMode === 'genap') {
    return tahunRaw ? `Smt2_${bersihkanNamaFile(tahunRaw)}` : 'Smt2';
  }
  if (/^\d{4}-\d{2}$/.test(String(bulanRaw || ''))) {
    const [yyyy, mm] = String(bulanRaw).split('-');
    const singkatan = BULAN_SINGKAT[Number(mm) - 1] || mm;
    return `${singkatan}${yyyy}`;
  }
  return bersihkanNamaFile(periodeLabel || 'Periode');
}

function formatSemesterNamaFile(semesterRaw, semesterLabel) {
  const val = String(semesterRaw || semesterLabel || '').trim();
  if (/ganjil/i.test(val)) return 'Smt1';
  if (/genap/i.test(val)) return 'Smt2';
  if (!val || /semua/i.test(val)) return 'SemuaSmt';
  return bersihkanNamaFile(val);
}

function hitungLebarKolomOtomatis(sheetData, { headerRowIndex = 4, minWidth = 8, maxWidth = 42 } = {}) {
  const numCols = Math.max(
    ...sheetData.map((row) => (Array.isArray(row) ? row.length : 0)),
    1
  );
  const widths = new Array(numCols).fill(minWidth);

  for (let r = headerRowIndex; r < sheetData.length; r += 1) {
    const row = sheetData[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < numCols; c += 1) {
      const cellText = String(row[c] ?? '');
      const needed = cellText.length + 3;
      if (needed > widths[c]) {
        widths[c] = needed;
      }
    }
  }

  return widths.map((w) => ({ wch: Math.min(maxWidth, Math.max(minWidth, w)) }));
}

export function exportRekapAbsenExcel({
  rows,
  kelasRaw = '',
  kelasLabel,
  periodeLabel,
  periodeMode = 'bulan',
  bulanRaw = '',
  tahunRaw = '',
  tanggalCetakLabel = '',
  stats
}) {
  const XLSX = pastikanSheetJS();
  const tglCetak = tanggalCetakLabel || formatTanggalCetakDefault();

  const headerRow = [
    'No',
    'NIS',
    'Nama Siswa',
    'Kelas',
    'Hadir (H)',
    'Sakit (S)',
    'Izin (I)',
    'Alpa (A)',
    'Total Hari',
    'Kehadiran (%)',
    'Keterangan'
  ];

  const sheetData = [
    [APP_NAME],
    ['REKAP KEHADIRAN SISWA'],
    [`Kelas: ${kelasLabel || 'Semua Kelas'} | Periode: ${periodeLabel || '-'} | Tanggal Cetak: ${tglCetak}`],
    [],
    headerRow
  ];

  rows.forEach((row, index) => {
    const keterangan =
      row.total === 0
        ? 'Belum ada data'
        : row.kurangDari80
        ? 'Di bawah 80% (Perlu Perhatian)'
        : 'Baik';
    sheetData.push([
      index + 1,
      row.nis,
      row.nama,
      row.kelas,
      row.H,
      row.S,
      row.I,
      row.A,
      row.total,
      row.total > 0 ? `${row.persen}%` : '-',
      keterangan
    ]);
  });

  if (stats) {
    sheetData.push([]);
    sheetData.push(['Ringkasan', '', `Total Siswa: ${stats.totalSiswa}`, '', `Rata-rata Kehadiran: ${stats.rataPersen !== null ? `${stats.rataPersen}%` : '-'}`]);
    sheetData.push(['', '', `Siswa Kehadiran < 80%: ${stats.jumlahKurang80} siswa`]);
  }

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  const lastCol = headerRow.length - 1;
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: lastCol } }
  ];
  ws['!cols'] = hitungLebarKolomOtomatis(sheetData, { headerRowIndex: 4 });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rekap Absen');

  const kelasPart = formatKelasNamaFile(kelasRaw, kelasLabel);
  const periodePart = formatPeriodeAbsenNamaFile({
    periodeMode,
    bulanRaw,
    tahunRaw,
    periodeLabel
  });
  const fileName = `Rekap-Absen_${kelasPart}_${periodePart}.xlsx`;
  tulisWorkbookAman(XLSX, wb, fileName);
  return fileName;
}

export function exportRekapNilaiExcel({
  rows,
  kelasRaw = '',
  kelasLabel,
  mapelRaw = '',
  mapelLabel,
  tahunAjaran = '',
  semesterRaw = '',
  semesterLabel,
  tanggalCetakLabel = '',
  kkm = 75,
  stats
}) {
  const XLSX = pastikanSheetJS();
  const tglCetak = tanggalCetakLabel || formatTanggalCetakDefault();
  const periodeTeks = tahunAjaran
    ? `TA ${tahunAjaran} · Semester ${semesterRaw || '-'}`
    : semesterRaw
    ? `Semester ${semesterRaw}`
    : semesterLabel || 'Semua Semester';

  const headerRow = [
    'Peringkat',
    'NIS',
    'Nama Siswa',
    'Kelas',
    'Mata Pelajaran',
    'Semester',
    'Tugas',
    'ASAS',
    'Nilai Akhir',
    'Predikat',
    `Status KKM (${kkm})`
  ];

  const sheetData = [
    [APP_NAME],
    ['REKAP NILAI SISWA'],
    [
      `Kelas: ${kelasLabel || 'Semua Kelas'} | Mapel: ${
        mapelLabel || 'Semua Mapel'
      } | Periode: ${periodeTeks} | KKM: ${kkm} | Tanggal Cetak: ${tglCetak}`
    ],
    [],
    headerRow
  ];

  rows.forEach((row) => {
    const statusKkm =
      row.akhir === null || row.akhir === undefined
        ? 'Belum Dinilai'
        : row.diBawahKkm
        ? `Di Bawah KKM (< ${kkm})`
        : 'Tuntas';
    sheetData.push([
      row.peringkat !== null && row.peringkat !== undefined ? row.peringkat : '-',
      row.nis,
      row.nama,
      row.kelas,
      row.mapel || '-',
      row.semester || '-',
      row.tugas ?? '-',
      row.asas ?? '-',
      row.akhir ?? '-',
      row.predikat,
      statusKkm
    ]);
  });

  if (stats) {
    sheetData.push([]);
    sheetData.push([
      'Statistik Kelas',
      '',
      `Rata-rata: ${stats.rataRata !== null ? stats.rataRata : '-'}`,
      '',
      `Tertinggi: ${stats.tertinggi !== null ? `${stats.tertinggi} (${stats.namaTertinggi})` : '-'}`,
      '',
      `Terendah: ${stats.terendah !== null ? `${stats.terendah} (${stats.namaTerendah})` : '-'}`
    ]);
    sheetData.push(['', '', `Siswa di Bawah KKM (< ${kkm}): ${stats.jumlahDiBawahKkm} siswa`]);
  }

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  const lastCol = headerRow.length - 1;
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: lastCol } }
  ];
  ws['!cols'] = hitungLebarKolomOtomatis(sheetData, { headerRowIndex: 4 });

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rekap Nilai');

  const kelasPart = formatKelasNamaFile(kelasRaw, kelasLabel);
  const mapelPart = bersihkanNamaFile(mapelRaw || (/semua/i.test(mapelLabel || '') ? 'SemuaMapel' : mapelLabel) || 'SemuaMapel');
  const taPart = tahunAjaran ? `_${bersihkanNamaFile(tahunAjaran)}` : '';
  const smtPart = formatSemesterNamaFile(semesterRaw, semesterLabel);
  const fileName = `Rekap-Nilai_${kelasPart}_${mapelPart}${taPart}_${smtPart}.xlsx`;
  tulisWorkbookAman(XLSX, wb, fileName);
  return fileName;
}

function buatNamaSheetExcelAman(rawName, usedLowerSet = new Set()) {
  let bersih = String(rawName || 'Kelas')
    .replace(/[\x00-\x1F\\/?*\[\]:]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '');
  if (!bersih) bersih = 'Kelas';

  let kandidat = bersih.slice(0, 31).replace(/'+$/g, '').trim() || 'Kelas';
  let counter = 2;
  while (usedLowerSet.has(kandidat.toLowerCase())) {
    const suffix = `_${counter}`;
    const maxBaseLen = Math.max(1, 31 - suffix.length);
    kandidat = `${bersih.slice(0, maxBaseLen).replace(/'+$/g, '').trim() || 'Kelas'}${suffix}`;
    counter += 1;
  }
  usedLowerSet.add(kandidat.toLowerCase());
  return kandidat;
}

function formatSelNilaiExcel(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isNaN(num) ? null : num;
}

export function exportRekapNilaiPerKelasExcel({
  kelasRaw = '',
  kelasLabel = '',
  mapelRaw = '',
  mapelLabel = '',
  tahunAjaran = '',
  semester = '',
  kkm = 75,
  mapelList = [],
  classSheets = [],
  tanggalCetakLabel = ''
}) {
  const XLSX = pastikanSheetJS();
  const tglCetak = tanggalCetakLabel || formatTanggalCetakDefault();
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set();

  classSheets.forEach(({ kelas, waliKelas = '', siswaList = [], nilaiMap = new Map() }) => {
    const headerRow = ['No', 'NIS', 'Nama Siswa', ...mapelList];
    const totalCols = Math.max(headerRow.length, 3);
    const lastCol = totalCols - 1;
    const judulKelas = /^kelas\s+/i.test(String(kelas || '')) ? String(kelas) : `Kelas ${kelas}`;

    const sheetData = [
      [APP_NAME],
      [`REKAP NILAI SISWA — ${judulKelas.toUpperCase()}`],
      [`Wali Kelas: ${String(waliKelas || '').trim() || '-'}`],
      [`TA ${tahunAjaran || '-'} · Semester ${semester || '-'} | KKM: ${kkm} | Tanggal Cetak: ${tglCetak}`],
      [],
      headerRow
    ];

    siswaList.forEach((s, idx) => {
      const row = [idx + 1, s.nis || '', s.nama || ''];
      mapelList.forEach((mapel) => {
        const val = nilaiMap.get(`${s.nis}\u0000${mapel}`);
        row.push(formatSelNilaiExcel(val));
      });
      sheetData.push(row);
    });

    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    ws['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } },
      { s: { r: 2, c: 0 }, e: { r: 2, c: lastCol } },
      { s: { r: 3, c: 0 }, e: { r: 3, c: lastCol } }
    ];

    const maxNisLen = siswaList.reduce(
      (max, s) => Math.max(max, String(s.nis || '').length),
      3
    );
    const maxNamaLen = siswaList.reduce(
      (max, s) => Math.max(max, String(s.nama || '').length),
      10
    );

    const cols = [
      { wch: 6 },
      { wch: Math.min(24, Math.max(12, maxNisLen + 3)) },
      { wch: Math.min(42, Math.max(24, maxNamaLen + 3)) }
    ];
    mapelList.forEach((mapel) => {
      cols.push({ wch: Math.min(28, Math.max(12, String(mapel || '').length + 3)) });
    });
    ws['!cols'] = cols;

    const sheetName = buatNamaSheetExcelAman(judulKelas, usedSheetNames);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  });

  const kelasPart = formatKelasNamaFile(kelasRaw, kelasLabel);
  const mapelPart = bersihkanNamaFile(
    mapelRaw || (/semua/i.test(mapelLabel || '') ? 'SemuaMapel' : mapelLabel) || 'SemuaMapel'
  );
  const taPart = tahunAjaran ? `_${bersihkanNamaFile(tahunAjaran)}` : '';
  const smtPart = formatSemesterNamaFile(semester, semester);
  const fileName = `Rekap-Nilai_${kelasPart}_${mapelPart}${taPart}_${smtPart}.xlsx`;
  tulisWorkbookAman(XLSX, wb, fileName);
  return fileName;
}

export function exportRekapNilaiSemuaKelasExcel({
  tahunAjaran = '',
  semester = '',
  classSheets = [],
  mapelList = [],
  tanggalCetakLabel = ''
}) {
  const XLSX = pastikanSheetJS();
  const tglCetak = tanggalCetakLabel || formatTanggalCetakDefault();
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set();

  classSheets.forEach(({ kelas, siswaList = [], nilaiMap = new Map() }) => {
    const headerGroupRow = ['No', 'NIS', 'Nama'];
    const headerSubRow = ['', '', ''];

    mapelList.forEach((mapel) => {
      headerGroupRow.push(mapel, '', '');
      headerSubRow.push('Tugas', 'ASAS', 'Nilai Akhir');
    });

    const totalCols = Math.max(headerGroupRow.length, 3);
    const lastCol = totalCols - 1;
    const judulKelas = /^kelas\s+/i.test(String(kelas || '')) ? String(kelas) : `Kelas ${kelas}`;

    const sheetData = [
      [APP_NAME],
      [`REKAP NILAI SEMUA MATA PELAJARAN — ${judulKelas.toUpperCase()}`],
      [`Tahun Ajaran: ${tahunAjaran || '-'} | Semester: ${semester || '-'} | Tanggal Cetak: ${tglCetak}`],
      [],
      headerGroupRow,
      headerSubRow
    ];

    siswaList.forEach((s, idx) => {
      const row = [idx + 1, s.nis || '', s.nama || ''];
      mapelList.forEach((mapel) => {
        const rec = nilaiMap.get(`${s.nis}\u0000${mapel}`);
        if (!rec) {
          row.push(null, null, null);
        } else {
          row.push(
            formatSelNilaiExcel(rec.tugas),
            formatSelNilaiExcel(rec.asas),
            formatSelNilaiExcel(rec.akhir)
          );
        }
      });
      sheetData.push(row);
    });

    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    const merges = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } },
      { s: { r: 2, c: 0 }, e: { r: 2, c: lastCol } },
      { s: { r: 4, c: 0 }, e: { r: 5, c: 0 } },
      { s: { r: 4, c: 1 }, e: { r: 5, c: 1 } },
      { s: { r: 4, c: 2 }, e: { r: 5, c: 2 } }
    ];

    mapelList.forEach((_, mIdx) => {
      const startCol = 3 + mIdx * 3;
      merges.push({ s: { r: 4, c: startCol }, e: { r: 4, c: startCol + 2 } });
    });
    ws['!merges'] = merges;

    const maxNamaLen = siswaList.reduce(
      (max, s) => Math.max(max, String(s.nama || '').length),
      16
    );
    const maxNisLen = siswaList.reduce(
      (max, s) => Math.max(max, String(s.nis || '').length),
      10
    );
    const cols = [
      { wch: 6 },
      { wch: Math.min(24, Math.max(12, maxNisLen + 3)) },
      { wch: Math.min(42, Math.max(24, maxNamaLen + 3)) }
    ];
    mapelList.forEach((mapel) => {
      const perColMin = Math.max(10, Math.ceil((String(mapel || '').length + 4) / 3));
      cols.push({ wch: perColMin }, { wch: perColMin }, { wch: Math.max(12, perColMin) });
    });
    ws['!cols'] = cols;

    const rawSheetTitle = /^kelas\s+/i.test(String(kelas || '')) ? String(kelas) : `Kelas ${kelas}`;
    const sheetName = buatNamaSheetExcelAman(rawSheetTitle, usedSheetNames);
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  });

  const taPart = bersihkanNamaFile(tahunAjaran || 'Periode');
  const smtPart = formatSemesterNamaFile(semester, semester);
  const fileName = `Rekap-Nilai-Semua-Kelas_${taPart}_${smtPart}.xlsx`;
  tulisWorkbookAman(XLSX, wb, fileName);
  return fileName;
}

export function downloadTemplateSiswaExcel(daftarKelas = []) {
  const XLSX = pastikanSheetJS();

  const k1 = daftarKelas[0] || '7A';
  const k2 = daftarKelas[1] || '7B';

  const sheetData = [
    ['NIS', 'Nama', 'Kelas', 'JK'],
    ['2026001', 'Ahmad Fauzi', k1, 'L'],
    ['2026002', 'Aisyah Putri Ramadhani', k1, 'P'],
    ['2026003', 'Muhammad Rizky', k2, 'L'],
    ['2026004', 'Fatimah Azzahra', k2, 'P']
  ];

  const petunjukData = [
    ['Kolom', 'Aturan Pengisian', 'Contoh'],
    ['NIS', 'Wajib diisi, unik (tidak boleh ganda), hanya huruf/angka/-/_ tanpa spasi/titik, maks. 30 karakter.', '2026001'],
    ['Nama', 'Wajib diisi, nama lengkap siswa (maks. 100 karakter).', 'Ahmad Fauzi'],
    ['Kelas', 'Wajib diisi. Spasi dirapikan otomatis (7 a -> 7A). Kelas yang belum ada akan dibuat otomatis saat disimpan.', '7A'],
    ['JK', 'Wajib diisi huruf L (Laki-laki) atau P (Perempuan).', 'L'],
    ['Catatan', 'Ukuran file maksimal 5 MB dengan format .xlsx, .xls, atau .csv.', '']
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [{ wch: 16 }, { wch: 30 }, { wch: 10 }, { wch: 8 }];

  const wsPetunjuk = XLSX.utils.aoa_to_sheet(petunjukData);
  wsPetunjuk['!cols'] = [{ wch: 14 }, { wch: 76 }, { wch: 18 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data Siswa');
  XLSX.utils.book_append_sheet(wb, wsPetunjuk, 'Petunjuk');
  tulisWorkbookAman(XLSX, wb, `Template_Data_Siswa_${bersihkanNamaFile(APP_SHORT_NAME)}.xlsx`);
}

function cariKolom(row, kandidat) {
  const keys = Object.keys(row);
  for (const key of keys) {
    const normalized = key.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (kandidat.includes(normalized)) {
      return row[key];
    }
  }
  return undefined;
}

function normalisasiJk(raw) {
  const teks = String(raw || '').trim().toUpperCase();
  if (!teks) return '';
  if (teks === 'L' || teks === 'LAKI-LAKI' || teks === 'LAKILAKI' || teks === 'PRIA') return 'L';
  if (teks === 'P' || teks === 'PEREMPUAN' || teks === 'WANITA' || teks === 'W') return 'P';
  return '__INVALID__';
}

function normalisasiNamaKelas(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

export async function parseSiswaExcelFile(file, { kelasValidList = [], existingNisSet = new Set() } = {}) {
  const XLSX = pastikanSheetJS();
  validasiFileExcel(file);
  const buffer = await file.arrayBuffer();
  const workbook = bacaWorkbookAman(XLSX, buffer);

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw buatErrorRamah(
      'File Excel terlihat kosong. Pastikan ada lembar kerja berisi daftar siswa.'
    );
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  if (!rawRows.length) {
    throw buatErrorRamah('Tidak ada baris data siswa yang ditemukan di dalam file Excel.');
  }

  const kelasMap = new Map();
  kelasValidList.forEach((k) => {
    const norm = normalisasiNamaKelas(k);
    if (norm) kelasMap.set(norm, String(k).trim());
  });

  // Tahap 1: Baca setiap baris dan hitung kemunculan NIS untuk mendeteksi NIS ganda
  const kemunculanNis = new Map(); // nis -> array of barisKe
  const parsed = rawRows.map((raw, idx) => {
    const barisKe = idx + 2;
    const rawNis = cariKolom(raw, ['nis', 'nisn', 'nomorinduk', 'noinduk']);
    const rawNama = cariKolom(raw, ['nama', 'namasiswa', 'namalengkap']);
    const rawKelas = cariKolom(raw, ['kelas', 'rombel']);
    const rawJk = cariKolom(raw, ['jk', 'jeniskelamin', 'lp', 'kelamin', 'gender']);

    const nis = String(rawNis ?? '').trim();
    const nama = String(rawNama ?? '').trim().slice(0, 100);
    const kelasNorm = normalisasiNamaKelas(rawKelas);
    const kelasCocok = kelasMap.get(kelasNorm) || '';
    const jk = normalisasiJk(rawJk);

    if (nis) {
      if (!kemunculanNis.has(nis)) kemunculanNis.set(nis, []);
      kemunculanNis.get(nis).push(barisKe);
    }

    return {
      barisKe,
      nis,
      nama,
      kelas: kelasCocok || kelasNorm,
      kelasNorm,
      kelasBaru: Boolean(kelasNorm && !kelasMap.has(kelasNorm)),
      jk,
      rawJk: String(rawJk ?? '').trim()
    };
  });

  // Tahap 2: Validasi lengkap per baris (kelas baru otomatis dibuat, bukan error)
  const allRows = parsed.map((row) => {
    const masalah = [];

    if (!row.nis) {
      masalah.push('Kolom NIS kosong');
    } else {
      if (!/^[a-zA-Z0-9_-]+$/.test(row.nis)) {
        masalah.push('NIS hanya boleh huruf, angka, - atau _ (tanpa spasi/titik)');
      }
      if (row.nis.length > 30) {
        masalah.push('NIS terlalu panjang (maks. 30 karakter)');
      }
    }

    if (!row.nama) {
      masalah.push('Kolom Nama kosong');
    }

    if (!row.kelasNorm) {
      masalah.push('Kolom Kelas kosong');
    } else {
      if (!/^[a-zA-Z0-9_-]+$/.test(row.kelasNorm)) {
        masalah.push(`Nama kelas "${row.kelasNorm}" hanya boleh huruf, angka, - atau _`);
      }
      if (row.kelasNorm.length > 20) {
        masalah.push('Nama kelas terlalu panjang (maks. 20 karakter)');
      }
    }

    if (!row.jk) {
      masalah.push('Kolom JK kosong (isi L atau P)');
    } else if (row.jk === '__INVALID__') {
      masalah.push(`JK "${row.rawJk}" tidak valid (isi L atau P)`);
    }

    if (row.nis) {
      const barisSama = kemunculanNis.get(row.nis) || [];
      if (barisSama.length > 1) {
        const barisLain = barisSama.filter((b) => b !== row.barisKe);
        masalah.push(`NIS ganda di file Excel (sama dengan baris ${barisLain.join(', ')})`);
      }
      if (existingNisSet.has(row.nis)) {
        masalah.push('NIS sudah terdaftar di Data Siswa sekolah');
      }
    }

    return {
      barisKe: row.barisKe,
      nis: row.nis,
      nama: row.nama,
      kelas: row.kelas,
      kelasBaru: row.kelasBaru,
      jk: row.jk === '__INVALID__' ? row.rawJk : row.jk,
      valid: masalah.length === 0,
      alasanError: masalah.join('; ')
    };
  });

  const validRows = allRows.filter((r) => r.valid);
  const invalidRows = allRows.filter((r) => !r.valid);

  // Hitung kelas baru yang akan dibuat otomatis dari baris yang valid
  const kelasBaruCountMap = new Map();
  validRows.forEach((r) => {
    if (r.kelasBaru && r.kelas) {
      kelasBaruCountMap.set(r.kelas, (kelasBaruCountMap.get(r.kelas) || 0) + 1);
    }
  });
  const kelasBaruList = Array.from(kelasBaruCountMap.entries())
    .map(([nama, jumlahSiswa]) => ({ nama, jumlahSiswa }))
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));

  return { allRows, validRows, invalidRows, kelasBaruList };
}

export function downloadTemplateNilaiExcel({
  siswaList = [],
  kelasLabel = '7A',
  mapelLabel = 'Mapel',
  semesterLabel = 'Ganjil'
} = {}) {
  const XLSX = pastikanSheetJS();

  const sheetData = [['NIS', 'Nama', 'Tugas', 'ASAS']];

  if (siswaList.length > 0) {
    siswaList.forEach((s) => {
      sheetData.push([s.nis, s.nama, '', '']);
    });
  } else {
    sheetData.push(['2026001', 'Ahmad Fauzi', 85, 88]);
    sheetData.push(['2026002', 'Aisyah Putri Ramadhani', 90, 92]);
  }

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [{ wch: 16 }, { wch: 30 }, { wch: 12 }, { wch: 12 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Nilai Siswa');
  const fileName = `Template_Nilai_${bersihkanNamaFile(kelasLabel)}_${bersihkanNamaFile(
    mapelLabel
  )}_${bersihkanNamaFile(semesterLabel)}.xlsx`;
  tulisWorkbookAman(XLSX, wb, fileName);
  return fileName;
}

function hitungAkhirExcel(tugas, asas, bobot) {
  const pasangan = [
    { val: tugas, w: Number(bobot?.tugas ?? 60) },
    { val: asas, w: Number(bobot?.asas ?? 40) }
  ].filter((p) => p.val !== null);

  if (pasangan.length === 0) return null;
  const totalBobot = pasangan.reduce((acc, p) => acc + p.w, 0);
  if (totalBobot <= 0) {
    const sum = pasangan.reduce((acc, p) => acc + p.val, 0);
    return Math.round((sum / pasangan.length) * 10) / 10;
  }
  const weighted = pasangan.reduce((acc, p) => acc + p.val * p.w, 0);
  return Math.round((weighted / totalBobot) * 10) / 10;
}

function parseNilaiSel(raw, label) {
  const teks = String(raw ?? '').trim();
  if (teks === '') return { ok: true, value: null };
  const normalized = teks.replace(',', '.');
  const num = Number(normalized);
  if (Number.isNaN(num) || num < 0 || num > 100) {
    return {
      ok: false,
      error: `${label} harus antara 0 sampai 100 (saat ini: "${teks}")`
    };
  }
  return { ok: true, value: Math.round(num * 10) / 10 };
}

export async function parseNilaiExcelFile(
  file,
  { siswaKelasMap = new Map(), bobot = { tugas: 60, asas: 40 } } = {}
) {
  const XLSX = pastikanSheetJS();
  validasiFileExcel(file);
  const buffer = await file.arrayBuffer();
  const workbook = bacaWorkbookAman(XLSX, buffer);

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw buatErrorRamah(
      'File Excel terlihat kosong. Pastikan ada lembar kerja berisi nilai siswa.'
    );
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

  if (!rawRows.length) {
    throw buatErrorRamah('Tidak ada baris data nilai yang ditemukan di dalam file Excel.');
  }

  const kemunculanNis = new Map();
  const parsed = rawRows.map((raw, idx) => {
    const barisKe = idx + 2;
    const rawNis = cariKolom(raw, ['nis', 'nisn', 'nomorinduk', 'noinduk']);
    const rawNama = cariKolom(raw, ['nama', 'namasiswa', 'namalengkap']);
    const rawTugas = cariKolom(raw, ['tugas', 'nilaitugas']);
    const rawAsas = cariKolom(raw, ['asas', 'pas', 'nilaiasas', 'nilaipas', 'asesmensumatifakhirsemester']);

    const nis = String(rawNis ?? '').trim();
    const namaFile = String(rawNama ?? '').trim();

    if (nis) {
      if (!kemunculanNis.has(nis)) kemunculanNis.set(nis, []);
      kemunculanNis.get(nis).push(barisKe);
    }

    return { barisKe, nis, namaFile, rawTugas, rawAsas };
  });

  const allRows = parsed.map((row) => {
    const masalah = [];
    const siswa = row.nis ? siswaKelasMap.get(row.nis) : null;

    if (!row.nis) {
      masalah.push('Kolom NIS kosong');
    } else if (!siswa) {
      masalah.push(`NIS "${row.nis}" tidak terdaftar di kelas ini`);
    }

    if (row.nis) {
      const dups = kemunculanNis.get(row.nis) || [];
      if (dups.length > 1) {
        const lain = dups.filter((b) => b !== row.barisKe);
        masalah.push(`NIS ganda di file Excel (sama dengan baris ${lain.join(', ')})`);
      }
    }

    const cekTugas = parseNilaiSel(row.rawTugas, 'Tugas');
    const cekAsas = parseNilaiSel(row.rawAsas, 'ASAS');

    if (!cekTugas.ok) masalah.push(cekTugas.error);
    if (!cekAsas.ok) masalah.push(cekAsas.error);

    if (
      cekTugas.ok &&
      cekAsas.ok &&
      cekTugas.value === null &&
      cekAsas.value === null
    ) {
      masalah.push('Isi minimal satu nilai (Tugas atau ASAS)');
    }

    const valid = masalah.length === 0;
    const akhir = valid ? hitungAkhirExcel(cekTugas.value, cekAsas.value, bobot) : null;

    return {
      barisKe: row.barisKe,
      nis: row.nis,
      nama: siswa?.nama || row.namaFile || '-',
      tugas: cekTugas.ok ? cekTugas.value : String(row.rawTugas ?? '').trim(),
      asas: cekAsas.ok ? cekAsas.value : String(row.rawAsas ?? '').trim(),
      akhir,
      valid,
      alasanError: masalah.join('; ')
    };
  });

  const validRows = allRows.filter((r) => r.valid);
  const invalidRows = allRows.filter((r) => !r.valid);
  return { allRows, validRows, invalidRows };
}

export function downloadTemplateGuruExcel(daftarKelas = [], daftarMapel = []) {
  const XLSX = pastikanSheetJS();

  const k1 = daftarKelas[0] || '7A';
  const k2 = daftarKelas[1] || '7B';
  const m1 = daftarMapel[0] || 'Matematika';
  const m2 = daftarMapel[1] || 'Informatika';

  const sheetData = [
    ['Nama', 'Email', 'Peran', 'Kelas Diampu', 'Mata Pelajaran', 'Kelas Perwalian'],
    ['Ibu Siti Rahmawati, S.Pd', 'siti.rahmawati@gmail.com', 'Guru', `${k1}, ${k2}`, m1, ''],
    ['Bapak Ahmad Hidayat, M.Pd', 'ahmad.hidayat@gmail.com', 'Guru', `${k1}, ${k2}`, `${m1}, ${m2}`, k2],
    ['Ibu Nurul Aini, S.Pd', 'nurul.aini@gmail.com', 'Wali Kelas', '', '', k1]
  ];

  const petunjukData = [
    ['Kolom', 'Aturan Pengisian', 'Contoh'],
    ['Nama', 'Wajib diisi, nama lengkap guru atau wali kelas (maks. 100 karakter).', 'Ibu Siti Rahmawati, S.Pd'],
    ['Email', 'Wajib diisi, alamat email Google aktif (Gmail/belajar.id) untuk login. Maks. 120 karakter, tidak boleh ganda.', 'siti.rahmawati@gmail.com'],
    ['Peran', 'Isi "Guru" (bisa sekaligus menjadi wali kelas jika Kelas Perwalian diisi) atau "Wali Kelas" (hanya melihat rekap).', 'Guru'],
    ['Kelas Diampu', 'Wajib untuk Guru. Pisahkan dengan koma (maks. 20 kelas). Kelas baru dibuat otomatis. Kosongkan untuk Wali Kelas.', '7A, 7B, 8A'],
    ['Mata Pelajaran', 'Wajib untuk Guru. Pisahkan dengan koma (maks. 20 mapel). Mapel baru dibuat otomatis. Kosongkan untuk Wali Kelas.', 'Matematika, Informatika'],
    ['Kelas Perwalian', 'Wajib untuk Wali Kelas (1 nama kelas). Isi Kelas Perwalian bila guru ini juga wali kelas. Peran tetap Guru. Kelas baru dibuat otomatis.', k1],
    ['Catatan', 'Tidak ada kata sandi di file Excel. Guru cukup tekan "Masuk dengan Akun Google" saat login pertama. Maks. 200 baris & 5 MB.', '']
  ];

  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  ws['!cols'] = [{ wch: 28 }, { wch: 28 }, { wch: 13 }, { wch: 18 }, { wch: 26 }, { wch: 16 }];

  const wsPetunjuk = XLSX.utils.aoa_to_sheet(petunjukData);
  wsPetunjuk['!cols'] = [{ wch: 18 }, { wch: 92 }, { wch: 26 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data Guru');
  XLSX.utils.book_append_sheet(wb, wsPetunjuk, 'Petunjuk');
  const fileName = `Template_Data_Guru_${bersihkanNamaFile(APP_SHORT_NAME)}.xlsx`;
  tulisWorkbookAman(XLSX, wb, fileName);
  return fileName;
}

function normalisasiPeranGuruExcel(raw) {
  const teks = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!teks) return '';
  if (teks === 'guru' || teks === 'guru mapel' || teks === 'guru mata pelajaran') return 'guru';
  if (teks === 'wali kelas' || teks === 'walikelas' || teks === 'wali_kelas') return 'wali_kelas';
  return '__INVALID__';
}

export async function parseGuruExcelFile(
  file,
  {
    existingEmailsSet = new Set(),
    existingInviteEmailsSet = new Set(),
    existingWaliMap = new Map(),
    kelasValidList = [],
    mapelValidList = []
  } = {}
) {
  const XLSX = pastikanSheetJS();
  validasiFileExcel(file);
  const buffer = await file.arrayBuffer();
  const workbook = bacaWorkbookAman(XLSX, buffer);

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw buatErrorRamah(
      'File Excel terlihat kosong. Pastikan ada lembar kerja berisi daftar guru.'
    );
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawRowsAll = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  const rawRows = rawRowsAll
    .map((raw, idx) => ({ raw, barisKe: idx + 2 }))
    .filter(({ raw }) => Object.values(raw).some((v) => String(v ?? '').trim() !== ''));

  if (!rawRows.length) {
    throw buatErrorRamah('Tidak ada baris data guru yang ditemukan di dalam file Excel.');
  }
  if (rawRows.length > 200) {
    throw buatErrorRamah(
      `Jumlah baris terlalu banyak (${rawRows.length} baris). Maksimal 200 data guru per unggahan.`
    );
  }

  const kelasMap = new Map();
  kelasValidList.forEach((k) => {
    const norm = normalisasiNamaKelas(k);
    if (norm) kelasMap.set(norm, String(k).trim());
  });

  const mapelMap = new Map();
  mapelValidList.forEach((m) => {
    const clean = String(m || '').trim();
    if (clean) mapelMap.set(clean.toLowerCase(), clean);
  });

  const kemunculanEmail = new Map();
  const kemunculanWaliKelas = new Map();

  const parsed = rawRows.map(({ raw, barisKe }) => {
    const rawNama = cariKolom(raw, ['nama', 'namaguru', 'namalengkap']);
    const rawEmail = cariKolom(raw, ['email', 'alamatemail', 'emailgoogle']);
    const rawPeran = cariKolom(raw, ['peran', 'role', 'jabatan']);
    const rawKelas = cariKolom(raw, ['kelasdiampu', 'kelasdiajar', 'kelas']);
    const rawMapel = cariKolom(raw, ['matapelajaran', 'mapel', 'mapeldiampu']);
    const rawWali = cariKolom(raw, ['kelasperwalian', 'walikelas', 'perwalian']);

    const nama = String(rawNama ?? '').trim().slice(0, 100);
    const email = String(rawEmail ?? '').trim().toLowerCase();
    const role = normalisasiPeranGuruExcel(rawPeran);

    const kelasTokens = String(rawKelas ?? '')
      .split(',')
      .map((s) => normalisasiNamaKelas(s))
      .filter(Boolean);
    const kelasDiampu = Array.from(new Set(kelasTokens)).map((k) => kelasMap.get(k) || k);

    const mapelTokens = String(rawMapel ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const mapelUnikMap = new Map();
    mapelTokens.forEach((m) => {
      const key = m.toLowerCase();
      if (!mapelUnikMap.has(key)) {
        mapelUnikMap.set(key, mapelMap.get(key) || m);
      }
    });
    const mapelDiampu = Array.from(mapelUnikMap.values());

    const waliNorm = normalisasiNamaKelas(rawWali);
    const waliKelas = kelasMap.get(waliNorm) || waliNorm;

    if (email) {
      if (!kemunculanEmail.has(email)) kemunculanEmail.set(email, []);
      kemunculanEmail.get(email).push(barisKe);
    }

    if ((role === 'guru' || role === 'wali_kelas') && waliNorm) {
      if (!kemunculanWaliKelas.has(waliNorm)) kemunculanWaliKelas.set(waliNorm, []);
      kemunculanWaliKelas.get(waliNorm).push({ barisKe, nama });
    }

    return {
      barisKe,
      nama,
      email,
      role,
      rawPeran: String(rawPeran ?? '').trim(),
      kelasDiampu,
      mapelDiampu,
      waliKelas,
      waliNorm
    };
  });

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const allRows = parsed.map((row) => {
    const masalah = [];
    const peringatanList = [];

    if (!row.nama) {
      masalah.push('Kolom Nama kosong');
    }

    if (!row.email) {
      masalah.push('Kolom Email kosong');
    } else {
      if (!EMAIL_RE.test(row.email)) {
        masalah.push(`Format email "${row.email}" tidak valid`);
      }
      if (row.email.length > 120) {
        masalah.push('Email terlalu panjang (maks. 120 karakter)');
      }
      const dups = kemunculanEmail.get(row.email) || [];
      if (dups.length > 1) {
        const lain = dups.filter((b) => b !== row.barisKe);
        masalah.push(`Email ganda di file Excel (sama dengan baris ${lain.join(', ')})`);
      }
      if (existingEmailsSet.has(row.email)) {
        masalah.push('Email sudah terdaftar sebagai akun di aplikasi');
      }
      if (existingInviteEmailsSet.has(row.email)) {
        masalah.push('Email sudah ada di daftar undangan (Menunggu login pertama)');
      }
    }

    if (!row.role) {
      masalah.push('Kolom Peran kosong (isi "Guru" atau "Wali Kelas")');
    } else if (row.role === '__INVALID__') {
      masalah.push(`Peran "${row.rawPeran}" tidak dikenal (isi "Guru" atau "Wali Kelas")`);
    }

    if (row.role === 'guru') {
      if (row.kelasDiampu.length === 0) {
        masalah.push('Kolom Kelas Diampu wajib diisi untuk peran Guru');
      } else if (row.kelasDiampu.length > 20) {
        masalah.push('Kelas Diampu maksimal 20 kelas per guru');
      } else {
        const kelasSalah = row.kelasDiampu.find(
          (k) => !/^[a-zA-Z0-9_-]+$/.test(k) || k.length > 20
        );
        if (kelasSalah) {
          masalah.push(`Nama kelas "${kelasSalah}" hanya boleh huruf/angka/-/_ maks. 20 karakter`);
        }
      }

      if (row.mapelDiampu.length === 0) {
        masalah.push('Kolom Mata Pelajaran wajib diisi untuk peran Guru');
      } else if (row.mapelDiampu.length > 20) {
        masalah.push('Mata Pelajaran maksimal 20 mapel per guru');
      } else {
        const mapelSalah = row.mapelDiampu.find((m) => m.length > 60);
        if (mapelSalah) {
          masalah.push(`Nama mapel "${mapelSalah}" terlalu panjang (maks. 60 karakter)`);
        }
      }

      if (row.waliKelas && (!/^[a-zA-Z0-9_-]+$/.test(row.waliKelas) || row.waliKelas.length > 20)) {
        masalah.push(
          `Kelas Perwalian "${row.waliKelas}" hanya boleh huruf/angka/-/_ maks. 20 karakter`
        );
      }
    } else if (row.role === 'wali_kelas') {
      if (!row.waliKelas) {
        masalah.push('Kolom Kelas Perwalian wajib diisi untuk peran Wali Kelas');
      } else if (!/^[a-zA-Z0-9_-]+$/.test(row.waliKelas) || row.waliKelas.length > 20) {
        masalah.push(
          `Kelas Perwalian "${row.waliKelas}" hanya boleh huruf/angka/-/_ maks. 20 karakter`
        );
      }
    }

    if (
      (row.role === 'guru' || row.role === 'wali_kelas') &&
      row.waliKelas &&
      /^[a-zA-Z0-9_-]+$/.test(row.waliKelas) &&
      row.waliKelas.length <= 20
    ) {
      const samaDiFile = (kemunculanWaliKelas.get(row.waliNorm) || []).filter(
        (item) => item.barisKe !== row.barisKe
      );
      if (samaDiFile.length > 0) {
        const refBaris = samaDiFile
          .map((item) => (item.nama ? `${item.nama} (baris ${item.barisKe})` : `baris ${item.barisKe}`))
          .join(', ');
        peringatanList.push(
          `Kelas perwalian ${row.waliKelas} juga diisi untuk ${refBaris} dalam file ini`
        );
      }

      const adaDiAkun = existingWaliMap.get(row.waliNorm) || [];
      if (adaDiAkun.length > 0) {
        peringatanList.push(
          `Kelas ${row.waliKelas} sudah memiliki wali kelas: ${adaDiAkun.join(', ')}`
        );
      }
    }

    const waliKelasHasil = row.role === 'guru' || row.role === 'wali_kelas' ? row.waliKelas : '';
    const peranTampil =
      row.role === 'wali_kelas'
        ? waliKelasHasil
          ? `Wali Kelas ${waliKelasHasil}`
          : 'Wali Kelas'
        : row.role === 'guru'
        ? waliKelasHasil
          ? `Guru · Wali Kelas ${waliKelasHasil}`
          : 'Guru'
        : row.rawPeran || '-';

    return {
      barisKe: row.barisKe,
      nama: row.nama,
      email: row.email,
      role: row.role === '__INVALID__' ? '' : row.role,
      peranTampil,
      kelasDiampu: row.role === 'guru' ? row.kelasDiampu : [],
      mapelDiampu: row.role === 'guru' ? row.mapelDiampu : [],
      waliKelas: waliKelasHasil,
      valid: masalah.length === 0,
      alasanError: masalah.join('; '),
      peringatan: peringatanList.join('; ')
    };
  });

  const validRows = allRows.filter((r) => r.valid);
  const invalidRows = allRows.filter((r) => !r.valid);

  // Hitung kelas dan mapel baru yang akan dibuat otomatis dari baris valid
  const kelasBaruSet = new Set();
  const mapelBaruMap = new Map();
  validRows.forEach((r) => {
    if (r.role === 'guru') {
      r.kelasDiampu.forEach((k) => {
        if (!kelasMap.has(normalisasiNamaKelas(k))) kelasBaruSet.add(k);
      });
      r.mapelDiampu.forEach((m) => {
        const key = m.toLowerCase();
        if (!mapelMap.has(key) && !mapelBaruMap.has(key)) {
          mapelBaruMap.set(key, m);
        }
      });
    }
    if ((r.role === 'guru' || r.role === 'wali_kelas') && r.waliKelas) {
      if (!kelasMap.has(normalisasiNamaKelas(r.waliKelas))) kelasBaruSet.add(r.waliKelas);
    }
  });

  const kelasBaruList = Array.from(kelasBaruSet).sort((a, b) => a.localeCompare(b, 'id'));
  const mapelBaruList = Array.from(mapelBaruMap.values()).sort((a, b) => a.localeCompare(b, 'id'));

  const peringatanWaliSet = new Set();
  validRows.forEach((r) => {
    if (r.peringatan) {
      r.peringatan.split('; ').forEach((msg) => {
        if (msg) peringatanWaliSet.add(msg);
      });
    }
  });
  const peringatanWaliList = Array.from(peringatanWaliSet);

  return { allRows, validRows, invalidRows, kelasBaruList, mapelBaruList, peringatanWaliList };
}

function formatTimestampIso(ts) {
  if (!ts) return '';
  try {
    if (typeof ts.toDate === 'function') {
      const d = ts.toDate();
      return Number.isNaN(d.getTime()) ? '' : d.toISOString();
    }
    if (typeof ts === 'object' && typeof ts.seconds === 'number') {
      const ms = ts.seconds * 1000 + Math.round((ts.nanoseconds || 0) / 1e6);
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? '' : d.toISOString();
    }
    if (ts instanceof Date) {
      return Number.isNaN(ts.getTime()) ? '' : ts.toISOString();
    }
    if (typeof ts === 'string' && ts.trim()) {
      const d = new Date(ts.trim());
      return Number.isNaN(d.getTime()) ? '' : d.toISOString();
    }
  } catch {
    return '';
  }
  return '';
}

export function exportBackupSemuaDataExcel({
  siswaList = [],
  kelasList = [],
  mapelList = [],
  absensiList = [],
  rekapAbsenList = [],
  nilaiList = [],
  usersList = [],
  undanganGuruList = [],
  arsipKelasList = [],
  riwayatPeriodeList = [],
  bobot = { tugas: 60, asas: 40 },
  kkm = 75,
  periodeAktif = null,
  tanggalHariIniStr = ''
}) {
  const XLSX = pastikanSheetJS();
  const wb = XLSX.utils.book_new();
  const siswaMap = new Map(siswaList.map((s) => [s.nis || s.id, s]));

  function tambahSheet(namaSheet, header, rows) {
    const aoa = [header, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = hitungLebarKolomOtomatis(aoa, { headerRowIndex: 0 });
    XLSX.utils.book_append_sheet(wb, ws, namaSheet);
  }

  // 1. Data Siswa
  tambahSheet(
    'Data Siswa',
    ['NIS', 'Nama Siswa', 'Kelas', 'JK', 'Status', 'Tahun Lulus', 'Dibuat Pada'],
    siswaList.map((s) => [
      s.nis || s.id,
      s.nama || '',
      s.kelas || '',
      s.jk || '',
      s.status === 'lulus' ? 'Lulus' : 'Aktif',
      s.lulusTahun || '',
      formatTimestampIso(s.createdAt)
    ])
  );

  // 2. Daftar Kelas
  tambahSheet(
    'Daftar Kelas',
    ['Nama Kelas', 'Wali Kelas', 'Tahun Ajaran', 'Dibuat Pada'],
    kelasList.map((k) => [
      k.nama || k.id,
      k.waliKelas || '',
      k.tahunAjaran || '',
      formatTimestampIso(k.createdAt)
    ])
  );

  // 3. Mata Pelajaran (guru pengampu diturunkan dari usersList.mapelDiampu)
  const guruPerMapel = new Map();
  usersList.forEach((u) => {
    if (u.role !== 'guru' || u.aktif === false) return;
    const daftar = Array.isArray(u.mapelDiampu) ? u.mapelDiampu : [];
    const label = u.nama || u.email || '';
    if (!label) return;
    daftar.forEach((namaMapel) => {
      const key = String(namaMapel || '').trim();
      if (!key) return;
      if (!guruPerMapel.has(key)) guruPerMapel.set(key, []);
      guruPerMapel.get(key).push(label);
    });
  });

  tambahSheet(
    'Mata Pelajaran',
    ['ID Mapel', 'Nama Mata Pelajaran', 'Guru Pengampu', 'Dibuat Pada'],
    mapelList.map((m) => {
      const nama = m.nama || '';
      const gurus = Array.from(new Set(guruPerMapel.get(nama) || [])).sort((a, b) =>
        a.localeCompare(b, 'id')
      );
      return [m.id, nama, gurus.join(', '), formatTimestampIso(m.createdAt)];
    })
  );

  // 4. Absensi Harian
  const absenRows = [];
  absensiList
    .slice()
    .sort((a, b) => String(a.tanggal || '').localeCompare(String(b.tanggal || '')))
    .forEach((docAbs) => {
      const recs = docAbs.records || {};
      const createdIso = formatTimestampIso(docAbs.createdAt);
      const entries = Object.entries(recs);
      if (entries.length === 0) {
        absenRows.push([docAbs.tanggal || '', docAbs.kelas || '', '', '', '', createdIso]);
        return;
      }
      entries.forEach(([nis, status]) => {
        const s = siswaMap.get(nis);
        absenRows.push([docAbs.tanggal || '', docAbs.kelas || '', nis, s?.nama || '-', status, createdIso]);
      });
    });
  tambahSheet(
    'Absensi Harian',
    ['Tanggal', 'Kelas', 'NIS', 'Nama Siswa', 'Status', 'Dibuat Pada'],
    absenRows
  );

  // 5. Rekap Absen Bulanan
  const rekapRows = [];
  rekapAbsenList.forEach((docRekap) => {
    const ringkasan = docRekap.ringkasan || {};
    const entries = Object.entries(ringkasan);
    if (entries.length === 0) {
      rekapRows.push([docRekap.kelas || '', docRekap.bulan || '', '', '', 0, 0, 0, 0, 0, '-']);
      return;
    }
    entries.forEach(([nis, item]) => {
      const H = Number(item?.H || 0);
      const S = Number(item?.S || 0);
      const I = Number(item?.I || 0);
      const A = Number(item?.A || 0);
      const total = H + S + I + A;
      const persen = total > 0 ? `${Math.round((H / total) * 100)}%` : '-';
      rekapRows.push([
        docRekap.kelas || '',
        docRekap.bulan || '',
        nis,
        item?.nama || siswaMap.get(nis)?.nama || '-',
        H,
        S,
        I,
        A,
        total,
        persen
      ]);
    });
  });
  tambahSheet(
    'Rekap Absen Bulanan',
    ['Kelas', 'Bulan', 'NIS', 'Nama Siswa', 'H', 'S', 'I', 'A', 'Total', 'Kehadiran'],
    rekapRows
  );

  // 6. Nilai Siswa
  tambahSheet(
    'Nilai Siswa',
    [
      'ID Dokumen',
      'NIS',
      'Nama Siswa',
      'Kelas',
      'Tahun Ajaran',
      'Mata Pelajaran',
      'Semester',
      'Tugas',
      'ASAS',
      'Nilai Akhir',
      'Dibuat Pada'
    ],
    nilaiList.map((n) => [
      n.id || '',
      n.nis || '',
      siswaMap.get(n.nis)?.nama || '-',
      n.kelas || '',
      n.tahunAjaran || periodeAktif?.tahunAwal || '',
      n.mapel || '',
      n.semester || '',
      n.tugas ?? '-',
      n.asas ?? '-',
      n.akhir ?? '-',
      formatTimestampIso(n.createdAt)
    ])
  );

  // 7. Akun Pengguna
  tambahSheet(
    'Akun Pengguna',
    ['UID', 'Nama', 'Email', 'Peran', 'Kelas Diajar', 'Mapel Diampu', 'Wali Kelas', 'Status', 'Dibuat Pada'],
    usersList.map((u) => [
      u.uid || u.id || '',
      u.nama || '',
      u.email || '',
      u.role || '',
      Array.isArray(u.kelasDiampu) ? u.kelasDiampu.join(', ') : '',
      Array.isArray(u.mapelDiampu) ? u.mapelDiampu.join(', ') : '',
      u.waliKelas || '',
      u.aktif === false ? 'Nonaktif' : 'Aktif',
      formatTimestampIso(u.createdAt)
    ])
  );

  // 8. Undangan Guru
  tambahSheet(
    'Undangan Guru',
    ['ID Undangan', 'Nama', 'Email', 'Peran', 'Kelas Diampu', 'Mata Pelajaran', 'Kelas Perwalian', 'Status', 'Dibuat Pada'],
    undanganGuruList.map((inv) => [
      inv.id || '',
      inv.nama || '',
      inv.email || '',
      inv.role || '',
      Array.isArray(inv.kelasDiampu) ? inv.kelasDiampu.join(', ') : '',
      Array.isArray(inv.mapelDiampu) ? inv.mapelDiampu.join(', ') : '',
      inv.waliKelas || '',
      'Menunggu login pertama',
      formatTimestampIso(inv.createdAt)
    ])
  );

  // 9. Arsip Kelas (Daftar Siswa per Kelas per Periode)
  const arsipRows = [];
  arsipKelasList
    .slice()
    .sort((a, b) => String(a.tahunAjaran || '').localeCompare(String(b.tahunAjaran || ''), 'id') || String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id'))
    .forEach((docArsip) => {
      const createdIso = formatTimestampIso(docArsip.createdAt);
      const arsipId = docArsip.id || `${docArsip.tahunAjaran || ''}_${docArsip.kelas || ''}`;
      const daftar = Array.isArray(docArsip.siswa) ? docArsip.siswa : [];
      if (daftar.length === 0) {
        arsipRows.push([arsipId, docArsip.tahunAjaran || '', docArsip.kelas || '', '', '', createdIso]);
        return;
      }
      daftar.forEach((item) => {
        arsipRows.push([
          arsipId,
          docArsip.tahunAjaran || '',
          docArsip.kelas || '',
          item?.nis || '',
          item?.nama || '',
          createdIso
        ]);
      });
    });
  tambahSheet(
    'Arsip Kelas',
    ['ID Arsip', 'Tahun Ajaran', 'Kelas', 'NIS', 'Nama Siswa', 'Dibuat Pada'],
    arsipRows
  );

  // 10. Riwayat Periode & Naik Kelas
  const riwayatSorted = riwayatPeriodeList.slice().sort((a, b) => {
    const isoA = formatTimestampIso(a.createdAt);
    const isoB = formatTimestampIso(b.createdAt);
    return isoA.localeCompare(isoB) || String(a.id || '').localeCompare(String(b.id || ''));
  });
  tambahSheet(
    'Riwayat Periode',
    [
      'ID Riwayat',
      'Jenis',
      'Dari Tahun Ajaran',
      'Dari Semester',
      'Ke Tahun Ajaran',
      'Ke Semester',
      'Status Proses',
      'Ringkasan',
      'Kelas Baru',
      'Dibuat Pada'
    ],
    riwayatSorted.map((r) => [
      r.id || '',
      r.jenis || '',
      r.dariTahunAjaran || '',
      r.dariSemester || '',
      r.keTahunAjaran || '',
      r.keSemester || '',
      r.statusProses || '',
      r.ringkasan || '',
      Array.isArray(r.kelasBaru) ? r.kelasBaru.join(', ') : '',
      formatTimestampIso(r.createdAt)
    ])
  );

  // 11. Detail Rencana Naik Kelas (map rencanaPindah milik riwayatPeriode)
  const rencanaRows = [];
  riwayatSorted.forEach((r) => {
    const rencana = r.rencanaPindah && typeof r.rencanaPindah === 'object' ? r.rencanaPindah : null;
    if (!rencana) return;
    Object.entries(rencana).forEach(([nis, detail]) => {
      rencanaRows.push([
        r.id || '',
        nis,
        detail?.ka || '',
        detail?.kt || '',
        detail?.st || 'aktif',
        detail?.lt || ''
      ]);
    });
  });
  tambahSheet(
    'Rencana Naik Kelas',
    ['ID Riwayat', 'NIS', 'Kelas Asal', 'Kelas Tujuan', 'Status Siswa', 'Tahun Lulus'],
    rencanaRows
  );

  // 12. Pengaturan
  tambahSheet('Pengaturan', ['Pengaturan', 'Nilai'], [
    ['Nama Aplikasi', APP_NAME],
    ['Nama Sekolah', SEKOLAH],
    ['Tahun Ajaran Aktif', periodeAktif?.tahunAjaran || '-'],
    ['Semester Aktif', periodeAktif?.semester || '-'],
    ['Tahun Awal Data', periodeAktif?.tahunAwal || '-'],
    ['Status Periode Aktif', periodeAktif?.sudahDiatur ? 'Tersimpan' : 'Bawaan'],
    ['Bobot Tugas (%)', bobot?.tugas ?? 60],
    ['Bobot ASAS (%)', bobot?.asas ?? 40],
    ['KKM Sekolah', kkm ?? 75]
  ]);

  const stempel = bersihkanNamaFile(tanggalHariIniStr || new Date().toISOString().slice(0, 10));
  const fileName = `Cadangan_Data_${bersihkanNamaFile(APP_SHORT_NAME)}_${stempel}.xlsx`;
  tulisWorkbookAman(XLSX, wb, fileName);
  return fileName;
}

// ==========================================================================
// Parsing & Validasi File Backup Excel untuk Restore
// ==========================================================================

const MAX_RESTORE_SIZE_BYTES = 15 * 1024 * 1024;
const BACKUP_EXCEL_EXT_RE = /\.(xlsx|xls)$/i;
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_NIS_RE = /^[a-zA-Z0-9_-]{1,30}$/;
const VALID_KELAS_RE = /^[a-zA-Z0-9_-]{1,20}$/;
const VALID_TAHUN_AJARAN_RE = /^\d{4}-\d{4}$/;
const VALID_TANGGAL_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_BULAN_RE = /^\d{4}-\d{2}$/;
const VALID_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_ABSEN_STATUS = new Set(['H', 'S', 'I', 'A']);

const REQUIRED_BACKUP_SHEETS = [
  {
    name: 'Data Siswa',
    requiredCols: [['nis'], ['namasiswa', 'nama'], ['kelas'], ['jk'], ['status'], ['tahunlulus']]
  },
  {
    name: 'Daftar Kelas',
    requiredCols: [['namakelas', 'kelas'], ['walikelas'], ['tahunajaran']]
  },
  {
    name: 'Mata Pelajaran',
    requiredCols: [['idmapel', 'id'], ['namamatapelajaran', 'namamapel', 'nama']]
  },
  {
    name: 'Absensi Harian',
    requiredCols: [['tanggal'], ['kelas'], ['nis'], ['status']]
  },
  {
    name: 'Rekap Absen Bulanan',
    requiredCols: [['kelas'], ['bulan'], ['nis'], ['h'], ['s'], ['i'], ['a']]
  },
  {
    name: 'Nilai Siswa',
    requiredCols: [
      ['iddokumen', 'id'],
      ['nis'],
      ['kelas'],
      ['tahunajaran'],
      ['matapelajaran', 'mapel'],
      ['semester'],
      ['tugas'],
      ['asas'],
      ['nilaiakhir', 'akhir']
    ]
  },
  {
    name: 'Akun Pengguna',
    requiredCols: [
      ['uid'],
      ['nama'],
      ['email'],
      ['peran', 'role'],
      ['kelasdiajar', 'kelasdiampu'],
      ['mapeldiampu'],
      ['walikelas'],
      ['status']
    ]
  },
  {
    name: 'Undangan Guru',
    requiredCols: [
      ['idundangan', 'id'],
      ['nama'],
      ['email'],
      ['peran', 'role'],
      ['kelasdiampu'],
      ['matapelajaran', 'mapeldiampu'],
      ['kelasperwalian', 'walikelas']
    ]
  },
  {
    name: 'Arsip Kelas',
    requiredCols: [['idarsip'], ['tahunajaran'], ['kelas'], ['nis'], ['namasiswa', 'nama']]
  },
  {
    name: 'Riwayat Periode',
    requiredCols: [
      ['idriwayat', 'id'],
      ['jenis'],
      ['daritahunajaran'],
      ['darisemester'],
      ['ketahunajaran'],
      ['kesemester'],
      ['statusproses'],
      ['ringkasan']
    ]
  },
  {
    name: 'Rencana Naik Kelas',
    requiredCols: [
      ['idriwayat'],
      ['nis'],
      ['kelasasal'],
      ['kelastujuan'],
      ['statussiswa', 'status'],
      ['tahunlulus']
    ]
  },
  {
    name: 'Pengaturan',
    requiredCols: [['pengaturan'], ['nilai']]
  }
];

function normHeader(str) {
  return String(str ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function buatIdAmanExcel(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
}

function bacaSheetSebagaiBaris(XLSX, workbook, sheetName) {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return { headers: [], rows: [] };
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  if (!matrix.length) return { headers: [], rows: [] };
  const rawHeaders = Array.isArray(matrix[0]) ? matrix[0] : [];
  const headers = rawHeaders.map(normHeader);
  const rows = [];
  for (let i = 1; i < matrix.length; i += 1) {
    const arr = Array.isArray(matrix[i]) ? matrix[i] : [];
    const hasValue = arr.some((v) => String(v ?? '').trim() !== '');
    if (!hasValue) continue;
    const obj = {};
    headers.forEach((h, colIdx) => {
      if (h) obj[h] = arr[colIdx] ?? '';
    });
    rows.push({ barisKe: i + 1, data: obj });
  }
  return { headers, rows };
}

function ambilNilaiKolom(rowObj, aliases) {
  for (const key of aliases) {
    if (Object.prototype.hasOwnProperty.call(rowObj, key)) {
      return rowObj[key];
    }
  }
  return '';
}

function parseTimestampSel(XLSX, raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { ok: true, date: null };
  }
  let date = null;
  if (typeof raw === 'number' && !Number.isNaN(raw) && raw > 0) {
    try {
      const parsed = XLSX.SSF.parse_date_code(raw);
      if (parsed && parsed.y) {
        date = new Date(
          Date.UTC(parsed.y, (parsed.m || 1) - 1, parsed.d || 1, parsed.H || 0, parsed.M || 0, parsed.S || 0)
        );
      }
    } catch {
      date = null;
    }
  } else {
    const teks = String(raw).trim();
    const d = new Date(teks);
    if (!Number.isNaN(d.getTime())) {
      date = d;
    }
  }
  if (!date || Number.isNaN(date.getTime())) {
    return { ok: false, error: `Format waktu Dibuat Pada tidak valid ("${String(raw).trim()}")` };
  }
  if (date.getTime() > Date.now() + 60000) {
    return { ok: false, error: 'Tanggal Dibuat Pada berada di masa depan' };
  }
  return { ok: true, date };
}

function parseDaftarKoma(raw) {
  return Array.from(
    new Set(
      String(raw ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function parseAngkaNilaiBackup(raw, label, wajib = false) {
  const teks = String(raw ?? '').trim();
  if (teks === '' || teks === '-') {
    if (wajib) {
      return { ok: false, error: `${label} wajib berupa angka 0–100` };
    }
    return { ok: true, value: null };
  }
  const num = Number(teks.replace(',', '.'));
  if (Number.isNaN(num) || num < 0 || num > 100) {
    return { ok: false, error: `${label} harus antara 0 sampai 100 (nilai: "${teks}")` };
  }
  return { ok: true, value: Math.round(num * 10) / 10 };
}

function parseIntNonNeg(raw, label) {
  const teks = String(raw ?? '').trim();
  if (teks === '') return { ok: true, value: 0 };
  const num = Number(teks);
  if (!Number.isInteger(num) || num < 0) {
    return { ok: false, error: `${label} harus berupa bilangan bulat >= 0 (nilai: "${teks}")` };
  }
  return { ok: true, value: num };
}

export async function parseBackupExcelFile(file) {
  const XLSX = pastikanSheetJS();
  if (!file) {
    throw buatErrorRamah('File cadangan belum dipilih. Silakan pilih file Excel terlebih dahulu.');
  }
  const namaFile = String(file.name || '').trim();
  if (!BACKUP_EXCEL_EXT_RE.test(namaFile)) {
    throw buatErrorRamah(
      'Format file tidak didukung. Gunakan file cadangan Excel (.xlsx atau .xls).'
    );
  }
  if (Number(file.size || 0) > MAX_RESTORE_SIZE_BYTES) {
    throw buatErrorRamah(
      'Ukuran file cadangan terlalu besar (maksimal 15 MB).'
    );
  }

  const buffer = await file.arrayBuffer();
  const workbook = bacaWorkbookAman(XLSX, buffer);
  const sheetSpecs = REQUIRED_BACKUP_SHEETS;

  const sheetNamesLower = new Map(
    (workbook.SheetNames || []).map((n) => [String(n).trim().toLowerCase(), n])
  );

  const missingSheets = [];
  const resolvedSheetNames = new Map();
  sheetSpecs.forEach((spec) => {
    const matched = sheetNamesLower.get(spec.name.toLowerCase());
    if (!matched) {
      missingSheets.push(spec.name);
    } else {
      resolvedSheetNames.set(spec.name, matched);
    }
  });

  if (missingSheets.length > 0) {
    throw buatErrorRamah(
      `File ini bukan file cadangan lengkap yang valid. Sheet berikut tidak ditemukan: ${missingSheets.join(', ')}. Unduh ulang cadangan terbaru lalu coba lagi.`
    );
  }

  const parsedSheets = new Map();
  const headerErrors = [];
  sheetSpecs.forEach((spec) => {
    const actualName = resolvedSheetNames.get(spec.name);
    const sheetData = bacaSheetSebagaiBaris(XLSX, workbook, actualName);
    parsedSheets.set(spec.name, sheetData);

    const headerSet = new Set(sheetData.headers);
    if (sheetData.headers.length === 0) {
      headerErrors.push(`Sheet "${spec.name}" tidak memiliki baris judul kolom.`);
      return;
    }
    const missingCols = spec.requiredCols.filter(
      (aliases) => !aliases.some((alias) => headerSet.has(alias))
    );
    if (missingCols.length > 0) {
      headerErrors.push(
        `Sheet "${spec.name}" kekurangan kolom wajib (${missingCols
          .map((a) => a[0])
          .join(', ')}).`
      );
    }
  });

  if (headerErrors.length > 0) {
    throw buatErrorRamah(`Struktur kolom cadangan tidak sesuai:\n${headerErrors.join(' ')}`);
  }

  const invalidRows = [];
  const tambahErrorBaris = (sheet, barisKe, id, pesan) => {
    invalidRows.push({ sheet, barisKe, id: String(id || '-'), pesan });
  };

  // 1. Daftar Kelas
  const kelasDocs = [];
  const kelasSeen = new Set();
  parsedSheets.get('Daftar Kelas').rows.forEach(({ barisKe, data }) => {
    const nama = String(ambilNilaiKolom(data, ['namakelas', 'kelas'])).trim();
    const waliKelas = String(ambilNilaiKolom(data, ['walikelas'])).trim().slice(0, 100);
    const tahunAjaran = String(ambilNilaiKolom(data, ['tahunajaran'])).trim();
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    const masalah = [];
    if (!VALID_KELAS_RE.test(nama)) {
      masalah.push(`Nama kelas "${nama}" tidak valid (hanya huruf/angka/-/_ maks. 20 karakter)`);
    } else if (kelasSeen.has(nama)) {
      masalah.push(`Nama kelas "${nama}" ganda di sheet Daftar Kelas`);
    }
    if (tahunAjaran.length < 4 || tahunAjaran.length > 20) {
      masalah.push(`Tahun ajaran "${tahunAjaran}" harus 4–20 karakter`);
    }
    if (!ts.ok) masalah.push(ts.error);

    if (masalah.length > 0) {
      tambahErrorBaris('Daftar Kelas', barisKe, nama, masalah.join('; '));
      return;
    }
    kelasSeen.add(nama);
    kelasDocs.push({
      id: nama,
      barisKe,
      createdAtDate: ts.date,
      data: { nama, waliKelas, tahunAjaran }
    });
  });

  // 2. Mata Pelajaran
  const mapelDocs = [];
  const mapelSeen = new Set();
  parsedSheets.get('Mata Pelajaran').rows.forEach(({ barisKe, data }) => {
    const rawId = String(ambilNilaiKolom(data, ['idmapel', 'id'])).trim();
    const nama = String(ambilNilaiKolom(data, ['namamatapelajaran', 'namamapel', 'nama'])).trim();
    const id = rawId || buatIdAmanExcel(nama);
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    const masalah = [];
    if (!VALID_ID_RE.test(id)) {
      masalah.push(`ID Mapel "${id}" tidak valid`);
    } else if (mapelSeen.has(id)) {
      masalah.push(`ID Mapel "${id}" ganda di sheet Mata Pelajaran`);
    }
    if (!nama || nama.length > 60) {
      masalah.push('Nama mata pelajaran wajib 1–60 karakter');
    }
    if (!ts.ok) masalah.push(ts.error);

    if (masalah.length > 0) {
      tambahErrorBaris('Mata Pelajaran', barisKe, id || nama, masalah.join('; '));
      return;
    }
    mapelSeen.add(id);
    mapelDocs.push({
      id,
      barisKe,
      createdAtDate: ts.date,
      data: { nama }
    });
  });

  // 3. Data Siswa
  const siswaDocs = [];
  const siswaSeen = new Set();
  parsedSheets.get('Data Siswa').rows.forEach(({ barisKe, data }) => {
    const nis = String(ambilNilaiKolom(data, ['nis'])).trim();
    const nama = String(ambilNilaiKolom(data, ['namasiswa', 'nama'])).trim();
    const kelas = String(ambilNilaiKolom(data, ['kelas'])).trim();
    const jk = String(ambilNilaiKolom(data, ['jk'])).trim().toUpperCase();
    const statusRaw = String(ambilNilaiKolom(data, ['status'])).trim().toLowerCase();
    const lulusTahun = String(ambilNilaiKolom(data, ['tahunlulus'])).trim();
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    let status = 'aktif';
    let statusValid = true;
    if (statusRaw === '' || statusRaw === 'aktif') status = 'aktif';
    else if (statusRaw === 'lulus') status = 'lulus';
    else statusValid = false;

    const masalah = [];
    if (!VALID_NIS_RE.test(nis)) {
      masalah.push(`NIS "${nis}" tidak valid (maks. 30 karakter, huruf/angka/-/_)`);
    } else if (siswaSeen.has(nis)) {
      masalah.push(`NIS "${nis}" ganda di sheet Data Siswa`);
    }
    if (!nama || nama.length > 100) {
      masalah.push('Nama siswa wajib 1–100 karakter');
    }
    if (!VALID_KELAS_RE.test(kelas)) {
      masalah.push(`Kelas "${kelas}" tidak valid`);
    }
    if (jk !== 'L' && jk !== 'P') {
      masalah.push(`JK "${jk}" harus L atau P`);
    }
    if (!statusValid) {
      masalah.push(`Status "${statusRaw}" harus Aktif atau Lulus`);
    }
    if (lulusTahun !== '' && !VALID_TAHUN_AJARAN_RE.test(lulusTahun)) {
      masalah.push(`Tahun Lulus "${lulusTahun}" harus format YYYY-YYYY atau kosong`);
    }
    if (!ts.ok) masalah.push(ts.error);

    if (masalah.length > 0) {
      tambahErrorBaris('Data Siswa', barisKe, nis || nama, masalah.join('; '));
      return;
    }
    siswaSeen.add(nis);
    siswaDocs.push({
      id: nis,
      barisKe,
      createdAtDate: ts.date,
      data: {
        nama,
        kelas,
        jk,
        status,
        lulusTahun: status === 'lulus' ? lulusTahun : ''
      }
    });
  });

  // 4. Akun Pengguna
  const usersDocs = [];
  const usersSeen = new Set();
  parsedSheets.get('Akun Pengguna').rows.forEach(({ barisKe, data }) => {
    const uid = String(ambilNilaiKolom(data, ['uid'])).trim();
    const nama = String(ambilNilaiKolom(data, ['nama'])).trim();
    const email = String(ambilNilaiKolom(data, ['email'])).trim();
    const role = String(ambilNilaiKolom(data, ['peran', 'role'])).trim().toLowerCase();
    const kelasDiampu = parseDaftarKoma(ambilNilaiKolom(data, ['kelasdiajar', 'kelasdiampu']));
    const mapelDiampu = parseDaftarKoma(ambilNilaiKolom(data, ['mapeldiampu']));
    const waliKelas = String(ambilNilaiKolom(data, ['walikelas'])).trim();
    const statusRaw = String(ambilNilaiKolom(data, ['status'])).trim().toLowerCase();
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    let aktif = true;
    let aktifValid = true;
    if (statusRaw === '' || statusRaw === 'aktif' || statusRaw === 'true') aktif = true;
    else if (statusRaw === 'nonaktif' || statusRaw === 'false') aktif = false;
    else aktifValid = false;

    const masalah = [];
    if (!VALID_ID_RE.test(uid)) {
      masalah.push(`UID "${uid}" tidak valid`);
    } else if (usersSeen.has(uid)) {
      masalah.push(`UID "${uid}" ganda di sheet Akun Pengguna`);
    }
    if (!nama || nama.length > 100) masalah.push('Nama wajib 1–100 karakter');
    if (!email || email.length > 150 || !VALID_EMAIL_RE.test(email)) {
      masalah.push(`Email "${email}" tidak valid`);
    }
    if (!['admin', 'guru', 'wali_kelas'].includes(role)) {
      masalah.push(`Peran "${role}" harus admin, guru, atau wali_kelas`);
    }
    if (kelasDiampu.length > 20 || kelasDiampu.some((k) => k.length < 1 || k.length > 20)) {
      masalah.push('Kelas Diajar maksimal 20 item (masing-masing maks. 20 karakter)');
    }
    if (mapelDiampu.length > 20 || mapelDiampu.some((m) => m.length < 1 || m.length > 60)) {
      masalah.push('Mapel Diampu maksimal 20 item (masing-masing maks. 60 karakter)');
    }
    if (role === 'guru' && waliKelas !== '' && !VALID_KELAS_RE.test(waliKelas)) {
      masalah.push(`Wali Kelas "${waliKelas}" tidak valid`);
    }
    if (role === 'wali_kelas' && !VALID_KELAS_RE.test(waliKelas)) {
      masalah.push('Wali Kelas wajib diisi untuk peran wali_kelas');
    }
    if (!aktifValid) masalah.push(`Status "${statusRaw}" harus Aktif atau Nonaktif`);
    if (!ts.ok) masalah.push(ts.error);

    if (masalah.length > 0) {
      tambahErrorBaris('Akun Pengguna', barisKe, uid || email, masalah.join('; '));
      return;
    }
    usersSeen.add(uid);
    usersDocs.push({
      id: uid,
      barisKe,
      createdAtDate: ts.date,
      data: {
        uid,
        nama,
        email,
        role,
        kelasDiampu,
        mapelDiampu,
        waliKelas: role === 'admin' ? waliKelas.slice(0, 20) : waliKelas,
        aktif
      }
    });
  });

  // 5. Undangan Guru
  const undanganDocs = [];
  const undanganSeen = new Set();
  parsedSheets.get('Undangan Guru').rows.forEach(({ barisKe, data }) => {
    const nama = String(ambilNilaiKolom(data, ['nama'])).trim();
    const email = String(ambilNilaiKolom(data, ['email'])).trim().toLowerCase();
    const rawId = String(ambilNilaiKolom(data, ['idundangan', 'id'])).trim();
    const expectedId = buatIdAmanExcel(email);
    const id = rawId || expectedId;
    const role = String(ambilNilaiKolom(data, ['peran', 'role'])).trim().toLowerCase();
    const kelasDiampu = parseDaftarKoma(ambilNilaiKolom(data, ['kelasdiampu']));
    const mapelDiampu = parseDaftarKoma(ambilNilaiKolom(data, ['matapelajaran', 'mapeldiampu']));
    const waliKelas = String(ambilNilaiKolom(data, ['kelasperwalian', 'walikelas'])).trim();
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    const masalah = [];
    if (!email || email.length > 120 || !VALID_EMAIL_RE.test(email)) {
      masalah.push(`Email "${email}" tidak valid`);
    }
    if (!VALID_ID_RE.test(id) || (expectedId && id !== expectedId)) {
      masalah.push(`ID Undangan "${id}" tidak cocok dengan email (${expectedId})`);
    } else if (undanganSeen.has(id)) {
      masalah.push(`Undangan untuk "${email}" ganda`);
    }
    if (!nama || nama.length > 100) masalah.push('Nama wajib 1–100 karakter');
    if (!['guru', 'wali_kelas'].includes(role)) {
      masalah.push(`Peran "${role}" harus guru atau wali_kelas`);
    }
    if (kelasDiampu.length > 20 || kelasDiampu.some((k) => k.length < 1 || k.length > 20)) {
      masalah.push('Kelas Diampu maksimal 20 item');
    }
    if (mapelDiampu.length > 20 || mapelDiampu.some((m) => m.length < 1 || m.length > 60)) {
      masalah.push('Mapel Diampu maksimal 20 item');
    }
    if (role === 'guru') {
      if (kelasDiampu.length === 0) masalah.push('Guru wajib memiliki minimal 1 kelas diampu');
      if (mapelDiampu.length === 0) masalah.push('Guru wajib memiliki minimal 1 mapel diampu');
      if (waliKelas !== '' && !VALID_KELAS_RE.test(waliKelas)) {
        masalah.push(`Kelas Perwalian "${waliKelas}" tidak valid`);
      }
    } else if (role === 'wali_kelas' && !VALID_KELAS_RE.test(waliKelas)) {
      masalah.push('Wali Kelas wajib memiliki Kelas Perwalian yang valid');
    }
    if (!ts.ok) masalah.push(ts.error);

    if (masalah.length > 0) {
      tambahErrorBaris('Undangan Guru', barisKe, email || id, masalah.join('; '));
      return;
    }
    undanganSeen.add(id);
    undanganDocs.push({
      id,
      barisKe,
      createdAtDate: ts.date,
      data: {
        email,
        nama,
        role,
        kelasDiampu,
        mapelDiampu,
        waliKelas
      }
    });
  });

  // 6. Absensi Harian (dikelompokkan per Kelas + Tanggal)
  const absensiGroupMap = new Map();
  parsedSheets.get('Absensi Harian').rows.forEach(({ barisKe, data }) => {
    const tanggal = String(ambilNilaiKolom(data, ['tanggal'])).trim();
    const kelas = String(ambilNilaiKolom(data, ['kelas'])).trim();
    const nis = String(ambilNilaiKolom(data, ['nis'])).trim();
    const status = String(ambilNilaiKolom(data, ['status'])).trim().toUpperCase();
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    const masalah = [];
    if (!VALID_TANGGAL_RE.test(tanggal)) masalah.push(`Tanggal "${tanggal}" harus YYYY-MM-DD`);
    if (!VALID_KELAS_RE.test(kelas)) masalah.push(`Kelas "${kelas}" tidak valid`);
    if (!ts.ok) masalah.push(ts.error);

    const isEmptyMarker = nis === '' && status === '';
    if (!isEmptyMarker) {
      if (!VALID_NIS_RE.test(nis)) masalah.push(`NIS "${nis}" tidak valid`);
      if (!VALID_ABSEN_STATUS.has(status)) {
        masalah.push(`Status absen "${status}" harus H, S, I, atau A`);
      }
    }

    const docId = `${kelas}_${tanggal}`;
    if (masalah.length === 0 && !VALID_ID_RE.test(docId)) {
      masalah.push(`ID absensi "${docId}" tidak valid`);
    }

    if (masalah.length > 0) {
      tambahErrorBaris('Absensi Harian', barisKe, `${docId}:${nis}`, masalah.join('; '));
      return;
    }

    if (!absensiGroupMap.has(docId)) {
      absensiGroupMap.set(docId, {
        id: docId,
        barisKe,
        createdAtDate: ts.date,
        data: { tanggal, kelas, records: {} }
      });
    }
    const grp = absensiGroupMap.get(docId);
    if (!grp.createdAtDate && ts.date) grp.createdAtDate = ts.date;
    if (!isEmptyMarker) {
      if (Object.prototype.hasOwnProperty.call(grp.data.records, nis)) {
        if (grp.data.records[nis] !== status) {
          tambahErrorBaris(
            'Absensi Harian',
            barisKe,
            `${docId}:${nis}`,
            `Status absen ganda bertentangan untuk NIS ${nis} pada ${tanggal}`
          );
        }
        return;
      }
      if (Object.keys(grp.data.records).length >= 100) {
        tambahErrorBaris(
          'Absensi Harian',
          barisKe,
          `${docId}:${nis}`,
          'Jumlah siswa pada dokumen absensi melebihi batas 100'
        );
        return;
      }
      grp.data.records[nis] = status;
    }
  });
  const absensiDocs = Array.from(absensiGroupMap.values());

  // 7. Rekap Absen Bulanan (dikelompokkan per Kelas + Bulan)
  const rekapGroupMap = new Map();
  parsedSheets.get('Rekap Absen Bulanan').rows.forEach(({ barisKe, data }) => {
    const kelas = String(ambilNilaiKolom(data, ['kelas'])).trim();
    const bulan = String(ambilNilaiKolom(data, ['bulan'])).trim();
    const nis = String(ambilNilaiKolom(data, ['nis'])).trim();
    const nama = String(ambilNilaiKolom(data, ['namasiswa', 'nama'])).trim().slice(0, 100);
    const hCheck = parseIntNonNeg(ambilNilaiKolom(data, ['h']), 'H');
    const sCheck = parseIntNonNeg(ambilNilaiKolom(data, ['s']), 'S');
    const iCheck = parseIntNonNeg(ambilNilaiKolom(data, ['i']), 'I');
    const aCheck = parseIntNonNeg(ambilNilaiKolom(data, ['a']), 'A');

    const masalah = [];
    if (!VALID_KELAS_RE.test(kelas)) masalah.push(`Kelas "${kelas}" tidak valid`);
    if (!VALID_BULAN_RE.test(bulan)) masalah.push(`Bulan "${bulan}" harus YYYY-MM`);

    const isEmptyMarker = nis === '';
    if (!isEmptyMarker) {
      if (!VALID_NIS_RE.test(nis)) masalah.push(`NIS "${nis}" tidak valid`);
      if (!hCheck.ok) masalah.push(hCheck.error);
      if (!sCheck.ok) masalah.push(sCheck.error);
      if (!iCheck.ok) masalah.push(iCheck.error);
      if (!aCheck.ok) masalah.push(aCheck.error);
    }

    const docId = `${kelas}_${bulan}`;
    if (masalah.length === 0 && !VALID_ID_RE.test(docId)) {
      masalah.push(`ID rekap "${docId}" tidak valid`);
    }
    if (masalah.length > 0) {
      tambahErrorBaris('Rekap Absen Bulanan', barisKe, `${docId}:${nis}`, masalah.join('; '));
      return;
    }

    if (!rekapGroupMap.has(docId)) {
      rekapGroupMap.set(docId, {
        id: docId,
        barisKe,
        createdAtDate: null,
        data: { kelas, bulan, ringkasan: {} }
      });
    }
    const grp = rekapGroupMap.get(docId);
    if (!isEmptyMarker) {
      if (Object.keys(grp.data.ringkasan).length >= 100 && !grp.data.ringkasan[nis]) {
        tambahErrorBaris(
          'Rekap Absen Bulanan',
          barisKe,
          `${docId}:${nis}`,
          'Jumlah ringkasan siswa per bulan melebihi batas 100'
        );
        return;
      }
      const total = hCheck.value + sCheck.value + iCheck.value + aCheck.value;
      grp.data.ringkasan[nis] = {
        nama: nama || nis,
        H: hCheck.value,
        S: sCheck.value,
        I: iCheck.value,
        A: aCheck.value,
        total
      };
    }
  });
  const rekapAbsenDocs = Array.from(rekapGroupMap.values());

  // 8. Nilai Siswa
  const nilaiDocs = [];
  const nilaiSeen = new Set();
  parsedSheets.get('Nilai Siswa').rows.forEach(({ barisKe, data }) => {
    const rawId = String(ambilNilaiKolom(data, ['iddokumen', 'id'])).trim();
    const nis = String(ambilNilaiKolom(data, ['nis'])).trim();
    const kelas = String(ambilNilaiKolom(data, ['kelas'])).trim();
    const tahunAjaran = String(ambilNilaiKolom(data, ['tahunajaran'])).trim();
    const mapel = String(ambilNilaiKolom(data, ['matapelajaran', 'mapel'])).trim();
    const semester = String(ambilNilaiKolom(data, ['semester'])).trim();
    const cekTugas = parseAngkaNilaiBackup(ambilNilaiKolom(data, ['tugas']), 'Tugas', false);
    const cekAsas = parseAngkaNilaiBackup(ambilNilaiKolom(data, ['asas']), 'ASAS', false);
    const cekAkhir = parseAngkaNilaiBackup(
      ambilNilaiKolom(data, ['nilaiakhir', 'akhir']),
      'Nilai Akhir',
      true
    );
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    const id = rawId || buatIdAmanExcel(`${nis}_${mapel}_${semester}_${tahunAjaran}`);

    const masalah = [];
    if (!VALID_ID_RE.test(id)) {
      masalah.push(`ID Dokumen nilai "${id}" tidak valid`);
    } else if (nilaiSeen.has(id)) {
      masalah.push(`ID Dokumen nilai "${id}" ganda`);
    }
    if (!VALID_NIS_RE.test(nis)) masalah.push(`NIS "${nis}" tidak valid`);
    if (!VALID_KELAS_RE.test(kelas)) masalah.push(`Kelas "${kelas}" tidak valid`);
    if (!VALID_TAHUN_AJARAN_RE.test(tahunAjaran)) {
      masalah.push(`Tahun Ajaran "${tahunAjaran}" harus format YYYY-YYYY`);
    }
    if (!mapel || mapel.length > 60) masalah.push('Mata pelajaran wajib 1–60 karakter');
    if (semester !== 'Ganjil' && semester !== 'Genap') {
      masalah.push(`Semester "${semester}" harus Ganjil atau Genap`);
    }
    if (!cekTugas.ok) masalah.push(cekTugas.error);
    if (!cekAsas.ok) masalah.push(cekAsas.error);
    if (!cekAkhir.ok) masalah.push(cekAkhir.error);
    if (!ts.ok) masalah.push(ts.error);

    if (masalah.length > 0) {
      tambahErrorBaris('Nilai Siswa', barisKe, id || nis, masalah.join('; '));
      return;
    }
    nilaiSeen.add(id);
    nilaiDocs.push({
      id,
      barisKe,
      createdAtDate: ts.date,
      data: {
        nis,
        kelas,
        mapel,
        semester,
        tahunAjaran,
        tugas: cekTugas.value,
        asas: cekAsas.value,
        akhir: cekAkhir.value
      }
    });
  });

  // 9. Arsip Kelas
  const arsipGroupMap = new Map();
  parsedSheets.get('Arsip Kelas').rows.forEach(({ barisKe, data }) => {
    const rawId = String(ambilNilaiKolom(data, ['idarsip', 'id'])).trim();
    const tahunAjaran = String(ambilNilaiKolom(data, ['tahunajaran'])).trim();
    const kelas = String(ambilNilaiKolom(data, ['kelas'])).trim();
    const nis = String(ambilNilaiKolom(data, ['nis'])).trim();
    const nama = String(ambilNilaiKolom(data, ['namasiswa', 'nama'])).trim();
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    const expectedId = `${tahunAjaran}_${kelas}`;
    const docId = rawId || expectedId;

    const masalah = [];
    if (!VALID_TAHUN_AJARAN_RE.test(tahunAjaran)) {
      masalah.push(`Tahun Ajaran "${tahunAjaran}" harus format YYYY-YYYY`);
    }
    if (!VALID_KELAS_RE.test(kelas)) masalah.push(`Kelas "${kelas}" tidak valid`);
    if (!VALID_ID_RE.test(docId) || docId !== expectedId) {
      masalah.push(`ID Arsip "${docId}" harus sama dengan "${expectedId}"`);
    }
    const isEmptyMarker = nis === '' && nama === '';
    if (!isEmptyMarker) {
      if (!VALID_NIS_RE.test(nis)) masalah.push(`NIS "${nis}" tidak valid`);
      if (!nama || nama.length > 100) masalah.push('Nama siswa wajib 1–100 karakter');
    }
    if (!ts.ok) masalah.push(ts.error);

    if (masalah.length > 0) {
      tambahErrorBaris('Arsip Kelas', barisKe, `${docId}:${nis}`, masalah.join('; '));
      return;
    }

    if (!arsipGroupMap.has(docId)) {
      arsipGroupMap.set(docId, {
        id: docId,
        barisKe,
        createdAtDate: ts.date,
        _nisSeen: new Set(),
        data: { tahunAjaran, kelas, siswa: [] }
      });
    }
    const grp = arsipGroupMap.get(docId);
    if (!grp.createdAtDate && ts.date) grp.createdAtDate = ts.date;
    if (!isEmptyMarker && !grp._nisSeen.has(nis)) {
      if (grp.data.siswa.length >= 100) {
        tambahErrorBaris(
          'Arsip Kelas',
          barisKe,
          `${docId}:${nis}`,
          'Jumlah siswa per arsip kelas melebihi batas 100'
        );
        return;
      }
      grp._nisSeen.add(nis);
      grp.data.siswa.push({ nis, nama });
    }
  });
  const arsipKelasDocs = Array.from(arsipGroupMap.values()).map(({ _nisSeen, ...rest }) => rest);

  // 10 & 11. Riwayat Periode + Detail Rencana Naik Kelas
  const riwayatMap = new Map();
  parsedSheets.get('Riwayat Periode').rows.forEach(({ barisKe, data }) => {
    const id = String(ambilNilaiKolom(data, ['idriwayat', 'id'])).trim();
    const jenis = String(ambilNilaiKolom(data, ['jenis'])).trim();
    const dariTahunAjaran = String(ambilNilaiKolom(data, ['daritahunajaran'])).trim();
    const dariSemester = String(ambilNilaiKolom(data, ['darisemester'])).trim();
    const keTahunAjaran = String(ambilNilaiKolom(data, ['ketahunajaran'])).trim();
    const keSemester = String(ambilNilaiKolom(data, ['kesemester'])).trim();
    const statusProses = String(ambilNilaiKolom(data, ['statusproses'])).trim();
    const ringkasan = String(ambilNilaiKolom(data, ['ringkasan'])).trim();
    const kelasBaru = parseDaftarKoma(ambilNilaiKolom(data, ['kelasbaru']));
    const ts = parseTimestampSel(XLSX, ambilNilaiKolom(data, ['dibuatpada', 'createdat']));

    const masalah = [];
    if (!VALID_ID_RE.test(id)) {
      masalah.push(`ID Riwayat "${id}" tidak valid`);
    } else if (riwayatMap.has(id)) {
      masalah.push(`ID Riwayat "${id}" ganda`);
    }
    if (!['atur_awal', 'lanjut_semester', 'naik_kelas'].includes(jenis)) {
      masalah.push(`Jenis "${jenis}" tidak valid`);
    }
    if (!VALID_TAHUN_AJARAN_RE.test(dariTahunAjaran)) {
      masalah.push(`Dari Tahun Ajaran "${dariTahunAjaran}" tidak valid`);
    }
    if (dariSemester !== 'Ganjil' && dariSemester !== 'Genap') {
      masalah.push(`Dari Semester "${dariSemester}" tidak valid`);
    }
    if (!VALID_TAHUN_AJARAN_RE.test(keTahunAjaran)) {
      masalah.push(`Ke Tahun Ajaran "${keTahunAjaran}" tidak valid`);
    }
    if (keSemester !== 'Ganjil' && keSemester !== 'Genap') {
      masalah.push(`Ke Semester "${keSemester}" tidak valid`);
    }
    if (!['berjalan', 'selesai'].includes(statusProses)) {
      masalah.push(`Status Proses "${statusProses}" harus berjalan atau selesai`);
    }
    if (ringkasan.length > 500) masalah.push('Ringkasan maksimal 500 karakter');
    if (kelasBaru.length > 50) masalah.push('Kelas Baru maksimal 50 item');
    if (!ts.ok) masalah.push(ts.error);

    if (masalah.length > 0) {
      tambahErrorBaris('Riwayat Periode', barisKe, id, masalah.join('; '));
      return;
    }

    const docData = {
      jenis,
      dariTahunAjaran,
      dariSemester,
      keTahunAjaran,
      keSemester,
      statusProses,
      ringkasan
    };
    if (kelasBaru.length > 0 || jenis === 'naik_kelas') {
      docData.kelasBaru = kelasBaru;
    }

    riwayatMap.set(id, {
      id,
      barisKe,
      createdAtDate: ts.date,
      data: docData
    });
  });

  parsedSheets.get('Rencana Naik Kelas').rows.forEach(({ barisKe, data }) => {
    const idRiwayat = String(ambilNilaiKolom(data, ['idriwayat'])).trim();
    const nis = String(ambilNilaiKolom(data, ['nis'])).trim();
    const ka = String(ambilNilaiKolom(data, ['kelasalas', 'kelasal', 'kelasasal'])).trim();
    const kt = String(ambilNilaiKolom(data, ['kelastujuan'])).trim();
    const stRaw = String(ambilNilaiKolom(data, ['statussiswa', 'status'])).trim().toLowerCase();
    const lt = String(ambilNilaiKolom(data, ['tahunlulus'])).trim();

    const masalah = [];
    if (!idRiwayat || !riwayatMap.has(idRiwayat)) {
      masalah.push(`ID Riwayat "${idRiwayat}" tidak ditemukan pada sheet Riwayat Periode`);
    }
    if (!VALID_NIS_RE.test(nis)) masalah.push(`NIS "${nis}" tidak valid`);
    if (!VALID_KELAS_RE.test(ka)) masalah.push(`Kelas Asal "${ka}" tidak valid`);
    if (!VALID_KELAS_RE.test(kt)) masalah.push(`Kelas Tujuan "${kt}" tidak valid`);
    const st = stRaw === 'lulus' ? 'lulus' : stRaw === '' || stRaw === 'aktif' ? 'aktif' : '';
    if (!st) masalah.push(`Status Siswa "${stRaw}" harus aktif atau lulus`);
    if (lt !== '' && !VALID_TAHUN_AJARAN_RE.test(lt)) {
      masalah.push(`Tahun Lulus "${lt}" tidak valid`);
    }

    if (masalah.length > 0) {
      tambahErrorBaris('Rencana Naik Kelas', barisKe, `${idRiwayat}:${nis}`, masalah.join('; '));
      return;
    }

    const parent = riwayatMap.get(idRiwayat);
    if (!parent.data.rencanaPindah) parent.data.rencanaPindah = {};
    if (Object.keys(parent.data.rencanaPindah).length >= 1000 && !parent.data.rencanaPindah[nis]) {
      tambahErrorBaris(
        'Rencana Naik Kelas',
        barisKe,
        `${idRiwayat}:${nis}`,
        'Jumlah siswa pada rencanaPindah melebihi batas 1000'
      );
      return;
    }
    parent.data.rencanaPindah[nis] = { ka, kt, st, lt: st === 'lulus' ? lt : '' };
  });
  const riwayatPeriodeDocs = Array.from(riwayatMap.values());

  // 12. Pengaturan
  const pengaturanMap = new Map();
  parsedSheets.get('Pengaturan').rows.forEach(({ barisKe, data }) => {
    const k = String(ambilNilaiKolom(data, ['pengaturan'])).trim();
    const v = ambilNilaiKolom(data, ['nilai']);
    if (k) pengaturanMap.set(k.toLowerCase(), { barisKe, value: v });
  });

  const pengaturanDocs = [];
  const rawBobotTugas = pengaturanMap.get('bobot tugas (%)');
  const rawBobotAsas = pengaturanMap.get('bobot asas (%)');
  if (rawBobotTugas || rawBobotAsas) {
    const t = Number(String(rawBobotTugas?.value ?? '').replace(',', '.'));
    const a = Number(String(rawBobotAsas?.value ?? '').replace(',', '.'));
    if (
      Number.isNaN(t) ||
      Number.isNaN(a) ||
      t < 0 ||
      a < 0 ||
      t > 100 ||
      a > 100 ||
      Math.round((t + a) * 100) !== 10000
    ) {
      tambahErrorBaris(
        'Pengaturan',
        rawBobotTugas?.barisKe || rawBobotAsas?.barisKe || 2,
        'bobotNilai',
        'Bobot Tugas + Bobot ASAS harus bernilai angka 0–100 dan berjumlah tepat 100'
      );
    } else {
      pengaturanDocs.push({
        id: 'bobotNilai',
        barisKe: rawBobotTugas?.barisKe || 2,
        data: { tugas: t, asas: a }
      });
    }
  }

  const rawKkm = pengaturanMap.get('kkm sekolah');
  if (rawKkm) {
    const kkmNum = Number(String(rawKkm.value ?? '').replace(',', '.'));
    if (Number.isNaN(kkmNum) || kkmNum < 0 || kkmNum > 100) {
      tambahErrorBaris('Pengaturan', rawKkm.barisKe, 'kkm', 'KKM Sekolah harus angka 0–100');
    } else {
      pengaturanDocs.push({
        id: 'kkm',
        barisKe: rawKkm.barisKe,
        data: { kkm: kkmNum }
      });
    }
  }

  const rawTaAktif = pengaturanMap.get('tahun ajaran aktif');
  const rawSmtAktif = pengaturanMap.get('semester aktif');
  const rawTaAwal = pengaturanMap.get('tahun awal data');
  const rawStatusPeriode = pengaturanMap.get('status periode aktif');
  const statusPeriodeStr = String(rawStatusPeriode?.value ?? '').trim().toLowerCase();

  if (statusPeriodeStr !== 'bawaan' && (rawTaAktif || rawSmtAktif || rawTaAwal)) {
    const ta = String(rawTaAktif?.value ?? '').trim();
    const smt = String(rawSmtAktif?.value ?? '').trim();
    const tAwal = String(rawTaAwal?.value ?? ta).trim();
    const masalahPeriode = [];
    if (!VALID_TAHUN_AJARAN_RE.test(ta)) {
      masalahPeriode.push(`Tahun Ajaran Aktif "${ta}" tidak valid`);
    }
    if (smt !== 'Ganjil' && smt !== 'Genap') {
      masalahPeriode.push(`Semester Aktif "${smt}" harus Ganjil atau Genap`);
    }
    if (!VALID_TAHUN_AJARAN_RE.test(tAwal)) {
      masalahPeriode.push(`Tahun Awal Data "${tAwal}" tidak valid`);
    }
    if (masalahPeriode.length > 0) {
      tambahErrorBaris(
        'Pengaturan',
        rawTaAktif?.barisKe || 2,
        'periodeAktif',
        masalahPeriode.join('; ')
      );
    } else {
      pengaturanDocs.push({
        id: 'periodeAktif',
        barisKe: rawTaAktif?.barisKe || 2,
        data: { tahunAjaran: ta, semester: smt, tahunAwal: tAwal }
      });
    }
  }

  return {
    fileName: namaFile,
    collections: {
      pengaturan: pengaturanDocs,
      kelas: kelasDocs,
      mapel: mapelDocs,
      undanganGuru: undanganDocs,
      users: usersDocs,
      siswa: siswaDocs,
      absensi: absensiDocs,
      rekapAbsen: rekapAbsenDocs,
      nilai: nilaiDocs,
      arsipKelas: arsipKelasDocs,
      riwayatPeriode: riwayatPeriodeDocs
    },
    invalidRows
  };
}


