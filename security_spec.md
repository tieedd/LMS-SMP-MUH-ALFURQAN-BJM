# Security Specification — LMS SMP MUHAMMADIYAH AL FURQAN

## 1. Data Invariants
1. `admins/{uid}` & `users/{userId}`: Admin status is determined strictly by an existing `admins/{uid}` document or an active `users/{uid}` profile with `role == 'admin'` (never by hardcoded emails). Verified `admin` users can create, update, or delete role profiles (`admin`, `guru`, `wali_kelas`); an invited verified user may self-create only their own `users/{uid}` if `undanganGuru/{idEmail}` exists and all profile fields match the invitation verbatim (`aktif == true`); non-admins can only read their own profile. For `role == 'guru'`, `waliKelas` may be empty string `''` or a valid class ID (`<= 20` chars); for `role == 'wali_kelas'`, `waliKelas` must be non-empty and a valid class ID (`<= 20` chars).
2. `undanganGuru/{idEmail}`: Pre-registered teacher/homeroom invitations keyed by deterministic safe ID of lowercase email (`inviteIdForEmail(email)`). Full CRUD strictly by `admin`; verified users may `get` only the invitation matching their own `request.auth.token.email`. Validates `waliKelas` as optional valid class ID for `guru` and required valid class ID for `wali_kelas`.
3. `kelas/{kelasId}` & `mapel/{mapelId}`: Managed strictly by `admin`. New `mapel` docs omit `guruId` (kept optional only for legacy docs); teacher read access to `mapel` is determined by `users/{uid}.mapelDiampu` or active homeroom (`isWaliKelas()`).
4. `siswa/{nis}`: Document ID equals valid `nis` (`^[a-zA-Z0-9_-]+$`), stores `nama`, `kelas` (must reference an existing `kelas/{kelas}`), `jk` (`'L' | 'P'`), and optional `status` (`'aktif' | 'lulus'`) + `lulusTahun` (`''` or `YYYY-YYYY`). Managed strictly by `admin`; read-only for assigned `guru` (`kelasDiampu`) and `wali_kelas` / `guru` homeroom (`waliKelas`).
5. `absensi/{kelasId_tanggal}`: Document ID must equal `incoming().kelas + '_' + incoming().tanggal`; stores `tanggal`, `kelas`, and `records` map (`<= 100` entries). Writable strictly by `admin` or active `guru` for `kelas in myProfile().kelasDiampu` (never by `waliKelas` alone); read-only for `waliKelas`.
6. `nilai/{nis_mapel_semester_tahunAjaran}` (and legacy `{nis_mapel_semester}`): Stores `nis` (must match `siswa/{nis}` in `kelas` for `guru`; `admin` restore requires existing `siswa/{nis}` so historical grades from prior classes can be restored), `kelas`, `mapel`, `semester` (`Ganjil` | `Genap`), `tahunAjaran` (`YYYY-YYYY`, required on `create`, optional on legacy `update`, immutable once set), numeric `tugas`, `asas`, `akhir` (`0..100` or null for component scores). Writable strictly by `admin` or active `guru` for matching `kelasDiampu` and `mapelDiampu`; readable across all subjects for `waliKelas` (`isWaliKelas()`).
7. `rekapAbsen/{kelasId_bulan}`: Document ID must equal `incoming().kelas + '_' + incoming().bulan`; stores monthly `ringkasan` H/S/I/A summary writable strictly by `admin` or `guru` for `kelasDiampu`, readable by `isWaliKelas()` (`guru` with `waliKelas` or `wali_kelas`) for `waliKelas`.
8. `pengaturan/{bobotNilai|kkm|periodeAktif}`: Readable (`get`) by active verified staff; writable strictly by `admin` with bounded values (`bobotNilai` `tugas + asas` sums to 100, `kkm` between 0 and 100, `periodeAktif` stores valid `YYYY-YYYY` `tahunAjaran`, `Ganjil`/`Genap` `semester`, and valid `YYYY-YYYY` `tahunAwal`).
9. `riwayatPeriode/{riwayatId}`: Stores period transitions and resumable class promotion plans (`jenis`, `dariTahunAjaran`, `dariSemester`, `keTahunAjaran`, `keSemester`, `statusProses`, `ringkasan`, optional `rencanaPindah` map and `kelasBaru` list). Strictly readable and writable (`create`, `update`) by `admin` only; `delete` disabled.
10. `arsipKelas/{tahunAjaran_kelas}`: Stores pre-promotion class roster snapshots (`tahunAjaran`, `kelas`, bounded `siswa` list of `{ nis, nama }`) so historical multi-class exports preserve exact student-class assignments for past periods. Strictly readable and writable (`create`, `update`) by `admin` only; `delete` disabled.
11. Admin Restore: Only verified `admin` users may supply a past `createdAt <= request.time` on document `create` (all non-admin creates strictly enforce `createdAt == request.time`); `updatedAt == request.time` and `createdAt` immutability on `update` remain enforced for all roles. Restore never modifies `admins/{uid}` or deletes any document.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. Unauthenticated read/list on `/siswa`, `/kelas`, `/absensi`, `/nilai`, or `/rekapAbsen`.
2. Unverified email account attempting writes to any collection.
3. Role self-escalation on `/users/{uid}` (`role: 'admin'`).
4. Creating `siswa/{nis}` referencing a non-existent `kelas` document.
5. Creating `siswa/{nis}` with invalid `jk` (e.g., `'X'`) or invalid ID characters (`..` or spaces).
6. Guru writing `absensi/{kelasId_tanggal}` for a class outside `kelasDiampu` (even if that class is set as `waliKelas`).
7. Mismatched `absensi` document ID (e.g., `absensi/7B_2026-11-24` with `kelas: '7A'`).
8. Guru writing `nilai` for a subject outside `mapelDiampu`, a class outside `kelasDiampu`, or a student not in `kelas`.
9. Out-of-range grade (`tugas: 120` or `akhir: -1` or string `'90'`).
10. `wali_kelas` (or `guru` using invalid/non-ID `waliKelas`) attempting to write or delete `/siswa`, `/absensi`, `/nilai`, or `/rekapAbsen`.
11. Timestamp forgery (`createdAt` / `updatedAt` != `request.time`) or immutable key tampering on update.
12. Shadow fields injected into any document (`extraFlag: true`).
