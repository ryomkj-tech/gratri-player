// Library storage in IndexedDB, kept only on this device.
//   clips: one small record per video (name, favourite, range, mirror, thumbnail as a data URL)
//   files: the video itself, keyed by the same id, so listing the library never touches the big blobs

const DB_NAME = 'gratri';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

const txDone = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
});

export async function available() {
  try { await openDb(); return true; } catch (e) { return false; }
}

export const newId = () => (self.crypto && crypto.randomUUID
  ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

// newest first
export async function listClips() {
  const db = await openDb();
  const tx = db.transaction('clips');
  const req = tx.objectStore('clips').getAll();
  await txDone(tx);
  return req.result.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getClip(id) {
  const db = await openDb();
  const tx = db.transaction('clips');
  const req = tx.objectStore('clips').get(id);
  await txDone(tx);
  return req.result || null;
}

export async function getFile(id) {
  const db = await openDb();
  const tx = db.transaction('files');
  const req = tx.objectStore('files').get(id);
  await txDone(tx);
  return req.result || null;
}

// rejects with a QuotaExceededError when the device is out of space
export async function addClip(rec, blob) {
  const db = await openDb();
  const tx = db.transaction(['clips', 'files'], 'readwrite');
  tx.objectStore('files').put(blob, rec.id);
  tx.objectStore('clips').put(rec);
  await txDone(tx);
  return rec;
}

// merge fields into a record; resolves with the updated record, or null if it no longer exists
export async function updateClip(id, patch) {
  const db = await openDb();
  const tx = db.transaction('clips', 'readwrite');
  const store = tx.objectStore('clips');
  let next = null;
  const get = store.get(id);
  get.onsuccess = () => {
    if (!get.result) return;
    next = { ...get.result, ...patch, id };
    store.put(next);
  };
  await txDone(tx);
  return next;
}

export async function deleteClip(id) {
  const db = await openDb();
  const tx = db.transaction(['clips', 'files'], 'readwrite');
  tx.objectStore('clips').delete(id);
  tx.objectStore('files').delete(id);
  await txDone(tx);
}

// ask the browser not to clear the library when space runs low (answer depends on the browser)
export function persistStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) { /* ignore */ }
}
