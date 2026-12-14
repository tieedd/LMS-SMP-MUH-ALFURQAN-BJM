import {
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  doc,
  setDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { initFirebase, getFirebaseServices, pesanRamahError, buatIdAman } from './firebase.js';
import { APP_NAME, APP_SHORT_NAME, SEKOLAH } from './config.js';
import {
  bacaDoc,
  jalankanDenganAksi,
  resetStatistikBaca,
  setKonteksUkurBaca
} from './ukurBaca.js';
import { setKonteksCache, hapusSemuaCacheSesi } from './cacheData.js';
import {
  initNavigasi,
  aturMenuAktif,
  getMenuAktif,
  terapkanTampilanPeran,
  setProfilPengguna,
  getPeranLabel,
  adalahWaliSaja,
  onMenuChange,
  initHalamanSiswa,
  apakahDataAwalTercache,
  muatDataSiswa,
  tampilkanSukses,
  tampilkanError,
  konfirmasiAksi,
  bukaModal,
  tutupModal,
  escapeHtml,
  tandaiRekapPerluRefresh,
  resetStateAplikasi as resetUiState
} from './ui.js';
import {
  initHalamanAbsen,
  muatHalamanAbsen,
  resetStateAplikasi as resetAbsenState
} from './absen.js';
import {
  initHalamanNilai,
  muatHalamanNilai,
  resetCacheNilaiUntukPeriodeBaru,
  resetStateAplikasi as resetNilaiState
} from './nilai.js';
import {
  initHalamanRekap,
  muatHalamanRekap,
  resetStateAplikasi as resetRekapState
} from './rekap.js';
import { resetStateAplikasi as resetExcelState } from './excel.js';
import {
  initHalamanPeriode,
  muatHalamanPeriode,
  resetStateAplikasi as resetPeriodeState
} from './periode.js';
import {
  initHalamanRestore,
  resetStateAplikasi as resetRestoreState
} from './restore.js';

let halamanSudahDiinit = false;
let authSequenceCounter = 0;
let lastActiveUid = null;
let verifyIntervalId = null;
let verifyListenersAttached = false;
let promiseCekVerifikasi = null;

function isPermissionDeniedError(error) {
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

function resetSemuaStateAplikasi() {
  hapusSemuaCacheSesi();
  setKonteksCache({ uid: '', role: '' });
  resetStatistikBaca();
  setKonteksUkurBaca({ uid: '', peran: '' });
  resetUiState();
  resetAbsenState();
  resetNilaiState();
  resetRekapState();
  resetExcelState();
  resetPeriodeState();
  resetRestoreState();
  tutupModal();

  const nameEl = document.getElementById('sidebar-teacher-name');
  const roleEl = document.getElementById('sidebar-teacher-role');
  const emailEl = document.getElementById('sidebar-teacher-email');
  const mobileRoleEl = document.getElementById('mobile-role-label');
  if (nameEl) nameEl.textContent = 'Guru';
  if (roleEl) roleEl.textContent = 'Peran';
  if (emailEl) emailEl.textContent = '-';
  if (mobileRoleEl) mobileRoleEl.textContent = APP_NAME;
}

function tampilkanLayar(idLayar) {
  const daftarLayar = ['loading-screen', 'config-warning-screen', 'login-screen', 'app-shell'];
  daftarLayar.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.hidden = id !== idLayar;
  });
}

function tampilkanLayarLoading(pesan = 'Sedang menyiapkan aplikasi...') {
  const elText = document.querySelector('#loading-screen .loading-text');
  if (elText) elText.textContent = pesan;
  tampilkanLayar('loading-screen');
}

function tampilkanLoadingJikaBelumSelesai() {
  const appShell = document.getElementById('app-shell');
  const verifyBox = document.getElementById('verify-email-box');
  const noProfileBox = document.getElementById('no-profile-box');
  const sudahDiApp = appShell && !appShell.hidden;
  const kotakLoginKhusus =
    (verifyBox && !verifyBox.hidden) || (noProfileBox && !noProfileBox.hidden);
  if (!sudahDiApp && !kotakLoginKhusus) {
    tampilkanLayarLoading('Sedang masuk...');
  }
}

