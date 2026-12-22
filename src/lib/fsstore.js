// Writes captures into the folder the user picked, using the File System Access
// API. The folder handle is kept in IndexedDB. Chrome remembers the permission
// for the session; after a browser restart it may need one click to re-allow
// (requestPermission needs a user gesture, so only visible pages can do that).
//
// Works in any window context of the extension (board page, offscreen document).

import { getSetting, setSetting, getPinFull, savePin, getBoard, listBoards, listPins } from './db.js';
import { pinPaths, pathEntries } from './paths.js';
import { toBlob } from './images.js';

const ROOT_KEY = 'rootFolder';

export const getRoot = () => getSetting(ROOT_KEY);

export async function setRoot(handle) {
  await setSetting(ROOT_KEY, handle);
}

// 'none' | 'granted' | 'prompt' | 'denied'
export async function folderStatus() {
  const root = await getRoot();
  if (!root) return { state: 'none' };
  try {
    return { state: await root.queryPermission({ mode: 'readwrite' }), name: root.name };
  } catch {
    return { state: 'prompt', name: root.name };
  }
}

// Call from a click handler on a visible page.
export async function requestAccess() {
  const root = await getRoot();
  if (!root) return 'none';
  return root.requestPermission({ mode: 'readwrite' });
}

async function writableRoot() {
  const root = await getRoot();
  if (!root) return null;
  return (await root.queryPermission({ mode: 'readwrite' })) === 'granted' ? root : null;
}

async function dirAt(root, parts) {
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
  return dir;
}

export async function writeFile(root, relPath, data) {
  const parts = relPath.split('/');
  const name = parts.pop();
  const dir = await dirAt(root, parts);
  const file = await dir.getFileHandle(name, { create: true });
  const w = await file.createWritable();
  await w.write(data);
  await w.close();
}

export async function readText(root, relPath) {
  const parts = relPath.split('/');
  const name = parts.pop();
  let dir = root;
  for (const p of parts) dir = await dir.getDirectoryHandle(p);
  return (await (await dir.getFileHandle(name)).getFile()).text();
}

async function removeEntry(root, relPath) {
  const parts = relPath.split('/');
  const name = parts.pop();
  try {
    let dir = root;
    for (const p of parts) dir = await dir.getDirectoryHandle(p);
    await dir.removeEntry(name, { recursive: true });
  } catch {
    /* already gone */
  }
}

export async function projectDir(root, board) {
  return dirAt(root, [board.folder]);
}

async function removeEntries(root, folder, rels) {
  let dir;
  try {
    dir = await root.getDirectoryHandle(folder);
  } catch {
    return;
  }
  for (const rel of rels) await removeEntry(dir, rel);
}

// Writes one pin's media (screenshot / video / frames) into its project folder.
// Returns true when written, false when the folder isn't connected right now.
export async function syncPin(id) {
  const root = await writableRoot();
  const pin = await getPinFull(id);
  if (!pin) return false;
  if (!root) {
    if (pin.synced !== false) await savePin({ ...pin, synced: false });
    return false;
  }
  const board = await getBoard(pin.boardId);
  const dir = await projectDir(root, board);
  const paths = pinPaths(pin);
  if (paths.screenshot && pin.image) await writeFile(dir, paths.screenshot, await toBlob(pin.image));
  if (paths.video && pin.video) await writeFile(dir, paths.video, pin.video);
  for (let i = 0; i < (paths.frames || []).length; i++) {
    if (pin.frames[i]?.image) await writeFile(dir, paths.frames[i], await toBlob(pin.frames[i].image));
  }
  if (paths.contactSheet && pin.contactSheet) await writeFile(dir, paths.contactSheet, await toBlob(pin.contactSheet));
  // Moved to another project or renamed? Remove the old copies, now that the new ones exist.
  const old = pin.files;
  if (old?.folder) {
    const keep = new Set(old.folder === board.folder ? pathEntries(paths) : []);
    const stale = pathEntries(old).filter((rel) => !keep.has(rel));
    if (stale.length) await removeEntries(root, old.folder, stale);
  }
  const { image, video, contactSheet, frames, ...light } = pin;
  await savePin({ ...light, frames: frames.map(({ image: _, ...f }) => f), files: { ...paths, folder: board.folder }, synced: true });
  await writeIndex(root, [board.folder, old?.folder]);
  return true;
}

export async function removePinFiles(pin) {
  const root = await writableRoot();
  if (!root || !pin.files?.folder) return;
  await removeEntries(root, pin.files.folder, pathEntries(pin.files));
  await writeIndex(root, [pin.files.folder]);
}

// Keeps each project's refboard.json current, so a folder that is shared (for
// example committed to Git) always lists every capture in it. Build files
// writes the same file, along with DESIGN.md and the rest.
async function writeIndex(root, folders) {
  const { buildRestoreJson } = await import('./project-docs.js');
  const boards = await listBoards();
  const pins = await listPins();
  for (const folder of new Set(folders.filter(Boolean))) {
    const board = boards.find((b) => b.folder === folder);
    if (!board) continue;
    const own = pins.filter((p) => p.boardId === board.id && p.synced === true).sort((a, b) => a.createdAt - b.createdAt);
    await writeFile(await projectDir(root, board), 'refboard.json', buildRestoreJson(board, own));
  }
}

// Writes a set of generated files ({ name, data }) into a project folder.
export async function writeProjectFiles(board, files) {
  const root = await writableRoot();
  if (!root) throw new Error('The Refboard folder is not connected.');
  const dir = await projectDir(root, board);
  for (const f of files) await writeFile(dir, f.name, f.data);
  return `${root.name}/${board.folder}`;
}
