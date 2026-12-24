// IndexedDB storage shared by the background worker, popup, board page and the
// offscreen document. All extension pages share one origin, so they all see the
// same database. In the UI, a "board" is called a project: each one maps to a
// subfolder (board.folder) inside the folder the user picked.
//
// Heavy media (screenshot, video, contact sheet, key-frame images) lives in its
// own "media" store, so listing references stays light however many there are.
// getPin/listPins return the light record (with pin.media flags); getPinFull
// adds the media back. savePin splits a full record automatically.

const DB_NAME = 'refboard';
const DB_VERSION = 3;

export const DEFAULT_BOARD = { id: 'inbox', name: 'Inbox', folder: 'Inbox', createdAt: 0 };

const MEDIA_KEYS = ['image', 'video', 'contactSheet'];

let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains('pins')) {
          const pins = db.createObjectStore('pins', { keyPath: 'id' });
          pins.createIndex('boardId', 'boardId');
          pins.createIndex('createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains('boards')) {
          db.createObjectStore('boards', { keyPath: 'id' }).put(DEFAULT_BOARD);
        }
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
        if (!db.objectStoreNames.contains('media')) {
          db.createObjectStore('media', { keyPath: 'id' });
          if (e.oldVersion > 0) migrateToV3(req.transaction);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another context is upgrading the database: let it.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

// v2 → v3: move media out of each pin, and put pins whose project no longer
// exists back in the Inbox.
function migrateToV3(t) {
  const pins = t.objectStore('pins');
  const media = t.objectStore('media');
  t.objectStore('boards').getAllKeys().onsuccess = (ev) => {
    const boardIds = new Set([...ev.target.result, DEFAULT_BOARD.id]);
    pins.openCursor().onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor) return;
      const { light, media: m } = splitMedia(cursor.value);
      if (m) {
        const rec = { id: light.id };
        for (const [k, v] of Object.entries(m)) if (v != null) rec[k] = v;
        media.put(rec);
        light.media = flagsOf(rec);
      }
      if (!boardIds.has(light.boardId)) light.boardId = DEFAULT_BOARD.id;
      cursor.update(light);
      cursor.continue();
    };
  };
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    t.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ---------- media split ---------- */

const flagsOf = (m) => ({ image: !!m.image, video: !!m.video, contactSheet: !!m.contactSheet, frames: (m.frames || []).filter(Boolean).length });

// { light, media } where media holds only the media keys present on the input
// (null means "remove"), or null when the input carries no media at all.
export function splitMedia(pin) {
  const light = { ...pin };
  const media = {};
  let has = false;
  for (const k of MEDIA_KEYS) {
    if (k in light) {
      media[k] = light[k] ?? null;
      delete light[k];
      has = true;
    }
  }
  if (Array.isArray(light.frames) && light.frames.some((f) => f && 'image' in f)) {
    media.frames = light.frames.map((f) => f?.image ?? null);
    light.frames = light.frames.map(({ image, ...f }) => f);
    has = true;
  }
  return { light, media: has ? media : null };
}

/* ---------- pins ---------- */

export async function listPins() {
  const pins = await tx('pins', 'readonly', (s) => s.getAll());
  return pins.sort((a, b) => b.createdAt - a.createdAt);
}

// The light record: details, thumbnail and pin.media flags, no full-size media.
export const getPin = (id) => tx('pins', 'readonly', (s) => s.get(id));

// The record with its screenshot, video, contact sheet and frame images.
export async function getPinFull(id) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(['pins', 'media'], 'readonly');
    let pin;
    let media;
    t.objectStore('pins').get(id).onsuccess = (e) => (pin = e.target.result);
    t.objectStore('media').get(id).onsuccess = (e) => (media = e.target.result);
    t.oncomplete = () => {
      if (!pin) return resolve(undefined);
      const m = media || {};
      resolve({
        ...pin,
        image: m.image ?? null,
        video: m.video ?? null,
        contactSheet: m.contactSheet ?? null,
        frames: (pin.frames || []).map((f, i) => ({ ...f, image: m.frames?.[i] ?? null })),
      });
    };
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// Saves a pin. Media fields on the input replace the stored ones; a light pin
// (no media fields) leaves the stored media alone. Returns the light record.
export async function savePin(pin) {
  const { light, media } = splitMedia(pin);
  light.updatedAt = Date.now();
  const db = await open();
  await new Promise((resolve, reject) => {
    const t = db.transaction(['pins', 'media'], 'readwrite');
    const pins = t.objectStore('pins');
    if (media) {
      const store = t.objectStore('media');
      store.get(light.id).onsuccess = (e) => {
        const merged = { ...(e.target.result || {}), id: light.id };
        for (const [k, v] of Object.entries(media)) {
          if (v == null || (k === 'frames' && !v.some(Boolean))) delete merged[k];
          else merged[k] = v;
        }
        store.put(merged);
        light.media = flagsOf(merged);
        pins.put(light);
      };
    } else {
      pins.put(light);
    }
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
  return light;
}

export async function deletePin(id) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(['pins', 'media'], 'readwrite');
    t.objectStore('pins').delete(id);
    t.objectStore('media').delete(id);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// After the save location changes, every capture has to be written again.
export async function markAllUnsynced() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('pins', 'readwrite');
    let n = 0;
    t.objectStore('pins').openCursor().onsuccess = (e) => {
      const cursor = e.target.result;
      if (!cursor) return;
      if (cursor.value.synced !== false) {
        cursor.update({ ...cursor.value, synced: false });
        n++;
      }
      cursor.continue();
    };
    t.oncomplete = () => resolve(n);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

/* ---------- projects ---------- */

// Windows refuses these names (with or without an extension), and Chrome's
// downloads API refuses them on every platform, as well as names starting with a dot.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

export function cleanFolder(name) {
  let base = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+/, '')
    .slice(0, 60)
    .replace(/[. ]+$/, '');
  if (!base) base = 'Untitled';
  if (RESERVED.test(base)) base = `_${base}`;
  return base;
}

// Folder-safe name for a project, unique among existing projects.
export function folderName(name, taken = []) {
  const base = cleanFolder(name);
  let folder = base;
  for (let n = 2; taken.some((t) => t.toLowerCase() === folder.toLowerCase()); n++) folder = `${base} ${n}`;
  return folder;
}

export async function listBoards() {
  const boards = await tx('boards', 'readonly', (s) => s.getAll());
  if (!boards.some((b) => b.id === DEFAULT_BOARD.id)) boards.unshift({ ...DEFAULT_BOARD });
  // Projects created before folders existed get one from their name, and
  // folder names Chrome can't write to are repaired.
  const taken = [];
  for (const b of boards.sort((a, c) => a.createdAt - c.createdAt)) {
    if (!b.folder) b.folder = folderName(b.name, taken);
    else if (cleanFolder(b.folder) !== b.folder) b.folder = folderName(b.folder, taken);
    taken.push(b.folder);
  }
  return boards;
}

export async function getBoard(id) {
  return (await listBoards()).find((b) => b.id === id) || { ...DEFAULT_BOARD };
}

export async function createBoard(name) {
  const taken = (await listBoards()).map((b) => b.folder);
  const board = { id: uid(), name: String(name || '').trim() || 'Untitled', createdAt: Date.now() };
  board.folder = folderName(board.name, taken);
  await tx('boards', 'readwrite', (s) => s.put(board));
  return board;
}

export const renameBoard = (board, name) =>
  tx('boards', 'readwrite', (s) => s.put({ ...board, name: name.trim() || board.name }));

// Other project settings, such as ownTokens (the project's own tokens.css, pasted in).
export const updateBoard = (board, patch) => tx('boards', 'readwrite', (s) => s.put({ ...board, ...patch }));

// Deleting a board moves its pins to the Inbox rather than deleting them.
// Returns the moved pin ids, so the caller can move their files too.
export async function deleteBoard(id) {
  if (id === DEFAULT_BOARD.id) return [];
  const pins = (await listPins()).filter((p) => p.boardId === id);
  for (const pin of pins) await savePin({ ...pin, boardId: DEFAULT_BOARD.id });
  await tx('boards', 'readwrite', (s) => s.delete(id));
  return pins.map((p) => p.id);
}

/* ---------- settings ---------- */

export const getSetting = (key) => tx('settings', 'readonly', (s) => s.get(key));
export const setSetting = (key, value) => tx('settings', 'readwrite', (s) => s.put(value, key));

// Where captures are written: 'folder' (a folder the user picked) or 'downloads'
// (Downloads/Refboard). Anyone who already picked a folder keeps using it.
export async function getStorageMode() {
  return (await getSetting('storageMode')) || ((await getSetting('rootFolder')) ? 'folder' : 'downloads');
}

/* ---------- backup ---------- */

const safeImage = (u) => (typeof u === 'string' && /^data:image\/(png|jpe?g|webp|gif);/i.test(u) ? u : null);
const safeHttp = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '');

// Backups and refboard.json files may come from someone else: keep only what
// Refboard itself would have written, and drop this-profile-only data.
export function sanitizePin(pin) {
  const { downloads, ...p } = pin;
  p.url = safeHttp(p.url);
  p.favicon = safeHttp(p.favicon);
  for (const k of ['image', 'thumb', 'contactSheet']) if (k in p) p[k] = safeImage(p[k]);
  if (Array.isArray(p.frames)) p.frames = p.frames.map((f) => ({ t: Number(f?.t) || 0, ...(typeof f?.label === 'string' ? { label: f.label.slice(0, 80) } : {}), ...('image' in (f || {}) ? { image: safeImage(f.image) } : {}) }));
  for (const k of ['note', 'ignore', 'useFor']) if (k in p) p[k] = String(p[k] ?? '').slice(0, 4000);
  if (!(p.video instanceof Blob)) delete p.video;
  p.categories = Array.isArray(p.categories) ? p.categories.map(String) : [];
  p.tags = Array.isArray(p.tags) ? p.tags.map(String) : [];
  return p;
}

// Videos are Blobs and live in the project folder, so the JSON backup skips them.
export async function exportAll() {
  const pins = [];
  for (const { id } of await listPins()) {
    const { video, downloads, media, ...p } = await getPinFull(id);
    pins.push(p);
  }
  return { app: 'refboard', version: 3, exportedAt: new Date().toISOString(), boards: await listBoards(), pins };
}

// Adds what's missing; references and projects that already exist are left as they are.
export async function importAll(data) {
  if (data?.app !== 'refboard') throw new Error('Not a Refboard backup file');
  const boards = await listBoards();
  const boardIds = new Set(boards.map((b) => b.id));
  for (const board of data.boards || []) {
    if (!board?.id || boardIds.has(board.id)) continue;
    const taken = (await listBoards()).map((b) => b.folder);
    const name = String(board.name || 'Untitled');
    await tx('boards', 'readwrite', (s) => s.put({ id: String(board.id), name, createdAt: Number(board.createdAt) || Date.now(), folder: folderName(board.folder || name, taken) }));
    boardIds.add(board.id);
  }
  const existing = new Set((await listPins()).map((p) => p.id));
  let added = 0;
  let skipped = 0;
  for (const pin of data.pins || []) {
    if (!pin?.id || existing.has(pin.id)) {
      skipped++;
      continue;
    }
    const { files, media, ...clean } = sanitizePin(pin);
    if (!boardIds.has(clean.boardId)) clean.boardId = DEFAULT_BOARD.id;
    await savePin({ ...clean, synced: false });
    existing.add(pin.id);
    added++;
  }
  return { added, skipped };
}