function tampilkanErrorLogin(pesan) {
  const box = document.getElementById('login-error-box');
  if (!box) return;
  if (!pesan) {
    box.hidden = true;
    box.textContent = '';
    return;
  }
  box.textContent = pesan;
  box.hidden = false;
}

function tampilkanBannerGagalMuatData(pesan) {
  const banner = document.getElementById('data-load-error-banner');
  const textEl = document.getElementById('data-load-error-text');
  if (!banner) return;
  if (textEl) {
    textEl.textContent = `Sebagian data sekolah belum berhasil dimuat: ${pesan}`;
  }
  banner.hidden = false;
}

function sembunyikanBannerGagalMuatData() {
  const banner = document.getElementById('data-load-error-banner');
  const textEl = document.getElementById('data-load-error-text');
  if (banner) banner.hidden = true;
  if (textEl) textEl.textContent = '';
}

function onVerifyFocusOrVisible() {
  if (document.visibilityState === 'hidden') return;
  periksaVerifikasiEmail({ tampilkanPesanBelum: false });
}

function mulaiPemantauVerifikasi() {
  if (verifyIntervalId === null) {
    verifyIntervalId = window.setInterval(() => {
      periksaVerifikasiEmail({ tampilkanPesanBelum: false });
    }, 4000);
  }
  if (!verifyListenersAttached) {
    window.addEventListener('focus', onVerifyFocusOrVisible);
    document.addEventListener('visibilitychange', onVerifyFocusOrVisible);
    verifyListenersAttached = true;
  }
}

function hentikanPemantauVerifikasi() {
  if (verifyIntervalId !== null) {
    window.clearInterval(verifyIntervalId);
    verifyIntervalId = null;
  }
  if (verifyListenersAttached) {
    window.removeEventListener('focus', onVerifyFocusOrVisible);
    document.removeEventListener('visibilitychange', onVerifyFocusOrVisible);
    verifyListenersAttached = false;
  }
}

async function periksaVerifikasiEmail({ tampilkanPesanBelum = false } = {}) {
  const verifyBox = document.getElementById('verify-email-box');
  if (!verifyBox || verifyBox.hidden) {
    hentikanPemantauVerifikasi();
    return false;
  }

  if (promiseCekVerifikasi) {
    const sudahTerverifikasi = await promiseCekVerifikasi;
    if (!sudahTerverifikasi && tampilkanPesanBelum) {
      tampilkanError(
        'Email Anda belum diverifikasi. Buka email Anda lalu klik tautan verifikasi.'
      );
    }
    return sudahTerverifikasi;
  }

  let auth;
  try {
    ({ auth } = getFirebaseServices());
  } catch {
    return false;
  }

  const user = auth.currentUser;
  if (!user) {
    hentikanPemantauVerifikasi();
    return false;
  }

  promiseCekVerifikasi = (async () => {
    try {
      await user.reload();
      await user.getIdToken(true);
      const currentUser = auth.currentUser;
      if (currentUser?.emailVerified) {
        console.info('[login] tahap: email terverifikasi');
        hentikanPemantauVerifikasi();
        verifyBox.hidden = true;
        tampilkanLayarLoading('Sedang masuk...');
        await masukKeAplikasi(currentUser, { paksaRefreshToken: true });
        return true;
      }
      return false;
    } catch (error) {
      console.error('[login] gagal memeriksa status verifikasi:', error?.code || 'unknown', error);
      if (tampilkanPesanBelum) {
        tampilkanError(pesanRamahError(error));
      }
      return false;
    } finally {
      promiseCekVerifikasi = null;
    }
  })();

  const terverifikasi = await promiseCekVerifikasi;
  if (!terverifikasi && tampilkanPesanBelum) {
    tampilkanError(
      'Email Anda belum diverifikasi. Buka email Anda lalu klik tautan verifikasi.'
    );
  }
  return terverifikasi;
}

