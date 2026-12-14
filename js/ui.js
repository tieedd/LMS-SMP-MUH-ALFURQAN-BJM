import {
  collection,
  setDoc,
  updateDoc,
  deleteDoc,
  doc,
  query,
  where,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getFirebaseServices,
  OperationType,
  handleFirestoreError,
  buatAkunAuthOlehAdmin,
  pesanRamahError,
  buatIdAman
} from './firebase.js';
import { APP_NAME, APP_SHORT_NAME, SEKOLAH } from './config.js';
import {
  downloadTemplateSiswaExcel,
  parseSiswaExcelFile,
  downloadTemplateGuruExcel,
  parseGuruExcelFile,
  exportBackupSemuaDataExcel
} from './excel.js';
import {
  bacaDoc,
  bacaDocs,
  hitungDokumen,
  jalankanDenganAksi,
  renderPanelStatistikBaca
} from './ukurBaca.js';
import {
  ambilCache,
  simpanCache,
  hapusCache,
  hapusCachePrefix
} from './cacheData.js';

// ==========================================================================
// State Bersama Data Master (Siswa, Kelas, Mapel, Akun) & Navigasi
// ==========================================================================

let daftarSiswa = [];
let loadedSiswaKelasSet = new Set();
let semuaSiswaAdminDimuat = false;
let daftarKelas = [];
let daftarMapel = [];
let daftarAkun = [];
let daftarUndanganGuru = [];
let akunSudahDimuat = false;
let profilPengguna = null;
let menuAktif = 'absen';
let previewImportState = null;
let previewImportGuruState = null;
let backupPromosiSudahDiunduh = false;
const menuChangeCallbacks = [];
const rekapPerluRefresh = { absen: true, nilai: true };

const LAST_BACKUP_TS_KEY = 'al_furqan_last_backup_ts';
const KOLEKSI_BACKUP_LISTABLE = [
  { key: 'siswa', label: 'Data Siswa' },
  { key: 'kelas', label: 'Daftar Kelas' },
  { key: 'mapel', label: 'Mata Pelajaran' },
  { key: 'absensi', label: 'Absensi Harian' },
  { key: 'rekapAbsen', label: 'Rekap Absen Bulanan' },
  { key: 'nilai', label: 'Nilai Siswa' },
  { key: 'users', label: 'Akun Pengguna' },
  { key: 'undanganGuru', label: 'Undangan Guru' },
  { key: 'arsipKelas', label: 'Arsip Kelas' },
  { key: 'riwayatPeriode', label: 'Riwayat Periode' }
];

function getDefaultTahunAjaran() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  return m >= 7 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

function getDefaultSemester() {
  const m = new Date().getMonth() + 1;
  return m >= 7 ? 'Ganjil' : 'Genap';
}

let periodeAktif = {
  tahunAjaran: getDefaultTahunAjaran(),
  semester: getDefaultSemester(),
  tahunAwal: getDefaultTahunAjaran(),
  sudahDiatur: false
};
let periodeSudahDimuat = false;

const JUDUL_HALAMAN_HP = {
  absen: `${APP_SHORT_NAME} · Absen Siswa`,
  nilai: `${APP_SHORT_NAME} · Input Nilai`,
  rekap: `${APP_SHORT_NAME} · Rekap & Excel`,
  data: `${APP_SHORT_NAME} · Data Sekolah`,
  'data-siswa': `${APP_SHORT_NAME} · Data Siswa`,
  'data-akademik': `${APP_SHORT_NAME} · Kelas & Mapel`,
  'data-akun': `${APP_SHORT_NAME} · Akun Guru`,
  'data-cadangan': `${APP_SHORT_NAME} · Cadangan Data`,
  'data-periode': `${APP_SHORT_NAME} · Periode & Naik Kelas`,
  panduan: `${APP_SHORT_NAME} · Panduan Guru`
};

export function tandaiRekapPerluRefresh(jenis = 'semua') {
  if (jenis === 'absen' || jenis === 'semua') rekapPerluRefresh.absen = true;
  if (jenis === 'nilai' || jenis === 'semua') rekapPerluRefresh.nilai = true;
}

export function ambilDanResetRefreshRekap(jenis) {
  const perlu = Boolean(rekapPerluRefresh[jenis]);
  rekapPerluRefresh[jenis] = false;
  return perlu;
}

export const DAFTAR_MAPEL_STANDAR = [
  'PAI & Budi Pekerti',
  'Kemuhammadiyahan',
  'Bahasa Indonesia',
  'Matematika',
  'Bahasa Inggris',
  'IPA',
  'IPS',
  'PPKn',
  'Informatika',
  'PJOK',
  'Seni Budaya',
  'Bahasa Arab'
];

const KELAS_AWAL = ['7A', '7B', '8A', '8B', '9A', '9B'];

const CONTOH_SISWA = [
  { nis: '2026001', nama: 'Ahmad Fauzi', kelas: '7A', jk: 'L' },
  { nis: '2026002', nama: 'Aisyah Putri Ramadhani', kelas: '7A', jk: 'P' },
  { nis: '2026003', nama: 'Bagus Pratama', kelas: '7A', jk: 'L' },
  { nis: '2026004', nama: 'Fatimah Azzahra', kelas: '7A', jk: 'P' },
  { nis: '2026005', nama: 'Muhammad Rizky', kelas: '7A', jk: 'L' },
  { nis: '2026006', nama: 'Nadia Khairunnisa', kelas: '7B', jk: 'P' },
  { nis: '2026007', nama: 'Rafi Akbar', kelas: '7B', jk: 'L' },
  { nis: '2026008', nama: 'Siti Aminah', kelas: '7B', jk: 'P' },
  { nis: '2026009', nama: 'Umar Al Faruq', kelas: '7B', jk: 'L' },
  { nis: '2026010', nama: 'Zahra Maulida', kelas: '7B', jk: 'P' }
];

// ==========================================================================
// Pengelolaan Peran Pengguna (admin, guru, wali_kelas)
// ==========================================================================

export function setProfilPengguna(profile) {
  profilPengguna = profile;
}

export function getProfilPengguna() {
  return profilPengguna;
}

export function getPeranPengguna() {
  return profilPengguna?.role || 'guru';
}

export function isAdmin() {
  return getPeranPengguna() === 'admin';
}

export function isGuru() {
  return getPeranPengguna() === 'guru';
}

export function adalahWaliSaja(profile = profilPengguna) {
  return (profile?.role || getPeranPengguna()) === 'wali_kelas';
}

export function getKelasPerwalian(profile = profilPengguna) {
  if (!profile) return '';
  if (profile.role !== 'guru' && profile.role !== 'wali_kelas') return '';
  return String(profile.waliKelas || '').trim();
}

export function punyaKelasPerwalian(profile = profilPengguna) {
  return getKelasPerwalian(profile).length > 0;
}

export function isWaliKelas() {
  return punyaKelasPerwalian();
}

export function getPeranLabel(profile = profilPengguna) {
  if (!profile) return 'Guru';
  if (profile.role === 'admin') return 'Admin Sekolah';
  const wali = String(profile.waliKelas || '').trim();
  if (profile.role === 'wali_kelas') {
    return wali ? `Wali Kelas ${wali}` : 'Wali Kelas';
  }
  if (profile.role === 'guru' && wali) {
    return `Guru · Wali Kelas ${wali}`;
  }
  return 'Guru Mata Pelajaran';
}

// Kelas yang boleh diisi input (Absen & Nilai): hanya kelasDiampu untuk guru
export function getKelasInputDiizinkan() {
  if (!profilPengguna) return [];
  if (profilPengguna.role === 'admin') return null; // null = semua kelas
  if (profilPengguna.role === 'wali_kelas') return [];
  return Array.isArray(profilPengguna.kelasDiampu)
    ? Array.from(new Set(profilPengguna.kelasDiampu.filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'id')
      )
    : [];
}

// Mapel yang boleh diisi input (Nilai): hanya mapelDiampu untuk guru
export function getMapelInputDiizinkan() {
  if (!profilPengguna) return [];
  if (profilPengguna.role === 'admin') return null; // null = semua mapel
  if (profilPengguna.role === 'wali_kelas') return [];
  return Array.isArray(profilPengguna.mapelDiampu)
    ? Array.from(new Set(profilPengguna.mapelDiampu.filter(Boolean)))
    : [];
}

// Kelas untuk Rekap & Daftar Siswa: gabungan kelasDiampu dan waliKelas
export function getKelasYangDiizinkan() {
  if (!profilPengguna) return [];
  if (profilPengguna.role === 'admin') return null; // null = semua kelas
  const wali = String(profilPengguna.waliKelas || '').trim();
  if (profilPengguna.role === 'wali_kelas') {
    return wali ? [wali] : [];
  }
  const gabung = new Set(
    Array.isArray(profilPengguna.kelasDiampu)
      ? profilPengguna.kelasDiampu.filter(Boolean)
      : []
  );
  if (wali) gabung.add(wali);
  return Array.from(gabung).sort((a, b) => a.localeCompare(b, 'id'));
}

export function getMapelYangDiizinkan() {
  if (!profilPengguna) return [];
  if (profilPengguna.role === 'admin' || punyaKelasPerwalian(profilPengguna)) {
    return null; // null = semua mapel (admin, wali_kelas, atau guru dengan kelas perwalian)
  }
  return Array.isArray(profilPengguna.mapelDiampu)
    ? Array.from(new Set(profilPengguna.mapelDiampu.filter(Boolean)))
    : [];
}

// ==========================================================================
// Helper Keamanan & Format Tanggal
// ==========================================================================

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function tanggalHariIni() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function bulanIni() {
  return tanggalHariIni().slice(0, 7);
}

const NAMA_BULAN = [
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

export function formatTanggalIndonesia(yyyyMmDd) {
  if (!yyyyMmDd || !/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return yyyyMmDd || '-';
  const [y, m, d] = yyyyMmDd.split('-');
  const idx = Number(m) - 1;
  return `${Number(d)} ${NAMA_BULAN[idx] || m} ${y}`;
}

export function formatBulanIndonesia(yyyyMm) {
  if (!yyyyMm || !/^\d{4}-\d{2}$/.test(yyyyMm)) return 'Semua Tanggal';
  const [y, m] = yyyyMm.split('-');
  const idx = Number(m) - 1;
  return `${NAMA_BULAN[idx] || m} ${y}`;
}

// ==========================================================================
// Notifikasi Ramah (Toast) & Dialog Konfirmasi
// ==========================================================================

function buatToast(pesan, tipe, { large = false, duration = 4500 } = {}) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${tipe}${large ? ' toast--large' : ''}`;

  const textSpan = document.createElement('span');
  textSpan.textContent = pesan;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Tutup pemberitahuan');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => toast.remove());

  toast.appendChild(textSpan);
  toast.appendChild(closeBtn);
  container.appendChild(toast);

  window.setTimeout(() => {
    if (toast.isConnected) toast.remove();
  }, duration);
}

export function tampilkanSukses(pesan) {
  buatToast(pesan, 'success');
}

export function tampilkanSuksesBesar(pesan) {
  buatToast(pesan, 'success', { large: true, duration: 5500 });
}

export function tampilkanError(pesan) {
  buatToast(pesan, 'error');
}

export function tampilkanInfo(pesan) {
  buatToast(pesan, 'info');
}

export function bukaModal({ title, bodyElement }) {
  const overlay = document.getElementById('modal-overlay');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  if (!overlay || !titleEl || !bodyEl) return;

  titleEl.textContent = title;
  bodyEl.innerHTML = '';
  bodyEl.appendChild(bodyElement);
  overlay.hidden = false;
}

let activeKonfirmasiCancel = null;

export function tutupModal() {
  if (typeof activeKonfirmasiCancel === 'function') {
    const cancelFn = activeKonfirmasiCancel;
    cancelFn();
    return;
  }
  const overlay = document.getElementById('modal-overlay');
  const bodyEl = document.getElementById('modal-body');
  if (overlay) overlay.hidden = true;
  if (bodyEl) bodyEl.innerHTML = '';
}

export function konfirmasiAksi({ title, message, confirmLabel = 'Ya, Lanjutkan', danger = false }) {
  return new Promise((resolve) => {
    const overlay = document.getElementById('modal-overlay');
    const titleEl = document.getElementById('modal-title');
    const bodyEl = document.getElementById('modal-body');

    const adaModalSebelumnya = Boolean(
      overlay && !overlay.hidden && bodyEl && bodyEl.childNodes.length > 0 && !activeKonfirmasiCancel
    );
    const prevTitle = adaModalSebelumnya && titleEl ? titleEl.textContent : '';
    const prevNodes = adaModalSebelumnya ? Array.from(bodyEl.childNodes) : [];
    if (adaModalSebelumnya) {
      const stash = document.createDocumentFragment();
      prevNodes.forEach((n) => stash.appendChild(n));
    }

    let settled = false;
    function selesaikan(hasil) {
      if (settled) return;
      settled = true;
      activeKonfirmasiCancel = null;
      if (adaModalSebelumnya && overlay && titleEl && bodyEl) {
        titleEl.textContent = prevTitle;
        bodyEl.innerHTML = '';
        prevNodes.forEach((n) => bodyEl.appendChild(n));
        overlay.hidden = false;
      } else {
        const ov = document.getElementById('modal-overlay');
        const bd = document.getElementById('modal-body');
        if (ov) ov.hidden = true;
        if (bd) bd.innerHTML = '';
      }
      resolve(hasil);
    }

    activeKonfirmasiCancel = () => selesaikan(false);

    const wrap = document.createElement('div');
    const p = document.createElement('p');
    p.style.margin = '0 0 12px';
    p.textContent = message;

    const footer = document.createElement('div');
    footer.className = 'modal-footer';

    const btnBatal = document.createElement('button');
    btnBatal.type = 'button';
    btnBatal.className = 'btn btn-secondary';
    btnBatal.textContent = 'Batal';
    btnBatal.addEventListener('click', () => selesaikan(false));

    const btnOk = document.createElement('button');
    btnOk.type = 'button';
    btnOk.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    btnOk.textContent = confirmLabel;
    btnOk.addEventListener('click', () => selesaikan(true));

    footer.appendChild(btnBatal);
    footer.appendChild(btnOk);
    wrap.appendChild(p);
    wrap.appendChild(footer);

    bukaModal({ title, bodyElement: wrap });
  });
}

// ==========================================================================
// Navigasi 4 Menu & Pengaturan Tampilan Sesuai Peran
// ==========================================================================

export function onMenuChange(cb) {
  menuChangeCallbacks.push(cb);
}

export function terapkanTampilanPeran() {
  const role = getPeranPengguna();
  const waliSaja = adalahWaliSaja();
  const adminMode = role === 'admin';

  document.querySelectorAll('[data-menu]').forEach((btn) => {
    const target = btn.dataset.menu;
    if (waliSaja && (target === 'absen' || target === 'nilai')) {
      btn.hidden = true;
    } else {
      btn.hidden = false;
    }
  });

  const bottomNav = document.getElementById('bottom-nav');
  if (bottomNav) {
    bottomNav.classList.toggle('is-two-cols', waliSaja);
  }

  const sidebarDataLabel = document.getElementById('sidebar-data-label');
  const sidebarDataSubmenu = document.getElementById('sidebar-data-submenu');
  const siswaBackBar = document.getElementById('siswa-back-bar');
  const adminExcelControls = document.getElementById('admin-excel-controls');
  const btnTambahSiswa = document.getElementById('btn-tambah-siswa');
  const descEl = document.getElementById('siswa-page-desc');

  if (sidebarDataLabel) {
    sidebarDataLabel.textContent = adminMode ? 'Data Sekolah' : 'Data Siswa';
  }
  if (sidebarDataSubmenu) {
    sidebarDataSubmenu.hidden = !adminMode;
  }
  if (siswaBackBar) {
    siswaBackBar.hidden = !adminMode;
  }
  if (adminExcelControls) {
    adminExcelControls.hidden = !adminMode;
  }
  if (btnTambahSiswa) {
    btnTambahSiswa.hidden = !adminMode;
  }

  document.querySelectorAll('[data-guide-menu]').forEach((btn) => {
    const target = btn.dataset.guideMenu;
    if (waliSaja && (target === 'absen' || target === 'nilai')) {
      btn.hidden = true;
    } else {
      btn.hidden = false;
    }
  });

  const btnHeaderPeriode = document.getElementById('btn-header-periode');
  if (btnHeaderPeriode) {
    btnHeaderPeriode.hidden = !adminMode;
  }

  const btnExportSemuaKelas = document.getElementById('btn-export-rekap-semua-kelas');
  if (btnExportSemuaKelas) {
    btnExportSemuaKelas.hidden = !adminMode;
  }

  perbaruiTampilanPeriodeHeader();

  if (!adminMode) {
    if (descEl) {
      if (waliSaja) {
        descEl.textContent = `Daftar siswa di kelas perwalian Anda (${profilPengguna?.waliKelas || '-'}).`;
      } else if (punyaKelasPerwalian()) {
        descEl.textContent = `Daftar siswa di kelas yang Anda ajar dan kelas perwalian Anda (${getKelasPerwalian()}).`;
      } else {
        descEl.textContent = 'Daftar siswa di kelas yang Anda ajar.';
      }
    }
  } else if (descEl) {
    descEl.textContent =
      'Tambah siswa satu per satu, unduh template, atau unggah daftar siswa dari file Excel.';
  }
}

export function aturMenuAktif(menu) {
  const adminMode = isAdmin();
  if (menu === 'siswa') {
    menu = 'data-siswa';
  }
  if (adalahWaliSaja() && (menu === 'absen' || menu === 'nilai')) {
    menu = 'rekap';
  }
  if (
    !adminMode &&
    (menu === 'data' ||
      menu === 'data-akademik' ||
      menu === 'data-akun' ||
      menu === 'data-cadangan' ||
      menu === 'data-periode')
  ) {
    menu = 'data-siswa';
  }

  menuAktif = menu;

  document.querySelectorAll('[data-menu]').forEach((btn) => {
    const target = btn.dataset.menu;
    const isBottomData = btn.classList.contains('bottom-nav-item') && target === 'data';
    const isSidebarDataParent = btn.classList.contains('nav-item') && target === 'data';

    let aktif = target === menu;
    let parentAktif = false;

    if (isBottomData) {
      aktif = menu === 'data' || menu.startsWith('data-');
    } else if (isSidebarDataParent) {
      if (adminMode) {
        aktif = menu === 'data' || menu === 'data-cadangan';
        parentAktif =
          menu === 'data-siswa' ||
          menu === 'data-akademik' ||
          menu === 'data-akun' ||
          menu === 'data-periode';
      } else {
        aktif = menu === 'data-siswa';
      }
    }

    btn.classList.toggle('is-active', aktif);
    btn.classList.toggle('is-parent-active', parentAktif);

    if (aktif) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });

  const sections = {
    absen: document.getElementById('halaman-absen'),
    nilai: document.getElementById('halaman-nilai'),
    rekap: document.getElementById('halaman-rekap'),
    data: document.getElementById('halaman-data-sekolah'),
    'data-siswa': document.getElementById('halaman-siswa'),
    'data-akademik': document.getElementById('halaman-akademik'),
    'data-akun': document.getElementById('halaman-akun'),
    'data-cadangan': document.getElementById('halaman-cadangan'),
    'data-periode': document.getElementById('halaman-periode'),
    panduan: document.getElementById('halaman-panduan')
  };

  Object.entries(sections).forEach(([key, el]) => {
    if (el) el.hidden = key !== menu;
  });

  const mobileTitle = document.getElementById('mobile-page-title');
  if (mobileTitle) {
    if (!adminMode && menu === 'data-siswa') {
      mobileTitle.textContent = JUDUL_HALAMAN_HP['data-siswa'];
    } else {
      mobileTitle.textContent = JUDUL_HALAMAN_HP[menu] || APP_NAME;
    }
  }

  if (menu === 'data-siswa') {
    const filterKelas = document.getElementById('siswa-filter-kelas')?.value || '';
    muatDataSiswa({
      muatSemuaAdmin: adminMode,
      muatSemuaGuru: !adminMode && !filterKelas
    }).then(() => {
      if (!adminMode && filterKelas) {
        return pastikanSiswaKelas(filterKelas).then(() => renderHalamanSiswa());
      }
      return undefined;
    });
  } else if (menu === 'data-akademik' && adminMode) {
    muatDataKelasDanMapel().then(() => renderHalamanAkademik());
  } else if (menu === 'data-akun' && adminMode) {
    muatDaftarAkun(true);
  } else if (menu === 'data-cadangan' && adminMode) {
    renderPanelStatistikBaca({ tampilkan: true });
  }

  menuChangeCallbacks.forEach((cb) => cb(menu));
}

export function getMenuAktif() {
  return menuAktif;
}

export function initNavigasi() {
  document.querySelectorAll('[data-menu]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.menu;
      if (target) aturMenuAktif(target);
    });
  });

  document.querySelectorAll('[data-guide-menu]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.guideMenu;
      if (target) {
        aturMenuAktif(target);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  });

  const btnCloseModal = document.getElementById('btn-modal-close');
  const overlay = document.getElementById('modal-overlay');
  if (btnCloseModal) {
    btnCloseModal.addEventListener('click', tutupModal);
  }
  if (overlay) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) tutupModal();
    });
  }

  document.getElementById('btn-header-periode')?.addEventListener('click', () => {
    if (isAdmin()) aturMenuAktif('data-periode');
  });
}

// ==========================================================================
// Pengelolaan Periode Aktif & Status Cadangan Promosi
// ==========================================================================

export function getPeriodeAktif() {
  return { ...periodeAktif };
}

export function setPeriodeAktifLokal(nextPeriode) {
  const ta = String(nextPeriode?.tahunAjaran || getDefaultTahunAjaran()).trim();
  const smt = nextPeriode?.semester === 'Genap' ? 'Genap' : 'Ganjil';
  const taAwal = String(nextPeriode?.tahunAwal || ta).trim();
  periodeAktif = {
    tahunAjaran: ta,
    semester: smt,
    tahunAwal: taAwal,
    sudahDiatur: Boolean(nextPeriode?.sudahDiatur ?? true)
  };
  periodeSudahDimuat = true;
  simpanCache('periodeAktif', periodeAktif);
  tandaiRekapPerluRefresh('nilai');
  perbaruiTampilanPeriodeHeader();
}

export function perbaruiTampilanPeriodeHeader() {
  const { tahunAjaran, semester, sudahDiatur } = periodeAktif;
  const teksDesktop = `Tahun Ajaran ${tahunAjaran} · Semester ${semester}${
    sudahDiatur ? '' : ' (Bawaan — belum disimpan Admin)'
  }`;
  const teksRingkas = `TA ${tahunAjaran} · ${semester}`;

  const desktopEl = document.getElementById('desktop-periode-label');
  const sidebarEl = document.getElementById('sidebar-periode-label');
  const mobileEl = document.getElementById('mobile-periode-label');
  const nilaiInfoEl = document.getElementById('nilai-periode-info');
  const nilaiSmtSelect = document.getElementById('nilai-semester');
  const rekapNilaiSmtSelect = document.getElementById('rekap-nilai-semester');

  if (desktopEl) desktopEl.textContent = teksDesktop;
  if (sidebarEl) sidebarEl.textContent = `Periode: ${teksRingkas}`;
  if (mobileEl) mobileEl.textContent = `Periode: ${teksRingkas}`;
  if (nilaiInfoEl) nilaiInfoEl.textContent = `TA ${tahunAjaran} · Semester ${semester}`;

  if (nilaiSmtSelect) {
    nilaiSmtSelect.value = semester;
  }
  if (rekapNilaiSmtSelect) {
    rekapNilaiSmtSelect.innerHTML = `<option value="${escapeHtml(
      semester
    )}">TA ${escapeHtml(tahunAjaran)} · ${escapeHtml(semester)}</option>`;
    rekapNilaiSmtSelect.value = semester;
    rekapNilaiSmtSelect.disabled = true;
  }
}

