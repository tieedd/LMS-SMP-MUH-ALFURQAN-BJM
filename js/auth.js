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
  getDoc,
  setDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { initFirebase, getFirebaseServices, pesanRamahError, buatIdAman } from './firebase.js';
import { APP_NAME, APP_SHORT_NAME, SEKOLAH } from './config.js';
import {
  initNavigasi,
  aturMenuAktif,
  terapkanTampilanPeran,
  setProfilPengguna,
  getPeranLabel,
  adalahWaliSaja,
  onMenuChange,
  initHalamanSiswa,
  muatDataSiswa,
  tampilkanSukses,
  tampilkanError,
  konfirmasiAksi,
  bukaModal,
  tutupModal,
  escapeHtml
} from './ui.js';
import { initHalamanAbsen, muatHalamanAbsen } from './absen.js';
import { initHalamanNilai, muatHalamanNilai } from './nilai.js';
import { initHalamanRekap, muatHalamanRekap } from './rekap.js';

let halamanSudahDiinit = false;

function tampilkanLayar(idLayar) {
  const daftarLayar = ['loading-screen', 'config-warning-screen', 'login-screen', 'app-shell'];
  daftarLayar.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.hidden = id !== idLayar;
  });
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
  const snap = await getDoc(userRef);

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
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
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
  const adminSnap = await getDoc(doc(db, 'admins', user.uid));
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
        const inviteSnap = await getDoc(doc(db, 'undanganGuru', idEmail));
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
      } catch {
        // Jika gagal membaca undangan, lanjutkan ke pesan akun belum didaftarkan
      }
    }
  }

  return null;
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
    } catch (error) {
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
    } catch (error) {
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
      tampilkanError(pesanRamahError(error));
    }
  });

  btnCekVerifikasi?.addEventListener('click', async () => {
    const { auth } = getFirebaseServices();
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    if (auth.currentUser.emailVerified) {
      window.location.reload();
    } else {
      tampilkanError(
        'Email Anda belum diverifikasi. Buka email Anda lalu klik tautan verifikasi.'
      );
    }
  });

  async function keluarLangsung() {
    const { auth } = getFirebaseServices();
    await signOut(auth);
    tampilkanErrorLogin('');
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

    const { auth } = getFirebaseServices();
    await signOut(auth);
    tampilkanSukses('Anda sudah keluar dari aplikasi.');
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

  onMenuChange((menu) => {
    if (menu === 'absen') muatHalamanAbsen();
    else if (menu === 'nilai') muatHalamanNilai();
    else if (menu === 'rekap') muatHalamanRekap();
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

  onAuthStateChanged(services.auth, async (user) => {
    const verifyBox = document.getElementById('verify-email-box');
    const noProfileBox = document.getElementById('no-profile-box');
    const noProfileText = document.getElementById('no-profile-text');

    if (!user) {
      setProfilPengguna(null);
      if (verifyBox) verifyBox.hidden = true;
      if (noProfileBox) noProfileBox.hidden = true;
      tampilkanLayar('login-screen');
      return;
    }

    if (!user.emailVerified) {
      setProfilPengguna(null);
      if (noProfileBox) noProfileBox.hidden = true;
      if (verifyBox) verifyBox.hidden = false;
      tampilkanLayar('login-screen');
      return;
    }

    if (verifyBox) verifyBox.hidden = true;

    let profile = null;
    try {
      profile = await muatAtauSiapkanProfil(user);
    } catch (error) {
      tampilkanLayar('login-screen');
      tampilkanErrorLogin(pesanRamahError(error));
      return;
    }

    if (!profile) {
      setProfilPengguna(null);
      if (noProfileText) {
        noProfileText.textContent = `Akun ${user.email} belum didaftarkan oleh Admin ${APP_NAME}. Hubungi Admin ${SEKOLAH} untuk mengaktifkan akun Anda (kode akun: ${user.uid}).`;
      }
      if (noProfileBox) noProfileBox.hidden = false;
      tampilkanLayar('login-screen');
      return;
    }

    if (profile.aktif === false) {
      setProfilPengguna(null);
      if (noProfileText) {
        noProfileText.textContent = `Akun ${user.email} sedang dinonaktifkan oleh Admin ${SEKOLAH}. Silakan hubungi Admin ${APP_NAME}.`;
      }
      if (noProfileBox) noProfileBox.hidden = false;
      tampilkanLayar('login-screen');
      return;
    }

    if (noProfileBox) noProfileBox.hidden = true;
    tampilkanErrorLogin('');
    setProfilPengguna(profile);

    const peranLabel = getPeranLabel(profile);
    const nameEl = document.getElementById('sidebar-teacher-name');
    const roleEl = document.getElementById('sidebar-teacher-role');
    const emailEl = document.getElementById('sidebar-teacher-email');
    const mobileRoleEl = document.getElementById('mobile-role-label');

    if (nameEl) nameEl.textContent = profile.nama || user.displayName || 'Guru';
    if (roleEl) roleEl.textContent = peranLabel;
    if (emailEl) emailEl.textContent = profile.email || user.email || '';
    if (mobileRoleEl) mobileRoleEl.textContent = `${peranLabel} · ${APP_SHORT_NAME}`;

    tampilkanLayar('app-shell');
    inisialisasiSekali();
    terapkanTampilanPeran();

    await muatDataSiswa();
    const menuAwal = adalahWaliSaja(profile) ? 'rekap' : 'absen';
    aturMenuAktif(menuAwal);
  });
}

mulaiAplikasi();