function bukaModalLupaSandi() {
  const emailAwal = document.getElementById('input-login-email')?.value.trim() || '';

  const form = document.createElement('form');
  form.className = 'email-form';
  form.style.marginTop = '0';

  form.innerHTML = `
    <p style="margin:0; color:var(--text-secondary);">
      Masukkan alamat email akun Anda. Kami akan mengirimkan tautan untuk membuat kata sandi baru.
    </p>
    <div class="form-group">
      <label for="modal-reset-email" class="form-label">Alamat Email</label>
      <input
        type="email"
        id="modal-reset-email"
        class="form-input"
        placeholder="contoh: ibu.siti@gmail.com"
        required
        value="${escapeHtml(emailAwal)}"
      />
    </div>
    <div class="modal-footer">
      <button type="button" id="btn-batal-reset" class="btn btn-secondary">Batal</button>
      <button type="submit" id="btn-kirim-reset" class="btn btn-primary">
        Kirim Link Reset Sandi
      </button>
    </div>
  `;

  form.querySelector('#btn-batal-reset').addEventListener('click', tutupModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = form.querySelector('#modal-reset-email').value.trim();
    if (!email) {
      tampilkanError('Silakan masukkan alamat email Anda terlebih dahulu.');
      return;
    }

    const submitBtn = form.querySelector('#btn-kirim-reset');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Mengirim...';

    try {
      const { auth } = getFirebaseServices();
      await sendPasswordResetEmail(auth, email);
      tutupModal();
      tampilkanSukses(
        `Link untuk mengatur ulang kata sandi sudah dikirim ke ${email}. Periksa kotak masuk atau folder spam Anda.`
      );
    } catch (error) {
      console.error('[login] gagal kirim reset sandi:', error?.code || 'unknown', error);
      submitBtn.disabled = false;
      submitBtn.textContent = 'Kirim Link Reset Sandi';
      tampilkanError(pesanRamahError(error));
    }
  });

  bukaModal({
    title: 'Lupa Kata Sandi?',
    bodyElement: form
  });
}