export async function muatPeriodeAktif({ paksa = false, throwOnError = false } = {}) {
  if (!paksa) {
    if (periodeSudahDimuat) {
      perbaruiTampilanPeriodeHeader();
      return getPeriodeAktif();
    }
    const cached = ambilCache('periodeAktif');
    if (cached && cached.tahunAjaran) {
      periodeAktif = {
        tahunAjaran: cached.tahunAjaran,
        semester: cached.semester === 'Genap' ? 'Genap' : 'Ganjil',
        tahunAwal: cached.tahunAwal || cached.tahunAjaran,
        sudahDiatur: Boolean(cached.sudahDiatur)
      };
      periodeSudahDimuat = true;
      perbaruiTampilanPeriodeHeader();
      return getPeriodeAktif();
    }
  }

  const { db } = getFirebaseServices();
  try {
    const snap = await bacaDoc(doc(db, 'pengaturan', 'periodeAktif'), {
      koleksi: 'pengaturan'
    });
    if (snap.exists()) {
      const d = snap.data() || {};
      const ta = /^\d{4}-\d{4}$/.test(String(d.tahunAjaran || ''))
        ? d.tahunAjaran
        : getDefaultTahunAjaran();
      const smt = d.semester === 'Genap' ? 'Genap' : 'Ganjil';
      const taAwal = /^\d{4}-\d{4}$/.test(String(d.tahunAwal || '')) ? d.tahunAwal : ta;
      periodeAktif = {
        tahunAjaran: ta,
        semester: smt,
        tahunAwal: taAwal,
        sudahDiatur: true
      };
    } else {
      const taDefault = getDefaultTahunAjaran();
      periodeAktif = {
        tahunAjaran: taDefault,
        semester: getDefaultSemester(),
        tahunAwal: taDefault,
        sudahDiatur: false
      };
    }
    periodeSudahDimuat = true;
    simpanCache('periodeAktif', periodeAktif);
  } catch (error) {
    if (throwOnError) throw error;
  }

  perbaruiTampilanPeriodeHeader();
  return getPeriodeAktif();
}

export function apakahCadanganPromosiSudahDiunduh() {
  return backupPromosiSudahDiunduh;
}

export function resetStatusCadanganPromosi() {
  backupPromosiSudahDiunduh = false;
}

// ==========================================================================
// Pengelolaan Data Master (Kelas, Mapel, Siswa)
// ==========================================================================

export function getDaftarSiswa() {
  return daftarSiswa;
}

export function getDaftarSiswaAktif() {
  return daftarSiswa.filter((s) => s.status !== 'lulus');
}

export function getDaftarKelasMaster() {
  return daftarKelas;
}

export function getDaftarMapelMaster() {
  return daftarMapel;
}

export function getDaftarAkunMaster() {
  return daftarAkun;
}

export function isAkunSudahDimuat() {
  return akunSudahDimuat;
}

export function getDaftarKelas() {
  const diizinkan = getKelasYangDiizinkan();
  const setKelas = new Set([
    ...daftarKelas.map((k) => k.nama || k.id).filter(Boolean),
    ...daftarSiswa.map((s) => s.kelas).filter(Boolean)
  ]);
  if (Array.isArray(diizinkan)) {
    diizinkan.forEach((k) => {
      if (k) setKelas.add(k);
    });
  }
  return Array.from(setKelas).sort((a, b) => a.localeCompare(b, 'id'));
}

export function sinkronkanDropdownKelas() {
  const kelasList = getDaftarKelas();
  const kelasInputList = isAdmin() ? kelasList : getKelasInputDiizinkan() || [];
  const waliSaja = adalahWaliSaja();
  const selectIds = [
    { id: 'absen-kelas', defaultLabel: 'Pilih Kelas', autoSelectFirst: true, inputOnly: true },
    { id: 'nilai-kelas', defaultLabel: 'Pilih Kelas', autoSelectFirst: true, inputOnly: true },
    {
      id: 'rekap-absen-kelas',
      defaultLabel: waliSaja ? 'Kelas Perwalian' : 'Semua Kelas',
      autoSelectFirst: false,
      inputOnly: false
    },
    {
      id: 'rekap-nilai-kelas',
      defaultLabel: waliSaja ? 'Kelas Perwalian' : 'Semua Kelas',
      autoSelectFirst: false,
      inputOnly: false
    },
    {
      id: 'siswa-filter-kelas',
      defaultLabel: waliSaja ? 'Kelas Perwalian' : 'Semua Kelas',
      autoSelectFirst: false,
      inputOnly: false
    }
  ];

  selectIds.forEach(({ id, defaultLabel, autoSelectFirst, inputOnly }) => {
    const select = document.getElementById(id);
    if (!select) return;
    const prevValue = select.value;

    select.innerHTML = '';

    if (waliSaja && profilPengguna?.waliKelas) {
      const opt = document.createElement('option');
      opt.value = profilPengguna.waliKelas;
      opt.textContent = `Kelas ${profilPengguna.waliKelas}`;
      select.appendChild(opt);
      select.value = profilPengguna.waliKelas;
      select.disabled = true;
      return;
    }

    const daftarOpsi = inputOnly ? kelasInputList : kelasList;

    select.disabled = false;
    const optDefault = document.createElement('option');
    optDefault.value = '';
    optDefault.textContent = defaultLabel;
    select.appendChild(optDefault);

    daftarOpsi.forEach((k) => {
      const opt = document.createElement('option');
      opt.value = k;
      opt.textContent = `Kelas ${k}`;
      select.appendChild(opt);
    });

    if (prevValue && daftarOpsi.includes(prevValue)) {
      select.value = prevValue;
    } else if (autoSelectFirst && daftarOpsi.length > 0) {
      select.value = daftarOpsi[0];
    }
  });
}

function normalisasiDocSiswa(d) {
  const data = typeof d.data === 'function' ? d.data() || {} : d || {};
  const id = d.id || data.id || data.nis || '';
  return {
    id,
    nis: id,
    nama: data.nama || '',
    kelas: data.kelas || '',
    jk: data.jk || data.jenisKelamin || 'L',
    status: data.status === 'lulus' ? 'lulus' : 'aktif',
    lulusTahun: typeof data.lulusTahun === 'string' ? data.lulusTahun : ''
  };
}

function gabungDanUrutkanSiswa(list) {
  const map = new Map();
  (list || []).forEach((item) => {
    if (item && item.id) {
      map.set(item.id, item);
    }
  });
  const items = Array.from(map.values());
  items.sort((a, b) => {
    const cmpKelas = String(a.kelas || '').localeCompare(String(b.kelas || ''), 'id');
    if (cmpKelas !== 0) return cmpKelas;
    return String(a.nama || '').localeCompare(String(b.nama || ''), 'id');
  });
  return items;
}

function sanitasiMasterUntukCache(items) {
  return (items || []).map((item) => ({
    id: item.id || '',
    nama: item.nama || '',
    ...(item.waliKelas !== undefined ? { waliKelas: item.waliKelas || '' } : {}),
    ...(item.tahunAjaran !== undefined ? { tahunAjaran: item.tahunAjaran || '' } : {})
  }));
}

function invalidasiCacheMaster({ siswa = false, kelas = false, mapel = false, kelasList = [] } = {}) {
  if (siswa) {
    hapusCache('siswa_all');
    semuaSiswaAdminDimuat = false;
    if (Array.isArray(kelasList) && kelasList.length > 0) {
      kelasList.forEach((k) => {
        if (!k) return;
        hapusCache(`siswa_kelas:${k}`);
        loadedSiswaKelasSet.delete(k);
      });
    } else {
      hapusCachePrefix('siswa_kelas:');
      loadedSiswaKelasSet.clear();
    }
  }
  if (kelas) hapusCache('kelas');
  if (mapel) hapusCache('mapel');
}

export async function muatDataKelasDanMapel({ paksa = false, throwOnError = false } = {}) {
  const { db } = getFirebaseServices();
  const role = getPeranPengguna();
  const kelasDiizinkan = getKelasYangDiizinkan();
  const mapelDiampu = Array.isArray(profilPengguna?.mapelDiampu) ? profilPengguna.mapelDiampu : [];

  try {
    // 1. Muat kelas (pakai cache sessionStorage jika tersedia dan tidak dipaksa)
    const cachedKelas = !paksa ? ambilCache('kelas') : null;
    if (Array.isArray(cachedKelas)) {
      daftarKelas = cachedKelas;
    } else {
      const kelasMap = new Map();
      if (role === 'admin') {
        const snap = await bacaDocs(collection(db, 'kelas'), { koleksi: 'kelas' });
        snap.forEach((d) => kelasMap.set(d.id, { id: d.id, ...d.data() }));
      } else if (Array.isArray(kelasDiizinkan) && kelasDiizinkan.length > 0) {
        const kelasUnik = Array.from(new Set(kelasDiizinkan.filter(Boolean)));
        const snaps = await Promise.all(
          kelasUnik.map((k) =>
            bacaDocs(query(collection(db, 'kelas'), where('nama', '==', k)), { koleksi: 'kelas' })
          )
        );
        snaps.forEach((snap) => {
          snap.forEach((d) => kelasMap.set(d.id, { id: d.id, ...d.data() }));
        });
      }
      const kelasItems = Array.from(kelasMap.values());
      kelasItems.sort((a, b) => String(a.nama || a.id).localeCompare(String(b.nama || b.id), 'id'));
      daftarKelas = kelasItems;
      simpanCache('kelas', sanitasiMasterUntukCache(kelasItems));
    }

    // 2. Muat mapel (pakai cache sessionStorage jika tersedia; guru wali kelas memakai cache mapel yg sama)
    const cachedMapel = !paksa ? ambilCache('mapel') : null;
    if (Array.isArray(cachedMapel)) {
      daftarMapel = cachedMapel;
    } else {
      const mapelMap = new Map();
      if (role === 'admin') {
        const snap = await bacaDocs(collection(db, 'mapel'), { koleksi: 'mapel' });
        snap.forEach((d) => mapelMap.set(d.id, { id: d.id, ...d.data() }));
      } else if (punyaKelasPerwalian()) {
        const snap = await bacaDocs(query(collection(db, 'mapel'), where('nama', '>=', '')), {
          koleksi: 'mapel'
        });
        snap.forEach((d) => mapelMap.set(d.id, { id: d.id, ...d.data() }));
      } else if (role === 'guru') {
        const mapelUnik = Array.from(new Set(mapelDiampu.filter(Boolean)));
        if (mapelUnik.length > 0) {
          const snaps = await Promise.all(
            mapelUnik.map((m) =>
              bacaDocs(query(collection(db, 'mapel'), where('nama', '==', m)), {
                koleksi: 'mapel'
              })
            )
          );
          snaps.forEach((snap) => {
            snap.forEach((d) => mapelMap.set(d.id, { id: d.id, ...d.data() }));
          });
        }
      }
      daftarMapel = Array.from(mapelMap.values()).sort((a, b) =>
        String(a.nama || '').localeCompare(String(b.nama || ''), 'id')
      );
      simpanCache('mapel', sanitasiMasterUntukCache(daftarMapel));
    }

    if (isAdmin() && menuAktif === 'data-akademik') {
      renderHalamanAkademik();
    }
  } catch (error) {
    console.error('[data] gagal memuat kelas/mapel:', error?.code || 'unknown', error);
    if (throwOnError) throw error;
    try {
      handleFirestoreError(error, OperationType.LIST, 'kelas/mapel');
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage || 'Gagal memuat daftar kelas dan mapel.');
    }
  }
}

export async function pastikanSiswaKelas(kelas, { paksa = false, aksi = '' } = {}) {
  const kelasTarget = String(kelas || '').trim();
  if (!kelasTarget) return [];

  if (!paksa) {
    if (semuaSiswaAdminDimuat) {
      return getDaftarSiswaAktif().filter((s) => s.kelas === kelasTarget);
    }
    if (isAdmin()) {
      const cachedAll = ambilCache('siswa_all');
      if (Array.isArray(cachedAll)) {
        daftarSiswa = gabungDanUrutkanSiswa(cachedAll);
        semuaSiswaAdminDimuat = true;
        return getDaftarSiswaAktif().filter((s) => s.kelas === kelasTarget);
      }
    }
    if (loadedSiswaKelasSet.has(kelasTarget)) {
      return getDaftarSiswaAktif().filter((s) => s.kelas === kelasTarget);
    }
    const cachedKelas = ambilCache(`siswa_kelas:${kelasTarget}`);
    if (Array.isArray(cachedKelas)) {
      const lainnya = daftarSiswa.filter((s) => s.kelas !== kelasTarget);
      daftarSiswa = gabungDanUrutkanSiswa([...lainnya, ...cachedKelas]);
      loadedSiswaKelasSet.add(kelasTarget);
      return getDaftarSiswaAktif().filter((s) => s.kelas === kelasTarget);
    }
  }

  const diizinkan = getKelasYangDiizinkan();
  if (Array.isArray(diizinkan) && !diizinkan.includes(kelasTarget)) {
    return [];
  }

  const { db } = getFirebaseServices();
  try {
    const snap = await bacaDocs(query(collection(db, 'siswa'), where('kelas', '==', kelasTarget)), {
      aksi,
      koleksi: 'siswa'
    });
    const listKelas = [];
    snap.forEach((d) => listKelas.push(normalisasiDocSiswa(d)));
    listKelas.sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));

    simpanCache(`siswa_kelas:${kelasTarget}`, listKelas);
    const lainnya = daftarSiswa.filter((s) => s.kelas !== kelasTarget);
    daftarSiswa = gabungDanUrutkanSiswa([...lainnya, ...listKelas]);
    loadedSiswaKelasSet.add(kelasTarget);
    return getDaftarSiswaAktif().filter((s) => s.kelas === kelasTarget);
  } catch (error) {
    console.error('[data] gagal memuat siswa per kelas:', error?.code || 'unknown', error);
    try {
      handleFirestoreError(error, OperationType.LIST, 'siswa');
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage || 'Gagal memuat daftar siswa kelas.');
    }
    return getDaftarSiswaAktif().filter((s) => s.kelas === kelasTarget);
  }
}

export async function pastikanSemuaSiswaAdmin({ paksa = false } = {}) {
  if (!isAdmin()) return daftarSiswa;
  if (semuaSiswaAdminDimuat && !paksa) {
    return daftarSiswa;
  }
  return await muatDataSiswa({ paksa, muatSemuaAdmin: true });
}

function pilihKelasAwalSiswa() {
  const kelasDiizinkan = getKelasYangDiizinkan();
  if (!Array.isArray(kelasDiizinkan) || kelasDiizinkan.length === 0) return '';
  const kelasUnik = Array.from(new Set(kelasDiizinkan.filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'id')
  );
  if (kelasUnik.length === 0) return '';

  const kandidatSelectIds = [
    'absen-kelas',
    'nilai-kelas',
    'rekap-absen-kelas',
    'rekap-nilai-kelas',
    'siswa-filter-kelas'
  ];
  for (const id of kandidatSelectIds) {
    const val = document.getElementById(id)?.value || '';
    if (val && kelasUnik.includes(val)) {
      return val;
    }
  }

  const kelasInput = getKelasInputDiizinkan() || [];
  const awalInput = kelasInput.find((k) => kelasUnik.includes(k));
  return awalInput || kelasUnik[0];
}

export function apakahDataAwalTercache() {
  if (!ambilCache('periodeAktif')) return false;
  if (!Array.isArray(ambilCache('kelas'))) return false;
  if (!Array.isArray(ambilCache('mapel'))) return false;
  if (getPeranPengguna() === 'admin') return true;
  const kelasAwal = pilihKelasAwalSiswa();
  if (!kelasAwal) return true;
  return Array.isArray(ambilCache(`siswa_kelas:${kelasAwal}`));
}

export async function muatDataSiswa({
  paksa = false,
  throwOnError = false,
  muatSemuaAdmin = false,
  muatSemuaGuru = false
} = {}) {
  const { db } = getFirebaseServices();
  const role = getPeranPengguna();
  const kelasDiizinkan = getKelasYangDiizinkan();

  await muatPeriodeAktif({ paksa, throwOnError });
  await muatDataKelasDanMapel({ paksa, throwOnError });

  if (Array.isArray(kelasDiizinkan) && kelasDiizinkan.length === 0) {
    daftarSiswa = [];
    loadedSiswaKelasSet.clear();
    sinkronkanDropdownKelas();
    renderHalamanSiswa();
    return daftarSiswa;
  }

  try {
    if (role === 'admin') {
      if (paksa && !muatSemuaAdmin) {
        semuaSiswaAdminDimuat = false;
        loadedSiswaKelasSet.clear();
        daftarSiswa = [];
      }

      if (!muatSemuaAdmin) {
        const cachedAll = !paksa ? ambilCache('siswa_all') : null;
        if (Array.isArray(cachedAll)) {
          daftarSiswa = gabungDanUrutkanSiswa(cachedAll);
          semuaSiswaAdminDimuat = true;
        } else {
          const terkumpul = [];
          daftarKelas.forEach((k) => {
            const namaKelas = k.nama || k.id;
            if (!namaKelas) return;
            const ck = !paksa ? ambilCache(`siswa_kelas:${namaKelas}`) : null;
            if (Array.isArray(ck)) {
              terkumpul.push(...ck);
              loadedSiswaKelasSet.add(namaKelas);
            }
          });
          daftarSiswa = gabungDanUrutkanSiswa(terkumpul);
        }

        tandaiRekapPerluRefresh('semua');
        sinkronkanDropdownKelas();
        if (menuAktif === 'data-siswa') {
          renderHalamanSiswa();
        }
        return daftarSiswa;
      }

      const cachedAll = !paksa ? ambilCache('siswa_all') : null;
      if (Array.isArray(cachedAll)) {
        daftarSiswa = gabungDanUrutkanSiswa(cachedAll);
        semuaSiswaAdminDimuat = true;
      } else {
        const snap = await bacaDocs(collection(db, 'siswa'), { koleksi: 'siswa' });
        const list = [];
        snap.forEach((d) => list.push(normalisasiDocSiswa(d)));
        daftarSiswa = gabungDanUrutkanSiswa(list);
        semuaSiswaAdminDimuat = true;
        simpanCache('siswa_all', daftarSiswa);
      }

      tandaiRekapPerluRefresh('semua');
      sinkronkanDropdownKelas();
      renderHalamanSiswa();
      return daftarSiswa;
    }

    // Guru / Wali Kelas: saat login hanya muat 1 kelas awal yang ditampilkan; kelas lain on-demand via pastikanSiswaKelas
    const kelasUnik = Array.from(new Set((kelasDiizinkan || []).filter(Boolean)));
    const kelasAwal = muatSemuaGuru ? '' : pilihKelasAwalSiswa();
    const terkumpul = [];
    const kelasPerluQuery = [];

    kelasUnik.forEach((k) => {
      const ck = !paksa ? ambilCache(`siswa_kelas:${k}`) : null;
      if (Array.isArray(ck)) {
        terkumpul.push(...ck);
        loadedSiswaKelasSet.add(k);
      } else if (muatSemuaGuru || k === kelasAwal) {
        kelasPerluQuery.push(k);
      }
    });

    if (kelasPerluQuery.length > 0) {
      const snaps = await Promise.all(
        kelasPerluQuery.map((k) =>
          bacaDocs(query(collection(db, 'siswa'), where('kelas', '==', k)), { koleksi: 'siswa' })
        )
      );
      snaps.forEach((snap, idx) => {
        const namaKelas = kelasPerluQuery[idx];
        const listKelas = [];
        snap.forEach((d) => listKelas.push(normalisasiDocSiswa(d)));
        listKelas.sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
        simpanCache(`siswa_kelas:${namaKelas}`, listKelas);
        loadedSiswaKelasSet.add(namaKelas);
        terkumpul.push(...listKelas);
      });
    }

    daftarSiswa = gabungDanUrutkanSiswa(terkumpul);
    tandaiRekapPerluRefresh('semua');
    sinkronkanDropdownKelas();
    renderHalamanSiswa();
    return daftarSiswa;
  } catch (error) {
    console.error('[data] gagal memuat siswa:', error?.code || 'unknown', error);
    if (throwOnError) throw error;
    try {
      handleFirestoreError(error, OperationType.LIST, 'siswa');
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage || 'Gagal memuat daftar siswa.');
    }
    return daftarSiswa;
  }
}

