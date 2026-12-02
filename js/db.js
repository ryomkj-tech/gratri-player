// Library storage in IndexedDB, kept only on this device.
//   clips:  one small record per video (trick name, kind ref/own, favourite, range, mirror, thumbnail as a data URL)
//   files:  the video itself, keyed by the same id, so listing the library never touches the big blobs
//   tricks: one record per trick name (status want/landed, memo); clips belong to a trick through clip.name

const DB_NAME = 'gratri';
const DB_VERSION = 2;
let dbPromise = null;

export const newId = () => (self.crypto && crypto.randomUUID
  ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

// screen recordings (Instagram etc.) have the phone's tall screen shape; camera videos are 16:9 or 4:3
export const guessKind = (w, h) => (w && h && Math.min(w, h) / Math.max(w, h) < 0.5 ? 'ref' : 'own');
export const clipKind = (c) => c.kind || guessKind(c.w, c.h);

const newTrick = (name, status = 'want', createdAt = Date.now()) => ({
  id: newId(), name, status, memo: '', createdAt, landedAt: status === 'landed' ? Date.now() : null,
});

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result, tx = req.transaction;
      if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      if (!db.objectStoreNames.contains('tricks')) {
        const tricks = db.createObjectStore('tricks', { keyPath: 'id' });
        tricks.createIndex('name', 'name', { unique: true });
        // from v1: every trick name already given to a clip becomes a trick in the collection
        const seen = new Set();
        tx.objectStore('clips').openCursor().onsuccess = (e) => {
          const cur = e.target.result;
          if (!cur) return;
          const c = cur.value;
          if (c.name && !seen.has(c.name)) { seen.add(c.name); tricks.put(newTrick(c.name, 'want', c.createdAt)); }
          cur.continue();
        };
      }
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

// make sure a trick record exists for `name` (inside an open transaction that includes 'tricks')
function ensureTrick(tricks, name, onCreated) {
  if (!name) return;
  const q = tricks.index('name').getKey(name);
  q.onsuccess = () => {
    if (q.result !== undefined) return;
    const t = newTrick(name);
    tricks.put(t);
    if (onCreated) onCreated(t);
  };
}

// rename every clip of a trick (inside an open transaction that includes 'clips')
function renameClips(clips, from, to) {
  clips.openCursor().onsuccess = (e) => {
    const cur = e.target.result;
    if (!cur) return;
    if (cur.value.name === from) cur.update({ ...cur.value, name: to });
    cur.continue();
  };
}

export async function available() {
  try { await openDb(); return true; } catch (e) { return false; }
}

// ---------- clips ----------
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
  const tx = db.transaction(['clips', 'files', 'tricks'], 'readwrite');
  tx.objectStore('files').put(blob, rec.id);
  tx.objectStore('clips').put(rec);
  ensureTrick(tx.objectStore('tricks'), rec.name);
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

// give a clip a trick name; a new name also starts a trick in the collection
export async function setClipTrick(id, name) {
  const db = await openDb();
  const tx = db.transaction(['clips', 'tricks'], 'readwrite');
  const clips = tx.objectStore('clips');
  let clip = null, created = null, removed = null;
  const get = clips.get(id);
  get.onsuccess = () => {
    if (!get.result) return;
    const old = get.result.name || '';
    const tricks = tx.objectStore('tricks');
    clip = { ...get.result, name };
    clips.put(clip);
    ensureTrick(tricks, name, (t) => { created = t; });
    if (!old || old === name) return;
    // a trick left with no videos, no memo and not landed was only a name (e.g. a typo): drop it
    const all = clips.getAll();
    all.onsuccess = () => {
      if (all.result.some((c) => c.name === old)) return;
      const q = tricks.index('name').get(old);
      q.onsuccess = () => {
        const t = q.result;
        if (t && !t.memo && t.status === 'want') { tricks.delete(t.id); removed = t; }
      };
    };
  };
  await txDone(tx);
  return { clip, created, removed };
}

export async function deleteClip(id) {
  const db = await openDb();
  const tx = db.transaction(['clips', 'files'], 'readwrite');
  tx.objectStore('clips').delete(id);
  tx.objectStore('files').delete(id);
  await txDone(tx);
}

// ---------- tricks ----------
export async function listTricks() {
  const db = await openDb();
  const tx = db.transaction('tricks');
  const req = tx.objectStore('tricks').getAll();
  await txDone(tx);
  return req.result.sort((a, b) => b.createdAt - a.createdAt);
}

// rejects with a ConstraintError when a trick with that name already exists
export async function addTrick(name, status = 'want') {
  const db = await openDb();
  const tx = db.transaction('tricks', 'readwrite');
  const t = newTrick(name, status);
  tx.objectStore('tricks').add(t);
  await txDone(tx);
  return t;
}

export async function updateTrick(id, patch) {
  const db = await openDb();
  const tx = db.transaction('tricks', 'readwrite');
  const store = tx.objectStore('tricks');
  let next = null;
  const get = store.get(id);
  get.onsuccess = () => {
    if (!get.result) return;
    next = { ...get.result, ...patch, id, name: get.result.name };
    store.put(next);
  };
  await txDone(tx);
  return next;
}

// renames the trick and its clips together; rejects with a ConstraintError if the name is taken
export async function renameTrick(id, name) {
  const db = await openDb();
  const tx = db.transaction(['tricks', 'clips'], 'readwrite');
  const tricks = tx.objectStore('tricks');
  let next = null;
  const get = tricks.get(id);
  get.onsuccess = () => {
    const t = get.result;
    if (!t || t.name === name) { next = t || null; return; }
    next = { ...t, name };
    tricks.put(next);
    renameClips(tx.objectStore('clips'), t.name, name);
  };
  await txDone(tx);
  return next;
}

// removes the trick; its videos stay in the library without a name
export async function deleteTrick(id) {
  const db = await openDb();
  const tx = db.transaction(['tricks', 'clips'], 'readwrite');
  const tricks = tx.objectStore('tricks');
  const get = tricks.get(id);
  get.onsuccess = () => {
    if (!get.result) return;
    tricks.delete(id);
    renameClips(tx.objectStore('clips'), get.result.name, '');
  };
  await txDone(tx);
}

// ask the browser not to clear the library when space runs low (answer depends on the browser)
export function persistStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) { /* ignore */ }
}
