# LMS SMP MUHAMMADIYAH AL FURQAN

Aplikasi web statis murni (**HTML**, **CSS**, dan **JavaScript ES Modules** tanpa build tool) untuk mencatat absensi harian, menginput nilai siswa, memantau rekap kehadiran dan peringkat nilai, serta ekspor/impor Excel di **SMP MUHAMMADIYAH AL FURQAN**. Dirancang agar dapat langsung dijalankan di **GitHub Pages** menggunakan Firebase SDK modular via CDN dan SheetJS via CDN.

---

## (a) Tentang Aplikasi & Fitur Utama

**LMS SMP MUHAMMADIYAH AL FURQAN** membantu guru, wali kelas, dan admin sekolah mengelola administrasi kelas secara cepat dari HP maupun komputer dengan tampilan yang sederhana, huruf besar (minimal 16px), tombol jelas, dan bahasa Indonesia sehari-hari.

Fitur utama:
- **Login Aman & Mudah**: Jalur utama menggunakan **Masuk dengan Akun Google**, disertai opsi **Email & Kata Sandi** (dengan pemeriksaan verifikasi email dan fitur **Lupa kata sandi?**).
- **Peran Pengguna (`users/{uid}`)**:
  - **Admin (`admin`)**: Mengelola semua data siswa, kelas, mata pelajaran, impor/ekspor Excel, pengaturan bobot nilai & KKM, cadangan semua data ke Excel, serta mengelola akun guru/wali kelas.
  - **Guru (`guru`)**: Mencatat absen kelas yang diajar dan menginput atau mengimpor nilai mata pelajaran yang diampu. Jika Admin memilihkan **Kelas Perwalian** pada akun Guru, guru tersebut menjadi **Guru · Wali Kelas** yang tetap bisa mengisi Absen & Nilai untuk kelas/mapel yang diajar **sekaligus** memantau Rekap Absen, Rekap Nilai semua mata pelajaran, dan Data Siswa di kelas perwaliannya.
  - **Wali Kelas (`wali_kelas`)**: Akun khusus wali kelas (hanya melihat Rekap Absen, Rekap Nilai semua mapel, dan Data Siswa untuk kelas perwaliannya tanpa menu input Absen/Nilai).
- **Penentuan Wali Kelas Dua Arah (Sinkron Otomatis)**: Wali kelas dapat ditetapkan maupun dilepas lewat pilihan **radio button** di **Data Sekolah > Kelas & Mapel** (form Tambah/Ubah Kelas) maupun di **Data Sekolah > Akun Guru** (kolom Kelas Perwalian). Keduanya langsung tersinkron secara atomik (`users/{uid}.waliKelas` dan `kelas/{id}.waliKelas`): satu kelas maksimal satu wali kelas, satu akun maksimal satu kelas perwalian, akun berrole **Wali Kelas (`wali_kelas`)** wajib memiliki kelas perwalian, dan kelas yang masih memiliki wali kelas tidak dapat dihapus sebelum wali kelasnya dilepas.
- **4 Menu Utama + Panduan Guru**: Hanya **Absen**, **Nilai**, **Rekap**, dan **Data** (**Data Sekolah** untuk Admin, atau **Data Siswa** untuk Guru/Wali Kelas), ditambah halaman **Panduan Guru** 5 langkah bergambar.
- **Satu Mapel Multi-Guru**: Pada menu **Data Sekolah > Kelas & Mapel**, satu mata pelajaran dapat diampu oleh beberapa guru sekaligus dengan daftar centang yang dapat dicari (sinkron otomatis ke `users/{uid}.mapelDiampu`).
- **Responsif HP & PC**: Menu bawah dan tampilan kartu di layar HP; menu samping dan tampilan tabel di layar PC.
- **Impor & Ekspor Excel (SheetJS)**: Unduh template siswa, guru, dan nilai; pratinjau unggahan Excel dengan penanda merah untuk baris bermasalah (batas ukuran file 5 MB, format `.xlsx`, `.xls`, `.csv`), pembuatan kelas & mapel baru secara otomatis saat impor, serta ekspor Rekap Nilai dalam format **1 sheet per kelas** (`Kelas 7A`, dst.) dengan baris **Wali Kelas** (`-` bila belum ada) dan kolom per mata pelajaran berisi **nilai akhir** saja (termasuk tombol Admin **Unduh Rekap Nilai Semua Kelas**).
- **Undangan Guru via Excel (`undanganGuru`)**: Admin dapat mengunggah daftar guru dan wali kelas lewat Excel tanpa kata sandi; guru baru muncul dengan status **Menunggu login pertama** dan langsung aktif saat menekan **Masuk dengan Akun Google**.
- **Siap Pasang (PWA)**: Mendukung *Tambahkan ke Layar Utama* dengan path relatif untuk subfolder GitHub Pages (`/LMS-SMP-MUH-ALFURQAN-BJM/`).