export async function isiKelasDanMapelAwal() {
  if (!isAdmin()) return;
  const { db } = getFirebaseServices();
  const taAktif = getPeriodeAktif().tahunAjaran;

  try {
    const batch = writeBatch(db);
    KELAS_AWAL.forEach((k) => {
      if (!daftarKelas.some((item) => item.id === k)) {
        batch.set(doc(db, 'kelas', k), {
          nama: k,
          waliKelas: '',
          tahunAjaran: taAktif,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
    });
    DAFTAR_MAPEL_STANDAR.forEach((m) => {
      const id = buatIdAman(m.toLowerCase());
      if (!daftarMapel.some((item) => item.id === id)) {
        batch.set(doc(db, 'mapel', id), {
          nama: m,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
    });
    await batch.commit();
    invalidasiCacheMaster({ kelas: true, mapel: true });
    tampilkanSukses('Daftar kelas (7A–9B) dan 12 mata pelajaran standar berhasil dibuat.');
    await muatDataKelasDanMapel({ paksa: true });
    sinkronkanDropdownKelas();
    renderHalamanAkademik();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, 'kelas/mapel');
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage);
    }
  }
}

export async function isiDataContohSiswa() {
  if (!isAdmin()) {
    tampilkanError('Hanya Admin sekolah yang dapat menambahkan data siswa.');
    return;
  }

  const { db } = getFirebaseServices();
  const taAktif = getPeriodeAktif().tahunAjaran;

  try {
    const batch = writeBatch(db);
    // Pastikan kelas 7A & 7B ada sebelum menulis siswa/{nis}
    ['7A', '7B'].forEach((k) => {
      if (!daftarKelas.some((item) => item.id === k)) {
        batch.set(doc(db, 'kelas', k), {
          nama: k,
          waliKelas: '',
          tahunAjaran: taAktif,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }
    });

    CONTOH_SISWA.forEach((s) => {
      batch.set(doc(db, 'siswa', s.nis), {
        nama: s.nama,
        kelas: s.kelas,
        jk: s.jk,
        status: 'aktif',
        lulusTahun: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    });

    await batch.commit();
    invalidasiCacheMaster({ siswa: true, kelas: true });
    tampilkanSukses('10 contoh data siswa dan kelas 7A/7B berhasil ditambahkan.');
    await muatDataSiswa({ paksa: true, muatSemuaAdmin: true });
    menuChangeCallbacks.forEach((cb) => cb(menuAktif));
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, 'siswa');
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage);
    }
  }
}

// ==========================================================================
// Form Tambah / Ubah / Hapus Siswa (Manual)
// ==========================================================================

function bukaFormSiswa(siswaEdit = null) {
  if (!isAdmin()) return;

  const kelasList = daftarKelas.map((k) => k.nama || k.id);
  if (kelasList.length === 0) {
    tampilkanError(
      'Daftar kelas masih kosong. Buat minimal 1 kelas terlebih dahulu di halaman "Kelas & Mapel".'
    );
    aturMenuAktif('data-akademik');
    return;
  }

  const isEdit = Boolean(siswaEdit);
  const form = document.createElement('form');
  form.className = 'email-form';
  form.style.marginTop = '0';

  const opsiKelasHtml = kelasList
    .map(
      (k) =>
        `<option value="${escapeHtml(k)}" ${siswaEdit?.kelas === k ? 'selected' : ''}>Kelas ${escapeHtml(
          k
        )}</option>`
    )
    .join('');

  form.innerHTML = `
    <div class="form-group">
      <label for="modal-siswa-nis" class="form-label">NIS (Nomor Induk Siswa)</label>
      <input
        type="text"
        id="modal-siswa-nis"
        class="form-input"
        placeholder="Contoh: 2026001"
        maxlength="30"
        required
        ${isEdit ? 'readonly' : ''}
        value="${escapeHtml(siswaEdit?.nis || '')}"
      />
    </div>
    <div class="form-group">
      <label for="modal-siswa-nama" class="form-label">Nama Lengkap Siswa</label>
      <input
        type="text"
        id="modal-siswa-nama"
        class="form-input"
        placeholder="Contoh: Ahmad Fauzi"
        maxlength="100"
        required
        value="${escapeHtml(siswaEdit?.nama || '')}"
      />
    </div>
    <div class="form-group">
      <label for="modal-siswa-kelas" class="form-label">Kelas</label>
      <select id="modal-siswa-kelas" class="form-input" required>
        ${opsiKelasHtml}
      </select>
    </div>
    <div class="form-group">
      <label for="modal-siswa-jk" class="form-label">Jenis Kelamin (JK)</label>
      <select id="modal-siswa-jk" class="form-input">
        <option value="L" ${siswaEdit?.jk !== 'P' ? 'selected' : ''}>L — Laki-laki</option>
        <option value="P" ${siswaEdit?.jk === 'P' ? 'selected' : ''}>P — Perempuan</option>
      </select>
    </div>
    ${
      isEdit && siswaEdit?.status === 'lulus'
        ? `<div class="form-group">
            <label for="modal-siswa-status" class="form-label">Status Siswa</label>
            <select id="modal-siswa-status" class="form-input">
              <option value="lulus" selected>Lulus / Alumni (${escapeHtml(siswaEdit?.lulusTahun || '-')})</option>
              <option value="aktif">Aktifkan Kembali</option>
            </select>
          </div>`
        : ''
    }
    <div class="modal-footer">
      <button type="button" id="btn-batal-form-siswa" class="btn btn-secondary">Batal</button>
      <button type="submit" id="btn-simpan-form-siswa" class="btn btn-primary">
        ${isEdit ? 'Simpan Perubahan' : 'Simpan Siswa'}
      </button>
    </div>
  `;

  form.querySelector('#btn-batal-form-siswa').addEventListener('click', tutupModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nis = form.querySelector('#modal-siswa-nis').value.trim();
    const nama = form.querySelector('#modal-siswa-nama').value.trim();
    const kelas = form.querySelector('#modal-siswa-kelas').value.trim();
    const jk = form.querySelector('#modal-siswa-jk').value;
    const statusSelect = form.querySelector('#modal-siswa-status');
    const statusBaru = statusSelect ? statusSelect.value : siswaEdit?.status || 'aktif';

    if (!/^[a-zA-Z0-9_-]+$/.test(nis)) {
      tampilkanError(
        'NIS hanya boleh berisi huruf, angka, tanda hubung (-), atau garis bawah (_) tanpa spasi.'
      );
      return;
    }
    if (!nama) {
      tampilkanError('Nama siswa belum diisi.');
      return;
    }
    if (!kelas) {
      tampilkanError('Kelas siswa belum dipilih.');
      return;
    }

    const submitBtn = form.querySelector('#btn-simpan-form-siswa');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Menyimpan...';

    const { db } = getFirebaseServices();

    try {
      if (isEdit) {
        const updatePayload = {
          nama,
          kelas,
          jk,
          updatedAt: serverTimestamp()
        };
        if (statusSelect) {
          updatePayload.status = statusBaru;
          updatePayload.lulusTahun = statusBaru === 'lulus' ? siswaEdit?.lulusTahun || '' : '';
        }
        await updateDoc(doc(db, 'siswa', siswaEdit.id), updatePayload);
        tampilkanSukses(`Data siswa ${nama} berhasil diperbarui.`);
      } else {
        const ref = doc(db, 'siswa', nis);
        const existingSnap = await bacaDoc(ref, { koleksi: 'siswa' });
        if (existingSnap.exists()) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Simpan Siswa';
          tampilkanError(
            `NIS ${nis} sudah terdaftar atas nama ${existingSnap.data().nama || 'siswa lain'}. Gunakan NIS yang berbeda.`
          );
          return;
        }
        await setDoc(ref, {
          nama,
          kelas,
          jk,
          status: 'aktif',
          lulusTahun: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        tampilkanSukses(`Siswa baru ${nama} (NIS ${nis}) berhasil ditambahkan.`);
      }
      invalidasiCacheMaster({
        siswa: true,
        kelasList: [kelas, siswaEdit?.kelas].filter(Boolean)
      });
      tutupModal();
      await muatDataSiswa({ paksa: true, muatSemuaAdmin: true });
    } catch (error) {
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? 'Simpan Perubahan' : 'Simpan Siswa';
      try {
        handleFirestoreError(
          error,
          isEdit ? OperationType.UPDATE : OperationType.CREATE,
          `siswa/${nis}`
        );
      } catch (wrapped) {
        tampilkanError(wrapped.friendlyMessage);
      }
    }
  });

  bukaModal({
    title: isEdit ? 'Ubah Data Siswa' : 'Tambah Siswa Baru',
    bodyElement: form
  });
}

async function hapusSiswa(siswa) {
  if (!isAdmin()) return;

  const yakin = await konfirmasiAksi({
    title: 'Hapus Data Siswa?',
    message: `Apakah Anda yakin ingin menghapus data siswa "${siswa.nama}" (NIS ${siswa.nis}, Kelas ${siswa.kelas})?`,
    confirmLabel: 'Ya, Hapus',
    danger: true
  });
  if (!yakin) return;

  const { db } = getFirebaseServices();
  try {
    await deleteDoc(doc(db, 'siswa', siswa.id));
    invalidasiCacheMaster({ siswa: true, kelasList: [siswa.kelas] });
    tampilkanSukses(`Data siswa ${siswa.nama} berhasil dihapus.`);
    await muatDataSiswa({ paksa: true, muatSemuaAdmin: true });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.DELETE, `siswa/${siswa.id}`);
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage);
    }
  }
}

// ==========================================================================
// Pratinjau Unggah Excel Data Siswa + Simpan writeBatch (500 per batch)
// ==========================================================================

function tutupPratinjauImport() {
  previewImportState = null;
  const panel = document.getElementById('import-preview-panel');
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = '';
  }
}

function renderPratinjauImport() {
  const panel = document.getElementById('import-preview-panel');
  if (!panel) return;

  if (!previewImportState) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }

  const { fileName, allRows, validRows, invalidRows, kelasBaruList = [] } = previewImportState;
  panel.hidden = false;

  const cardsHtml = allRows
    .map(
      (r) => `
      <article class="student-card ${r.valid ? '' : 'student-card--error'}">
        <div>
          <h3 class="student-name">
            Baris ${r.barisKe}: ${escapeHtml(r.nama || '(Nama kosong)')}
          </h3>
          <p class="student-meta num">
            NIS: ${escapeHtml(r.nis || '(Kosong)')} · Kelas: ${escapeHtml(
        r.kelas || '(Kosong)'
      )}${r.kelasBaru ? ' (Kelas baru)' : ''} · JK: ${escapeHtml(r.jk || '(Kosong)')}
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
        <td><strong>${escapeHtml(r.nama || '-')}</strong></td>
        <td>${escapeHtml(r.kelas || '-')}${r.kelasBaru ? ' <span class="status-badge status-badge--info">Baru</span>' : ''}</td>
        <td class="td-center">${escapeHtml(r.jk || '-')}</td>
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

  const infoKelasBaru =
    kelasBaruList.length > 0
      ? `<div class="alert-banner alert-banner--info" style="margin-bottom:12px;">
          <strong>Kelas baru yang akan dibuat:</strong> ${kelasBaruList
            .map((k) => `${escapeHtml(k.nama)} (${k.jumlahSiswa} siswa)`)
            .join(', ')}
        </div>`
      : '';

  const infoMerah =
    invalidRows.length > 0
      ? `<p class="section-hint" style="margin:0 0 12px; color:#b91c1c;">
          Baris berwarna merah memiliki data yang perlu diperbaiki dan <strong>tidak akan disimpan</strong>. Perbaiki di Excel lalu unggah ulang, atau klik Simpan untuk menyimpan data yang sudah valid saja.
        </p>`
      : '';

  panel.innerHTML = `
    <div class="preview-header">
      <div>
        <h2 class="section-subtitle">Pratinjau Unggah Excel: ${escapeHtml(fileName)}</h2>
        <p class="section-hint">Periksa hasil pemeriksaan data berikut sebelum disimpan.</p>
      </div>
      <div class="button-pair">
        <button type="button" id="btn-batal-preview-import" class="btn btn-secondary">
          Batal
        </button>
        <button
          type="button"
          id="btn-simpan-preview-import"
          class="btn btn-primary"
          ${validRows.length === 0 ? 'disabled' : ''}
        >
          Simpan (${validRows.length} Data Valid)
        </button>
      </div>
    </div>

    <div class="preview-summary-chips">
      <span class="preview-stat">Total Baris: ${allRows.length}</span>
      <span class="preview-stat preview-stat--ok">Valid: ${validRows.length}</span>
      <span class="preview-stat preview-stat--err">Bermasalah (Merah): ${invalidRows.length}</span>
    </div>

    ${infoKelasBaru}
    ${infoMerah}

    <div class="card-list">${cardsHtml}</div>
    <div class="desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th class="td-center">Baris</th>
            <th>NIS</th>
            <th>Nama</th>
            <th>Kelas</th>
            <th class="td-center">JK</th>
            <th>Keterangan Pemeriksaan</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;

  panel.querySelector('#btn-batal-preview-import')?.addEventListener('click', tutupPratinjauImport);
  panel.querySelector('#btn-simpan-preview-import')?.addEventListener('click', simpanHasilImportBatch);
}

async function simpanHasilImportBatch() {
  if (!isAdmin() || !previewImportState || previewImportState.validRows.length === 0) return;

  const btn = document.getElementById('btn-simpan-preview-import');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menyimpan Data...';
  }

  const { db } = getFirebaseServices();
  const validRows = previewImportState.validRows;
  const skippedCount = previewImportState.invalidRows.length;

  // Tentukan kelas baru yang belum ada di daftarKelas dan buat dokumen kelas/{nama} TERLEBIH DAHULU
  const kelasAdaSet = new Set(
    daftarKelas.map((k) => String(k.nama || k.id || '').trim().toUpperCase()).filter(Boolean)
  );
  const kelasBaruNamaList = Array.from(
    new Set(
      validRows
        .map((r) => String(r.kelas || '').trim())
        .filter((nama) => nama && !kelasAdaSet.has(nama.toUpperCase()))
    )
  ).sort((a, b) => a.localeCompare(b, 'id'));

  try {
    const chunkSize = 500;

    // 1. Simpan kelas baru lebih dulu agar lolos validasi kelasExists() pada rules siswa
    const taAktif = getPeriodeAktif().tahunAjaran;
    for (let i = 0; i < kelasBaruNamaList.length; i += chunkSize) {
      const chunkKelas = kelasBaruNamaList.slice(i, i + chunkSize);
      const batchKelas = writeBatch(db);
      chunkKelas.forEach((namaKelas) => {
        batchKelas.set(doc(db, 'kelas', namaKelas), {
          nama: namaKelas,
          waliKelas: '',
          tahunAjaran: taAktif,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });
      await batchKelas.commit();
    }

    // 2. Simpan siswa per 500 data sesuai batas maksimal writeBatch Firestore
    for (let i = 0; i < validRows.length; i += chunkSize) {
      const chunk = validRows.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      chunk.forEach((row) => {
        const ref = doc(db, 'siswa', row.nis);
        batch.set(ref, {
          nama: row.nama,
          kelas: row.kelas,
          jk: row.jk,
          status: 'aktif',
          lulusTahun: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });
      await batch.commit();
    }

    const catatanLewat =
      skippedCount > 0 ? ` (${skippedCount} baris bermasalah dilewati.)` : '';
    if (kelasBaruNamaList.length > 0) {
      tampilkanSukses(
        `Selesai: ${validRows.length} siswa disimpan, ${kelasBaruNamaList.length} kelas baru dibuat.${catatanLewat}`
      );
    } else {
      tampilkanSukses(`${validRows.length} data siswa berhasil disimpan.${catatanLewat}`);
    }
    invalidasiCacheMaster({ siswa: true, kelas: kelasBaruNamaList.length > 0 });
    tutupPratinjauImport();
    await muatDataSiswa({ paksa: true, muatSemuaAdmin: true });
  } catch (error) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = `Simpan (${validRows.length} Data Valid)`;
    }
    try {
      handleFirestoreError(error, OperationType.WRITE, 'siswa');
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage);
    }
  }
}

