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
  semesterRaw = '',
  semesterLabel,
  tanggalCetakLabel = '',
  kkm = 75,
  stats
}) {
  const XLSX = pastikanSheetJS();
  const tglCetak = tanggalCetakLabel || formatTanggalCetakDefault();
  const periodeTeks = semesterRaw ? `Semester ${semesterRaw}` : semesterLabel || 'Semua Semester';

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
  const smtPart = formatSemesterNamaFile(semesterRaw, semesterLabel);
  const fileName = `Rekap-Nilai_${kelasPart}_${mapelPart}_${smtPart}.xlsx`;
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

export function exportBackupSemuaDataExcel({
  siswaList = [],
  kelasList = [],
  mapelList = [],
  absensiList = [],
  rekapAbsenList = [],
  nilaiList = [],
  usersList = [],
  undanganGuruList = [],
  bobot = { tugas: 60, asas: 40 },
  kkm = 75,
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
    ['NIS', 'Nama Siswa', 'Kelas', 'JK'],
    siswaList.map((s) => [s.nis || s.id, s.nama || '', s.kelas || '', s.jk || ''])
  );

  // 2. Daftar Kelas
  tambahSheet(
    'Daftar Kelas',
    ['Nama Kelas', 'Wali Kelas', 'Tahun Ajaran'],
    kelasList.map((k) => [k.nama || k.id, k.waliKelas || '', k.tahunAjaran || ''])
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
    ['ID Mapel', 'Nama Mata Pelajaran', 'Guru Pengampu'],
    mapelList.map((m) => {
      const nama = m.nama || '';
      const gurus = Array.from(new Set(guruPerMapel.get(nama) || [])).sort((a, b) =>
        a.localeCompare(b, 'id')
      );
      return [m.id, nama, gurus.join(', ')];
    })
  );

  // 4. Absensi Harian
  const absenRows = [];
  absensiList
    .slice()
    .sort((a, b) => String(a.tanggal || '').localeCompare(String(b.tanggal || '')))
    .forEach((docAbs) => {
      const recs = docAbs.records || {};
      Object.entries(recs).forEach(([nis, status]) => {
        const s = siswaMap.get(nis);
        absenRows.push([docAbs.tanggal || '', docAbs.kelas || '', nis, s?.nama || '-', status]);
      });
    });
  tambahSheet('Absensi Harian', ['Tanggal', 'Kelas', 'NIS', 'Nama Siswa', 'Status'], absenRows);

  // 5. Rekap Absen Bulanan
  const rekapRows = [];
  rekapAbsenList.forEach((docRekap) => {
    const ringkasan = docRekap.ringkasan || {};
    Object.entries(ringkasan).forEach(([nis, item]) => {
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
    ['NIS', 'Nama Siswa', 'Kelas', 'Mata Pelajaran', 'Semester', 'Tugas', 'ASAS', 'Nilai Akhir'],
    nilaiList.map((n) => [
      n.nis || '',
      siswaMap.get(n.nis)?.nama || '-',
      n.kelas || '',
      n.mapel || '',
      n.semester || '',
      n.tugas ?? '-',
      n.asas ?? '-',
      n.akhir ?? '-'
    ])
  );

  // 7. Akun Pengguna
  tambahSheet(
    'Akun Pengguna',
    ['Nama', 'Email', 'Peran', 'Kelas Diajar', 'Mapel Diampu', 'Wali Kelas', 'Status'],
    usersList.map((u) => [
      u.nama || '',
      u.email || '',
      u.role || '',
      Array.isArray(u.kelasDiampu) ? u.kelasDiampu.join(', ') : '',
      Array.isArray(u.mapelDiampu) ? u.mapelDiampu.join(', ') : '',
      u.waliKelas || '',
      u.aktif === false ? 'Nonaktif' : 'Aktif'
    ])
  );

  // 8. Undangan Guru
  tambahSheet(
    'Undangan Guru',
    ['Nama', 'Email', 'Peran', 'Kelas Diampu', 'Mata Pelajaran', 'Kelas Perwalian', 'Status'],
    undanganGuruList.map((inv) => [
      inv.nama || '',
      inv.email || '',
      inv.role || '',
      Array.isArray(inv.kelasDiampu) ? inv.kelasDiampu.join(', ') : '',
      Array.isArray(inv.mapelDiampu) ? inv.mapelDiampu.join(', ') : '',
      inv.waliKelas || '',
      'Menunggu login pertama'
    ])
  );

  // 9. Pengaturan
  tambahSheet('Pengaturan', ['Pengaturan', 'Nilai'], [
    ['Nama Aplikasi', APP_NAME],
    ['Nama Sekolah', SEKOLAH],
    ['Bobot Tugas (%)', bobot?.tugas ?? 60],
    ['Bobot ASAS (%)', bobot?.asas ?? 40],
    ['KKM Sekolah', kkm ?? 75]
  ]);

  const stempel = bersihkanNamaFile(tanggalHariIniStr || new Date().toISOString().slice(0, 10));
  const fileName = `Cadangan_Data_${bersihkanNamaFile(APP_SHORT_NAME)}_${stempel}.xlsx`;
  tulisWorkbookAman(XLSX, wb, fileName);
  return fileName;
}
