const STORAGE_KEY = 'lms_alfurqan_cache_v1';
export const TTL_CACHE_MS = 10 * 60 * 1000;

let konteksAktif = {
  uid: '',
  role: '',
  versi: typeof window !== 'undefined' && window.__APP_VERSION__ ? String(window.__APP_VERSION__) : '1'
};

function getVersiAplikasi() {
  if (typeof window !== 'undefined' && window.__APP_VERSION__) {
    return String(window.__APP_VERSION__);
  }
  return konteksAktif.versi || '1';
}

function getStorageSafe() {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Abaikan jika sessionStorage diblokir browser
  }
  return null;
}

function buatNamespace() {
  const versi = getVersiAplikasi();
  const uid = String(konteksAktif.uid || 'anon');
  const role = String(konteksAktif.role || 'guest');
  return `${versi}|${uid}|${role}`;
}

function bacaStore() {
  const storage = getStorageSafe();
  if (!storage) return { ns: buatNamespace(), items: {} };

  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { ns: buatNamespace(), items: {} };
    const parsed = JSON.parse(raw);
    const nsSaatIni = buatNamespace();
    if (!parsed || typeof parsed !== 'object' || parsed.ns !== nsSaatIni || !parsed.items) {
      storage.removeItem(STORAGE_KEY);
      return { ns: nsSaatIni, items: {} };
    }
    return parsed;
  } catch {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // Abaikan
    }
    return { ns: buatNamespace(), items: {} };
  }
}

function tulisStore(store) {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Jika kuota sessionStorage penuh, hapus cache sesi agar tidak melempar galat
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // Abaikan
    }
  }
}

export function setKonteksCache({ uid = '', role = '' } = {}) {
  const nextUid = String(uid || '');
  const nextRole = String(role || '');
  const nextVersi = getVersiAplikasi();
  const berubah =
    konteksAktif.uid !== nextUid ||
    konteksAktif.role !== nextRole ||
    konteksAktif.versi !== nextVersi;

  konteksAktif = {
    uid: nextUid,
    role: nextRole,
    versi: nextVersi
  };

  if (berubah) {
    const store = bacaStore();
    if (store.ns !== buatNamespace()) {
      hapusSemuaCacheSesi();
    }
  }
}

export function ambilCache(kunci) {
  if (!konteksAktif.uid) return null;
  const cleanKey = String(kunci || '').trim();
  if (!cleanKey) return null;

  const store = bacaStore();
  const entry = store.items?.[cleanKey];
  if (!entry || typeof entry !== 'object') return null;

  const expiresAt = Number(entry.expiresAt || 0);
  if (!expiresAt || Date.now() > expiresAt) {
    delete store.items[cleanKey];
    tulisStore(store);
    return null;
  }

  return entry.data ?? null;
}

export function simpanCache(kunci, data, ttlMs = TTL_CACHE_MS) {
  if (!konteksAktif.uid) return;
  const cleanKey = String(kunci || '').trim();
  if (!cleanKey) return;

  const store = bacaStore();
  store.ns = buatNamespace();
  store.items = store.items || {};
  store.items[cleanKey] = {
    savedAt: Date.now(),
    expiresAt: Date.now() + Math.max(1000, Number(ttlMs) || TTL_CACHE_MS),
    data
  };
  tulisStore(store);
}

export function hapusCache(kunci) {
  const cleanKey = String(kunci || '').trim();
  if (!cleanKey) return;
  const store = bacaStore();
  if (store.items && Object.prototype.hasOwnProperty.call(store.items, cleanKey)) {
    delete store.items[cleanKey];
    tulisStore(store);
  }
}

export function hapusCachePrefix(prefix) {
  const cleanPrefix = String(prefix || '');
  if (!cleanPrefix) return;
  const store = bacaStore();
  if (!store.items) return;
  let berubah = false;
  Object.keys(store.items).forEach((k) => {
    if (k.startsWith(cleanPrefix)) {
      delete store.items[k];
      berubah = true;
    }
  });
  if (berubah) {
    tulisStore(store);
  }
}

export function hapusSemuaCacheSesi() {
  const storage = getStorageSafe();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Abaikan
  }
}