export function renderHalamanSiswa() {
  const container = document.getElementById('siswa-container');
  if (!container) return;

  const adminMode = isAdmin();
  const kelasDiizinkan = getKelasYangDiizinkan();

  if (Array.isArray(kelasDiizinkan) && kelasDiizinkan.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2 class="empty-title">Penugasan Kelas Belum Diatur</h2>
        <p class="empty-desc">
          ${
            adalahWaliSaja()
              ? `Kelas perwalian Anda belum diatur. Silakan hubungi Admin ${escapeHtml(SEKOLAH)}.`
              : `Anda belum ditugaskan ke kelas mana pun. Silakan hubungi Admin ${escapeHtml(SEKOLAH)}.`
          }
        </p>
      </div>
    `;
    return;
  }

  const kataCari = (document.getElementById('siswa-cari')?.value || '').trim().toLowerCase();
  const filterKelas = document.getElementById('siswa-filter-kelas')?.value || '';
  const adaSiswaLulus = daftarSiswa.some((s) => s.status === 'lulus');
  const wrapStatus = document.getElementById('wrap-siswa-filter-status');
  const statusSelect = document.getElementById('siswa-filter-status');
  if (wrapStatus) {
    wrapStatus.hidden = !(adminMode && adaSiswaLulus);
  }
  const filterStatus =
    adminMode && adaSiswaLulus ? statusSelect?.value || 'aktif' : 'aktif';

  const filtered = daftarSiswa.filter((s) => {
    const statusSiswa = s.status === 'lulus' ? 'lulus' : 'aktif';
    const cocokStatus = filterStatus === 'semua' || statusSiswa === filterStatus;
    const cocokKelas = !filterKelas || s.kelas === filterKelas;
    const cocokCari =
      !kataCari ||
      String(s.nama || '').toLowerCase().includes(kataCari) ||
      String(s.nis || '').toLowerCase().includes(kataCari);
    return cocokStatus && cocokKelas && cocokCari;
  });

  if (daftarSiswa.length === 0) {
    if (adminMode) {
      container.innerHTML = `
        <div class="empty-state">
          <h2 class="empty-title">Belum Ada Data Siswa</h2>
          <p class="empty-desc">
            Unduh Template Excel lalu unggah daftar siswa, tambahkan satu per satu, atau coba
            dengan 10 siswa contoh.
          </p>
          <div class="empty-actions">
            <button type="button" id="btn-empty-tambah-siswa" class="btn btn-primary">
              + Tambah Siswa Pertama
            </button>
            <button type="button" id="btn-empty-contoh-siswa" class="btn btn-secondary">
              Isi 10 Siswa Contoh
            </button>
          </div>
        </div>
      `;
      container
        .querySelector('#btn-empty-tambah-siswa')
        ?.addEventListener('click', () => bukaFormSiswa(null));
      container
        .querySelector('#btn-empty-contoh-siswa')
        ?.addEventListener('click', isiDataContohSiswa);
    } else {
      container.innerHTML = `
        <div class="empty-state">
          <h2 class="empty-title">Belum Ada Siswa di Kelas Anda</h2>
          <p class="empty-desc">
            Admin sekolah belum memasukkan data siswa untuk kelas ini.
          </p>
        </div>
      `;
    }
    return;
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2 class="empty-title">Siswa Tidak Ditemukan</h2>
        <p class="empty-desc">Tidak ada siswa yang cocok dengan pencarian, kelas, atau status yang dipilih.</p>
      </div>
    `;
    return;
  }

  const renderBadgeLulus = (s) =>
    s.status === 'lulus'
      ? ` <span class="status-badge status-badge--muted">Lulus${
          s.lulusTahun ? ` (${escapeHtml(s.lulusTahun)})` : ''
        }</span>`
      : '';

  const cardsHtml = filtered
    .map(
      (s) => `
      <article class="student-card" data-siswa-id="${escapeHtml(s.id)}">
        <div class="student-card-top">
          <div>
            <h3 class="student-name">${escapeHtml(s.nama)}${renderBadgeLulus(s)}</h3>
            <p class="student-meta num">
              NIS ${escapeHtml(s.nis)} · Kelas ${escapeHtml(s.kelas)} · ${
        s.jk === 'P' ? 'Perempuan (P)' : 'Laki-laki (L)'
      }
            </p>
          </div>
        </div>
        ${
          adminMode
            ? `<div class="button-pair">
                <button type="button" class="btn btn-secondary btn-sm btn-edit-siswa" data-id="${escapeHtml(
                  s.id
                )}">Ubah</button>
                <button type="button" class="btn btn-danger-outline btn-sm btn-hapus-siswa" data-id="${escapeHtml(
                  s.id
                )}">Hapus</button>
              </div>`
            : ''
        }
      </article>
    `
    )
    .join('');

  const rowsHtml = filtered
    .map(
      (s, idx) => `
      <tr>
        <td class="td-center">${idx + 1}</td>
        <td class="num">${escapeHtml(s.nis)}</td>
        <td><strong>${escapeHtml(s.nama)}</strong>${renderBadgeLulus(s)}</td>
        <td>Kelas ${escapeHtml(s.kelas)}</td>
        <td class="td-center">${escapeHtml(s.jk)}</td>
        ${
          adminMode
            ? `<td>
                <div class="table-actions">
                  <button type="button" class="btn btn-secondary btn-sm btn-edit-siswa" data-id="${escapeHtml(
                    s.id
                  )}">Ubah</button>
                  <button type="button" class="btn btn-danger-outline btn-sm btn-hapus-siswa" data-id="${escapeHtml(
                    s.id
                  )}">Hapus</button>
                </div>
              </td>`
            : ''
        }
      </tr>
    `
    )
    .join('');

  container.innerHTML = `
    <div class="card-list">${cardsHtml}</div>
    <div class="desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th class="td-center">No</th>
            <th>NIS</th>
            <th>Nama Lengkap</th>
            <th>Kelas</th>
            <th class="td-center">JK</th>
            ${adminMode ? '<th class="td-num">Tindakan</th>' : ''}
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;

  if (adminMode) {
    container.querySelectorAll('.btn-edit-siswa').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = daftarSiswa.find((item) => item.id === btn.dataset.id);
        if (target) bukaFormSiswa(target);
      });
    });

    container.querySelectorAll('.btn-hapus-siswa').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = daftarSiswa.find((item) => item.id === btn.dataset.id);
        if (target) hapusSiswa(target);
      });
    });
  }
}

// ==========================================================================
// Pengelolaan Master Kelas & Mata Pelajaran (Khusus Admin)
// ==========================================================================

function getAkunWaliByKelas(namaKelas, { excludeUserId = '' } = {}) {
  const norm = normalisasiKelasInput(namaKelas);
  if (!norm) return [];
  return daftarAkun
    .filter(
      (a) =>
        a.aktif !== false &&
        (a.role === 'guru' || a.role === 'wali_kelas') &&
        normalisasiKelasInput(a.waliKelas) === norm &&
        (!excludeUserId || (a.uid || a.id) !== excludeUserId)
    )
    .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
}

function getUndanganWaliByKelas(namaKelas, { excludeInviteId = '' } = {}) {
  const norm = normalisasiKelasInput(namaKelas);
  if (!norm) return [];
  const registeredEmails = new Set(
    daftarAkun.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean)
  );
  return daftarUndanganGuru.filter((inv) => {
    const emailLower = String(inv.email || '').trim().toLowerCase();
    if (inv.id === excludeInviteId || registeredEmails.has(emailLower)) return false;
    if (inv.role !== 'guru' && inv.role !== 'wali_kelas') return false;
    return normalisasiKelasInput(inv.waliKelas) === norm;
  });
}

function getLabelWaliKelasDisplay(kelasObj, { excludeUserId = '', excludeInviteId = '', pakaiFallbackField = true } = {}) {
  const namaKelas = typeof kelasObj === 'string' ? kelasObj : kelasObj?.nama || kelasObj?.id || '';
  const akunList = getAkunWaliByKelas(namaKelas, { excludeUserId });
  if (akunList.length > 0) {
    return akunList.map((a) => a.nama || a.email || 'Akun').join(', ');
  }
  const invList = getUndanganWaliByKelas(namaKelas, { excludeInviteId });
  if (invList.length > 0) {
    return invList.map((i) => `${i.nama || i.email || 'Undangan'} (undangan)`).join(', ');
  }
  if (pakaiFallbackField && typeof kelasObj === 'object' && kelasObj) {
    return String(kelasObj.waliKelas || '').trim() || '-';
  }
  return '-';
}

function cariDocKelasByNama(namaKelas) {
  const norm = normalisasiKelasInput(namaKelas);
  if (!norm) return null;
  return daftarKelas.find((k) => normalisasiKelasInput(k.nama || k.id) === norm) || null;
}

async function cekDanKonfirmasiPenugasanWali({
  kelasNama,
  userId = '',
  targetNamaOverride = '',
  kelasLamaOverride = undefined
}) {
  const normKelas = normalisasiKelasInput(kelasNama);
  const isNewUserPlaceholder = userId === '__NEW__';
  const excludeUid = userId && !isNewUserPlaceholder ? userId : '';
  const targetAkun = excludeUid ? daftarAkun.find((a) => (a.uid || a.id) === excludeUid) || null : null;
  const targetNama = String(
    targetNamaOverride || targetAkun?.nama || targetAkun?.email || 'Akun terpilih'
  ).trim();
  const kelasLama =
    kelasLamaOverride !== undefined
      ? normalisasiKelasInput(kelasLamaOverride)
      : normalisasiKelasInput(targetAkun?.waliKelas);

  const oldWaliAkun = normKelas ? getAkunWaliByKelas(normKelas, { excludeUserId: excludeUid }) : [];

  const waliWajib = oldWaliAkun.find((w) => w.role === 'wali_kelas');
  if (waliWajib) {
    const namaWajib = waliWajib.nama || waliWajib.email || 'Wali Kelas';
    tampilkanError(
      `Akun ${namaWajib} berperan Wali Kelas sehingga wajib punya kelas perwalian. Pindahkan dulu perwaliannya atau ubah perannya menjadi Guru di menu Akun Guru.`
    );
    return { ok: false, abortedByRule: true };
  }

  const oldWaliNama = oldWaliAkun.map((w) => w.nama || w.email || 'Akun lain').join(', ');
  const adaTimpaWali = Boolean(userId && normKelas && oldWaliAkun.length > 0);
  const adaPindahKelas = Boolean(userId && normKelas && kelasLama && kelasLama !== normKelas);

  if (adaTimpaWali && adaPindahKelas) {
    const yakin = await konfirmasiAksi({
      title: 'Pindahkan & Ganti Wali Kelas?',
      message: `Kelas ${normKelas} saat ini diwali oleh ${oldWaliNama}, dan ${targetNama} saat ini menjadi wali kelas ${kelasLama}. Lanjutkan memindahkan perwalian?`,
      confirmLabel: 'Ya, Lanjutkan'
    });
    if (!yakin) return { ok: false, abortedByRule: false };
  } else if (adaTimpaWali) {
    const yakin = await konfirmasiAksi({
      title: 'Ganti Wali Kelas?',
      message: `Kelas ${normKelas} saat ini diwali oleh ${oldWaliNama}. Ganti wali kelas ${normKelas} menjadi ${targetNama}?`,
      confirmLabel: 'Ya, Ganti'
    });
    if (!yakin) return { ok: false, abortedByRule: false };
  } else if (adaPindahKelas) {
    const yakin = await konfirmasiAksi({
      title: 'Pindahkan Wali Kelas?',
      message: `${targetNama} saat ini menjadi wali kelas ${kelasLama}. Pindahkan perwaliannya ke kelas ${normKelas}?`,
      confirmLabel: 'Ya, Pindahkan'
    });
    if (!yakin) return { ok: false, abortedByRule: false };
  }

  return { ok: true, oldWaliAkun, targetAkun, kelasLama };
}

/**
 * Menetapkan / melepas wali kelas secara atomik dalam satu writeBatch
 * agar users/{uid}.waliKelas dan kelas/{id}.waliKelas selalu sinkron.
 */
async function terapkanPenugasanWali({
  kelasNama,
  userId = '',
  tahunAjaranBaru = null,
  isKelasBaru = false,
  userPayload = null,
  isUserBaru = false,
  kelasLamaOverride = undefined,
  preValidated = null
}) {
  const normKelas = normalisasiKelasInput(kelasNama);
  const cek =
    preValidated ||
    (await cekDanKonfirmasiPenugasanWali({
      kelasNama: normKelas,
      userId,
      targetNamaOverride: userPayload?.nama || '',
      kelasLamaOverride
    }));
  if (!cek.ok) return { ok: false, abortedByRule: Boolean(cek.abortedByRule) };

  const { oldWaliAkun, targetAkun, kelasLama } = cek;
  const { db } = getFirebaseServices();
  const batch = writeBatch(db);

  const namaWaliKelas = userId
    ? String((userPayload?.nama ?? targetAkun?.nama) || '').trim().slice(0, 100)
    : '';

  if (userId) {
    if (userPayload) {
      if (isUserBaru) {
        batch.set(doc(db, 'users', userId), {
          ...userPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } else {
        batch.update(doc(db, 'users', userId), {
          ...userPayload,
          updatedAt: serverTimestamp()
        });
      }
    } else if (targetAkun && normalisasiKelasInput(targetAkun.waliKelas) !== normKelas) {
      batch.update(doc(db, 'users', userId), {
        waliKelas: normKelas,
        updatedAt: serverTimestamp()
      });
    }
  }

  oldWaliAkun.forEach((w) => {
    const oldUid = w.uid || w.id;
    if (oldUid && oldUid !== userId) {
      batch.update(doc(db, 'users', oldUid), {
        waliKelas: '',
        updatedAt: serverTimestamp()
      });
    }
  });

  if (kelasLama && kelasLama !== normKelas) {
    const kelasLamaDoc = cariDocKelasByNama(kelasLama);
    if (kelasLamaDoc) {
      const sisaWaliLama = getAkunWaliByKelas(kelasLama, { excludeUserId: userId });
      batch.update(doc(db, 'kelas', kelasLamaDoc.id), {
        waliKelas:
          sisaWaliLama.length > 0
            ? String(sisaWaliLama[0].nama || '').trim().slice(0, 100)
            : '',
        updatedAt: serverTimestamp()
      });
    }
  }

  if (normKelas) {
    if (isKelasBaru) {
      batch.set(doc(db, 'kelas', normKelas), {
        nama: normKelas,
        waliKelas: namaWaliKelas,
        tahunAjaran: tahunAjaranBaru || getPeriodeAktif().tahunAjaran,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } else {
      const kelasTargetDoc = cariDocKelasByNama(normKelas);
      if (kelasTargetDoc) {
        const updateKelasPayload = {
          waliKelas: namaWaliKelas,
          updatedAt: serverTimestamp()
        };
        if (tahunAjaranBaru !== null) {
          updateKelasPayload.tahunAjaran = tahunAjaranBaru;
        }
        batch.update(doc(db, 'kelas', kelasTargetDoc.id), updateKelasPayload);
      }
    }
  }

  await batch.commit();
  return { ok: true };
}

async function bukaFormKelas(kelasEdit = null) {
  if (!isAdmin()) return;
  if (!akunSudahDimuat) {
    await muatDaftarAkun(false);
  }
  const isEdit = Boolean(kelasEdit);

  const kandidatWali = daftarAkun
    .filter((a) => a.aktif !== false && (a.role === 'guru' || a.role === 'wali_kelas'))
    .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));

  const waliSaatIniList = isEdit ? getAkunWaliByKelas(kelasEdit.nama) : [];
  const initialWaliUid =
    waliSaatIniList.length > 0 ? waliSaatIniList[0].uid || waliSaatIniList[0].id : '';
  const catatanWaliLama =
    isEdit && !initialWaliUid && String(kelasEdit?.waliKelas || '').trim()
      ? String(kelasEdit.waliKelas).trim()
      : '';

  const radioWaliHtml = `
    <div class="checkbox-grid" id="kelas-wali-radio-grid">
      <label class="checkbox-option">
        <input type="radio" name="kelas-wali-radio" value="" ${!initialWaliUid ? 'checked' : ''} />
        <span class="radio-option-text">
          <span class="radio-option-title">Tanpa wali kelas</span>
          <span class="radio-option-meta">Kosongkan wali untuk kelas ini</span>
        </span>
      </label>
      ${kandidatWali
        .map((a) => {
          const uid = a.uid || a.id;
          const waliLain = normalisasiKelasInput(a.waliKelas);
          const isSelected = uid === initialWaliUid;
          let metaText = a.email || '-';
          if (waliLain) {
            metaText +=
              isEdit && waliLain === normalisasiKelasInput(kelasEdit.nama)
                ? ` · Wali kelas ${waliLain} (saat ini)`
                : ` · Saat ini wali kelas ${waliLain}`;
          }
          return `
            <label class="checkbox-option">
              <input type="radio" name="kelas-wali-radio" value="${escapeHtml(uid)}" ${
            isSelected ? 'checked' : ''
          } />
              <span class="radio-option-text">
                <span class="radio-option-title">${escapeHtml(a.nama || a.email || '-')}</span>
                <span class="radio-option-meta">${escapeHtml(metaText)}</span>
              </span>
            </label>
          `;
        })
        .join('')}
    </div>
  `;

  const form = document.createElement('form');
  form.className = 'email-form';
  form.style.marginTop = '0';
  form.innerHTML = `
    <div class="form-group">
      <label for="modal-kelas-nama" class="form-label">Nama Kelas</label>
      <input
        type="text"
        id="modal-kelas-nama"
        class="form-input"
        placeholder="Contoh: 7A, 8B, atau 9C"
        maxlength="20"
        required
        ${isEdit ? 'readonly' : ''}
        value="${escapeHtml(kelasEdit?.nama || '')}"
      />
    </div>
    <div class="form-group">
      <span class="form-label">Wali Kelas (Opsional — Pilih Satu Akun)</span>
      <div class="checkbox-list-scroll">${radioWaliHtml}</div>
      ${
        kandidatWali.length === 0
          ? '<p class="section-hint" style="margin:6px 0 0; font-size:13px;">Belum ada akun guru / wali kelas aktif di menu Akun Guru.</p>'
          : '<p class="section-hint" style="margin:6px 0 0; font-size:13px;">Satu kelas maksimal memiliki satu wali kelas, dan satu akun maksimal mengampu satu kelas perwalian.</p>'
      }
      ${
        catatanWaliLama
          ? `<p class="section-hint" style="margin:4px 0 0; font-size:13px;">Catatan wali sebelumnya: "${escapeHtml(
              catatanWaliLama
            )}" (belum terhubung ke akun terdaftar).</p>`
          : ''
      }
    </div>
    <div class="form-group">
      <label for="modal-kelas-ta" class="form-label">Tahun Ajaran</label>
      <input
        type="text"
        id="modal-kelas-ta"
        class="form-input"
        placeholder="Contoh: 2026-2027"
        maxlength="20"
        required
        value="${escapeHtml(kelasEdit?.tahunAjaran || getPeriodeAktif().tahunAjaran)}"
      />
    </div>
    <div class="modal-footer">
      <button type="button" id="btn-batal-kelas" class="btn btn-secondary">Batal</button>
      <button type="submit" id="btn-simpan-kelas" class="btn btn-primary">
        ${isEdit ? 'Simpan Perubahan' : 'Simpan Kelas'}
      </button>
    </div>
  `;

  form.querySelector('#btn-batal-kelas').addEventListener('click', tutupModal);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nama = normalisasiKelasInput(form.querySelector('#modal-kelas-nama').value);
    const tahunAjaran = form.querySelector('#modal-kelas-ta').value.trim();
    const selectedUserId =
      form.querySelector('input[name="kelas-wali-radio"]:checked')?.value || '';

    if (!/^[a-zA-Z0-9_-]+$/.test(nama)) {
      tampilkanError('Nama kelas hanya boleh huruf dan angka tanpa spasi (misal: 7A).');
      return;
    }

    if (!isEdit) {
      const duplikatKelas = daftarKelas.some((k) => normalisasiKelasInput(k.nama || k.id) === nama);
      if (duplikatKelas) {
        tampilkanError(`Kelas ${nama} sudah terdaftar.`);
        return;
      }
    }

    const cek = await cekDanKonfirmasiPenugasanWali({
      kelasNama: nama,
      userId: selectedUserId
    });
    if (!cek.ok) return;

    const submitBtn = form.querySelector('#btn-simpan-kelas');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Menyimpan...';

    try {
      await terapkanPenugasanWali({
        kelasNama: nama,
        userId: selectedUserId,
        tahunAjaranBaru: tahunAjaran,
        isKelasBaru: !isEdit,
        preValidated: cek
      });

      invalidasiCacheMaster({ kelas: true });
      tutupModal();
      tampilkanSukses(
        isEdit ? `Kelas ${nama} berhasil diperbarui.` : `Kelas ${nama} berhasil ditambahkan.`
      );
      await Promise.all([muatDataKelasDanMapel({ paksa: true }), muatDaftarAkun(false)]);
      sinkronkanDropdownKelas();
      renderHalamanAkademik();
      renderDaftarAkun();
    } catch (error) {
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? 'Simpan Perubahan' : 'Simpan Kelas';
      try {
        handleFirestoreError(error, OperationType.WRITE, `kelas/${nama}`);
      } catch (wrapped) {
        tampilkanError(wrapped.friendlyMessage);
      }
    }
  });

  bukaModal({
    title: isEdit ? `Ubah Kelas ${kelasEdit.nama}` : 'Tambah Kelas Baru',
    bodyElement: form
  });
}

async function hapusKelas(kelas) {
  if (!isAdmin()) return;
  if (!akunSudahDimuat) {
    await muatDaftarAkun(false);
  }

  const labelWali = getLabelWaliKelasDisplay(kelas);
  if (labelWali && labelWali !== '-') {
    tampilkanError(
      `Kelas ${kelas.nama} masih memiliki wali kelas (${labelWali}). Lepas wali kelas terlebih dahulu.`
    );
    return;
  }

  await pastikanSiswaKelas(kelas.nama);
  const adaSiswa = daftarSiswa.some((s) => s.kelas === kelas.nama);
  if (adaSiswa) {
    tampilkanError(
      `Kelas ${kelas.nama} masih memiliki siswa terdaftar. Pindahkan atau hapus siswa di kelas ini dahulu.`
    );
    return;
  }

  const yakin = await konfirmasiAksi({
    title: 'Hapus Kelas?',
    message: `Apakah Anda yakin ingin menghapus Kelas "${kelas.nama}"?`,
    confirmLabel: 'Ya, Hapus',
    danger: true
  });
  if (!yakin) return;

  const { db } = getFirebaseServices();
  try {
    await deleteDoc(doc(db, 'kelas', kelas.id));
    invalidasiCacheMaster({ kelas: true });
    tampilkanSukses(`Kelas ${kelas.nama} berhasil dihapus.`);
    await muatDataKelasDanMapel({ paksa: true });
    sinkronkanDropdownKelas();
    renderHalamanAkademik();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.DELETE, `kelas/${kelas.id}`);
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage);
    }
  }
}

function getGuruPengampuByMapel(namaMapel) {
  const target = String(namaMapel || '').trim();
  if (!target) return [];
  return daftarAkun
    .filter(
      (a) =>
        a.role === 'guru' &&
        a.aktif !== false &&
        Array.isArray(a.mapelDiampu) &&
        a.mapelDiampu.includes(target)
    )
    .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
}

async function bukaFormMapel(mapelEdit = null) {
  if (!isAdmin()) return;
  if (!akunSudahDimuat) {
    await muatDaftarAkun(false);
  }

  const isEdit = Boolean(mapelEdit);
  const namaLama = isEdit ? String(mapelEdit.nama || '').trim() : '';
  const guruAktifList = daftarAkun
    .filter((a) => a.role === 'guru' && a.aktif !== false)
    .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));

  const checkboxGuruHtml =
    guruAktifList.length === 0
      ? '<p class="section-hint" style="margin:6px 0;">Belum ada akun guru aktif. Tambahkan guru di menu Akun Guru terlebih dahulu.</p>'
      : `<div class="checkbox-grid" id="mapel-guru-checkbox-grid">
          ${guruAktifList
            .map((a) => {
              const uid = a.uid || a.id;
              const sudahMengampu =
                isEdit && Array.isArray(a.mapelDiampu) && a.mapelDiampu.includes(namaLama);
              const searchKey = `${a.nama || ''} ${a.email || ''}`.toLowerCase();
              return `
                <label class="checkbox-option mapel-guru-cb-item" data-search="${escapeHtml(
                  searchKey
                )}">
                  <input type="checkbox" name="mapel-guru-cb" value="${escapeHtml(uid)}" ${
                sudahMengampu ? 'checked' : ''
              } />
                  <span>${escapeHtml(a.nama || '-')} <small style="color:var(--text-muted)">(${escapeHtml(
                a.email || '-'
              )})</small></span>
                </label>
              `;
            })
            .join('')}
        </div>`;

  const form = document.createElement('form');
  form.className = 'email-form';
  form.style.marginTop = '0';
  form.innerHTML = `
    <div class="form-group">
      <label for="modal-mapel-nama" class="form-label">Nama Mata Pelajaran</label>
      <input
        type="text"
        id="modal-mapel-nama"
        class="form-input"
        placeholder="Contoh: Matematika"
        maxlength="60"
        required
        value="${escapeHtml(mapelEdit?.nama || '')}"
      />
    </div>
    <div class="form-group">
      <label for="modal-mapel-cari-guru" class="form-label">Guru Pengampu (Boleh Pilih Lebih dari Satu)</label>
      <input
        type="search"
        id="modal-mapel-cari-guru"
        class="form-input"
        placeholder="Cari nama atau email guru..."
        ${guruAktifList.length === 0 ? 'disabled' : ''}
      />
      <div class="checkbox-list-scroll">${checkboxGuruHtml}</div>
      <p class="section-hint" style="margin:6px 0 0; font-size:13px;">
        Centang semua guru yang mengajar mata pelajaran ini (maksimal 20 mapel per guru).
      </p>
    </div>
    <div class="modal-footer">
      <button type="button" id="btn-batal-mapel" class="btn btn-secondary">Batal</button>
      <button type="submit" id="btn-simpan-mapel" class="btn btn-primary">
        ${isEdit ? 'Simpan Perubahan' : 'Simpan Mapel'}
      </button>
    </div>
  `;

  const searchInput = form.querySelector('#modal-mapel-cari-guru');
  searchInput?.addEventListener('input', () => {
    const q = searchInput.value.trim().toLowerCase();
    form.querySelectorAll('.mapel-guru-cb-item').forEach((item) => {
      const hay = item.dataset.search || '';
      item.style.display = !q || hay.includes(q) ? '' : 'none';
    });
  });

  form.querySelector('#btn-batal-mapel').addEventListener('click', tutupModal);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nama = form.querySelector('#modal-mapel-nama').value.trim();
    if (!nama) {
      tampilkanError('Nama mata pelajaran wajib diisi.');
      return;
    }

    const duplikatMapel = daftarMapel.some(
      (m) =>
        m.id !== (isEdit ? mapelEdit.id : '') &&
        String(m.nama || '').trim().toLowerCase() === nama.toLowerCase()
    );
    if (duplikatMapel) {
      tampilkanError(`Mata pelajaran "${nama}" sudah terdaftar.`);
      return;
    }

    const selectedUids = new Set(
      Array.from(form.querySelectorAll('input[name="mapel-guru-cb"]:checked')).map((cb) => cb.value)
    );

    // Hitung perubahan mapelDiampu semua akun guru
    const guruPerluUpdate = [];
    for (const akun of daftarAkun) {
      if (akun.role !== 'guru') continue;
      const uid = akun.uid || akun.id;
      const currentList = Array.isArray(akun.mapelDiampu) ? akun.mapelDiampu.filter(Boolean) : [];
      let nextList;

      if (akun.aktif !== false) {
        const base = currentList.filter((m) => m !== nama && (!isEdit || m !== namaLama));
        nextList = selectedUids.has(uid) ? [...base, nama] : base;
        if (nextList.length > 20) {
          tampilkanError(
            `Guru "${akun.nama}" sudah mengampu ${nextList.length} mata pelajaran (batas maksimal 20 mapel per guru). Lepas salah satu mapel terlebih dahulu.`
          );
          return;
        }
      } else if (isEdit && namaLama !== nama && currentList.includes(namaLama)) {
        nextList = Array.from(new Set(currentList.map((m) => (m === namaLama ? nama : m))));
      } else {
        continue;
      }

      const berubah =
        currentList.length !== nextList.length ||
        currentList.some((val, idx) => val !== nextList[idx]);
      if (berubah) {
        guruPerluUpdate.push({ uid, mapelDiampu: nextList });
      }
    }

    const submitBtn = form.querySelector('#btn-simpan-mapel');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Menyimpan...';

    const { db } = getFirebaseServices();
    const mapelId = isEdit ? mapelEdit.id : buatIdAman(nama.toLowerCase()) || `mapel_${Date.now()}`;

    try {
      // Simpan mapel + sinkronisasi mapelDiampu semua guru terkait menggunakan writeBatch
      const batchPertama = writeBatch(db);
      if (isEdit) {
        batchPertama.update(doc(db, 'mapel', mapelId), {
          nama,
          updatedAt: serverTimestamp()
        });
      } else {
        batchPertama.set(doc(db, 'mapel', mapelId), {
          nama,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }

      const sisaGuru = [];
      guruPerluUpdate.forEach((item, idx) => {
        if (idx < 499) {
          batchPertama.update(doc(db, 'users', item.uid), {
            mapelDiampu: item.mapelDiampu,
            updatedAt: serverTimestamp()
          });
        } else {
          sisaGuru.push(item);
        }
      });
      await batchPertama.commit();

      for (let i = 0; i < sisaGuru.length; i += 500) {
        const chunk = sisaGuru.slice(i, i + 500);
        const extraBatch = writeBatch(db);
        chunk.forEach((item) => {
          extraBatch.update(doc(db, 'users', item.uid), {
            mapelDiampu: item.mapelDiampu,
            updatedAt: serverTimestamp()
          });
        });
        await extraBatch.commit();
      }

      invalidasiCacheMaster({ mapel: true });
      tutupModal();
      tampilkanSukses(`Mata pelajaran "${nama}" berhasil disimpan.`);
      await Promise.all([muatDataKelasDanMapel({ paksa: true }), muatDaftarAkun(false)]);
      renderHalamanAkademik();
    } catch (error) {
      submitBtn.disabled = false;
      submitBtn.textContent = isEdit ? 'Simpan Perubahan' : 'Simpan Mapel';
      try {
        handleFirestoreError(error, OperationType.WRITE, `mapel/${mapelId}`);
      } catch (wrapped) {
        tampilkanError(wrapped.friendlyMessage);
      }
    }
  });

  bukaModal({
    title: isEdit ? 'Ubah Mata Pelajaran' : 'Tambah Mata Pelajaran',
    bodyElement: form
  });
}

async function hapusMapel(mapel) {
  if (!isAdmin()) return;
  const yakin = await konfirmasiAksi({
    title: 'Hapus Mata Pelajaran?',
    message: `Apakah Anda yakin ingin menghapus mata pelajaran "${mapel.nama}"?`,
    confirmLabel: 'Ya, Hapus',
    danger: true
  });
  if (!yakin) return;

  const { db } = getFirebaseServices();
  try {
    await deleteDoc(doc(db, 'mapel', mapel.id));
    invalidasiCacheMaster({ mapel: true });
    tampilkanSukses(`Mata pelajaran "${mapel.nama}" berhasil dihapus.`);
    await muatDataKelasDanMapel({ paksa: true });
    renderHalamanAkademik();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.DELETE, `mapel/${mapel.id}`);
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage);
    }
  }
}

export async function renderHalamanAkademik() {
  const container = document.getElementById('akademik-container');
  if (!container || !isAdmin()) return;

  if (!akunSudahDimuat) {
    await muatDaftarAkun(false);
  }

  const butuhIsiAwal = daftarKelas.length === 0 && daftarMapel.length === 0;

  const kelasRows = daftarKelas
    .map((k) => {
      const waliTeks = getLabelWaliKelasDisplay(k);
      return `
      <tr>
        <td><strong>Kelas ${escapeHtml(k.nama)}</strong></td>
        <td>${escapeHtml(waliTeks)}</td>
        <td class="num">${escapeHtml(k.tahunAjaran || '-')}</td>
        <td>
          <div class="table-actions">
            <button type="button" class="btn btn-secondary btn-sm btn-edit-kelas" data-id="${escapeHtml(k.id)}">Ubah</button>
            <button type="button" class="btn btn-danger-outline btn-sm btn-hapus-kelas" data-id="${escapeHtml(k.id)}">Hapus</button>
          </div>
        </td>
      </tr>
    `;
    })
    .join('');

  const kelasCards = daftarKelas
    .map((k) => {
      const waliTeks = getLabelWaliKelasDisplay(k);
      return `
      <article class="student-card">
        <div>
          <h3 class="student-name">Kelas ${escapeHtml(k.nama)}</h3>
          <p class="student-meta">Wali Kelas: ${escapeHtml(waliTeks)} · Tahun Ajaran ${escapeHtml(k.tahunAjaran || '-')}</p>
        </div>
        <div class="button-pair">
          <button type="button" class="btn btn-secondary btn-sm btn-edit-kelas" data-id="${escapeHtml(k.id)}">Ubah</button>
          <button type="button" class="btn btn-danger-outline btn-sm btn-hapus-kelas" data-id="${escapeHtml(k.id)}">Hapus</button>
        </div>
      </article>
    `;
    })
    .join('');

  const mapelRows = daftarMapel
    .map((m) => {
      const guruList = getGuruPengampuByMapel(m.nama).map((g) => g.nama || g.email);
      const guruTeks = guruList.length > 0 ? guruList.join(', ') : 'Belum diatur';
      return `
      <tr>
        <td><strong>${escapeHtml(m.nama)}</strong></td>
        <td>${escapeHtml(guruTeks)}</td>
        <td>
          <div class="table-actions">
            <button type="button" class="btn btn-secondary btn-sm btn-edit-mapel" data-id="${escapeHtml(m.id)}">Ubah</button>
            <button type="button" class="btn btn-danger-outline btn-sm btn-hapus-mapel" data-id="${escapeHtml(m.id)}">Hapus</button>
          </div>
        </td>
      </tr>
    `;
    })
    .join('');

  const mapelCards = daftarMapel
    .map((m) => {
      const guruList = getGuruPengampuByMapel(m.nama).map((g) => g.nama || g.email);
      const guruTeks = guruList.length > 0 ? guruList.join(', ') : 'Belum diatur';
      return `
      <article class="student-card">
        <div>
          <h3 class="student-name">${escapeHtml(m.nama)}</h3>
          <p class="student-meta">Guru: ${escapeHtml(guruTeks)}</p>
        </div>
        <div class="button-pair">
          <button type="button" class="btn btn-secondary btn-sm btn-edit-mapel" data-id="${escapeHtml(m.id)}">Ubah</button>
          <button type="button" class="btn btn-danger-outline btn-sm btn-hapus-mapel" data-id="${escapeHtml(m.id)}">Hapus</button>
        </div>
      </article>
    `;
    })
    .join('');

  container.innerHTML = `
    <div class="akademik-grid">
      ${
        butuhIsiAwal
          ? `<div class="panel">
              <div class="panel-header-row">
                <div>
                  <h2 class="section-subtitle">Mulai Cepat: Buat Kelas &amp; Mapel Sekolah</h2>
                  <p class="section-hint">Klik tombol di samping untuk langsung membuat kelas 7A–9B dan 12 mata pelajaran standar.</p>
                </div>
                <button type="button" id="btn-seed-akademik" class="btn btn-primary">
                  Isi Kelas &amp; Mapel Standar
                </button>
              </div>
            </div>`
          : ''
      }

      <div class="panel">
        <div class="panel-header-row">
          <div>
            <h2 class="section-subtitle">Daftar Kelas (${daftarKelas.length})</h2>
            <p class="section-hint">Saat mengunggah Excel siswa atau guru, kelas baru akan dibuat otomatis.</p>
          </div>
          <button type="button" id="btn-tambah-kelas" class="btn btn-primary btn-sm">
            + Tambah Kelas
          </button>
        </div>
        ${
          daftarKelas.length === 0
            ? '<p class="section-hint" style="margin:0">Belum ada kelas terdaftar.</p>'
            : `<div class="card-list">${kelasCards}</div>
               <div class="desktop-table-wrap">
                 <table class="data-table">
                   <thead>
                     <tr>
                       <th>Nama Kelas</th>
                       <th>Wali Kelas</th>
                       <th>Tahun Ajaran</th>
                       <th class="td-num">Tindakan</th>
                     </tr>
                   </thead>
                   <tbody>${kelasRows}</tbody>
                 </table>
               </div>`
        }
      </div>

      <div class="panel">
        <div class="panel-header-row">
          <div>
            <h2 class="section-subtitle">Daftar Mata Pelajaran (${daftarMapel.length})</h2>
            <p class="section-hint">Satu mata pelajaran boleh diampu oleh lebih dari satu guru.</p>
          </div>
          <button type="button" id="btn-tambah-mapel" class="btn btn-primary btn-sm">
            + Tambah Mapel
          </button>
        </div>
        ${
          daftarMapel.length === 0
            ? '<p class="section-hint" style="margin:0">Belum ada mata pelajaran terdaftar.</p>'
            : `<div class="card-list">${mapelCards}</div>
               <div class="desktop-table-wrap">
                 <table class="data-table">
                   <thead>
                     <tr>
                       <th>Mata Pelajaran</th>
                       <th>Guru Pengampu</th>
                       <th class="td-num">Tindakan</th>
                     </tr>
                   </thead>
                   <tbody>${mapelRows}</tbody>
                 </table>
               </div>`
        }
      </div>
    </div>
  `;

  container.querySelector('#btn-seed-akademik')?.addEventListener('click', isiKelasDanMapelAwal);
  container.querySelector('#btn-tambah-kelas')?.addEventListener('click', () => bukaFormKelas(null));
  container.querySelector('#btn-tambah-mapel')?.addEventListener('click', () => bukaFormMapel(null));

  container.querySelectorAll('.btn-edit-kelas').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = daftarKelas.find((k) => k.id === btn.dataset.id);
      if (target) bukaFormKelas(target);
    });
  });

  container.querySelectorAll('.btn-hapus-kelas').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = daftarKelas.find((k) => k.id === btn.dataset.id);
      if (target) hapusKelas(target);
    });
  });

  container.querySelectorAll('.btn-edit-mapel').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = daftarMapel.find((m) => m.id === btn.dataset.id);
      if (target) bukaFormMapel(target);
    });
  });

  container.querySelectorAll('.btn-hapus-mapel').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = daftarMapel.find((m) => m.id === btn.dataset.id);
      if (target) hapusMapel(target);
    });
  });
}

// ==========================================================================
// Pengelolaan Akun Guru & Wali Kelas (Khusus Admin)
// ==========================================================================

function formatRingkasanTugas(akun) {
  if (akun.role === 'admin') return 'Semua kelas & semua data';
  const wali = String(akun.waliKelas || '').trim();
  if (akun.role === 'wali_kelas') {
    return wali ? `Wali Kelas ${wali} (hanya lihat rekap)` : 'Kelas perwalian belum diisi';
  }
  const kelas =
    Array.isArray(akun.kelasDiampu) && akun.kelasDiampu.length
      ? akun.kelasDiampu.join(', ')
      : 'Belum ada kelas';
  const mapel =
    Array.isArray(akun.mapelDiampu) && akun.mapelDiampu.length
      ? akun.mapelDiampu.join(', ')
      : 'Belum ada mapel';
  const base = `Kelas: ${kelas} · Mapel: ${mapel}`;
  return wali ? `${base} · Wali Kelas: ${wali}` : base;
}

function pisahDaftarKoma(str) {
  return String(str || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalisasiKelasInput(str) {
  return String(str || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

function buatMapWaliKelasExisting() {
  const map = new Map();
  const registeredEmails = new Set(
    daftarAkun.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean)
  );

  function tambah(kelasRaw, label) {
    const norm = normalisasiKelasInput(kelasRaw);
    if (!norm || !label) return;
    if (!map.has(norm)) map.set(norm, []);
    const arr = map.get(norm);
    if (!arr.includes(label)) arr.push(label);
  }

  daftarAkun.forEach((a) => {
    if (a.aktif === false) return;
    if (a.role !== 'guru' && a.role !== 'wali_kelas') return;
    tambah(a.waliKelas, a.nama || a.email);
  });

  daftarUndanganGuru.forEach((inv) => {
    const emailLower = String(inv.email || '').trim().toLowerCase();
    if (registeredEmails.has(emailLower)) return;
    if (inv.role !== 'guru' && inv.role !== 'wali_kelas') return;
    tambah(inv.waliKelas, `${inv.nama || inv.email} (undangan)`);
  });

  return map;
}

function renderBadgePeran(akun) {
  const label = getPeranLabel(akun);
  if (akun.role === 'admin') {
    return `<span class="status-badge status-badge--ok">${escapeHtml(label)}</span>`;
  }
  if (akun.role === 'wali_kelas' || (akun.role === 'guru' && String(akun.waliKelas || '').trim())) {
    return `<span class="status-badge status-badge--info">${escapeHtml(label)}</span>`;
  }
  return `<span class="status-badge status-badge--muted">${escapeHtml(label)}</span>`;
}

async function bukaFormAkun(akunEdit = null) {
  if (!isAdmin()) return;
  if (!akunSudahDimuat) {
    await muatDaftarAkun(false);
  }
  const isEdit = Boolean(akunEdit);
  const excludeUid = isEdit ? akunEdit.uid || akunEdit.id : '';

  const semuaKelas = getDaftarKelas();
  const pilihanKelas = Array.from(
    new Set([...semuaKelas, ...(akunEdit?.kelasDiampu || []), ...KELAS_AWAL])
  ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

  const daftarKelasMaster = daftarKelas
    .map((k) => normalisasiKelasInput(k.nama || k.id))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  const initialWaliKelas = normalisasiKelasInput(akunEdit?.waliKelas || '');
  const waliLamaTidakTerdaftar =
    Boolean(initialWaliKelas) && !daftarKelasMaster.includes(initialWaliKelas);

  const pilihanMapel = Array.from(
    new Set([...daftarMapel.map((m) => m.nama).filter(Boolean), ...DAFTAR_MAPEL_STANDAR])
  );

  const kelasTerpilih = new Set(akunEdit?.kelasDiampu || []);
  const mapelTerpilih = new Set(akunEdit?.mapelDiampu || []);
  const mapelTambahan = (akunEdit?.mapelDiampu || []).filter((m) => !pilihanMapel.includes(m));

  const form = document.createElement('form');
  form.className = 'email-form';
  form.style.marginTop = '0';

  const checkboxKelasHtml = pilihanKelas
    .map(
      (k) => `
      <label class="checkbox-option">
        <input type="checkbox" name="akun-kelas-cb" value="${escapeHtml(k)}" ${
        kelasTerpilih.has(k) ? 'checked' : ''
      } />
        <span>Kelas ${escapeHtml(k)}</span>
      </label>
    `
    )
    .join('');

  const checkboxMapelHtml = pilihanMapel
    .map(
      (m) => `
      <label class="checkbox-option">
        <input type="checkbox" name="akun-mapel-cb" value="${escapeHtml(m)}" ${
        mapelTerpilih.has(m) ? 'checked' : ''
      } />
        <span>${escapeHtml(m)}</span>
      </label>
    `
    )
    .join('');

  const radioWaliKelasHtml = `
    <div class="checkbox-grid" id="akun-wali-radio-grid">
      <label class="checkbox-option" id="opt-akun-wali-kosong">
        <input type="radio" name="akun-wali-radio" value="" ${
          !initialWaliKelas || waliLamaTidakTerdaftar ? 'checked' : ''
        } />
        <span class="radio-option-text">
          <span class="radio-option-title">Bukan wali kelas</span>
          <span class="radio-option-meta">Hanya mengajar mata pelajaran / absen</span>
        </span>
      </label>
      ${daftarKelasMaster
        .map((k) => {
          const waliSaatIni = getLabelWaliKelasDisplay(k, {
            excludeUserId: excludeUid,
            pakaiFallbackField: false
          });
          const metaText =
            waliSaatIni && waliSaatIni !== '-'
              ? `Wali: ${waliSaatIni}`
              : 'Belum ada wali kelas';
          return `
            <label class="checkbox-option">
              <input type="radio" name="akun-wali-radio" value="${escapeHtml(k)}" ${
            initialWaliKelas === k ? 'checked' : ''
          } />
              <span class="radio-option-text">
                <span class="radio-option-title">Kelas ${escapeHtml(k)}</span>
                <span class="radio-option-meta">${escapeHtml(metaText)}</span>
              </span>
            </label>
          `;
        })
        .join('')}
    </div>
  `;

  const labelSimpanAwal = isEdit ? 'Simpan Perubahan' : 'Buat Akun Guru';

  form.innerHTML = `
    <div class="form-group">
      <label for="modal-akun-nama" class="form-label">Nama Lengkap Guru / Staf</label>
      <input
        type="text"
        id="modal-akun-nama"
        class="form-input"
        placeholder="Contoh: Ibu Siti Rahmawati, S.Pd"
        maxlength="100"
        required
        value="${escapeHtml(akunEdit?.nama || '')}"
      />
    </div>
    <div class="form-group">
      <label for="modal-akun-email" class="form-label">Alamat Email</label>
      <input
        type="email"
        id="modal-akun-email"
        class="form-input"
        placeholder="contoh: siti@gmail.com"
        maxlength="150"
        required
        ${isEdit ? 'readonly' : ''}
        value="${escapeHtml(akunEdit?.email || '')}"
      />
    </div>
    ${
      isEdit
        ? ''
        : `<div class="form-group">
            <label for="modal-akun-password" class="form-label">Kata Sandi Sementara (min. 6 huruf/angka)</label>
            <input
              type="text"
              id="modal-akun-password"
              class="form-input"
              placeholder="Contoh: LmsAlFurqan2026"
              minlength="6"
              required
            />
          </div>`
    }
    <div class="form-group">
      <label for="modal-akun-role" class="form-label">Peran Akun</label>
      <select id="modal-akun-role" class="form-input">
        <option value="guru" ${!akunEdit || akunEdit.role === 'guru' ? 'selected' : ''}>
          Guru (Input Nilai Mapel &amp; Absen Kelas)
        </option>
        <option value="wali_kelas" ${akunEdit?.role === 'wali_kelas' ? 'selected' : ''}>
          Wali Kelas (hanya melihat rekap)
        </option>
        <option value="admin" ${akunEdit?.role === 'admin' ? 'selected' : ''}>
          Admin (Kelola Semua Data &amp; Akun)
        </option>
      </select>
    </div>

    <div id="wrap-akun-guru" class="email-form" style="margin-top:0">
      <div class="form-group">
        <span class="form-label">Kelas yang Diajar</span>
        <div class="checkbox-grid">${checkboxKelasHtml}</div>
        <input
          type="text"
          id="modal-akun-kelas-extra"
          class="form-input"
          placeholder="Kelas lain jika perlu (pisah koma, misal: 7C, 8C)"
          style="margin-top:8px"
        />
      </div>
      <div class="form-group">
        <span class="form-label">Mata Pelajaran yang Diampu</span>
        <div class="checkbox-grid">${checkboxMapelHtml}</div>
        <input
          type="text"
          id="modal-akun-mapel-extra"
          class="form-input"
          placeholder="Mapel lain jika perlu (pisah koma)"
          style="margin-top:8px"
          value="${escapeHtml(mapelTambahan.join(', '))}"
        />
      </div>
    </div>

    <div id="wrap-akun-wali" class="form-group" hidden>
      <span id="label-akun-walikelas" class="form-label">Kelas Perwalian</span>
      <div class="checkbox-list-scroll">${radioWaliKelasHtml}</div>
      ${
        daftarKelasMaster.length === 0
          ? '<p class="section-hint" style="margin:6px 0 0; font-size:13px;">Belum ada kelas terdaftar. Tambahkan kelas terlebih dahulu di menu Kelas &amp; Mapel.</p>'
          : ''
      }
      ${
        waliLamaTidakTerdaftar
          ? `<p class="section-hint" style="margin:6px 0 0; font-size:13px;">Kelas perwalian sebelumnya "${escapeHtml(
              initialWaliKelas
            )}" tidak ditemukan di daftar kelas. Pilih kelas yang tersedia.</p>`
          : ''
      }
      <p id="hint-akun-walikelas" class="section-hint" style="margin:6px 0 0; font-size:13px;"></p>
    </div>

    ${
      isEdit
        ? `<div class="form-group">
            <label for="modal-akun-aktif" class="form-label">Status Akun</label>
            <select id="modal-akun-aktif" class="form-input">
              <option value="true" ${akunEdit.aktif !== false ? 'selected' : ''}>Aktif (Bisa Masuk)</option>
              <option value="false" ${akunEdit.aktif === false ? 'selected' : ''}>Nonaktif (Diblokir)</option>
            </select>
          </div>`
        : ''
    }

    <div class="modal-footer">
      <button type="button" id="btn-batal-akun" class="btn btn-secondary">Batal</button>
      <button type="submit" id="btn-simpan-akun" class="btn btn-primary">
        ${labelSimpanAwal}
      </button>
    </div>
  `;

  const roleSelect = form.querySelector('#modal-akun-role');
  const wrapGuru = form.querySelector('#wrap-akun-guru');
  const wrapWali = form.querySelector('#wrap-akun-wali');
  const labelWali = form.querySelector('#label-akun-walikelas');
  const hintWali = form.querySelector('#hint-akun-walikelas');
  const optWaliKosong = form.querySelector('#opt-akun-wali-kosong');
  const radioWaliKosong = optWaliKosong?.querySelector('input[type="radio"]');
  const submitBtn = form.querySelector('#btn-simpan-akun');

  function perbaruiBagianPeran() {
    const r = roleSelect.value;
    wrapGuru.hidden = r !== 'guru';
    wrapWali.hidden = r !== 'guru' && r !== 'wali_kelas';
    if (optWaliKosong) {
      optWaliKosong.hidden = r === 'wali_kelas';
    }
    if (r === 'wali_kelas') {
      if (radioWaliKosong && radioWaliKosong.checked) {
        radioWaliKosong.checked = false;
      }
      labelWali.textContent = 'Kelas Perwalian (Wajib Pilih Satu)';
      hintWali.textContent =
        'Wali kelas hanya melihat rekap absen, rekap nilai, dan daftar siswa di kelas ini.';
    } else if (r === 'guru') {
      if (!form.querySelector('input[name="akun-wali-radio"]:checked') && radioWaliKosong) {
        radioWaliKosong.checked = true;
      }
      labelWali.textContent = 'Kelas Perwalian (Opsional — pilih jika guru ini juga wali kelas)';
      hintWali.textContent =
        "Wali kelas bisa melihat rekap kelas ini. Centang juga di 'Kelas yang Diajar' jika beliau perlu mengisi absen atau nilai di kelas tersebut.";
    }
  }
  perbaruiBagianPeran();
  roleSelect.addEventListener('change', perbaruiBagianPeran);
  form.querySelector('#btn-batal-akun').addEventListener('click', tutupModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nama = form.querySelector('#modal-akun-nama').value.trim();
    const email = form.querySelector('#modal-akun-email').value.trim();
    const password = form.querySelector('#modal-akun-password')?.value || '';
    const role = roleSelect.value;

    const checkedKelas = Array.from(form.querySelectorAll('input[name="akun-kelas-cb"]:checked')).map(
      (cb) => normalisasiKelasInput(cb.value)
    );
    const extraKelas = pisahDaftarKoma(form.querySelector('#modal-akun-kelas-extra')?.value).map((k) =>
      normalisasiKelasInput(k)
    );
    const kelasDiampu =
      role === 'guru' ? Array.from(new Set([...checkedKelas, ...extraKelas].filter(Boolean))) : [];

    const checkedMapel = Array.from(form.querySelectorAll('input[name="akun-mapel-cb"]:checked')).map(
      (cb) => cb.value.trim()
    );
    const extraMapel = pisahDaftarKoma(form.querySelector('#modal-akun-mapel-extra')?.value);
    const mapelDiampu =
      role === 'guru' ? Array.from(new Set([...checkedMapel, ...extraMapel].filter(Boolean))) : [];

    const checkedWaliRadio = form.querySelector('input[name="akun-wali-radio"]:checked');
    const waliKelas =
      role === 'guru' || role === 'wali_kelas'
        ? normalisasiKelasInput(checkedWaliRadio ? checkedWaliRadio.value : '')
        : '';

    const aktif = isEdit ? form.querySelector('#modal-akun-aktif').value === 'true' : true;

    if (!nama || !email) {
      tampilkanError('Nama dan alamat email wajib diisi.');
      return;
    }
    if (role === 'guru') {
      if (kelasDiampu.length === 0 || mapelDiampu.length === 0) {
        tampilkanError('Untuk peran Guru, pilih minimal 1 kelas yang diajar dan 1 mata pelajaran.');
        return;
      }
      if (kelasDiampu.length > 20 || mapelDiampu.length > 20) {
        tampilkanError('Maksimal 20 kelas dan 20 mata pelajaran per guru.');
        return;
      }
      if (kelasDiampu.some((k) => !/^[a-zA-Z0-9_-]+$/.test(k) || k.length > 20)) {
        tampilkanError('Nama kelas hanya boleh huruf besar/angka/-/_ tanpa spasi, maksimal 20 karakter.');
        return;
      }
      if (mapelDiampu.some((m) => m.length > 60)) {
        tampilkanError('Nama mata pelajaran maksimal 60 karakter.');
        return;
      }
    }
    if (role === 'wali_kelas' && !waliKelas) {
      tampilkanError(
        daftarKelasMaster.length === 0
          ? 'Belum ada kelas terdaftar. Tambahkan kelas di menu Kelas & Mapel terlebih dahulu.'
          : 'Untuk peran Wali Kelas, pilih kelas perwalian terlebih dahulu.'
      );
      return;
    }

    const sedangMenonaktifkanWali = isEdit && !aktif;
    let cekPenugasan = null;
    if (!sedangMenonaktifkanWali && waliKelas) {
      cekPenugasan = await cekDanKonfirmasiPenugasanWali({
        kelasNama: waliKelas,
        userId: isEdit ? akunEdit.id : '__NEW__',
        targetNamaOverride: nama,
        kelasLamaOverride: isEdit ? initialWaliKelas : ''
      });
      if (!cekPenugasan.ok) return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Menyimpan...';

    const { db } = getFirebaseServices();

    try {
      // Buat kelas (dari kelasDiampu) & mapel baru otomatis jika admin mengetikkan nama baru
      const kelasAdaSet = new Set(
        daftarKelas.map((k) => normalisasiKelasInput(k.nama || k.id)).filter(Boolean)
      );
      const mapelAdaSet = new Set(
        daftarMapel.map((m) => String(m.nama || '').trim().toLowerCase()).filter(Boolean)
      );
      const kelasBaru =
        role === 'guru'
          ? kelasDiampu.filter((k) => k && !kelasAdaSet.has(normalisasiKelasInput(k)))
          : [];
      const mapelBaru =
        role === 'guru'
          ? mapelDiampu.filter((m) => m && !mapelAdaSet.has(m.toLowerCase()))
          : [];

      if (kelasBaru.length > 0 || mapelBaru.length > 0) {
        const batchMaster = writeBatch(db);
        const taAktif = getPeriodeAktif().tahunAjaran;
        kelasBaru.forEach((k) => {
          batchMaster.set(doc(db, 'kelas', k), {
            nama: k,
            waliKelas: '',
            tahunAjaran: taAktif,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        });
        mapelBaru.forEach((m) => {
          const mapelId = buatIdAman(m.toLowerCase()) || `mapel_${Date.now()}`;
          batchMaster.set(doc(db, 'mapel', mapelId), {
            nama: m,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        });
        await batchMaster.commit();
      }

      if (sedangMenonaktifkanWali) {
        await updateDoc(doc(db, 'users', akunEdit.id), {
          nama,
          role,
          kelasDiampu,
          mapelDiampu,
          waliKelas,
          aktif: false,
          updatedAt: serverTimestamp()
        });
        tampilkanSukses(`Data akun ${nama} berhasil diperbarui.`);
        if (waliKelas) {
          tampilkanInfo(
            `Perhatian: Akun ${nama} masih tercatat sebagai wali kelas ${waliKelas}. Tunjuk wali kelas pengganti di menu Kelas & Mapel.`
          );
        }
      } else if (isEdit) {
        await terapkanPenugasanWali({
          kelasNama: waliKelas,
          userId: akunEdit.id,
          userPayload: {
            nama,
            role,
            kelasDiampu,
            mapelDiampu,
            waliKelas,
            aktif
          },
          isUserBaru: false,
          kelasLamaOverride: initialWaliKelas,
          preValidated: cekPenugasan
        });
        tampilkanSukses(`Data akun ${nama} berhasil diperbarui.`);
      } else {
        const newUid = await buatAkunAuthOlehAdmin(email, password);
        await terapkanPenugasanWali({
          kelasNama: waliKelas,
          userId: newUid,
          userPayload: {
            uid: newUid,
            nama,
            email,
            role,
            kelasDiampu,
            mapelDiampu,
            waliKelas,
            aktif: true
          },
          isUserBaru: true,
          kelasLamaOverride: '',
          preValidated: cekPenugasan
        });
        tampilkanSukses(
          `Akun ${nama} (${email}) berhasil dibuat! Minta guru membuka email untuk verifikasi sebelum masuk.`
        );
      }

      invalidasiCacheMaster({ kelas: true, mapel: true });
      tutupModal();
      await Promise.all([muatDataKelasDanMapel({ paksa: true }), muatDaftarAkun()]);
      sinkronkanDropdownKelas();
      renderHalamanAkademik();
    } catch (error) {
      submitBtn.disabled = false;
      submitBtn.textContent = labelSimpanAwal;
      if (error?.code?.startsWith('auth/')) {
        tampilkanError(pesanRamahError(error));
      } else {
        try {
          handleFirestoreError(error, OperationType.WRITE, 'users');
        } catch (wrapped) {
          tampilkanError(wrapped.friendlyMessage);
        }
      }
    }
  });

  bukaModal({
    title: isEdit ? 'Ubah Peran & Penugasan Akun' : 'Tambah Akun Guru / Wali Kelas',
    bodyElement: form
  });
}

async function bukaFormEditUndangan(inv) {
  if (!isAdmin() || !inv) return;
  if (!akunSudahDimuat) {
    await muatDaftarAkun(false);
  }

  const semuaKelas = getDaftarKelas();
  const pilihanKelas = Array.from(
    new Set([...semuaKelas, ...(inv.kelasDiampu || []), ...KELAS_AWAL])
  ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

  const daftarKelasMaster = daftarKelas
    .map((k) => normalisasiKelasInput(k.nama || k.id))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  const initialWaliKelas = normalisasiKelasInput(inv.waliKelas || '');
  const waliLamaTidakTerdaftar =
    Boolean(initialWaliKelas) && !daftarKelasMaster.includes(initialWaliKelas);

  const pilihanMapel = Array.from(
    new Set([...daftarMapel.map((m) => m.nama).filter(Boolean), ...DAFTAR_MAPEL_STANDAR])
  );

  const kelasTerpilih = new Set(inv.kelasDiampu || []);
  const mapelTerpilih = new Set(inv.mapelDiampu || []);
  const mapelTambahan = (inv.mapelDiampu || []).filter((m) => !pilihanMapel.includes(m));

  const checkboxKelasHtml = pilihanKelas
    .map(
      (k) => `
      <label class="checkbox-option">
        <input type="checkbox" name="inv-kelas-cb" value="${escapeHtml(k)}" ${
        kelasTerpilih.has(k) ? 'checked' : ''
      } />
        <span>Kelas ${escapeHtml(k)}</span>
      </label>
    `
    )
    .join('');

  const checkboxMapelHtml = pilihanMapel
    .map(
      (m) => `
      <label class="checkbox-option">
        <input type="checkbox" name="inv-mapel-cb" value="${escapeHtml(m)}" ${
        mapelTerpilih.has(m) ? 'checked' : ''
      } />
        <span>${escapeHtml(m)}</span>
      </label>
    `
    )
    .join('');

  const radioInvWaliHtml = `
    <div class="checkbox-grid" id="inv-wali-radio-grid">
      <label class="checkbox-option" id="opt-inv-wali-kosong">
        <input type="radio" name="inv-wali-radio" value="" ${
          !initialWaliKelas || waliLamaTidakTerdaftar ? 'checked' : ''
        } />
        <span class="radio-option-text">
          <span class="radio-option-title">Bukan wali kelas</span>
          <span class="radio-option-meta">Hanya mengajar mata pelajaran / absen</span>
        </span>
      </label>
      ${daftarKelasMaster
        .map((k) => {
          const waliSaatIni = getLabelWaliKelasDisplay(k, {
            excludeInviteId: inv.id,
            pakaiFallbackField: false
          });
          const metaText =
            waliSaatIni && waliSaatIni !== '-'
              ? `Wali: ${waliSaatIni}`
              : 'Belum ada wali kelas';
          return `
            <label class="checkbox-option">
              <input type="radio" name="inv-wali-radio" value="${escapeHtml(k)}" ${
            initialWaliKelas === k ? 'checked' : ''
          } />
              <span class="radio-option-text">
                <span class="radio-option-title">Kelas ${escapeHtml(k)}</span>
                <span class="radio-option-meta">${escapeHtml(metaText)}</span>
              </span>
            </label>
          `;
        })
        .join('')}
    </div>
  `;

  const form = document.createElement('form');
  form.className = 'email-form';
  form.style.marginTop = '0';
  form.innerHTML = `
    <div class="form-group">
      <label for="modal-inv-nama" class="form-label">Nama Lengkap Guru / Wali Kelas</label>
      <input
        type="text"
        id="modal-inv-nama"
        class="form-input"
        maxlength="100"
        required
        value="${escapeHtml(inv.nama || '')}"
      />
    </div>
    <div class="form-group">
      <label for="modal-inv-email" class="form-label">Alamat Email Google</label>
      <input
        type="email"
        id="modal-inv-email"
        class="form-input"
        readonly
        value="${escapeHtml(inv.email || '')}"
      />
    </div>
    <div class="form-group">
      <label for="modal-inv-role" class="form-label">Peran</label>
      <select id="modal-inv-role" class="form-input">
        <option value="guru" ${inv.role === 'guru' ? 'selected' : ''}>
          Guru (Input Nilai Mapel &amp; Absen Kelas)
        </option>
        <option value="wali_kelas" ${inv.role === 'wali_kelas' ? 'selected' : ''}>
          Wali Kelas (hanya melihat rekap)
        </option>
      </select>
    </div>

    <div id="wrap-inv-guru" class="email-form" style="margin-top:0">
      <div class="form-group">
        <span class="form-label">Kelas yang Diajar</span>
        <div class="checkbox-grid">${checkboxKelasHtml}</div>
        <input
          type="text"
          id="modal-inv-kelas-extra"
          class="form-input"
          placeholder="Kelas lain jika perlu (pisah koma, misal: 7C, 8C)"
          style="margin-top:8px"
        />
      </div>
      <div class="form-group">
        <span class="form-label">Mata Pelajaran yang Diampu</span>
        <div class="checkbox-grid">${checkboxMapelHtml}</div>
        <input
          type="text"
          id="modal-inv-mapel-extra"
          class="form-input"
          placeholder="Mapel lain jika perlu (pisah koma)"
          style="margin-top:8px"
          value="${escapeHtml(mapelTambahan.join(', '))}"
        />
      </div>
    </div>

    <div id="wrap-inv-wali" class="form-group" hidden>
      <span id="label-inv-walikelas" class="form-label">Kelas Perwalian</span>
      <div class="checkbox-list-scroll">${radioInvWaliHtml}</div>
      ${
        daftarKelasMaster.length === 0
          ? '<p class="section-hint" style="margin:6px 0 0; font-size:13px;">Belum ada kelas terdaftar. Tambahkan kelas di menu Kelas &amp; Mapel terlebih dahulu.</p>'
          : ''
      }
      ${
        waliLamaTidakTerdaftar
          ? `<p class="section-hint" style="margin:6px 0 0; font-size:13px;">Kelas perwalian sebelumnya "${escapeHtml(
              initialWaliKelas
            )}" tidak ditemukan di daftar kelas. Pilih kelas yang tersedia.</p>`
          : ''
      }
      <p id="hint-inv-walikelas" class="section-hint" style="margin:6px 0 0; font-size:13px;"></p>
    </div>

    <div class="modal-footer">
      <button type="button" id="btn-batal-inv" class="btn btn-secondary">Batal</button>
      <button type="submit" id="btn-simpan-inv" class="btn btn-primary">Simpan Perubahan</button>
    </div>
  `;

  const roleSelect = form.querySelector('#modal-inv-role');
  const wrapGuru = form.querySelector('#wrap-inv-guru');
  const wrapWali = form.querySelector('#wrap-inv-wali');
  const labelWali = form.querySelector('#label-inv-walikelas');
  const hintWali = form.querySelector('#hint-inv-walikelas');
  const optWaliKosong = form.querySelector('#opt-inv-wali-kosong');
  const radioWaliKosong = optWaliKosong?.querySelector('input[type="radio"]');
  const submitBtn = form.querySelector('#btn-simpan-inv');

  function perbaruiBagianPeran() {
    const r = roleSelect.value;
    wrapGuru.hidden = r !== 'guru';
    wrapWali.hidden = r !== 'guru' && r !== 'wali_kelas';
    if (optWaliKosong) {
      optWaliKosong.hidden = r === 'wali_kelas';
    }
    if (r === 'guru') {
      if (!form.querySelector('input[name="inv-wali-radio"]:checked') && radioWaliKosong) {
        radioWaliKosong.checked = true;
      }
      labelWali.textContent = 'Kelas Perwalian (Opsional — pilih jika guru ini juga wali kelas)';
      hintWali.textContent =
        "Wali kelas bisa melihat rekap kelas ini. Centang juga di 'Kelas yang Diajar' jika beliau perlu mengisi absen atau nilai di kelas tersebut.";
    } else {
      if (radioWaliKosong && radioWaliKosong.checked) {
        radioWaliKosong.checked = false;
      }
      labelWali.textContent = 'Kelas Perwalian (Wajib Pilih Satu)';
      hintWali.textContent =
        'Wali kelas hanya melihat rekap absen, rekap nilai, dan daftar siswa di kelas ini.';
    }
  }
  perbaruiBagianPeran();
  roleSelect.addEventListener('change', perbaruiBagianPeran);
  form.querySelector('#btn-batal-inv').addEventListener('click', tutupModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nama = form.querySelector('#modal-inv-nama').value.trim();
    const role = roleSelect.value;

    const checkedKelas = Array.from(form.querySelectorAll('input[name="inv-kelas-cb"]:checked')).map(
      (cb) => normalisasiKelasInput(cb.value)
    );
    const extraKelas = pisahDaftarKoma(form.querySelector('#modal-inv-kelas-extra')?.value).map((k) =>
      normalisasiKelasInput(k)
    );
    const kelasDiampu =
      role === 'guru' ? Array.from(new Set([...checkedKelas, ...extraKelas].filter(Boolean))) : [];

    const checkedMapel = Array.from(form.querySelectorAll('input[name="inv-mapel-cb"]:checked')).map(
      (cb) => cb.value.trim()
    );
    const extraMapel = pisahDaftarKoma(form.querySelector('#modal-inv-mapel-extra')?.value);
    const mapelDiampu =
      role === 'guru' ? Array.from(new Set([...checkedMapel, ...extraMapel].filter(Boolean))) : [];

    const checkedInvWali = form.querySelector('input[name="inv-wali-radio"]:checked');
    const waliKelas = normalisasiKelasInput(checkedInvWali ? checkedInvWali.value : '');

    if (!nama) {
      tampilkanError('Nama wajib diisi.');
      return;
    }
    if (role === 'guru') {
      if (kelasDiampu.length === 0 || mapelDiampu.length === 0) {
        tampilkanError('Untuk peran Guru, pilih minimal 1 kelas dan 1 mata pelajaran.');
        return;
      }
      if (kelasDiampu.length > 20 || mapelDiampu.length > 20) {
        tampilkanError('Maksimal 20 kelas dan 20 mata pelajaran per guru.');
        return;
      }
      if (kelasDiampu.some((k) => !/^[a-zA-Z0-9_-]+$/.test(k) || k.length > 20)) {
        tampilkanError('Nama kelas hanya boleh huruf/angka/-/_ maksimal 20 karakter.');
        return;
      }
    }
    if (role === 'wali_kelas' && !waliKelas) {
      tampilkanError(
        daftarKelasMaster.length === 0
          ? 'Belum ada kelas terdaftar. Tambahkan kelas di menu Kelas & Mapel terlebih dahulu.'
          : 'Untuk peran Wali Kelas, pilih kelas perwalian terlebih dahulu.'
      );
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Menyimpan...';

    const { db } = getFirebaseServices();
    try {
      // Buat kelas (dari kelasDiampu) atau mapel baru otomatis bila admin mengetikkan nama baru
      const kelasAdaSet = new Set(
        daftarKelas.map((k) => normalisasiKelasInput(k.nama || k.id)).filter(Boolean)
      );
      const mapelAdaSet = new Set(
        daftarMapel.map((m) => String(m.nama || '').trim().toLowerCase()).filter(Boolean)
      );
      const kelasBaru =
        role === 'guru'
          ? kelasDiampu.filter((k) => k && !kelasAdaSet.has(normalisasiKelasInput(k)))
          : [];
      const mapelBaru =
        role === 'guru'
          ? mapelDiampu.filter((m) => m && !mapelAdaSet.has(m.toLowerCase()))
          : [];

      if (kelasBaru.length > 0 || mapelBaru.length > 0) {
        const batchMaster = writeBatch(db);
        const taAktif = getPeriodeAktif().tahunAjaran;
        kelasBaru.forEach((k) => {
          batchMaster.set(doc(db, 'kelas', k), {
            nama: k,
            waliKelas: '',
            tahunAjaran: taAktif,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        });
        mapelBaru.forEach((m) => {
          const mapelId = buatIdAman(m.toLowerCase()) || `mapel_${Date.now()}`;
          batchMaster.set(doc(db, 'mapel', mapelId), {
            nama: m,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        });
        await batchMaster.commit();
      }

      await updateDoc(doc(db, 'undanganGuru', inv.id), {
        nama,
        role,
        kelasDiampu,
        mapelDiampu,
        waliKelas,
        updatedAt: serverTimestamp()
      });

      invalidasiCacheMaster({ kelas: true, mapel: true });
      tutupModal();
      tampilkanSukses(`Undangan untuk ${nama} berhasil diperbarui.`);
      await Promise.all([muatDataKelasDanMapel({ paksa: true }), muatDaftarAkun()]);
      sinkronkanDropdownKelas();
      renderHalamanAkademik();
    } catch (error) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Simpan Perubahan';
      try {
        handleFirestoreError(error, OperationType.UPDATE, `undanganGuru/${inv.id}`);
      } catch (wrapped) {
        tampilkanError(wrapped.friendlyMessage);
      }
    }
  });

  bukaModal({
    title: 'Ubah Undangan Guru / Wali Kelas',
    bodyElement: form
  });
}

async function hapusUndanganGuru(inv) {
  if (!isAdmin() || !inv) return;
  const yakin = await konfirmasiAksi({
    title: 'Hapus Undangan Guru?',
    message: `Apakah Anda yakin ingin menghapus undangan untuk "${inv.nama}" (${inv.email})?`,
    confirmLabel: 'Ya, Hapus',
    danger: true
  });
  if (!yakin) return;

  const { db } = getFirebaseServices();
  try {
    await deleteDoc(doc(db, 'undanganGuru', inv.id));
    tampilkanSukses(`Undangan untuk ${inv.nama} berhasil dihapus.`);
    await muatDaftarAkun();
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.DELETE, `undanganGuru/${inv.id}`);
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage);
    }
  }
}

function tutupPratinjauImportGuru() {
  previewImportGuruState = null;
  const panel = document.getElementById('guru-import-preview-panel');
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = '';
  }
}

function renderPratinjauImportGuru() {
  const panel = document.getElementById('guru-import-preview-panel');
  if (!panel) return;

  if (!previewImportGuruState) {
    panel.hidden = true;
    panel.innerHTML = '';
    return;
  }

  const {
    fileName,
    allRows,
    validRows,
    invalidRows,
    kelasBaruList = [],
    mapelBaruList = [],
    peringatanWaliList = []
  } = previewImportGuruState;
  panel.hidden = false;

  const cardsHtml = allRows
    .map((r) => {
      const tugasText =
        r.role === 'wali_kelas'
          ? `Wali Kelas: ${r.waliKelas || '-'}`
          : r.role === 'guru'
          ? `Kelas: ${r.kelasDiampu.join(', ') || '-'} · Mapel: ${r.mapelDiampu.join(', ') || '-'}${
              r.waliKelas ? ` · Wali Kelas: ${r.waliKelas}` : ''
            }`
          : '-';
      const warnHtml =
        r.valid && r.peringatan
          ? `<p class="section-hint" style="margin:4px 0 0; color:#92400e; font-size:13px;">Peringatan: ${escapeHtml(
              r.peringatan
            )}</p>`
          : '';
      return `
      <article class="student-card ${r.valid ? '' : 'student-card--error'}">
        <div>
          <h3 class="student-name">
            Baris ${r.barisKe}: ${escapeHtml(r.nama || '(Nama kosong)')}
          </h3>
          <p class="student-meta">
            ${escapeHtml(r.email || '(Email kosong)')} · ${escapeHtml(r.peranTampil)}
          </p>
          <p class="student-meta">${escapeHtml(tugasText)}</p>
          <p class="${r.valid ? 'ok-reason-text' : 'error-reason-text'}" style="margin:6px 0 0">
            ${r.valid ? 'Siap disimpan (Menunggu login pertama)' : escapeHtml(r.alasanError)}
          </p>
          ${warnHtml}
        </div>
      </article>
    `;
    })
    .join('');

  const rowsHtml = allRows
    .map((r) => {
      const tugasText =
        r.role === 'wali_kelas'
          ? `Wali Kelas ${r.waliKelas || '-'}`
          : r.role === 'guru'
          ? `Kelas: ${r.kelasDiampu.join(', ') || '-'} | Mapel: ${r.mapelDiampu.join(', ') || '-'}${
              r.waliKelas ? ` | Wali Kelas: ${r.waliKelas}` : ''
            }`
          : '-';
      const warnHtml =
        r.valid && r.peringatan
          ? `<br><span style="color:#92400e; font-size:13px;">Peringatan: ${escapeHtml(
              r.peringatan
            )}</span>`
          : '';
      return `
      <tr class="${r.valid ? '' : 'row-error'}">
        <td class="td-center num">${r.barisKe}</td>
        <td><strong>${escapeHtml(r.nama || '-')}</strong><br><span style="color:var(--text-muted);font-size:13px">${escapeHtml(
        r.email || '-'
      )}</span></td>
        <td>${escapeHtml(r.peranTampil)}</td>
        <td>${escapeHtml(tugasText)}</td>
        <td>
          ${
            r.valid
              ? `<span class="ok-reason-text">Siap disimpan</span>${warnHtml}`
              : `<span class="error-reason-text">${escapeHtml(r.alasanError)}</span>`
          }
        </td>
      </tr>
    `;
    })
    .join('');

  const infoBaruItems = [];
  if (kelasBaruList.length > 0) {
    infoBaruItems.push(
      `<strong>Kelas baru yang akan dibuat:</strong> ${kelasBaruList
        .map((k) => escapeHtml(k))
        .join(', ')}`
    );
  }
  if (mapelBaruList.length > 0) {
    infoBaruItems.push(
      `<strong>Mata pelajaran baru yang akan dibuat:</strong> ${mapelBaruList
        .map((m) => escapeHtml(m))
        .join(', ')}`
    );
  }
  const infoBaruHtml =
    infoBaruItems.length > 0
      ? `<div class="alert-banner alert-banner--info" style="margin-bottom:12px;">${infoBaruItems.join(
          '<br>'
        )}</div>`
      : '';

  const infoPeringatanWali =
    peringatanWaliList.length > 0
      ? `<div class="alert-banner alert-banner--warning" style="margin-bottom:12px;">
          <strong>Peringatan Kelas Perwalian (tidak menghalangi simpan):</strong><br>${peringatanWaliList
            .map((msg) => escapeHtml(msg))
            .join('<br>')}
        </div>`
      : '';

  const infoMerah =
    invalidRows.length > 0
      ? `<p class="section-hint" style="margin:0 0 12px; color:#b91c1c;">
          Baris berwarna merah memiliki data yang perlu diperbaiki dan <strong>tidak akan disimpan</strong>.
        </p>`
      : '';

  panel.innerHTML = `
    <div class="preview-header">
      <div>
        <h2 class="section-subtitle">Pratinjau Unggah Data Guru: ${escapeHtml(fileName)}</h2>
        <p class="section-hint">Data valid akan disimpan sebagai undangan; guru cukup tekan "Masuk dengan Akun Google" saat login pertama.</p>
      </div>
      <div class="button-pair">
        <button type="button" id="btn-batal-preview-guru" class="btn btn-secondary">
          Batal
        </button>
        <button
          type="button"
          id="btn-simpan-preview-guru"
          class="btn btn-primary"
          ${validRows.length === 0 ? 'disabled' : ''}
        >
          Simpan (${validRows.length} Undangan Valid)
        </button>
      </div>
    </div>

    <div class="preview-summary-chips">
      <span class="preview-stat">Total Baris: ${allRows.length}</span>
      <span class="preview-stat preview-stat--ok">Valid: ${validRows.length}</span>
      <span class="preview-stat preview-stat--err">Bermasalah (Merah): ${invalidRows.length}</span>
    </div>

    ${infoBaruHtml}
    ${infoPeringatanWali}
    ${infoMerah}

    <div class="card-list">${cardsHtml}</div>
    <div class="desktop-table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th class="td-center">Baris</th>
            <th>Nama &amp; Email</th>
            <th>Peran</th>
            <th>Kelas &amp; Mapel / Perwalian</th>
            <th>Keterangan Pemeriksaan</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;

  panel
    .querySelector('#btn-batal-preview-guru')
    ?.addEventListener('click', tutupPratinjauImportGuru);
  panel
    .querySelector('#btn-simpan-preview-guru')
    ?.addEventListener('click', simpanHasilImportGuruBatch);
}

