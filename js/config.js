export const APP_NAME = 'LMS SMP MUHAMMADIYAH AL FURQAN';
export const APP_SHORT_NAME = 'LMS Al Furqan';
export const SEKOLAH = 'SMP MUHAMMADIYAH AL FURQAN';

// Batas maksimal dokumen terbaca per satu kali aksi dijalankan
export const ANGGARAN_BACA = {
  login: 250,
  'login:guru': 200,
  'login:admin': 250,
  'login:cache': 15,
  'akun-guru': 100,
  'buka-absen': 40,
  'simpan-absen': 8,
  'hitung-rekap-bulan': 30,
  'buka-nilai': 70,
  'simpan-nilai': 5,
  'rekap-absen': 250,
  'rekap-absen:kelas': 45,
  'rekap-absen:semua': 250,
  'rekap-nilai': 450,
  'rekap-nilai:mapel': 70,
  'rekap-nilai:kelas': 450,
  'rekap-nilai:semua': 2500,
  ekspor: 2500,
  'ekspor:kelas': 450,
  'ekspor:semua': 2500,
  cadangan: 3000
};

export function getBatasAnggaranBaca(aksi, subAksi = '') {
  const cleanAksi = String(aksi || '').trim();
  const cleanSub = String(subAksi || '').trim();
  if (cleanAksi && cleanSub) {
    const key = `${cleanAksi}:${cleanSub}`;
    if (Object.prototype.hasOwnProperty.call(ANGGARAN_BACA, key)) {
      return ANGGARAN_BACA[key];
    }
  }
  if (cleanAksi && Object.prototype.hasOwnProperty.call(ANGGARAN_BACA, cleanAksi)) {
    return ANGGARAN_BACA[cleanAksi];
  }
  return null;
}