async function muatAtauSiapkanProfil(user) {
  const { db } = getFirebaseServices();
  const userRef = doc(db, 'users', user.uid);
  const snap = await bacaDoc(userRef, { aksi: 'login', koleksi: 'users' });

  if (snap.exists()) {
    const data = snap.data();
    const profilLengkap =
      Array.isArray(data.kelasDiampu) &&
      Array.isArray(data.mapelDiampu) &&
      typeof data.aktif === 'boolean';

    if (profilLengkap) {
      return { id: snap.id, ...data };
    }

    // Lengkapi field bila dokumen admin lama belum memakai format baru
    const adminSnap = await bacaDoc(doc(db, 'admins', user.uid), {
      aksi: 'login',
      koleksi: 'admins'
    });
    if (adminSnap.exists()) {
      const upgraded = {
        uid: user.uid,
        nama: (data.nama || user.displayName || `Admin ${SEKOLAH}`).trim().slice(0, 100),
        email: (data.email || user.email || '').trim().slice(0, 150),
        role: 'admin',
        kelasDiampu: Array.isArray(data.kelasDiampu) ? data.kelasDiampu : [],
        mapelDiampu: Array.isArray(data.mapelDiampu) ? data.mapelDiampu : [],
        waliKelas: typeof data.waliKelas === 'string' ? data.waliKelas : '',
        aktif: true,
        createdAt: data.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp()
      };
      await setDoc(userRef, upgraded);
      return upgraded;
    }

    return { id: snap.id, ...data };
  }

  // Admin pertama ditentukan lewat dokumen admins/{uid} di Firestore
  const adminSnap = await bacaDoc(doc(db, 'admins', user.uid), {
    aksi: 'login',
    koleksi: 'admins'
  });
  if (adminSnap.exists()) {
    const adminProfile = {
      uid: user.uid,
      nama: (user.displayName || `Admin ${SEKOLAH}`).trim().slice(0, 100),
      email: (user.email || '').trim().slice(0, 150),
      role: 'admin',
      kelasDiampu: [],
      mapelDiampu: [],
      waliKelas: '',
      aktif: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    await setDoc(userRef, adminProfile);
    return adminProfile;
  }

  // Undangan Guru/Wali Kelas dari impor Excel: otomatis buat users/{uid} saat login pertama
  if (user.emailVerified && user.email) {
    const emailLower = user.email.trim().toLowerCase();
    const idEmail = buatIdAman(emailLower);
    if (idEmail) {
      try {
        const inviteSnap = await bacaDoc(doc(db, 'undanganGuru', idEmail), {
          aksi: 'login',
          koleksi: 'undanganGuru'
        });
        if (inviteSnap.exists()) {
          const inv = inviteSnap.data() || {};
          if (String(inv.email || '').toLowerCase() === emailLower) {
            const invitedProfile = {
              uid: user.uid,
              nama: inv.nama,
              email: inv.email,
              role: inv.role,
              kelasDiampu: Array.isArray(inv.kelasDiampu) ? [...inv.kelasDiampu] : [],
              mapelDiampu: Array.isArray(inv.mapelDiampu) ? [...inv.mapelDiampu] : [],
              waliKelas: typeof inv.waliKelas === 'string' ? inv.waliKelas : '',
              aktif: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            };
            await setDoc(userRef, invitedProfile);
            return invitedProfile;
          }
        }
      } catch (err) {
        if (isPermissionDeniedError(err)) {
          throw err;
        }
        // Jika gagal membaca undangan bukan karena izin, lanjutkan ke pesan akun belum didaftarkan
      }
    }
  }

  return null;
}

async function masukKeAplikasi(user, { paksaRefreshToken = false } = {}) {
  const urutanSaatIni = ++authSequenceCounter;
  const masihAktif = () => urutanSaatIni === authSequenceCounter;

  const verifyBox = document.getElementById('verify-email-box');
  const noProfileBox = document.getElementById('no-profile-box');
  const noProfileText = document.getElementById('no-profile-text');

  console.info('[login] tahap: mulai masukKeAplikasi', {
    hasUser: Boolean(user),
    paksaRefreshToken
  });

  if (!user) {
    hentikanPemantauVerifikasi();
    lastActiveUid = null;
    resetSemuaStateAplikasi();
    if (verifyBox) verifyBox.hidden = true;
    if (noProfileBox) noProfileBox.hidden = true;
    tampilkanLayar('login-screen');
    console.info('[login] tahap: pengguna keluar, state direset');
    return;
  }

  if (lastActiveUid && lastActiveUid !== user.uid) {
    resetSemuaStateAplikasi();
    console.info('[login] tahap: berganti akun, state direset');
  }
  lastActiveUid = user.uid;

  if (!user.emailVerified) {
    setProfilPengguna(null);
    if (noProfileBox) noProfileBox.hidden = true;
    if (verifyBox) verifyBox.hidden = false;
    mulaiPemantauVerifikasi();
    tampilkanLayar('login-screen');
    console.info('[login] tahap: email belum diverifikasi');
    return;
  }

  hentikanPemantauVerifikasi();
  if (verifyBox) verifyBox.hidden = true;
  tampilkanLayarLoading('Sedang masuk...');

  if (paksaRefreshToken) {
    try {
      await user.getIdToken(true);
      if (!masihAktif()) return;
      console.info('[login] tahap: token diperbarui (paksaRefreshToken)');
    } catch (tokenErr) {
      if (!masihAktif()) return;
      console.error('[login] gagal memperbarui token:', tokenErr?.code || 'unknown', tokenErr);
    }
  }

  let profile = null;
  try {
    profile = await muatAtauSiapkanProfil(user);
  } catch (error) {
    if (!masihAktif()) return;
    if (isPermissionDeniedError(error)) {
      console.error(
        '[login] gagal membaca profil (permission-denied), refresh token lalu coba ulang:',
        error?.code || 'permission-denied',
        error
      );
      try {
        await user.getIdToken(true);
        if (!masihAktif()) return;
        console.info('[login] tahap: token diperbarui setelah permission-denied');
        profile = await muatAtauSiapkanProfil(user);
      } catch (retryError) {
        if (!masihAktif()) return;
        console.error(
          '[login] gagal membaca profil setelah refresh token:',
          retryError?.code || 'unknown',
          retryError
        );
        tampilkanLayar('login-screen');
        tampilkanErrorLogin(pesanRamahError(retryError));
        return;
      }
    } else {
      console.error('[login] gagal membaca profil:', error?.code || 'unknown', error);
      tampilkanLayar('login-screen');
      tampilkanErrorLogin(pesanRamahError(error));
      return;
    }
  }

  if (!masihAktif()) return;

  if (!profile) {
    setProfilPengguna(null);
    if (noProfileText) {
      noProfileText.textContent = `Akun ${user.email} belum didaftarkan oleh Admin ${APP_NAME}. Hubungi Admin ${SEKOLAH} untuk mengaktifkan akun Anda (kode akun: ${user.uid}).`;
    }
    if (noProfileBox) noProfileBox.hidden = false;
    tampilkanLayar('login-screen');
    console.info('[login] tahap: profil belum didaftarkan');
    return;
  }

  if (profile.aktif === false) {
    setProfilPengguna(null);
    if (noProfileText) {
      noProfileText.textContent = `Akun ${user.email} sedang dinonaktifkan oleh Admin ${SEKOLAH}. Silakan hubungi Admin ${APP_NAME}.`;
    }
    if (noProfileBox) noProfileBox.hidden = false;
    tampilkanLayar('login-screen');
    console.info('[login] tahap: akun dinonaktifkan');
    return;
  }

  console.info('[login] tahap: profil dimuat', {
    uid: profile.uid || user.uid,
    role: profile.role
  });

  if (noProfileBox) noProfileBox.hidden = true;
  tampilkanErrorLogin('');
  setProfilPengguna(profile);
  setKonteksCache({ uid: profile.uid || user.uid, role: profile.role });
  setKonteksUkurBaca({ uid: profile.uid || user.uid, peran: profile.role });

  const peranLabel = getPeranLabel(profile);
  const nameEl = document.getElementById('sidebar-teacher-name');
  const roleEl = document.getElementById('sidebar-teacher-role');
  const emailEl = document.getElementById('sidebar-teacher-email');
  const mobileRoleEl = document.getElementById('mobile-role-label');

  if (nameEl) nameEl.textContent = profile.nama || user.displayName || 'Guru';
  if (roleEl) roleEl.textContent = peranLabel;
  if (emailEl) emailEl.textContent = profile.email || user.email || '';
  if (mobileRoleEl) mobileRoleEl.textContent = `${peranLabel} · ${APP_SHORT_NAME}`;

  inisialisasiSekali();
  tampilkanLayar('app-shell');

  const menuAwal = adalahWaliSaja(profile) ? 'rekap' : 'absen';
  try {
    terapkanTampilanPeran();
    const subAksiLogin = apakahDataAwalTercache()
      ? 'cache'
      : profile.role === 'admin'
      ? 'admin'
      : 'guru';
    await jalankanDenganAksi('login', () => muatDataSiswa({ throwOnError: true }), {
      subAksi: subAksiLogin
    });
    if (!masihAktif()) return;
    sembunyikanBannerGagalMuatData();
    console.info('[login] tahap: data dimuat');
  } catch (dataError) {
    if (!masihAktif()) return;
    console.error('[login] gagal memuat data awal:', dataError?.code || 'unknown', dataError);
    const pesanData = pesanRamahError(dataError);
    tampilkanError(pesanData);
    tampilkanBannerGagalMuatData(pesanData);
  }

  if (!masihAktif()) return;
  aturMenuAktif(menuAwal);
  console.info('[login] tahap: menu aktif', menuAwal);
}

function pasangEventLogin() {
  const btnGoogle = document.getElementById('btn-login-google');
  const formEmail = document.getElementById('form-login-email');
  const btnLupaSandi = document.getElementById('btn-lupa-sandi');
  const btnKirimVerifikasi = document.getElementById('btn-kirim-verifikasi');
  const btnCekVerifikasi = document.getElementById('btn-cek-verifikasi');
  const btnKeluarVerifikasi = document.getElementById('btn-keluar-verifikasi');
  const btnKeluarNoProfile = document.getElementById('btn-keluar-noprofile');

  btnGoogle?.addEventListener('click', async () => {
    tampilkanErrorLogin('');
    btnGoogle.disabled = true;
    const labelSpan = btnGoogle.querySelector('span');
    if (labelSpan) labelSpan.textContent = 'Membuka Login Google...';

    try {
      const { auth } = getFirebaseServices();
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
      console.info('[login] tahap: login Google berhasil');
      tampilkanLoadingJikaBelumSelesai();
    } catch (error) {
      console.error('[login] gagal login Google:', error?.code || 'unknown', error);
      tampilkanLayar('login-screen');
      tampilkanErrorLogin(pesanRamahError(error));
    } finally {
      btnGoogle.disabled = false;
      if (labelSpan) labelSpan.textContent = 'Masuk dengan Akun Google';
    }
  });

  formEmail?.addEventListener('submit', async (e) => {
    e.preventDefault();
    tampilkanErrorLogin('');
    const email = document.getElementById('input-login-email')?.value.trim() || '';
    const password = document.getElementById('input-login-password')?.value || '';
    const submitBtn = document.getElementById('btn-submit-email-login');

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Sedang Masuk...';
    }

    try {
      const { auth } = getFirebaseServices();
      await signInWithEmailAndPassword(auth, email, password);
      console.info('[login] tahap: login email berhasil');
      tampilkanLoadingJikaBelumSelesai();
    } catch (error) {
      console.error('[login] gagal login email:', error?.code || 'unknown', error);
      tampilkanLayar('login-screen');
      tampilkanErrorLogin(pesanRamahError(error));
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Masuk';
      }
    }
  });

  btnLupaSandi?.addEventListener('click', bukaModalLupaSandi);

  btnKirimVerifikasi?.addEventListener('click', async () => {
    const { auth } = getFirebaseServices();
    if (!auth.currentUser) return;
    try {
      await sendEmailVerification(auth.currentUser);
      tampilkanSukses(
        'Email verifikasi sudah dikirim ulang. Silakan cek kotak masuk atau folder spam.'
      );
    } catch (error) {
      console.error('[login] gagal kirim email verifikasi:', error?.code || 'unknown', error);
      tampilkanError(pesanRamahError(error));
    }
  });

  btnCekVerifikasi?.addEventListener('click', async () => {
    const labelAwal = btnCekVerifikasi.textContent || 'Saya Sudah Verifikasi';
    btnCekVerifikasi.disabled = true;
    btnCekVerifikasi.textContent = 'Memeriksa...';
    try {
      await periksaVerifikasiEmail({ tampilkanPesanBelum: true });
    } finally {
      btnCekVerifikasi.disabled = false;
      btnCekVerifikasi.textContent = labelAwal;
    }
  });

  async function keluarLangsung() {
    hentikanPemantauVerifikasi();
    try {
      const { auth } = getFirebaseServices();
      await signOut(auth);
      tampilkanErrorLogin('');
    } catch (error) {
      console.error('[login] gagal keluar:', error?.code || 'unknown', error);
      tampilkanError(pesanRamahError(error));
    }
  }

  btnKeluarVerifikasi?.addEventListener('click', keluarLangsung);
  btnKeluarNoProfile?.addEventListener('click', keluarLangsung);

  async function prosesKeluarDenganKonfirmasi() {
    const yakin = await konfirmasiAksi({
      title: 'Keluar dari Aplikasi?',
      message: 'Apakah Anda ingin keluar dari akun sekarang?',
      confirmLabel: 'Ya, Keluar',
      danger: false
    });
    if (!yakin) return;

    hentikanPemantauVerifikasi();
    try {
      const { auth } = getFirebaseServices();
      await signOut(auth);
      tampilkanSukses('Anda sudah keluar dari aplikasi.');
    } catch (error) {
      console.error('[login] gagal keluar:', error?.code || 'unknown', error);
      tampilkanError(pesanRamahError(error));
    }
  }

  document
    .getElementById('btn-logout-desktop')
    ?.addEventListener('click', prosesKeluarDenganKonfirmasi);
  document
    .getElementById('btn-logout-mobile')
    ?.addEventListener('click', prosesKeluarDenganKonfirmasi);
}