async function simpanHasilImportGuruBatch() {
  if (!isAdmin() || !previewImportGuruState || previewImportGuruState.validRows.length === 0) return;

  const btn = document.getElementById('btn-simpan-preview-guru');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menyimpan Data...';
  }

  const { db } = getFirebaseServices();
  const { validRows, invalidRows, kelasBaruList = [], mapelBaruList = [] } = previewImportGuruState;
  const skippedCount = invalidRows.length;

  try {
    const chunkSize = 500;

    // 1. Buat kelas & mapel baru terlebih dahulu jika ada
    const masterOps = [];
    const taAktif = getPeriodeAktif().tahunAjaran;
    kelasBaruList.forEach((namaKelas) => {
      masterOps.push({
        ref: doc(db, 'kelas', namaKelas),
        data: {
          nama: namaKelas,
          waliKelas: '',
          tahunAjaran: taAktif,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        }
      });
    });
    mapelBaruList.forEach((namaMapel) => {
      const mapelId = buatIdAman(namaMapel.toLowerCase()) || `mapel_${Date.now()}`;
      masterOps.push({
        ref: doc(db, 'mapel', mapelId),
        data: {
          nama: namaMapel,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        }
      });
    });

    for (let i = 0; i < masterOps.length; i += chunkSize) {
      const chunk = masterOps.slice(i, i + chunkSize);
      const batchMaster = writeBatch(db);
      chunk.forEach((op) => batchMaster.set(op.ref, op.data));
      await batchMaster.commit();
    }

    // 2. Simpan undanganGuru/{idEmail} per 500 data
    for (let i = 0; i < validRows.length; i += chunkSize) {
      const chunk = validRows.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      chunk.forEach((row) => {
        const idEmail = buatIdAman(row.email);
        batch.set(doc(db, 'undanganGuru', idEmail), {
          email: row.email,
          nama: row.nama,
          role: row.role,
          kelasDiampu: row.kelasDiampu,
          mapelDiampu: row.mapelDiampu,
          waliKelas: row.waliKelas,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });
      await batch.commit();
    }

    const tambahan = [];
    if (kelasBaruList.length > 0) tambahan.push(`${kelasBaruList.length} kelas baru dibuat`);
    if (mapelBaruList.length > 0) tambahan.push(`${mapelBaruList.length} mapel baru dibuat`);
    const infoTambahan = tambahan.length > 0 ? ` (${tambahan.join(', ')})` : '';
    const catatanLewat = skippedCount > 0 ? ` (${skippedCount} baris bermasalah dilewati.)` : '';

    invalidasiCacheMaster({ kelas: kelasBaruList.length > 0, mapel: mapelBaruList.length > 0 });
    tampilkanSukses(
      `${validRows.length} undangan guru berhasil disimpan${infoTambahan}.${catatanLewat}`
    );
    tutupPratinjauImportGuru();
    await Promise.all([muatDataKelasDanMapel({ paksa: true }), muatDaftarAkun()]);
  } catch (error) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = `Simpan (${validRows.length} Undangan Valid)`;
    }
    try {
      handleFirestoreError(error, OperationType.WRITE, 'undanganGuru');
    } catch (wrapped) {
      tampilkanError(wrapped.friendlyMessage);
    }
  }
}

