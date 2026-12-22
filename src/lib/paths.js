// Where each capture lives inside its project folder. Pure functions.
//
//   <Project>/
//     screenshots/2026-10-22_153012_sweet-tape-com_hero_k3f9.png
//     recordings/2026-10-22_153104_sweet-tape-com_card-hover_x81a.webm
//     frames/2026-10-22_153104_sweet-tape-com_card-hover_x81a/frame-01.jpg … contact-sheet.jpg
//
// The last part comes from the capture's id, so two captures of the same page
// in the same second never share a file.

export function slug(text, max = 32) {
  return (
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, max)
      .replace(/-+$/, '') || 'ref'
  );
}

const pad = (n) => String(n).padStart(2, '0');

export function stamp(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function baseName(pin) {
  const id = String(pin.id || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(-4) || '0000';
  return `${stamp(pin.createdAt)}_${slug(pin.hostname, 24)}_${slug(pin.title, 28)}_${id}`;
}

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'video/webm': 'webm', 'video/mp4': 'mp4' };
export const extFor = (mime) => EXT[String(mime).split(';')[0]] || 'bin';

// The relative paths a pin's files should have (empty for files it doesn't have).
// Works on full pins and on light ones (which carry pin.media flags instead).
export function pinPaths(pin) {
  const base = baseName(pin);
  const has = pin.media || {};
  const out = {};
  if (pin.kind === 'recording') {
    if (pin.video || pin.videoType || has.video) out.video = `recordings/${base}.${extFor(pin.videoType || 'video/webm')}`;
    out.frames = (pin.frames || []).map((_, i) => `frames/${base}/frame-${pad(i + 1)}.jpg`);
    if (pin.contactSheet || has.contactSheet) out.contactSheet = `frames/${base}/contact-sheet.jpg`;
  } else if (pin.image || has.image) {
    out.screenshot = `screenshots/${base}.png`;
  }
  return out;
}

// Every file or folder a set of paths occupies (frames are removed as one folder).
export function pathEntries(files = {}) {
  return [files.screenshot, files.video, files.contactSheet, files.frames?.length ? files.frames[0].split('/').slice(0, 2).join('/') : null].filter(Boolean);
}