function inisialisasiSekali() {
  if (halamanSudahDiinit) return;
  halamanSudahDiinit = true;

  initNavigasi();
  initHalamanSiswa();
  initHalamanAbsen();
  initHalamanNilai();
  initHalamanRekap();
  initHalamanPeriode();
  initHalamanRestore();

  onMenuChange((menu) => {
    if (menu === 'absen') muatHalamanAbsen();
    else if (menu === 'nilai') muatHalamanNilai();
    else if (menu === 'rekap') muatHalamanRekap();
    else if (menu === 'data-periode') muatHalamanPeriode();
  });

  async function prosesMuatUlangSegar(btnTarget, labelDefault) {
    if (btnTarget) {
      btnTarget.disabled = true;
      btnTarget.textContent = 'Memuat ulang...';
    }
    try {
      hapusSemuaCacheSesi();
      resetCacheNilaiUntukPeriodeBaru();
      tandaiRekapPerluRefresh('semua');
      terapkanTampilanPeran();
      const menuSaatIni = getMenuAktif();
      await muatDataSiswa({
        paksa: true,
        throwOnError: true,
        muatSemuaAdmin: menuSaatIni === 'data-siswa' || menuSaatIni === 'data-periode',
        muatSemuaGuru: menuSaatIni === 'data-siswa'
      });
      sembunyikanBannerGagalMuatData();
      console.info('[login] tahap: data berhasil dimuat ulang');
      aturMenuAktif(menuSaatIni);
      tampilkanSukses('Data terbaru berhasil dimuat ulang.');
    } catch (error) {
      console.error('[login] gagal memuat ulang data:', error?.code || 'unknown', error);
      const pesan = pesanRamahError(error);
      tampilkanError(pesan);
      tampilkanBannerGagalMuatData(pesan);
    } finally {
      if (btnTarget) {
        btnTarget.disabled = false;
        btnTarget.textContent = labelDefault;
      }
    }
  }

  document.getElementById('btn-muat-ulang-data')?.addEventListener('click', () => {
    prosesMuatUlangSegar(document.getElementById('btn-muat-ulang-data'), 'Muat Ulang Data');
  });

  document.getElementById('btn-refresh-cache-data')?.addEventListener('click', () => {
    prosesMuatUlangSegar(document.getElementById('btn-refresh-cache-data'), 'Muat ulang data');
  });
}

async function mulaiAplikasi() {
  document.title = APP_NAME;
  document.querySelectorAll('.brand-title').forEach((el) => {
    el.textContent = APP_NAME;
  });
  const sidebarSchoolEl = document.querySelector('.sidebar-school');
  if (sidebarSchoolEl) sidebarSchoolEl.textContent = APP_NAME;
  const sidebarSubEl = document.querySelector('.sidebar-sub');
  if (sidebarSubEl) sidebarSubEl.textContent = APP_SHORT_NAME;

  document.getElementById('btn-coba-ulang-config')?.addEventListener('click', () => {
    window.location.reload();
  });

  const services = await initFirebase();
  if (!services) {
    tampilkanLayar('config-warning-screen');
    return;
  }

  pasangEventLogin();

  onAuthStateChanged(services.auth, (user) => {
    masukKeAplikasi(user);
  });
}

mulaiAplikasi();