export async function muatDaftarAkun(render = true) {
  if (!isAdmin()) return;
  return await jalankanDenganAksi('akun-guru', async () => {
    const { db } = getFirebaseServices();
    try {
      const [usersSnap, undanganSnap] = await Promise.all([
        bacaDocs(collection(db, 'users'), { aksi: 'akun-guru', koleksi: 'users' }),
        bacaDocs(collection(db, 'undanganGuru'), {
          aksi: 'akun-guru',
          koleksi: 'undanganGuru'
        })
      ]);
      const list = [];
      usersSnap.forEach((d) => list.push({ id: d.id, ...d.data() }));
      list.sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
      daftarAkun = list;

      const invites = [];
      undanganSnap.forEach((d) => invites.push({ id: d.id, ...d.data() }));
      invites.sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
      daftarUndanganGuru = invites;

      akunSudahDimuat = true;
      if (render) renderDaftarAkun();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.LIST, 'users');
      } catch (wrapped) {
        tampilkanError(wrapped.friendlyMessage);
      }
    }
  });
}

function renderDaftarAkun() {
  const container = document.getElementById('akun-container');
  if (!container) return;

  const registeredEmails = new Set(
    daftarAkun.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean)
  );
  const undanganMenunggu = daftarUndanganGuru.filter(
    (inv) => !registeredEmails.has(String(inv.email || '').trim().toLowerCase())
  );

  if (daftarAkun.length === 0 && undanganMenunggu.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <h2 class="empty-title">Belum Ada Akun Guru Terdaftar</h2>
        <p class="empty-desc">
          Klik "Unduh Template Guru" lalu "Unggah Data Guru" untuk mengundang banyak guru sekaligus,
          atau tekan "+ Tambah Akun Guru".
        </p>
      </div>
    `;
    return;
  }

  const cardsHtml = daftarAkun
    .map(
      (a) => `
      <article class="student-card">
        <div>
          <h3 class="student-name">${escapeHtml(a.nama)}</h3>
          <p class="student-meta">
            ${escapeHtml(a.email)} · ${a.aktif === false ? 'Nonaktif' : 'Aktif'}
          </p>
          <p style="margin:6px 0 4px">${renderBadgePeran(a)}</p>
          <p class="student-meta">${escapeHtml(formatRingkasanTugas(a))}</p>
        </div>
        <div class="button-pair">
          <button type="button" class="btn btn-secondary btn-sm btn-edit-akun" data-id="${escapeHtml(
            a.id
          )}">
            Ubah Peran
          </button>
          <button type="button" class="btn btn-ghost btn-sm btn-reset-sandi-akun" data-email="${escapeHtml(
            a.email
          )}">
            Kirim Reset Sandi
          </button>
        </div>
      </article>
    `
    )
    .join('');

  const rowsHtml = daftarAkun
    .map(
      (a, idx) => `
      <tr>
        <td class="td-center">${idx + 1}</td>
        <td><strong>${escapeHtml(a.nama)}</strong><br><span style="color:var(--text-muted);font-size:14px">${escapeHtml(
        a.email
      )}</span></td>
        <td>${renderBadgePeran(a)}</td>
        <td>${escapeHtml(formatRingkasanTugas(a))}</td>
        <td>${a.aktif === false ? 'Nonaktif' : 'Aktif'}</td>
        <td>
          <div class="table-actions">
            <button type="button" class="btn btn-secondary btn-sm btn-edit-akun" data-id="${escapeHtml(
              a.id
            )}">
              Ubah Peran
            </button>
            <button type="button" class="btn btn-ghost btn-sm btn-reset-sandi-akun" data-email="${escapeHtml(
              a.email
            )}">
              Reset Sandi
            </button>
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  const inviteCardsHtml = undanganMenunggu
    .map(
      (inv) => `
      <article class="student-card">
        <div>
          <h3 class="student-name">${escapeHtml(inv.nama)}</h3>
          <p class="student-meta">
            ${escapeHtml(inv.email)}
          </p>
          <p style="margin:6px 0 4px">${renderBadgePeran(inv)}</p>
          <p class="student-meta">${escapeHtml(formatRingkasanTugas(inv))}</p>
          <p style="margin:6px 0 0">
            <span class="status-badge status-badge--info">Menunggu login pertama</span>
          </p>
        </div>
        <div class="button-pair">
          <button type="button" class="btn btn-secondary btn-sm btn-edit-undangan" data-id="${escapeHtml(
            inv.id
          )}">
            Ubah
          </button>
          <button type="button" class="btn btn-danger-outline btn-sm btn-hapus-undangan" data-id="${escapeHtml(
            inv.id
          )}">
            Hapus
          </button>
        </div>
      </article>
    `
    )
    .join('');

  const inviteRowsHtml = undanganMenunggu
    .map(
      (inv, idx) => `
      <tr>
        <td class="td-center">${idx + 1}</td>
        <td><strong>${escapeHtml(inv.nama)}</strong><br><span style="color:var(--text-muted);font-size:14px">${escapeHtml(
        inv.email
      )}</span></td>
        <td>${renderBadgePeran(inv)}</td>
        <td>${escapeHtml(formatRingkasanTugas(inv))}</td>
        <td><span class="status-badge status-badge--info">Menunggu login pertama</span></td>
        <td>
          <div class="table-actions">
            <button type="button" class="btn btn-secondary btn-sm btn-edit-undangan" data-id="${escapeHtml(
              inv.id
            )}">
              Ubah
            </button>
            <button type="button" class="btn btn-danger-outline btn-sm btn-hapus-undangan" data-id="${escapeHtml(
              inv.id
            )}">
              Hapus
            </button>
          </div>
        </td>
      </tr>
    `
    )
    .join('');

  const sectionAkunAktif =
    daftarAkun.length > 0
      ? `
      <div class="panel akun-panel-block">
        <div class="panel-header-row">
          <div>
            <h2 class="section-subtitle">Akun Aktif &amp; Terdaftar (${daftarAkun.length})</h2>
            <p class="section-hint">Akun guru dan wali kelas yang sudah pernah masuk ke aplikasi.</p>
          </div>
        </div>
        <div class="card-list">${cardsHtml}</div>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th class="td-center">No</th>
                <th>Nama &amp; Email</th>
                <th>Peran</th>
                <th>Penugasan Kelas &amp; Mapel</th>
                <th>Status</th>
                <th class="td-num">Tindakan</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `
      : '';

  const sectionUndangan =
    undanganMenunggu.length > 0
      ? `
      <div class="panel akun-panel-block">
        <div class="panel-header-row">
          <div>
            <h2 class="section-subtitle">Undangan Guru (${undanganMenunggu.length})</h2>
            <p class="section-hint">Guru di bawah ini cukup menekan "Masuk dengan Akun Google" memakai email terdaftar pada login pertama.</p>
          </div>
        </div>
        <div class="card-list">${inviteCardsHtml}</div>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th class="td-center">No</th>
                <th>Nama &amp; Email</th>
                <th>Peran</th>
                <th>Penugasan Kelas &amp; Mapel</th>
                <th>Status</th>
                <th class="td-num">Tindakan</th>
              </tr>
            </thead>
            <tbody>${inviteRowsHtml}</tbody>
          </table>
        </div>
      </div>
    `
      : '';

  container.innerHTML = `${sectionUndangan}${sectionAkunAktif}`;

  container.querySelectorAll('.btn-edit-akun').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = daftarAkun.find((item) => item.id === btn.dataset.id);
      if (target) bukaFormAkun(target);
    });
  });

  container.querySelectorAll('.btn-reset-sandi-akun').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const email = btn.dataset.email;
      if (!email) return;
      try {
        const { auth } = getFirebaseServices();
        await sendPasswordResetEmail(auth, email);
        tampilkanSukses(`Link atur ulang kata sandi sudah dikirim ke ${email}.`);
      } catch (error) {
        tampilkanError(pesanRamahError(error));
      }
    });
  });

  container.querySelectorAll('.btn-edit-undangan').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = undanganMenunggu.find((item) => item.id === btn.dataset.id);
      if (target) bukaFormEditUndangan(target);
    });
  });

  container.querySelectorAll('.btn-hapus-undangan').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = undanganMenunggu.find((item) => item.id === btn.dataset.id);
      if (target) hapusUndanganGuru(target);
    });
  });
}

