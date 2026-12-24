// Sharing projects with teammates, without a server:
//   1. a ZIP from Export (one project folder: refboard.json + screenshots + frames), or
//   2. a project folder in a Git repo (or any shared folder) that teammates open.
// Both carry refboard.json, which lists each reference and where its files are.
//
// Importing adds what's missing and never deletes anything. References that came
// from a shared project also take the sharer's newer notes, tags and titles when
// the project is opened again (after a git pull, say); your own references are
// never changed by an import.

import * as db from './db.js';
import { thumbnail, blobToDataUrl } from './images.js';
import { mimeFor } from './downloads.js';

const INDEX = 'refboard.json';
const isIndex = (name) => (name === INDEX || name.endsWith(`/${INDEX}`)) && !name.startsWith('__MACOSX/');

// A project found in a ZIP or folder: { label, dir?, readIndex(), read(rel) → Blob | null }
export function projectsInZip(zip) {
  return zip.names.filter(isIndex).map((name) => {
    const prefix = name.slice(0, -INDEX.length);
    return {
      label: prefix.replace(/\/$/, '').split('/').pop() || 'Shared project',
      readIndex: () => zip.text(name),
      read: (rel) => zip.blob(prefix + rel, mimeFor(rel)),
    };
  });
}

async function fileAt(dir, rel) {
  try {
    const parts = rel.split('/');
    const name = parts.pop();
    let d = dir;
    for (const part of parts) d = await d.getDirectoryHandle(part);
    return await (await d.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

// A project folder (has refboard.json), or a folder of project folders (a Refboard
// folder, or a repo's design/ folder).
export async function projectsInFolder(dir) {
  const one = async (d) => {
    const index = await fileAt(d, INDEX);
    return index && {
      label: d.name,
      dir: d,
      readIndex: () => index.text(),
      read: async (rel) => {
        const f = await fileAt(d, rel);
        return f && new Blob([f], { type: mimeFor(rel) });
      },
    };
  };
  const self = await one(dir);
  if (self) return [self];
  const found = [];
  for await (const [, handle] of dir.entries()) {
    if (handle.kind !== 'directory') continue;
    const p = await one(handle);
    if (p) found.push(p);
  }
  return found.sort((a, b) => a.label.localeCompare(b.label));
}

const TEXT_FIELDS = ['title', 'note', 'ignore', 'useFor', 'tags', 'categories', 'designMd'];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Imports one project. inPlace: the files are already where Refboard keeps them
// (the project folder sits in Refboard's own folder), so nothing is copied.
// Returns { boardId, name, added, updated, skipped }.
export async function importProject(project, { inPlace = false } = {}) {
  let data;
  try {
    data = JSON.parse(await project.readIndex());
  } catch {
    throw new Error(`${project.label}: refboard.json can't be read`);
  }
  if (data?.app !== 'refboard' || !data.project?.id || !Array.isArray(data.pins)) throw new Error(`${project.label}: not a Refboard project`);

  const id = String(data.project.id);
  let board = (await db.listBoards()).find((b) => b.id === id);
  if (!board) {
    await db.importAll({ app: 'refboard', boards: [{ ...data.project, folder: inPlace ? project.label : data.project.folder || data.project.name }], pins: [] });
    board = (await db.listBoards()).find((b) => b.id === id);
  }
  inPlace = inPlace && board.folder === project.label;
  const stats = { boardId: id, name: board.name, added: 0, updated: 0, skipped: 0 };

  for (const pin of data.pins) {
    if (!pin?.id) continue;
    const version = Number(pin.updatedAt) || 0;
    const existing = await db.getPin(pin.id);
    if (existing) {
      // Only references that came from a shared project follow the sharer's edits.
      if (existing.sharedAt && version > existing.sharedAt) {
        const clean = db.sanitizePin(pin);
        const changed = TEXT_FIELDS.some((k) => !same(clean[k], existing[k]));
        await db.savePin({ ...existing, ...Object.fromEntries(TEXT_FIELDS.map((k) => [k, clean[k] ?? existing[k]])), sharedAt: version });
        changed ? stats.updated++ : stats.skipped++;
      } else {
        stats.skipped++;
      }
      continue;
    }

    const files = pin.files || {};
    const image = async (rel) => {
      if (!rel || !/\.(png|jpe?g|webp)$/i.test(rel)) return null;
      const blob = await project.read(rel).catch(() => null);
      return blob ? blobToDataUrl(blob) : null;
    };
    const { media, ...clean } = db.sanitizePin(pin);
    const restored = {
      ...clean,
      boardId: id,
      sharedAt: version || Date.now(),
      synced: inPlace,
      files: inPlace ? { ...files, folder: board.folder } : undefined,
    };
    if (files.screenshot) restored.image = await image(files.screenshot);
    if (files.contactSheet) restored.contactSheet = await image(files.contactSheet);
    if (files.frames?.length) restored.frames = await Promise.all(files.frames.map(async (rel, i) => ({ t: Number(pin.frameTimes?.[i]) || 0, image: await image(rel) })));
    if (files.video && /\.(mp4|webm)$/i.test(files.video)) {
      const video = await project.read(files.video).catch(() => null);
      if (video) restored.video = video;
    }
    const preview = restored.image || restored.contactSheet;
    restored.thumb = preview ? await thumbnail(preview).catch(() => null) : null;
    await db.savePin(restored);
    stats.added++;
  }
  return stats;
}