---

## (b) Cara Mengisi `firebase-config.js`

1. Pastikan di folder utama repository (sejajar dengan `index.html`) terdapat file `firebase-config.js` (jika membuat project baru, salin `firebase-config.example.js` lalu ubah namanya menjadi `firebase-config.js`).
2. Buka [Firebase Console](https://console.firebase.google.com/) dan pilih project Firebase sekolah Anda.
3. Klik ikon roda gigi di kiri atas lalu pilih **Project settings**.
4. Gulir ke bagian **Your apps**, pilih aplikasi Web (`</>`), lalu salin nilai berikut ke objek `firebaseConfig` di dalam `firebase-config.js`:
   - `apiKey`
   - `authDomain`
   - `projectId`
   - `storageBucket`
   - `messagingSenderId`
   - `appId`
5. Pada bagian `firestoreDatabaseId`:
   - Biarkan kosong (`""`) jika memakai database standar `(default)`.
   - Isi dengan nama ID database khusus jika Anda menggunakan database bernama khusus (misalnya `ai-studio-4f526c77-d9e6-40e6-a915-3d5e4fc267d1`).

> **Catatan Keamanan:** Nilai `apiKey`, `projectId`, dan konfigurasi Web App Firebase di dalam `firebase-config.js` memang dirancang **boleh bersifat publik** pada aplikasi web statis. Keamanan seluruh data sekolah ditentukan sepenuhnya oleh **Firestore Security Rules** dan verifikasi akun **Firebase Authentication**.

---

## (c) Cara Memasang `firestore.rules` di Firebase Console

1. Buka [Firebase Console](https://console.firebase.google.com/) > pilih project sekolah Anda.
2. Pada menu kiri, masuk ke **Build > Firestore Database**.
3. **PENTING (Memilih Database yang Benar):** Jika project Anda menggunakan **database bernama khusus** (seperti `ai-studio-4f526c77-d9e6-40e6-a915-3d5e4fc267d1`), klik dropdown pemilih database di bagian atas halaman Firestore Database dan pastikan Anda memilih database yang **sama persis** dengan nilai `firestoreDatabaseId` di `firebase-config.js` (jangan sampai tertukar dengan `(default)`).
4. Klik tab **Rules** pada database yang sudah dipilih tersebut.
5. Hapus aturan bawaan (pastikan tidak memakai mode test), salin seluruh isi file `firestore.rules` dari repository ini, lalu tempelkan ke editor Rules.
6. Klik tombol **Publish** untuk mengaktifkan aturan keamanan.

---

## (d) Cara Membuat Admin Pertama (`admins/{UID}`)

Tidak ada alamat email admin yang ditanam di dalam kode aplikasi. Admin pertama ditentukan langsung melalui koleksi `admins` di Cloud Firestore:

1. Di Firebase Console, buka **Build > Authentication > Sign-in method** lalu aktifkan **Google** dan **Email/Password**.
2. Dapatkan **UID akun Admin pertama**:
   - Buka aplikasi sekali lalu login memakai **Masuk dengan Akun Google** menggunakan akun Google Admin sekolah, **atau** tambahkan akun baru secara manual di **Authentication > Users** (pastikan emailnya terverifikasi).
   - Buka tab **Authentication > Users** dan salin nilai **User UID** milik akun Admin tersebut.
3. Buka **Build > Firestore Database** dan pastikan **database yang dipilih sudah benar** (sesuai `firestoreDatabaseId`).
4. Klik **Start collection**, isi Collection ID: `admins`.
5. Pada **Document ID**, tempelkan **UID akun Admin** yang sudah disalin tadi.
6. Tambahkan minimal satu field (misalnya Field: `aktif`, Type: `boolean`, Value: `true`), lalu klik **Save**.
7. Buka kembali aplikasi dan login memakai akun Admin tersebut. Profil `users/{uid}` dengan `role: "admin"` dan `aktif: true` akan otomatis dibuat sehingga Admin dapat mulai menambah data kelas, siswa, dan akun guru lewat menu **Data Sekolah > Akun Guru**.

---

## (e) Cara Menambah Domain `github.io` di Authorized Domains

Agar tombol **Masuk dengan Akun Google** berfungsi saat aplikasi dibuka melalui GitHub Pages, domain GitHub Pages wajib didaftarkan terlebih dahulu:

1. Buka Firebase Console > **Build > Authentication**.
2. Pilih tab **Settings**, lalu klik menu **Authorized domains**.
3. Klik tombol **Add domain**.
4. Masukkan domain utama GitHub Pages Anda, misalnya `username.github.io` (hanya nama domainnya, tanpa `https://` dan tanpa `/nama-repository/`), lalu klik **Add**.

---

## (f) Cara Mengaktifkan GitHub Pages (`Deploy from a branch`)

1. Unggah isi aplikasi statis (`index.html`, `manifest.json`, `firebase-config.js`, `firebase-config.example.js`, `css/`, `js/`, `icons/`, `README.md`, `firestore.rules`) ke repository GitHub Anda (misalnya `LMS-SMP-MUH-ALFURQAN-BJM`).
2. Di halaman repository GitHub, buka tab **Settings**.
3. Di bilah sisi kiri, klik **Pages**.
4. Pada bagian **Build and deployment**:
   - **Source**: pilih **Deploy from a branch**
   - **Branch**: pilih `main` dan folder `/ (root)`
5. Klik **Save**.
6. Tunggu 1–2 menit hingga alamat situs Anda muncul di bagian atas halaman **Pages** (misalnya `https://username.github.io/LMS-SMP-MUH-ALFURQAN-BJM/`).

> **Catatan Pengelola (Cache Browser saat Deploy):** Setiap kali mengunggah perubahan file pada `css/` atau `js/` ke GitHub Pages, **naikkan nilai konstanta `VERSI`** di dalam `index.html` (saat ini `'20261214-2'`, misalnya menjadi `'20261214-3'`). Penanda versi ini otomatis diterapkan ke `css/style.css` dan seluruh modul `js/*.js` lewat *import map* sehingga pengguna langsung menerima pembaruan tanpa perlu tekan `Ctrl+Shift+R`.

> **Catatan Preview AI Studio:** Folder ini juga menyertakan `package.json` minimal (tanpa dependensi/build tool) dan `firebase-applet-config.json` semata-mata agar pratinjau langsung di AI Studio tetap berjalan. Saat di-deploy ke **GitHub Pages** melalui *Deploy from a branch*, GitHub Pages langsung menyajikan `index.html`, `css/`, dan `js/` secara statis tanpa menjalankan build.

---

## (f2) Indeks Komposit Firestore yang Dibutuhkan

Untuk menghemat kuota pembacaan Firestore, query cadangan `absensi` bulanan menggunakan filter kesetaraan (`kelas == ...`) sekaligus rentang tanggal (`tanggal >= ...` dan `tanggal <= ...`). Jika dokumen `rekapAbsen` bulan terkait belum pernah dibuat (misalnya absen hari pertama pada bulan baru), Firestore memerlukan **Composite Index** pada koleksi `absensi`:

1. Buka [Firebase Console](https://console.firebase.google.com/) > pilih project sekolah Anda.
2. Pada menu kiri, masuk ke **Build > Firestore Database**, lalu pastikan memilih database yang benar sesuai `firestoreDatabaseId` di `firebase-config.js`.
3. Buka tab **Indexes** > sub-tab **Composite**, lalu klik **Create index**:
   - **Collection ID**: `absensi`
   - **Fields indexed**:
     1. Field: `kelas` — Order: **Ascending**
     2. Field: `tanggal` — Order: **Ascending**
   - **Query scope**: **Collection**
4. Klik **Create** dan tunggu 1–3 menit sampai status berubah dari *Building* menjadi *Enabled*.
5. **Cara Cepat jika Muncul Galat `"requires an index"`:** Jika aplikasi sempat menampilkan pesan bahwa indeks `absensi (kelas + tanggal)` belum dibuat saat simpan absen pertama di bulan baru, buka **Developer Console** browser (`F12` > tab **Console**). Pesan galat Firestore selalu menyertakan tautan `https://console.firebase.google.com/...` — klik tautan tersebut sambil login sebagai pemilik project Firebase untuk mengisi form indeks secara otomatis, lalu klik **Create**.

---

## (g) Panduan Singkat untuk Guru

1. **Login**:
   - Buka alamat aplikasi di HP atau komputer, lalu tekan tombol utama **Masuk dengan Akun Google** memakai akun Gmail yang sudah didaftarkan/diundang Admin (termasuk akun yang berstatus **Menunggu login pertama** dari impor Excel).
   - Jika memakai Email & Kata Sandi dari Admin dan muncul peringatan belum terverifikasi, buka kotak masuk email Anda, klik tautan verifikasi, lalu tekan **Saya Sudah Verifikasi** (atau **Kirim ulang email verifikasi** jika email belum masuk).
2. **Isi Absen**:
   - Buka menu **Absen**.
   - Pilih **Kelas** lalu pilih **Tanggal** (otomatis terisi hari ini).
   - Semua siswa otomatis bertanda **Hadir**. Sentuh nama siswa (atau tombol status) untuk mengubah menjadi **Sakit**, **Izin**, atau **Alpa**, lalu tekan **Simpan Absen** hingga muncul notifikasi **Berhasil disimpan ✓**.
3. **Isi Nilai**:
   - Buka menu **Nilai**, lalu pilih **Kelas**, **Mata Pelajaran**, dan **Semester**.
   - Ketik nilai **Tugas** dan **ASAS** (Asesmen Sumatif Akhir Semester, angka `0` sampai `100`) — Nilai Akhir terhitung otomatis (bawaan **60% Tugas + 40% ASAS**) — lalu tekan **Simpan Semua Nilai**.
   - Untuk pengisian cepat lewat Excel, tekan **Unduh Template Nilai**, isi nilai di Excel (format `.xlsx`/`.xls`/`.csv`, maksimal 5 MB), unggah lewat **Impor Nilai dari Excel**, periksa pratinjau, lalu tekan **Simpan**.
4. **Unduh Rekap**:
   - Buka menu **Rekap**, lalu pilih tab **Rekap Absen** atau **Rekap Nilai**.
   - Atur saringan Kelas/Periode/Mapel/KKM, kemudian tekan **Unduh Excel** untuk mengunduh file `.xlsx` rapi (misalnya `Rekap-Absen_Kelas7A_Nov2026.xlsx` atau `Rekap-Nilai_Kelas7A_SemuaMapel_2026-2027_Smt1.xlsx` dengan format **1 sheet per kelas**, baris **Wali Kelas**, dan kolom per mata pelajaran berisi **nilai akhir**), atau tekan **Cetak** untuk mencetak laporan.
   - **Unduh Rekap Nilai Semua Kelas (Khusus Admin)**: Pada tab **Rekap Nilai**, Admin dapat memilih tahun ajaran dan semester (termasuk arsip periode lama) untuk mengunduh file `Rekap-Nilai-Semua-Kelas_<TA>_<Smt>.xlsx` dengan format 1 sheet per kelas, baris Wali Kelas (`-` bila belum ada), dan nilai akhir per mata pelajaran.
   - **Catatan Wali Kelas**: Guru yang merangkap sebagai Wali Kelas dapat melihat seluruh mata pelajaran pada kelas perwaliannya di tab **Rekap Nilai**, sementara akun **Wali Kelas saja** langsung masuk ke menu **Rekap**.

---

## (h) Cara Cadangan Data, Restore, & Pantau Kuota Baca

Admin sekolah disarankan melakukan pencadangan data secara berkala:

1. Masuk sebagai **Admin** dan buka menu **Data > Cadangan Data**.
2. Pada panel **Cadangkan Data Sekolah**, tekan tombol **Cadangkan Semua Data ke Excel** lalu konfirmasi perkiraan jumlah dokumen yang akan dibaca.
3. Aplikasi akan mengunduh satu file Excel (`Cadangan_Data_LMS_Al_Furqan_YYYY-MM-DD.xlsx`) berisi 12 lembar kerja (*sheet*) lengkap: **Data Siswa**, **Daftar Kelas**, **Mata Pelajaran**, **Absensi Harian**, **Rekap Absen Bulanan**, **Nilai Siswa**, **Akun Pengguna**, **Undangan Guru**, **Arsip Kelas**, **Riwayat Periode**, dan **Pengaturan** (Bobot Nilai, KKM, & Periode Aktif).
4. Untuk memulihkan data tanpa menghapus data yang ada, gunakan panel **Pulihkan Data dari Cadangan (Restore)** pada halaman yang sama, konfirmasi perkiraan pembacaan, lalu periksa pratinjau sebelum menulis.
5. Di bagian bawah halaman **Cadangan Data**, panel **Pembacaan sesi ini** (khusus Admin) menampilkan ringkasan jumlah pembacaan Firestore per aksi dan per koleksi selama sesi berjalan, disertai tabel **Anggaran baca** yang membandingkan **Pemakaian Terbesar** setiap aksi dengan **Batas** dokumennya (baris bertanda merah **Melebihi** jika melewati batas). Untuk menyegarkan cache sesi secara manual di menu apa saja, gunakan tombol **Muat ulang data** di bagian atas area konten.
6. Simpan file cadangan di Google Drive sekolah atau komputer tata usaha.