let sedangBackupExcel = false;

function renderProgresBackup(langkahList, selesaiCount, teksStatus, hasilAkhir = null) {
  const box = document.getElementById('backup-progress-box');
  if (!box) return;

  box.hidden = false;
  const total = langkahList.length;
  const persen = total > 0 ? Math.round((selesaiCount / total) * 100) : 0;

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

  const resultHtml = hasilAkhir
    ? `<p class="backup-progress-result ${
        hasilAkhir.warning ? 'backup-progress-result--warn' : 'backup-progress-result--ok'
      }">${escapeHtml(hasilAkhir.message)}</p>`
    : '';

  box.innerHTML = `
    <p class="backup-progress-warning">
      Proses ini bisa memakan waktu beberapa menit, jangan tutup halaman.
    </p>
    <div class="backup-progress-head">
      <span>${escapeHtml(teksStatus)}</span>
      <span class="num">${selesaiCount}/${total} (${persen}%)</span>
    </div>
    <div class="backup-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${persen}">
      <div class="backup-progress-fill" style="width:${persen}%"></div>
    </div>
    <ul class="backup-progress-list">${itemsHtml}</ul>
    ${resultHtml}
  `;
}

export async function perkiraanPembacaanSemuaKoleksi(aksi = 'cadangan') {
  const { db } = getFirebaseServices();
  const counts = await Promise.all(
    KOLEKSI_BACKUP_LISTABLE.map((item) =>
      hitungDokumen(collection(db, item.key), { aksi, koleksi: item.key }).catch(() => 0)
    )
  );
  const totalListable = counts.reduce((acc, n) => acc + (Number(n) || 0), 0);
  // 3 dokumen pengaturan dibaca via getDoc (bobotNilai, kkm, periodeAktif)
  return totalListable + 3;
}

export async function cadangkanSemuaDataExcel() {
  if (!isAdmin()) {
    tampilkanError('Hanya Admin sekolah yang dapat mencadangkan semua data.');
    return false;
  }
  if (sedangBackupExcel) return false;
  sedangBackupExcel = true;

  const btn = document.getElementById('btn-cadangkan-excel');
  const labelAwal = btn ? btn.textContent : 'Cadangkan Semua Data ke Excel';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Menghitung data...';
  }

  const { db } = getFirebaseServices();

  try {
    return await jalankanDenganAksi('cadangan', async () => {
      try {
        const estimasiTotal = await perkiraanPembacaanSemuaKoleksi('cadangan');
    let lastBackupTs = 0;
    try {
      lastBackupTs = Number(window.localStorage?.getItem(LAST_BACKUP_TS_KEY) || 0);
    } catch {
      lastBackupTs = 0;
    }
    const baruSajaBackup =
      lastBackupTs > 0 && Date.now() - lastBackupTs < 24 * 60 * 60 * 1000;
    const catatan24Jam = baruSajaBackup
      ? ' Catatan: Cadangan baru saja dijalankan dalam 24 jam terakhir.'
      : '';

    const yakin = await konfirmasiAksi({
      title: 'Cadangkan Semua Data ke Excel?',
      message: `Perkiraan pembacaan: ${estimasiTotal} dokumen. Jalankan hanya bila perlu.${catatan24Jam}`,
      confirmLabel: 'Ya, Cadangkan Data'
    });
    if (!yakin) {
      return false;
    }
  } catch {
    // Jika hitung gagal, lanjutkan dengan konfirmasi sederhana
    const yakin = await konfirmasiAksi({
      title: 'Cadangkan Semua Data ke Excel?',
      message:
        'Cadangan akan membaca seluruh koleksi sekolah di database. Jalankan hanya bila perlu.',
      confirmLabel: 'Ya, Cadangkan Data'
    });
    if (!yakin) {
      return false;
    }
  } finally {
    if (!btn) {
      // no-op
    }
  }

  if (btn) {
    btn.textContent = 'Sedang Mencadangkan...';
  }

  const langkahList = [
    { key: 'siswa', label: 'Data Siswa', state: 'wait', statusText: 'Menunggu' },
    { key: 'kelas', label: 'Daftar Kelas', state: 'wait', statusText: 'Menunggu' },
    { key: 'mapel', label: 'Mata Pelajaran', state: 'wait', statusText: 'Menunggu' },
    { key: 'absensi', label: 'Absensi Harian', state: 'wait', statusText: 'Menunggu' },
    { key: 'rekapAbsen', label: 'Rekap Absen Bulanan', state: 'wait', statusText: 'Menunggu' },
    { key: 'nilai', label: 'Nilai Siswa', state: 'wait', statusText: 'Menunggu' },
    { key: 'users', label: 'Akun Pengguna', state: 'wait', statusText: 'Menunggu' },
    { key: 'undanganGuru', label: 'Undangan Guru', state: 'wait', statusText: 'Menunggu' },
    { key: 'arsipKelas', label: 'Arsip Kelas', state: 'wait', statusText: 'Menunggu' },
    { key: 'riwayatPeriode', label: 'Riwayat Periode', state: 'wait', statusText: 'Menunggu' },
    { key: 'pengaturan', label: 'Pengaturan Sekolah', state: 'wait', statusText: 'Menunggu' }
  ];

  const koleksiGagal = [];
  let selesaiCount = 0;

  let siswaList = [];
  let kelasList = [];
  let mapelList = [];
  let absensiList = [];
  let rekapAbsenList = [];
  let nilaiList = [];
  let usersList = [];
  let undanganGuruList = [];
  let arsipKelasList = [];
  let riwayatPeriodeList = [];
  let bobot = { tugas: 60, asas: 40 };
  let kkm = 75;
  let infoPeriode = { ...getPeriodeAktif() };

  tampilkanInfo('Proses ini bisa memakan waktu beberapa menit, jangan tutup halaman.');
  renderProgresBackup(langkahList, selesaiCount, 'Memulai cadangan semua data...');

  async function bacaKoleksi(idx, readerFn) {
    const item = langkahList[idx];
    item.state = 'loading';
    item.statusText = 'Sedang dibaca...';
    renderProgresBackup(langkahList, selesaiCount, `Membaca ${item.label}...`);
    try {
      const jumlahText = await readerFn();
      item.state = 'ok';
      item.statusText = jumlahText;
    } catch {
      item.state = 'err';
      item.statusText = 'Gagal dibaca';
      koleksiGagal.push(item.label);
    } finally {
      selesaiCount += 1;
      renderProgresBackup(
        langkahList,
        selesaiCount,
        selesaiCount === langkahList.length
          ? 'Selesai membaca semua koleksi.'
          : `Selesai ${selesaiCount} dari ${langkahList.length} koleksi...`
      );
    }
  }

  try {
    await bacaKoleksi(0, async () => {
      const snap = await bacaDocs(collection(db, 'siswa'), {
        aksi: 'cadangan',
        koleksi: 'siswa'
      });
      snap.forEach((d) => {
        const data = d.data();
        siswaList.push({
          id: d.id,
          nis: d.id,
          nama: data.nama || '',
          kelas: data.kelas || '',
          jk: data.jk || data.jenisKelamin || 'L',
          status: data.status === 'lulus' ? 'lulus' : 'aktif',
          lulusTahun: typeof data.lulusTahun === 'string' ? data.lulusTahun : '',
          createdAt: data.createdAt || null
        });
      });
      siswaList.sort((a, b) => String(a.kelas).localeCompare(String(b.kelas), 'id'));
      return `${siswaList.length} data`;
    });

    await bacaKoleksi(1, async () => {
      const snap = await bacaDocs(collection(db, 'kelas'), {
        aksi: 'cadangan',
        koleksi: 'kelas'
      });
      snap.forEach((d) => kelasList.push({ id: d.id, ...d.data() }));
      kelasList.sort((a, b) => String(a.nama || a.id).localeCompare(String(b.nama || b.id), 'id'));
      return `${kelasList.length} data`;
    });

    await bacaKoleksi(2, async () => {
      const snap = await bacaDocs(collection(db, 'mapel'), {
        aksi: 'cadangan',
        koleksi: 'mapel'
      });
      snap.forEach((d) => mapelList.push({ id: d.id, ...d.data() }));
      mapelList.sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
      return `${mapelList.length} data`;
    });

    await bacaKoleksi(3, async () => {
      const snap = await bacaDocs(collection(db, 'absensi'), {
        aksi: 'cadangan',
        koleksi: 'absensi'
      });
      snap.forEach((d) => absensiList.push({ id: d.id, ...d.data() }));
      return `${absensiList.length} data`;
    });

    await bacaKoleksi(4, async () => {
      const snap = await bacaDocs(collection(db, 'rekapAbsen'), {
        aksi: 'cadangan',
        koleksi: 'rekapAbsen'
      });
      snap.forEach((d) => rekapAbsenList.push({ id: d.id, ...d.data() }));
      return `${rekapAbsenList.length} data`;
    });

    await bacaKoleksi(5, async () => {
      const snap = await bacaDocs(collection(db, 'nilai'), {
        aksi: 'cadangan',
        koleksi: 'nilai'
      });
      snap.forEach((d) => nilaiList.push({ id: d.id, ...d.data() }));
      return `${nilaiList.length} data`;
    });

    await bacaKoleksi(6, async () => {
      const snap = await bacaDocs(collection(db, 'users'), {
        aksi: 'cadangan',
        koleksi: 'users'
      });
      snap.forEach((d) => usersList.push({ id: d.id, ...d.data() }));
      usersList.sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
      daftarAkun = usersList;
      akunSudahDimuat = true;
      return `${usersList.length} data`;
    });

    await bacaKoleksi(7, async () => {
      const snap = await bacaDocs(collection(db, 'undanganGuru'), {
        aksi: 'cadangan',
        koleksi: 'undanganGuru'
      });
      snap.forEach((d) => undanganGuruList.push({ id: d.id, ...d.data() }));
      undanganGuruList.sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));
      daftarUndanganGuru = undanganGuruList;
      return `${undanganGuruList.length} data`;
    });

    await bacaKoleksi(8, async () => {
      const snap = await bacaDocs(collection(db, 'arsipKelas'), {
        aksi: 'cadangan',
        koleksi: 'arsipKelas'
      });
      snap.forEach((d) => arsipKelasList.push({ id: d.id, ...d.data() }));
      return `${arsipKelasList.length} data`;
    });

    await bacaKoleksi(9, async () => {
      const snap = await bacaDocs(collection(db, 'riwayatPeriode'), {
        aksi: 'cadangan',
        koleksi: 'riwayatPeriode'
      });
      snap.forEach((d) => riwayatPeriodeList.push({ id: d.id, ...d.data() }));
      return `${riwayatPeriodeList.length} data`;
    });

    await bacaKoleksi(10, async () => {
      const [bobotSnap, kkmSnap, periodeSnap] = await Promise.all([
        bacaDoc(doc(db, 'pengaturan', 'bobotNilai'), {
          aksi: 'cadangan',
          koleksi: 'pengaturan'
        }),
        bacaDoc(doc(db, 'pengaturan', 'kkm'), {
          aksi: 'cadangan',
          koleksi: 'pengaturan'
        }),
        bacaDoc(doc(db, 'pengaturan', 'periodeAktif'), {
          aksi: 'cadangan',
          koleksi: 'pengaturan'
        })
      ]);
      if (bobotSnap.exists()) {
        const d = bobotSnap.data() || {};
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
          bobot = { tugas: d.tugas, asas: d.asas };
        }
      }
      if (kkmSnap.exists()) kkm = kkmSnap.data().kkm ?? 75;
      if (periodeSnap.exists()) {
        const p = periodeSnap.data() || {};
        infoPeriode = {
          tahunAjaran: p.tahunAjaran || infoPeriode.tahunAjaran,
          semester: p.semester || infoPeriode.semester,
          tahunAwal: p.tahunAwal || infoPeriode.tahunAwal,
          sudahDiatur: true
        };
      } else {
        infoPeriode = {
          ...infoPeriode,
          sudahDiatur: false
        };
      }
      return 'Berhasil';
    });

    if (koleksiGagal.length === langkahList.length) {
      const pesanGagalSemua = `Semua data gagal dibaca (${koleksiGagal.join(
        ', '
      )}). Periksa koneksi internet Anda lalu coba lagi.`;
      renderProgresBackup(langkahList, selesaiCount, 'Cadangan tidak dapat dibuat.', {
        warning: true,
        message: pesanGagalSemua
      });
      tampilkanError(pesanGagalSemua);
      return false;
    }

    try {
      window.localStorage?.setItem(LAST_BACKUP_TS_KEY, String(Date.now()));
    } catch {
      // Abaikan
    }

    const fileName = exportBackupSemuaDataExcel({
      siswaList,
      kelasList,
      mapelList,
      absensiList,
      rekapAbsenList,
      nilaiList,
      usersList,
      undanganGuruList,
      arsipKelasList,
      riwayatPeriodeList,
      bobot,
      kkm,
      periodeAktif: infoPeriode,
      tanggalHariIniStr: tanggalHariIni()
    });

    if (koleksiGagal.length > 0) {
      const pesanParsial = `File cadangan "${fileName}" berhasil diunduh, tetapi ada data yang gagal dibaca dan tidak ikut tersimpan: ${koleksiGagal.join(
        ', '
      )}.`;
      renderProgresBackup(langkahList, selesaiCount, 'Cadangan selesai dengan catatan.', {
        warning: true,
        message: pesanParsial
      });
      tampilkanError(pesanParsial);
      return false;
    } else {
      backupPromosiSudahDiunduh = true;
      const pesanSukses = `Semua data sekolah berhasil dicadangkan ke file "${fileName}".`;
      renderProgresBackup(langkahList, selesaiCount, 'Cadangan selesai.', {
        warning: false,
        message: pesanSukses
      });
      tampilkanSukses(pesanSukses);
      return true;
    }
  } catch (error) {
    const pesan = pesanRamahError(error);
    renderProgresBackup(langkahList, selesaiCount, 'Proses cadangan terhenti.', {
      warning: true,
      message:
        koleksiGagal.length > 0
          ? `${pesan} Data yang gagal dibaca: ${koleksiGagal.join(', ')}.`
          : pesan
    });
    tampilkanError(pesan);
    return false;
  }
    });
  } finally {
    sedangBackupExcel = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = labelAwal;
    }
  }
}

export function initHalamanSiswa() {
  document.getElementById('btn-tambah-siswa')?.addEventListener('click', () => bukaFormSiswa(null));
  document
    .getElementById('btn-tambah-kelas-top')
    ?.addEventListener('click', () => bukaFormKelas(null));
  document
    .getElementById('btn-tambah-mapel-top')
    ?.addEventListener('click', () => bukaFormMapel(null));
  document.getElementById('btn-tambah-akun')?.addEventListener('click', () => bukaFormAkun(null));
  document.getElementById('btn-cadangkan-excel')?.addEventListener('click', cadangkanSemuaDataExcel);
  document.getElementById('siswa-cari')?.addEventListener('input', renderHalamanSiswa);
  document.getElementById('siswa-filter-kelas')?.addEventListener('change', async () => {
    const filterKelas = document.getElementById('siswa-filter-kelas')?.value || '';
    if (!isAdmin()) {
      if (filterKelas) {
        await pastikanSiswaKelas(filterKelas);
      } else {
        await muatDataSiswa({ muatSemuaGuru: true });
        return;
      }
    }
    renderHalamanSiswa();
  });
  document.getElementById('siswa-filter-status')?.addEventListener('change', renderHalamanSiswa);

  document.getElementById('btn-template-excel')?.addEventListener('click', () => {
    try {
      downloadTemplateSiswaExcel(getDaftarKelas());
      tampilkanSukses('Template Excel siswa berhasil diunduh. Silakan buka dan isi di Excel.');
    } catch (err) {
      tampilkanError(pesanRamahError(err));
    }
  });

  const importInput = document.getElementById('input-import-excel');
  importInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isAdmin()) {
      tampilkanError('Hanya Admin sekolah yang dapat mengunggah data siswa.');
      return;
    }

    try {
      tampilkanInfo('Sedang membaca dan memeriksa file Excel siswa...');
      await pastikanSemuaSiswaAdmin();
      const kelasValidList = daftarKelas.map((k) => k.nama || k.id).filter(Boolean);
      const existingNisSet = new Set(daftarSiswa.map((s) => s.id));
      const { allRows, validRows, invalidRows, kelasBaruList } = await parseSiswaExcelFile(file, {
        kelasValidList,
        existingNisSet
      });

      previewImportState = {
        fileName: file.name,
        allRows,
        validRows,
        invalidRows,
        kelasBaruList
      };
      renderPratinjauImport();
    } catch (error) {
      tampilkanError(pesanRamahError(error));
    }
  });

  document.getElementById('btn-template-guru-excel')?.addEventListener('click', () => {
    try {
      downloadTemplateGuruExcel(
        getDaftarKelas(),
        daftarMapel.map((m) => m.nama).filter(Boolean)
      );
      tampilkanSukses('Template Excel guru berhasil diunduh. Silakan buka dan isi di Excel.');
    } catch (err) {
      tampilkanError(pesanRamahError(err));
    }
  });

  const importGuruInput = document.getElementById('input-import-guru-excel');
  importGuruInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isAdmin()) {
      tampilkanError('Hanya Admin sekolah yang dapat mengunggah data guru.');
      return;
    }

    try {
      tampilkanInfo('Sedang membaca dan memeriksa file Excel guru...');
      if (!akunSudahDimuat) {
        await muatDaftarAkun(false);
      }

      const existingEmailsSet = new Set(
        daftarAkun.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean)
      );
      const existingInviteEmailsSet = new Set(
        daftarUndanganGuru
          .map((inv) => String(inv.email || '').trim().toLowerCase())
          .filter((em) => em && !existingEmailsSet.has(em))
      );
      const existingWaliMap = buatMapWaliKelasExisting();
      const kelasValidList = daftarKelas.map((k) => k.nama || k.id).filter(Boolean);
      const mapelValidList = daftarMapel.map((m) => m.nama).filter(Boolean);

      const {
        allRows,
        validRows,
        invalidRows,
        kelasBaruList,
        mapelBaruList,
        peringatanWaliList
      } = await parseGuruExcelFile(file, {
        existingEmailsSet,
        existingInviteEmailsSet,
        existingWaliMap,
        kelasValidList,
        mapelValidList
      });

      previewImportGuruState = {
        fileName: file.name,
        allRows,
        validRows,
        invalidRows,
        kelasBaruList,
        mapelBaruList,
        peringatanWaliList
      };
      renderPratinjauImportGuru();
    } catch (error) {
      tampilkanError(pesanRamahError(error));
    }
  });
}

export function resetStateAplikasi() {
  daftarSiswa = [];
  loadedSiswaKelasSet.clear();
  semuaSiswaAdminDimuat = false;
  daftarKelas = [];
  daftarMapel = [];
  daftarAkun = [];
  daftarUndanganGuru = [];
  akunSudahDimuat = false;
  profilPengguna = null;
  menuAktif = 'absen';
  previewImportState = null;
  previewImportGuruState = null;
  sedangBackupExcel = false;
  backupPromosiSudahDiunduh = false;
  rekapPerluRefresh.absen = true;
  rekapPerluRefresh.nilai = true;

  const taDefault = getDefaultTahunAjaran();
  periodeAktif = {
    tahunAjaran: taDefault,
    semester: getDefaultSemester(),
    tahunAwal: taDefault,
    sudahDiatur: false
  };
  periodeSudahDimuat = false;

  tutupModal();

  const importPreview = document.getElementById('import-preview-panel');
  if (importPreview) {
    importPreview.hidden = true;
    importPreview.innerHTML = '';
  }
  const guruPreview = document.getElementById('guru-import-preview-panel');
  if (guruPreview) {
    guruPreview.hidden = true;
    guruPreview.innerHTML = '';
  }
  const backupBox = document.getElementById('backup-progress-box');
  if (backupBox) {
    backupBox.hidden = true;
    backupBox.innerHTML = '';
  }
  const siswaCari = document.getElementById('siswa-cari');
  if (siswaCari) siswaCari.value = '';
  const siswaFilter = document.getElementById('siswa-filter-kelas');
  if (siswaFilter) siswaFilter.value = '';
  const siswaStatusFilter = document.getElementById('siswa-filter-status');
  if (siswaStatusFilter) siswaStatusFilter.value = 'aktif';
  const wrapStatusFilter = document.getElementById('wrap-siswa-filter-status');
  if (wrapStatusFilter) wrapStatusFilter.hidden = true;
  const btnHeaderPeriode = document.getElementById('btn-header-periode');
  if (btnHeaderPeriode) btnHeaderPeriode.hidden = true;
  const btnExportSemuaKelas = document.getElementById('btn-export-rekap-semua-kelas');
  if (btnExportSemuaKelas) btnExportSemuaKelas.hidden = true;

  ['siswa-container', 'akademik-container', 'akun-container', 'periode-container'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });

  const dataErrBanner = document.getElementById('data-load-error-banner');
  if (dataErrBanner) dataErrBanner.hidden = true;
  const dataErrText = document.getElementById('data-load-error-text');
  if (dataErrText) dataErrText.textContent = '';

  perbaruiTampilanPeriodeHeader();
  sinkronkanDropdownKelas();
}
