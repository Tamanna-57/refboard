import * as db from '../lib/db.js';
import { CATEGORIES } from '../lib/constants.js';
import { slug, pinPaths } from '../lib/paths.js';
import { buildSiteDesignMd, siteOf, siteSummary } from '../lib/design-md.js';
import { createZip, dataUrlToBytes } from '../lib/zip.js';
import { getRoot, setRoot, folderStatus, requestAccess, writeProjectFiles } from '../lib/fsstore.js';
import { downloadFiles, downloadPath, mimeFor, ROOT } from '../lib/downloads.js';
import { buildProjectFiles, motionWithoutRecording } from '../lib/project-docs.js';

// Stamped into every generated file, so anyone can tell which Refboard made an export.
const APP_VERSION = chrome.runtime.getManifest().version;
import { analyzeMotion } from '../lib/motion.js';
import { readZip } from '../lib/unzip.js';
import { projectsInZip, projectsInFolder, importProject } from '../lib/share.js';

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Only our own images and web links ever go into src/href attributes.
const safeImg = (u) => (typeof u === 'string' && /^(data:image\/|blob:)/.test(u) ? u : '');
const safeHttp = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : '');
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

const svg = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
  download: svg('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'),
  external: svg('<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V4h6v3"/>'),
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'),
  play: svg('<path d="M8 5v14l11-7Z" fill="currentColor" stroke="none"/>'),
  archive: svg('<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
};

const KIND_LABEL = { element: 'Section', recording: 'Recording', page: 'Screenshot' };

const state = {
  pins: [], // light records: details + thumbnail, no full-size media
  boards: [],
  board: 'all',
  categories: new Set(),
  tag: null,
  query: '',
  selecting: false,
  selected: [], // pin ids, in the order they were clicked
  folder: { state: 'none' },
  activeId: db.DEFAULT_BOARD.id,
  focusAfterRender: null, // a card to put focus back on once the grid is drawn again
};

async function load() {
  [state.pins, state.boards, state.folder, state.mode] = await Promise.all([db.listPins(), db.listBoards(), folderStatus(), db.getStorageMode()]);
  const { activeProjectId } = await chrome.storage.local.get('activeProjectId');
  state.activeId = state.boards.some((b) => b.id === activeProjectId) ? activeProjectId : db.DEFAULT_BOARD.id;
  if (state.board !== 'all' && !state.boards.some((b) => b.id === state.board)) state.board = 'all';
  state.selected = state.selected.filter((id) => state.pins.some((p) => p.id === id));
  render();
}

function visiblePins() {
  const q = state.query.toLowerCase();
  return state.pins.filter((p) => {
    if (state.board !== 'all' && p.boardId !== state.board) return false;
    if (state.tag && !p.tags?.includes(state.tag)) return false;
    for (const c of state.categories) if (!p.categories?.includes(c)) return false;
    if (q && ![p.title, p.note, p.ignore, p.useFor, p.hostname, p.url, ...(p.tags || [])].join(' ').toLowerCase().includes(q)) return false;
    return true;
  });
}

function render() {
  renderFolderBox();
  renderSidebar();
  renderToolbar();
  renderGrid();
}

function renderSidebar() {
  const counts = new Map();
  for (const p of state.pins) counts.set(p.boardId, (counts.get(p.boardId) || 0) + 1);
  const items = [{ id: 'all', name: 'All references', n: state.pins.length }, ...state.boards.map((b) => ({ ...b, n: counts.get(b.id) || 0 }))];
  $('#boards').innerHTML = items
    .map((b) => `<li><button data-board="${esc(b.id)}" aria-current="${b.id === state.board}"><span class="name">${esc(b.name)}</span>${b.id === state.activeId ? '<span class="active-tag" title="Shortcuts save here">Active</span>' : ''}<span class="count">${b.n}</span></button></li>`)
    .join('');

  $('#category-filter').innerHTML = CATEGORIES.map(
    (c) => `<button class="chip" data-category="${c}" aria-pressed="${state.categories.has(c)}">${c}</button>`,
  ).join('');

  const tagCounts = new Map();
  for (const p of state.pins) for (const t of p.tags || []) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
  const tags = [...tagCounts].sort((a, b) => b[1] - a[1]).slice(0, 30);
  $('#tag-filter').innerHTML = tags.length
    ? tags.map(([t]) => `<button data-tag="${esc(t)}" aria-pressed="${state.tag === t}">${esc(t)}</button>`).join('')
    : '<span class="none">Tags you add show up here</span>';
}

// Where captures are written on disk, and whether Chrome currently lets us write there.
function renderFolderBox() {
  const f = state.folder;
  const pending = state.pins.filter((p) => p.synced !== true).length;
  const box = $('#folder-box');
  const pendingLine = pending ? `<br>${plural(pending, 'capture')} not written yet · <button class="link" data-folder="sync">Write now</button>` : '';
  if (state.mode !== 'folder') {
    box.innerHTML = `<p class="ok"><b>${ICONS.folder} Downloads/${ROOT}</b>Saved automatically, one subfolder per project.${pendingLine}</p><button class="btn" data-folder="show">Show in folder</button><button class="link small" data-folder="pick">Use a different folder…</button>`;
  } else if (f.state === 'none' || f.state === 'prompt' || f.state === 'denied') {
    box.innerHTML = `<p><b>${ICONS.folder} ${esc(f.name || 'Your folder')}</b>Chrome needs your OK to write here again${pending ? ` (${pending} waiting)` : ''}.</p><button class="btn primary" data-folder="reconnect">Reconnect folder</button><button class="link small" data-folder="downloads">Save to Downloads/${ROOT} instead</button>`;
  } else {
    box.innerHTML = `<p class="ok"><b>${ICONS.folder} ${esc(f.name)}</b>Connected · saved automatically${pendingLine}</p><button class="link small" data-folder="pick">Change folder</button><button class="link small" data-folder="downloads">Save to Downloads/${ROOT} instead</button>`;
  }
}

function renderToolbar() {
  const board = state.boards.find((b) => b.id === state.board);
  $('#board-title').textContent = board ? board.name : 'All references';
  $('#board-subtitle').innerHTML = board
    ? `${board.id === state.activeId ? '<span class="badge-active">Active project</span>' : '<button class="link small" id="set-active">Set as active project</button>'}<button class="folder-path" id="show-project" title="Show in folder">${ICONS.folder} ${esc(where(board))}</button>`
    : '';
  $('#board-actions').hidden = !board || board.id === db.DEFAULT_BOARD.id;
  $('#own-tokens').textContent = board?.ownTokens ? 'Your tokens ✓' : 'Your tokens';
  const build = $('#build');
  build.hidden = !board;
  build.disabled = !state.pins.some((p) => p.boardId === board?.id);
  document.body.classList.toggle('selecting', state.selecting);
  $('#select-bar').hidden = !state.selecting;
  $('#toggle-select').hidden = state.selecting;
  $('#selected-count').textContent = `${state.selected.length} selected`;
  $('#delete-selected').disabled = state.selected.length === 0;
  const gen = $('#generate');
  gen.disabled = state.selecting ? state.selected.length === 0 : visiblePins().length === 0;
  gen.textContent = state.selecting && state.selected.length ? `Export ${state.selected.length} selected` : 'Export';
}

function systemLine(p) {
  const sys = siteOf(p);
  if (!sys?.colors) return '';
  const parts = [plural(sys.colors.length, 'color'), plural(sys.typography?.families?.length || 0, 'font')];
  if (sys.spacing?.base) parts.push(`${sys.spacing.base}px grid`);
  if (sys.components?.buttons?.length) parts.push(plural(sys.components.buttons.length, 'button style'));
  return `<div class="sysline">${esc(parts.join(' · '))}</div>`;
}

function motionLine(p) {
  const m = p.motionAnalysis || analyzeMotion(p.motion);
  return `<div class="sysline">${esc(`${plural(m.effects.length, 'effect')} measured · ${plural((p.frames || []).length, 'key frame')}`)}</div>`;
}

function cardHtml(p) {
  const order = state.selected.indexOf(p.id);
  const swatches = (p.analysis?.palette || []).slice(0, 8).map((c) => `<i style="background:${esc(c.hex)}"></i>`).join('');
  const kind = KIND_LABEL[p.kind] || 'Screenshot';
  return `
    <article class="card ${order >= 0 ? 'selected' : ''}" data-id="${esc(p.id)}">
      <span class="check" aria-hidden="true">${order >= 0 ? order + 1 : ''}</span>
      ${p.designMd ? '<span class="attached" title="DESIGN.md attached">DESIGN.md</span>' : ''}
      ${p.thumb ? `<div class="thumb"><img src="${esc(safeImg(p.thumb))}" alt="" loading="lazy">${p.kind === 'recording' ? `<span class="rec-badge">${ICONS.play} ${(p.duration / 1000).toFixed(1)}s</span>` : ''}</div>` : ''}
      <div class="body">
        <h2 class="title"><button class="card-open" ${state.selecting ? `aria-pressed="${order >= 0}"` : ''}>${esc(p.title)}</button></h2>
        ${p.note ? `<div class="note">${esc(p.note)}</div>` : ''}
        ${swatches ? `<div class="swatches" aria-hidden="true">${swatches}</div>` : ''}
        ${p.kind === 'recording' ? motionLine(p) : systemLine(p)}
        ${p.categories?.length ? `<div class="cats">${p.categories.map((c) => `<span class="tag">${esc(c)}</span>`).join('')}</div>` : ''}
        <div class="meta">
          ${safeHttp(p.favicon) ? `<img src="${esc(p.favicon)}" alt="">` : ''}
          <span>${esc(p.hostname)}</span>
          <span class="kind">${p.synced === false ? '<span class="unsynced"><i aria-hidden="true"></i>Not written</span> · ' : ''}${kind}</span>
        </div>
      </div>
      <button class="trash" data-delete aria-label="Delete “${esc(p.title)}”" title="Delete">${ICONS.trash}</button>
    </article>`;
}

function renderGrid() {
  const pins = visiblePins();
  $('#grid').innerHTML = pins.map(cardHtml).join('');
  const empty = $('#empty');
  empty.hidden = pins.length > 0;
  $('h2', empty).textContent = state.pins.length ? 'Nothing matches these filters' : 'No references yet';
  // After a dialog closes, the grid is often redrawn: keep focus on the same card.
  if (state.focusAfterRender && (document.activeElement === document.body || !document.activeElement)) {
    const el = $(state.focusAfterRender);
    if (el) {
      el.focus();
      state.focusAfterRender = null;
    }
  }
}

function toast(text, action) {
  const t = $('#toast');
  const btn = $('button', t);
  $('span', t).textContent = text;
  $('#live').textContent = text; // read out by screen readers
  btn.hidden = !action;
  if (action) {
    btn.textContent = action.label;
    btn.onclick = () => {
      t.hidden = true;
      action.run();
    };
  }
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), action ? 6000 : 2200);
}

// A small in-page dialog instead of the browser's prompt() / confirm().
// Resolves to the typed value (input) or true (confirm), or null when cancelled.
function ask({ title, text = '', input = null, confirm = 'OK', danger = false }) {
  const dlg = $('#ask');
  dlg.innerHTML = `
    <form method="dialog" class="ask">
      <h2 id="ask-title">${esc(title)}</h2>
      ${text ? `<p>${esc(text)}</p>` : ''}
      ${input ? `<label class="field"><span>${esc(input.label)}</span><input class="input" name="value" value="${esc(input.value || '')}" placeholder="${esc(input.placeholder || '')}" required maxlength="${input.max || 80}" autocomplete="off"></label>` : ''}
      <div class="ask-actions">
        <button type="button" class="btn" data-cancel>Cancel</button>
        <button class="btn ${danger ? 'danger-fill' : 'primary'}" value="ok">${esc(confirm)}</button>
      </div>
    </form>`;
  dlg.setAttribute('aria-labelledby', 'ask-title');
  const before = document.activeElement;
  return new Promise((resolve) => {
    $('[data-cancel]', dlg).onclick = () => dlg.close('');
    dlg.onclose = () => {
      before?.focus?.();
      resolve(dlg.returnValue === 'ok' ? (input ? $('[name=value]', dlg).value.trim() : true) : null);
    };
    dlg.returnValue = '';
    dlg.showModal();
    $('[name=value]', dlg)?.select();
  });
}

// A still can't show motion: if a reference is about motion and its site has no
// recording, say so before building or downloading. Resolves true to go ahead.
async function okWithoutRecordings(pins, confirm) {
  const missing = motionWithoutRecording(pins);
  if (!missing.length) return true;
  const names = missing.slice(0, 3).map((p) => `“${p.title}”`).join(', ') + (missing.length > 3 ? ` and ${missing.length - 3} more` : '');
  return !!(await ask({
    title: `${missing.length === 1 ? 'A reference about motion has' : `${missing.length} references about motion have`} no recording`,
    text: `${names}: Claude can't see movement in a screenshot. Record it on the site (Ctrl+Shift+E, or "Record this area" when saving), or go ahead without it.`,
    confirm,
  }));
}

// Writing media to disk happens in the background worker (downloads or the chosen folder).
const persist = (id) => chrome.runtime.sendMessage({ type: 'persistPin', id }).then((r) => r?.synced).catch(() => false);
const unpersist = (pin) => chrome.runtime.sendMessage({ type: 'unpersistPin', downloads: pin.downloads, files: pin.files }).catch(() => {});
const where = (board) => (state.mode === 'folder' ? `${state.folder.name || 'your folder'}/${board.folder}` : `Downloads/${ROOT}/${board.folder}`);

// Deletes right away and offers Undo, so a mistake is one click to fix.
async function removePins(ids) {
  // Keep the full records (with screenshots and videos) in memory for Undo.
  const removed = [];
  for (const id of ids) {
    const p = await db.getPinFull(id);
    if (p) removed.push(p);
  }
  if (!removed.length) return;
  for (const p of removed) {
    await db.deletePin(p.id);
    await unpersist(p);
  }
  state.selected = state.selected.filter((id) => !ids.includes(id));
  await load();
  toast(`Deleted ${removed.length === 1 ? `"${removed[0].title}"` : `${removed.length} references`}`, {
    label: 'Undo',
    run: async () => {
      for (const p of removed) {
        await db.savePin({ ...p, downloads: undefined, synced: false });
        await persist(p.id);
      }
      await load();
    },
  });
}

function download(name, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Puts focus back where it was when a dialog closes (and again after the grid is redrawn).
function returnFocusOnClose(dlg, selector) {
  dlg.addEventListener(
    'close',
    () => {
      state.focusAfterRender = selector;
      const el = $(selector);
      if (el) el.focus();
    },
    { once: true },
  );
}

// role="tablist" keyboard support: ←/→ (and Home/End) move between tabs.
function tabKey(e, tabs, current) {
  const keys = { ArrowRight: 1, ArrowLeft: -1 };
  if (!(e.key in keys) && e.key !== 'Home' && e.key !== 'End') return null;
  e.preventDefault();
  const i = tabs.indexOf(current);
  if (e.key === 'Home') return tabs[0];
  if (e.key === 'End') return tabs[tabs.length - 1];
  return tabs[(i + keys[e.key] + tabs.length) % tabs.length];
}

/* ---------- Sidebar & toolbar events ---------- */

$('#boards').onclick = (e) => {
  const b = e.target.closest('[data-board]');
  if (!b) return;
  state.board = b.dataset.board;
  render();
};

$('#new-board').onclick = async () => {
  const name = await ask({ title: 'New project', text: 'It becomes a folder, and shortcuts save into it.', input: { label: 'Project name' }, confirm: 'Create project' });
  if (!name) return;
  const board = await db.createBoard(name);
  state.board = board.id;
  await chrome.storage.local.set({ activeProjectId: board.id });
  await load();
  toast(`“${board.name}” is now the active project`);
};

// The project's own tokens.css: Build and Export compare the reference tokens with it.
$('#own-tokens').onclick = () => {
  const board = state.boards.find((b) => b.id === state.board);
  if (!board) return;
  const dlg = $('#ask');
  dlg.classList.add('tokens');
  dlg.innerHTML = `
    <form method="dialog" class="ask">
      <h2 id="ask-title">Your project’s tokens</h2>
      <p>Paste your <code>tokens.css</code> (or any CSS with <code>--variables</code>). Build and Export then add <code>tokens.diff.md</code>: which reference tokens you already have, which are new, and which conflict with yours.</p>
      <textarea class="input code" name="tokens" spellcheck="false" aria-label="Your tokens.css" placeholder=":root {&#10;  --color-primary: #f3b44a;&#10;  --font-sans: &quot;General Sans&quot;, sans-serif;&#10;}">${esc(board.ownTokens || '')}</textarea>
      <div class="ask-actions">
        ${board.ownTokens ? '<button type="button" class="btn" data-clear>Remove</button><span class="spacer"></span>' : ''}
        <button type="button" class="btn" data-cancel>Cancel</button>
        <button class="btn primary" value="ok">Save</button>
      </div>
    </form>`;
  dlg.setAttribute('aria-labelledby', 'ask-title');
  const before = document.activeElement;
  const done = async (text) => {
    await db.updateBoard(board, { ownTokens: text });
    await load();
    toast(text ? 'Saved. Build or Export adds tokens.diff.md' : 'Removed your tokens');
  };
  $('[data-cancel]', dlg).onclick = () => dlg.close('');
  $('[data-clear]', dlg)?.addEventListener('click', () => {
    dlg.close('');
    done('');
  });
  dlg.onclose = () => {
    dlg.classList.remove('tokens');
    before?.focus?.();
    if (dlg.returnValue === 'ok') done($('[name=tokens]', dlg).value.trim().slice(0, 50000));
  };
  dlg.returnValue = '';
  dlg.showModal();
  $('[name=tokens]', dlg).focus();
};

$('#rename-board').onclick = async () => {
  const board = state.boards.find((b) => b.id === state.board);
  const name = await ask({ title: 'Rename project', text: `The folder keeps its name (${board.folder}).`, input: { label: 'Project name', value: board.name }, confirm: 'Rename' });
  if (!name) return;
  await db.renameBoard(board, name);
  await load();
};

$('#delete-board').onclick = async () => {
  const board = state.boards.find((b) => b.id === state.board);
  const ok = await ask({ title: `Delete “${board.name}”?`, text: 'Its references move to the Inbox, and their files move to the Inbox folder.', confirm: 'Delete project', danger: true });
  if (!ok) return;
  const moved = await db.deleteBoard(board.id);
  if (state.activeId === board.id) await chrome.storage.local.set({ activeProjectId: db.DEFAULT_BOARD.id });
  state.board = 'all';
  await load();
  if (!moved.length) return toast(`Deleted “${board.name}”`);
  toast(`Moving ${plural(moved.length, 'reference')} to the Inbox…`);
  for (const id of moved) await persist(id); // moves their files too
  await load();
  toast(`Deleted “${board.name}”. Its references are in the Inbox.`);
};

$('#category-filter').onclick = (e) => {
  const c = e.target.closest('[data-category]')?.dataset.category;
  if (!c) return;
  state.categories.has(c) ? state.categories.delete(c) : state.categories.add(c);
  render();
};

$('#tag-filter').onclick = (e) => {
  const t = e.target.closest('[data-tag]')?.dataset.tag;
  if (!t) return;
  state.tag = state.tag === t ? null : t;
  render();
};

$('#search').oninput = (e) => {
  state.query = e.target.value;
  renderGrid();
  renderToolbar();
};

$('#toggle-select').onclick = () => {
  state.selecting = true;
  render();
};
$('#cancel-select').onclick = () => {
  state.selecting = false;
  state.selected = [];
  render();
};
$('#delete-selected').onclick = () => removePins([...state.selected]);
$('#select-all').onclick = () => {
  for (const p of visiblePins()) if (!state.selected.includes(p.id)) state.selected.push(p.id);
  render();
};

// Inline onerror handlers are blocked by the extension CSP, so drop broken favicons here.
$('#grid').addEventListener('error', (e) => e.target.matches?.('.meta img') && e.target.remove(), true);

$('#grid').onclick = (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  const id = card.dataset.id;
  if (e.target.closest('[data-delete]')) return removePins([id]);
  if (state.selecting) {
    const i = state.selected.indexOf(id);
    i >= 0 ? state.selected.splice(i, 1) : state.selected.push(id);
    state.focusAfterRender = `.card[data-id="${CSS.escape(id)}"] .card-open`;
    render();
  } else {
    openDetail(id);
  }
};

$('#generate').onclick = () => {
  const pins = state.selecting
    ? state.selected.map((id) => state.pins.find((p) => p.id === id)).filter(Boolean)
    : visiblePins().slice().reverse();
  openExport(pins);
};

// Phone views need access to the sites you save from: ask when it's switched on.
const phoneToggle = $('#phone-view');
(async () => {
  const { phoneView } = await chrome.storage.local.get('phoneView');
  phoneToggle.checked = !!phoneView && (await chrome.permissions.contains({ origins: ['<all_urls>'] }));
})();
phoneToggle.onchange = async () => {
  if (!phoneToggle.checked) {
    await chrome.storage.local.set({ phoneView: false });
    await chrome.permissions.remove({ origins: ['<all_urls>'] }).catch(() => {});
    return toast('Phone views are off');
  }
  const granted = await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
  phoneToggle.checked = granted;
  await chrome.storage.local.set({ phoneView: granted });
  toast(granted ? 'Each page or section you save now gets a phone view (390px) too' : 'Phone views need access to sites; nothing changed');
};

$('#export').onclick = async () => {
  toast('Preparing the backup…');
  const data = await db.exportAll();
  download(`refboard-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data), 'application/json');
};
$('#import').onclick = () => $('#import-file').click();
$('#import-file').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const { added, skipped } = await db.importAll(JSON.parse(await file.text()));
    await load();
    toast(`Imported ${plural(added, 'reference')}${skipped ? ` (${skipped} already on the board, left as they are)` : ''}`);
  } catch (err) {
    toast(`Import failed: ${err.message}`);
  }
  e.target.value = '';
};

/* ---------- Folder, active project, build ---------- */

// Needs a click (user gesture). Returns true when Refboard can write to the chosen folder.
async function ensureFolder({ pick = false } = {}) {
  let status = await folderStatus();
  if (pick || status.state === 'none') {
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: 'refboard', mode: 'readwrite', startIn: 'documents' });
    } catch {
      return false; // cancelled
    }
    await setRoot(handle);
    status = await folderStatus();
  }
  if (status.state !== 'granted') status = { state: await requestAccess() };
  return status.state === 'granted';
}

async function syncPending() {
  const pending = (await db.listPins()).filter((p) => p.synced !== true);
  let n = 0;
  for (const p of pending) if (await persist(p.id)) n++;
  return n;
}

$('#folder-box').onclick = async (e) => {
  const act = e.target.closest('[data-folder]')?.dataset.folder;
  if (!act) return;
  if (act === 'show') return chrome.runtime.sendMessage({ type: 'showInFolder', boardId: state.board !== 'all' ? state.board : null });
  const before = { mode: state.mode, root: await getRoot() };
  if (act === 'downloads') {
    await db.setSetting('storageMode', 'downloads');
  } else if (act !== 'sync') {
    if (!(await ensureFolder({ pick: act === 'pick' }))) return toast('Folder not connected');
    await db.setSetting('storageMode', 'folder');
  }
  // A new place to save: write every capture there, not only new ones.
  const root = await getRoot();
  const mode = await db.getStorageMode();
  const sameRoot = before.root && root && (await before.root.isSameEntry(root).catch(() => false));
  if (act !== 'sync' && (mode !== before.mode || (mode === 'folder' && !sameRoot))) await db.markAllUnsynced();
  await load();
  const pending = state.pins.filter((p) => p.synced !== true).length;
  toast(pending ? `Writing ${plural(pending, 'capture')}…` : 'Writing captures…');
  const n = await syncPending();
  await load();
  toast(n ? `Wrote ${plural(n, 'capture')}` : state.mode === 'folder' ? `Saving to ${state.folder.name}` : `Saving to Downloads/${ROOT}`);
};

$('.toolbar').addEventListener('click', async (e) => {
  if (e.target.closest('#show-project')) {
    const r = await chrome.runtime.sendMessage({ type: 'showInFolder', boardId: state.board });
    if (r && !r.ok) toast(r.error);
    return;
  }
  if (e.target.closest('#set-active')) {
    await chrome.storage.local.set({ activeProjectId: state.board });
    await load();
    toast('Shortcuts now save to this project');
  }
});

$('#build').onclick = async () => {
  let board = state.boards.find((b) => b.id === state.board);
  if (!board) return;
  if (state.mode === 'folder' && !(await ensureFolder())) return toast('Reconnect the folder first, or use Export');
  if (!board.brief && !state.pins.some((x) => x.boardId === board.id && !x.phoneOf && x.note?.trim())) {
    const line = await ask({
      title: 'One line for Claude',
      text: 'None of these references has a note. What should Claude take from them, and what should it ignore?',
      input: { label: 'In one line', placeholder: 'e.g. copy the ring and the wipe, ignore the colours', max: 300 },
      confirm: 'Build',
    });
    if (!line) return;
    await db.updateBoard(board, { brief: line });
    board = { ...board, brief: line };
  }
  if (!(await okWithoutRecordings(state.pins.filter((x) => x.boardId === board.id), 'Build anyway'))) return;
  const btn = $('#build');
  btn.disabled = true;
  btn.textContent = 'Building…';
  try {
    for (const p of state.pins.filter((x) => x.boardId === board.id && x.synced !== true)) await persist(p.id);
    const pins = (await db.listPins()).filter((p) => p.boardId === board.id);
    const files = buildProjectFiles(board, pins, { appVersion: APP_VERSION });
    if (state.mode === 'folder') {
      await writeProjectFiles(board, files);
    } else {
      const urls = files.map((f) => ({ filename: downloadPath(board.folder, f.name), url: URL.createObjectURL(new Blob([f.data], { type: mimeFor(f.name) })) }));
      const ids = await downloadFiles(urls);
      urls.forEach((u) => setTimeout(() => URL.revokeObjectURL(u.url), 5000));
      await chrome.storage.local.set({ [`lastDownload:${board.id}`]: ids[urls[0].filename] });
    }
    await load();
    toast(`Built ${files.length} files in ${where(board)}`, state.mode === 'folder' ? undefined : { label: 'Show in folder', run: () => chrome.runtime.sendMessage({ type: 'showInFolder', boardId: board.id }) });
  } catch (err) {
    toast(`Build failed: ${err.message}`);
  } finally {
    btn.textContent = 'Build files';
    renderToolbar();
  }
};

/* ---------- Sharing: project ZIPs and project folders ---------- */

// Adds shared projects to the board, then writes their files where this Refboard saves.
async function importProjects(projects, { inPlace = async () => false } = {}) {
  if (!projects.length) return toast('No Refboard project there. A shared project has a refboard.json (Export and Build files write one).');
  const results = [];
  for (const project of projects) {
    try {
      results.push(await importProject(project, { inPlace: await inPlace(project) }));
    } catch (err) {
      results.push({ error: err.message });
    }
  }
  const ok = results.filter((r) => !r.error);
  if (ok.length === 1) state.board = ok[0].boardId;
  await load();
  const pending = state.pins.filter((p) => p.synced !== true).length;
  if (pending) {
    toast(`Writing ${plural(pending, 'capture')}…`);
    await syncPending();
    await load();
  }
  const added = ok.reduce((n, r) => n + r.added, 0);
  const updated = ok.reduce((n, r) => n + r.updated, 0);
  const what = [`${added} new`, updated && `${updated} updated`].filter(Boolean).join(', ');
  const failed = results.find((r) => r.error);
  if (!ok.length) return toast(`Import failed: ${failed.error}`);
  toast(`${ok.length === 1 ? `“${ok[0].name}”` : plural(ok.length, 'project')}: ${what}${added + updated ? '' : ' (already up to date)'}${failed ? `. ${failed.error}` : ''}`);
}

// A project folder from a teammate or a Git repo, a folder of projects, or your own
// Refboard folder after Chrome data was cleared. Opening it again later (after a
// git pull) adds new references and the sharer's edits.
$('#open-folder').onclick = async () => {
  let dir;
  try {
    dir = await window.showDirectoryPicker({ id: 'refboard-open', mode: 'read', startIn: 'documents' });
  } catch {
    return; // cancelled
  }
  const root = state.mode === 'folder' && state.folder.state === 'granted' ? await getRoot() : null;
  // A project folder inside the folder Refboard saves to: index it, don't copy it.
  const inPlace = async (project) => {
    if (!root || !project.dir) return false;
    const path = await root.resolve(project.dir).catch(() => null);
    return path?.length === 1;
  };
  toast('Reading the folder…');
  await importProjects(await projectsInFolder(dir), { inPlace });
};

$('#import-zip').onclick = () => $('#import-zip-file').click();
$('#import-zip-file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    toast('Reading the ZIP…');
    await importProjects(projectsInZip(await readZip(file)));
  } catch (err) {
    toast(`Import failed: ${err.message}`);
  }
};

/* ---------- Detail dialog ---------- */

function kvTable(obj) {
  const rows = Object.entries(obj || {}).filter(([, v]) => v);
  if (!rows.length) return '';
  return `<table class="kv">${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td><code>${esc(v)}</code></td></tr>`).join('')}</table>`;
}

// Collapsible gray card, styled after the DESIGN.md Inspector sections.
function section(title, count, body, open = true) {
  if (!body) return '';
  return `<details class="section" ${open ? 'open' : ''}><summary>${esc(title)}<span class="count">${esc(count)}</span></summary><div class="section-body">${body}</div></details>`;
}

const pills = (items) => `<div class="pills">${items.map((t) => `<span class="pill">${esc(t)}</span>`).join('')}</div>`;
const sub = (t) => `<div class="sub">${esc(t)}</div>`;
const LEGACY_ROLES = { background: 'Background', text: 'Text', border: 'Border' };

function colorsSection(colors = []) {
  const rows = colors
    .map((c) => {
      const role = c.role || (c.roles || []).map((r) => LEGACY_ROLES[r] || r).join(' · ');
      return `<button class="color-row" data-copy="${esc(c.hex)}" title="Copy ${esc(c.hex)}"><i style="background:${esc(c.hex)}"></i><code>${esc(c.hex.toUpperCase())}</code>${c.token ? `<em>${esc(c.token)}</em>` : ''}<span>${esc(role)}</span></button>`;
    })
    .join('');
  return section('Colors', plural(colors.length, 'token'), rows);
}

function fontSamples(families) {
  return families
    .map((f, i) => {
      const usage = f.usage?.length ? f.usage.join(', ') : i === 0 ? 'primary' : '';
      const share = f.share !== undefined && f.share <= 100 ? ` · ${f.share}% of text` : '';
      return `<div class="font-sample"><div class="aa" style="font-family:${esc(f.stack)}">Aa</div><div class="name">${esc(f.family)}${usage ? ` (${esc(usage)})` : ''} · ${esc(f.weights.join(', '))}${share}</div></div>`;
    })
    .join('');
}

// Full typography card from a measured system.
function typographySystem(t) {
  if (!t?.families?.length) return '';
  const elements = Object.entries(t.elements || {});
  const body = [
    fontSamples(t.families),
    t.scale?.length ? sub('Size Scale') + pills(t.scale.map((s) => `${s.name} (${s.size})`)) : '',
    t.weights?.length ? sub('Weight Scale') + pills(t.weights) : '',
    t.lineHeights?.length ? sub('Line Heights') + pills(t.lineHeights.map(String)) : '',
    elements.length
      ? sub('Element Styles') + kvTable(Object.fromEntries(elements.map(([k, v]) => [k, `${v.family} ${v.size} / ${v.weight}${v.lineHeight !== 'normal' ? ` / ${v.lineHeight}` : ''}${v.transform ? ` · ${v.transform}` : ''}`])))
      : '',
  ].join('');
  return section('Typography', `${plural(t.families.length, 'font')}, ${plural(t.scale?.length || 0, 'size')}`, body);
}

// Typography card for pins saved before Refboard measured full systems.
function typographyLegacy(fonts = [], typeScale = []) {
  if (!fonts.length) return '';
  const sizes = [...new Set(typeScale.map((t) => Math.round(parseFloat(t.size))))].sort((a, b) => a - b);
  return section('Typography', `${plural(fonts.length, 'font')}, ${plural(sizes.length, 'size')}`, fontSamples(fonts) + (sizes.length ? sub('Size Scale') + pills(sizes.map((px) => `${px}px`)) : ''));
}

// Renders a captured component style as a live preview.
const SAFE_PROPS = /^(background-color|color|border|border-radius|padding|font-family|font-size|font-weight|text-transform|letter-spacing|box-shadow|text-decoration-line|height)$/;
function preview(kind, v) {
  const style = Object.entries(v.styles).filter(([k]) => SAFE_PROPS.test(k)).map(([k, val]) => `${k}:${String(val).replace(/[;"<>]/g, '')}`).join(';');
  const label = esc(v.sample || { buttons: 'Button', badges: 'Badge', links: 'Link', inputs: '', cards: '' }[kind] || '');
  if (kind === 'inputs') return `<input class="cmp-input" style="${style}" placeholder="Input" tabindex="-1" aria-hidden="true">`;
  if (kind === 'cards') return `<div class="cmp-card" style="${style}"><b>Card</b><span>${label || 'Example content'}</span></div>`;
  return `<span class="cmp-inline" style="${style}">${label}</span>`;
}

function componentsSection(c) {
  if (!c) return '';
  const groups = [['buttons', 'Buttons'], ['inputs', 'Inputs'], ['cards', 'Cards'], ['badges', 'Badges'], ['links', 'Links']].filter(([k]) => c[k]?.length);
  if (!groups.length) return '';
  const body = groups
    .map(([k, title]) => sub(title) + c[k].map((v) => `<div class="cmp">${preview(k, v)}<details><summary>${v.count} on page · styles</summary>${kvTable(v.styles)}</details></div>`).join(''))
    .join('');
  return section('Components', plural(groups.reduce((n, [k]) => n + c[k].length, 0), 'variant'), body);
}

function shadowsSection(shadows = []) {
  if (!shadows.length) return '';
  const rows = shadows.map((s) => `<div class="shadow-row"><i style="box-shadow:${esc(s.value)}"></i><div><b>${esc(s.name)}</b><code>${esc(s.value)}</code></div></div>`).join('');
  return section('Elevation', plural(shadows.length, 'level'), rows);
}

function systemSections(sys, { open = true } = {}) {
  const sp = sys.spacing || {};
  const m = sys.motion || {};
  const l = sys.layout || {};
  return [
    colorsSection(sys.colors),
    typographySystem(sys.typography),
    section('Spacing', sp.base ? `${sp.base}px grid` : plural(sp.scale?.length || 0, 'value'), sp.scale?.length ? pills(sp.scale) : '', open),
    section('Border radius', plural(sys.radius?.length || 0, 'value'), sys.radius?.length ? pills(sys.radius.map((r) => `${r.value}${r.full ? ' (pill)' : ''}`)) : '', open),
    shadowsSection(sys.shadows),
    section('Motion', plural((m.durations?.length || 0) + (m.animations?.length || 0), 'token'),
      [m.durations?.length && sub('Durations') + pills(m.durations), m.easings?.length && sub('Easing') + pills(m.easings), m.animations?.length && sub('Keyframes') + pills(m.animations)].filter(Boolean).join(''), open),
    section('Layout', plural(sys.breakpoints?.length || 0, 'breakpoint'),
      [l.containerWidths?.length && sub('Container widths') + pills(l.containerWidths.map((w) => `${w}px`)), l.gridColumns?.length && sub('Grid columns') + pills(l.gridColumns.map(String)), sys.breakpoints?.length && sub('Breakpoints') + pills(sys.breakpoints.map((b) => `${b}px`))].filter(Boolean).join(''), open),
    componentsSection(sys.components),
    section('CSS variables', plural(Object.keys(sys.cssVars || {}).length, 'token'), kvTable(sys.cssVars), false),
  ].join('');
}

function sectionTab(pin) {
  const a = pin.analysis || {};
  const styles = section('Section styles', plural(Object.keys(a.keyStyles || {}).length, 'property', 'properties'), kvTable(a.keyStyles));
  const html = a.html ? section('HTML structure', `${Math.ceil(a.html.length / 1024)} KB`, `<pre>${esc(a.html)}</pre>`, false) : '';
  if (a.system) return styles + systemSections({ ...a.system, cssVars: {} }) + html;
  return (
    styles +
    colorsSection(a.palette) +
    typographyLegacy(a.fonts, a.typeScale) +
    section('Radius, shadow & motion', 'measured', kvTable({ radius: (a.radii || []).join('  ·  '), shadow: (a.shadows || [])[0], motion: (a.transitions || [])[0] })) +
    html
  );
}

function systemTab(pin) {
  const sys = siteOf(pin);
  if (!sys?.colors) {
    const a = pin.analysis || {};
    return `<p class="notice">This reference was saved with an older version of Refboard, so only a short summary was measured. Save it again to get the full design system.</p>${colorsSection(a.palette)}${typographyLegacy(a.fonts, a.typeScale)}`;
  }
  const truncated = sys.stats?.truncated ? ' Very large page, so a sample of it was scanned.' : '';
  return `<p class="summary">${esc(siteSummary(sys))}${esc(truncated)}</p>${systemSections(sys)}`;
}

function designMdTab(pin) {
  return `
    <div class="md-tools">
      <span>${pin.designMd ? `Your attached <code>${esc(pin.designMd.name)}</code> is included in Build and Export too.` : 'Generated from this site, ready for Claude Code.'}</span>
      <button class="icon-btn" data-act="copy-md" aria-label="Copy DESIGN.md" title="Copy">${ICONS.copy}</button>
      <button class="icon-btn" data-act="download-md" aria-label="Download DESIGN.md" title="Download">${ICONS.download}</button>
    </div>
    <textarea class="output md-output" readonly spellcheck="false" aria-label="DESIGN.md for ${esc(pin.hostname)}">${esc(buildSiteDesignMd(pin))}</textarea>`;
}

function detailsTab(pin) {
  return `
    <div class="source">${esc(pin.pageTitle || '')}<br><a href="${esc(safeHttp(pin.url))}" target="_blank" rel="noopener">${esc(pin.url)}</a></div>
    <label class="field"><span>Title</span><input class="input" name="title" value="${esc(pin.title)}"></label>
    <label class="field"><span>Take</span><textarea class="input" name="note" rows="3" placeholder="What to take from this, e.g. projects changing as I scroll">${esc(pin.note)}</textarea></label>
    <label class="field"><span>Ignore</span><input class="input" name="ignore" value="${esc(pin.ignore || '')}" placeholder="e.g. their colors and dark theme"></label>
    <label class="field"><span>Use it for</span><input class="input" name="useFor" value="${esc(pin.useFor || '')}" placeholder="e.g. my Work section"></label>
    <div class="field"><span id="focus-label">Focus</span><div class="chips" role="group" aria-labelledby="focus-label">${CATEGORIES.map((c) => `<button type="button" class="chip" data-cat="${c}" aria-pressed="${!!pin.categories?.includes(c)}">${c}</button>`).join('')}</div></div>
    <label class="field"><span>Tags</span><input class="input" name="tags" value="${esc((pin.tags || []).join(', '))}" placeholder="comma separated"></label>
    <label class="field"><span>Project</span><select class="input" name="board">${state.boards.map((b) => `<option value="${esc(b.id)}" ${b.id === pin.boardId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
    <div class="actions">
      <button class="btn danger" data-act="delete">${ICONS.trash} Delete</button>
      <span class="spacer"></span>
      <button class="btn" data-close>Cancel</button>
      <button class="btn primary" data-act="save">Save changes</button>
    </div>
    <div class="attach">
      <strong>Own DESIGN.md</strong> (optional): Refboard already generates one in the DESIGN.md tab. If you also have one from another tool, attach it and it will be included in Build and Export.
      <div class="row">
        ${pin.designMd ? `<span class="tag">${esc(pin.designMd.name)} · ${Math.ceil(pin.designMd.text.length / 1024)} KB</span><button class="btn" data-act="detach">Remove</button>` : '<button class="btn" data-act="attach">Attach .md file</button>'}
        <input type="file" accept=".md,.markdown,text/markdown,text/plain" hidden>
      </div>
    </div>`;
}

const videoUrls = new Map();
function videoUrl(pin) {
  if (!videoUrls.has(pin.id)) videoUrls.set(pin.id, URL.createObjectURL(pin.video));
  return videoUrls.get(pin.id);
}

const TRIGGER_LABEL = { scroll: 'On scroll', hover: 'On hover', click: 'On click', load: 'On load', loop: 'Loop', time: 'Timed' };

function motionTab(pin) {
  const m = pin.motionAnalysis || analyzeMotion(pin.motion);
  const effects = m.effects
    .map((e, i) => `
      <div class="effect">
        <div class="effect-head"><span class="trigger t-${esc(e.trigger.type)}">${esc(TRIGGER_LABEL[e.trigger.type] || e.trigger.type)}</span><b>${i + 1}. ${esc(e.what || e.name)}</b></div>
        <div class="effect-meta">${esc(e.duration ? `${e.duration}ms${e.durationSource === 'measured' ? ' (measured)' : ''}` : 'follows scroll')}${e.easing ? ` · <code>${esc(e.easing)}</code>` : ''}${e.stagger ? ` · stagger ${e.stagger}ms` : ''}${e.count > 1 ? ` · ${e.count} elements` : ''}${e.iterations === 'infinite' ? ' · loops' : ''}</div>
        <p>${esc(e.text)}</p>
        ${e.css ? `<details><summary>CSS starting point</summary><pre>${esc(e.css)}</pre></details>` : ''}
      </div>`)
    .join('');
  return `<p class="summary">${esc(m.summary)}</p>${effects || '<p class="notice">No animation was detected in the recorded area. The video and frames still show the result. Add a note describing what should happen.</p>'}
    <p class="hint-text">Measured from the live page while recording: CSS animations and transitions are exact; JavaScript-driven motion is measured every 100ms.</p>`;
}

function framesTab(pin) {
  const frames = (pin.frames || []).filter((f) => safeImg(f.image)).map((f, i) => `<figure><img src="${esc(safeImg(f.image))}" alt="Key frame ${i + 1} at ${(f.t / 1000).toFixed(1)} seconds"><figcaption>${i + 1} · ${(f.t / 1000).toFixed(1)}s</figcaption></figure>`).join('');
  return `${safeImg(pin.contactSheet) ? `<div class="sub">Contact sheet (what Claude looks at)</div><img class="sheet" src="${esc(safeImg(pin.contactSheet))}" alt="Contact sheet: all key frames in one image">` : ''}<div class="sub">Key frames</div><div class="frames">${frames || '<p class="notice">No frames.</p>'}</div>`;
}

async function openDetail(id, tab = 'details', { focusTab = false } = {}) {
  const pin = await db.getPinFull(id);
  if (!pin) return;
  const dlg = $('#detail');
  const tabs = [['details', 'Details'], pin.kind === 'element' && ['section', 'This section'], pin.kind === 'recording' && ['motion', 'Motion'], pin.kind === 'recording' && ['frames', 'Frames'], ['system', 'Design system'], ['md', 'DESIGN.md']].filter(Boolean);
  if (!tabs.some(([k]) => k === tab)) tab = 'details';
  const date = new Date(pin.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const image = safeImg(pin.image) || safeImg(pin.contactSheet) || safeImg(pin.thumb);
  dlg.setAttribute('aria-labelledby', 'detail-title');
  dlg.innerHTML = `
    <div class="modal-head">
      <div class="heading">
        <img class="logo" src="../../icons/logo.svg" alt="">
        <div><h2 id="detail-title">${esc(pin.title)}</h2><p>${{ element: 'Saved section', recording: `Recording · ${(pin.duration / 1000).toFixed(1)}s` }[pin.kind] || 'Screenshot'} · ${esc(pin.hostname)} · ${esc(date)}</p></div>
      </div>
      <div class="head-tools">
        <a class="icon-btn" href="${esc(safeHttp(pin.url))}" target="_blank" rel="noopener" aria-label="Open the site" title="Open the site">${ICONS.external}</a>
        <button class="icon-btn danger" data-act="delete" aria-label="Delete this reference" title="Delete this reference (Delete key)">${ICONS.trash}</button>
        <button class="icon-btn close" data-close aria-label="Close" title="Close">${ICONS.close}</button>
      </div>
    </div>
    <div class="modal-body detail">
      <div class="shot">${pin.kind === 'recording' && pin.video ? `<video src="${videoUrl(pin)}" ${safeImg(pin.frames?.[0]?.image) ? `poster="${esc(pin.frames[0].image)}"` : ''} controls autoplay muted loop playsinline></video>` : image ? `<img src="${esc(image)}" alt="Screenshot of ${esc(pin.title)}">` : ''}</div>
      <div class="detail-main">
        <div class="tabs detail-tabs" role="tablist" aria-label="Reference views">${tabs.map(([k, label]) => `<button role="tab" id="tab-${k}" data-tab="${k}" aria-controls="tab-panel" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}">${label}</button>`).join('')}</div>
        <div class="tab-panel" id="tab-panel" role="tabpanel" aria-labelledby="tab-${tab}">${{ details: detailsTab, section: sectionTab, motion: motionTab, frames: framesTab, system: systemTab, md: designMdTab }[tab](pin)}</div>
      </div>
    </div>`;

  dlg.onclick = async (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    const t = e.target.closest('[data-tab]');
    if (t) return openDetail(id, t.dataset.tab, { focusTab: true });
    const copy = e.target.closest('[data-copy]')?.dataset.copy;
    if (copy) {
      await navigator.clipboard.writeText(copy);
      return toast(`Copied ${copy}`);
    }
    const chip = e.target.closest('[data-cat]');
    if (chip) return chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));

    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'attach') $('input[type=file]', dlg).click();
    if (act === 'detach') {
      const fresh = await db.getPin(id);
      if (fresh) await db.savePin({ ...fresh, designMd: null });
      await load();
      openDetail(id, tab);
    }
    if (act === 'delete') {
      dlg.close();
      await removePins([id]);
    }
    if (act === 'copy-md') {
      await navigator.clipboard.writeText($('.md-output', dlg).value);
      toast('Copied DESIGN.md');
    }
    if (act === 'download-md') download(`${slug(pin.hostname, 40)}.DESIGN.md`, $('.md-output', dlg).value, 'text/markdown');
    if (act === 'save') {
      // Read the record again: the background may have updated it (for example
      // finished writing its files) while this dialog was open.
      const fresh = await db.getPin(id);
      if (!fresh) return dlg.close();
      const boardId = $('[name=board]', dlg).value;
      const moved = boardId !== fresh.boardId;
      await db.savePin({
        ...fresh,
        title: $('[name=title]', dlg).value.trim() || fresh.title,
        note: $('[name=note]', dlg).value.trim(),
        ignore: $('[name=ignore]', dlg).value.trim(),
        useFor: $('[name=useFor]', dlg).value.trim(),
        tags: $('[name=tags]', dlg).value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
        categories: [...dlg.querySelectorAll('[data-cat][aria-pressed="true"]')].map((b) => b.dataset.cat),
        boardId,
      });
      dlg.close();
      if (moved) await persist(id); // moves its files to the new project folder
      toast(moved ? 'Saved and moved to the other project' : 'Saved');
      await load();
    }
  };

  dlg.onkeydown = (e) => {
    const t = e.target.closest?.('[role="tab"]');
    if (t) {
      const next = tabKey(e, tabs.map(([k]) => k), t.dataset.tab);
      if (next) return openDetail(id, next, { focusTab: true });
    }
    // Delete key removes the reference (unless you're typing in a field).
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.target.closest('input, textarea, select')) {
      e.preventDefault();
      dlg.close();
      removePins([id]);
    }
  };

  const file = $('input[type=file]', dlg);
  if (file) {
    file.onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const fresh = await db.getPin(id);
      if (fresh) await db.savePin({ ...fresh, designMd: { name: f.name, text: await f.text() } });
      await load();
      openDetail(id, tab);
      toast(`Attached ${f.name}`);
    };
  }

  if (focusTab) $(`#tab-${tab}`, dlg)?.focus();
  if (!dlg.open) {
    returnFocusOnClose(dlg, `.card[data-id="${CSS.escape(id)}"] .card-open`);
    dlg.addEventListener(
      'close',
      () => {
        videoUrls.forEach((u) => URL.revokeObjectURL(u));
        videoUrls.clear();
      },
      { once: true },
    );
    dlg.showModal();
  }
}

/* ---------- Export dialog ---------- */

// The same files as Build files, for any set of references, plus their media, in one ZIP.
function openExport(pins) {
  const dlg = $('#generator');
  const boardIds = new Set(pins.map((p) => p.boardId));
  const oneBoard = boardIds.size === 1 ? state.boards.find((b) => b.id === [...boardIds][0]) : null;
  const hasDesignMd = pins.some((p) => p.designMd);
  const hasHtml = pins.some((p) => p.kind === 'element');
  const recordings = pins.filter((p) => p.kind === 'recording');
  const FILES = [['PROMPT.md', 'PROMPT.md'], ['DESIGN.md', 'DESIGN.md'], ['SKILL.md', 'SKILL.md'], ['tokens.css', 'tokens.css']];
  let tab = 'PROMPT.md';
  dlg.setAttribute('aria-labelledby', 'export-title');
  dlg.innerHTML = `
    <div class="modal-head">
      <div class="heading">
        <img class="logo" src="../../icons/logo.svg" alt="">
        <div><h2 id="export-title">Export or share</h2><p>${plural(pins.length, 'reference')} → one ZIP with the same files as Build, plus screenshots and key frames.</p></div>
      </div>
      <button class="icon-btn close" data-close aria-label="Close" title="Close">${ICONS.close}</button>
    </div>
    <div class="modal-body">
      <div class="gen-options">
        <label class="field project"><span>Project name</span><input class="input" name="project" placeholder="e.g. Portfolio work section" value="${esc(oneBoard && oneBoard.id !== db.DEFAULT_BOARD.id ? oneBoard.name : '')}"></label>
        <label class="field brief"><span>In one line: what should Claude take, and what should it ignore?</span><input class="input" name="brief" maxlength="300" placeholder="e.g. copy the ring and the wipe, ignore the colours" value="${esc(oneBoard?.brief || '')}"></label>
        <p class="field-error" id="export-error" role="alert" hidden></p>
        <label class="check-label"><input type="checkbox" name="site" ${new Set(pins.filter((p) => !p.phoneOf).map((p) => p.hostname)).size > 1 ? 'checked' : ''}> Each site's full design system <small>(with one site it repeats DESIGN.md)</small></label>
        <label class="check-label"><input type="checkbox" name="html" ${hasHtml ? '' : 'disabled'}> HTML of picked sections</label>
        <label class="check-label"><input type="checkbox" name="designmd" ${hasDesignMd ? 'checked' : 'disabled'}> Attached DESIGN.md files</label>
        <label class="check-label"><input type="checkbox" name="videos" ${recordings.length ? 'checked' : 'disabled'}> Videos${recordings.length ? ` (${plural(recordings.length, 'recording')}, bigger ZIP)` : ''}</label>
      </div>
      <div class="tab-bar">
        <div class="tabs" role="tablist" aria-label="Files">
          ${FILES.map(([k, label]) => `<button role="tab" id="gtab-${slug(k)}" data-tab="${k}" aria-controls="gen-panel" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}">${label}</button>`).join('')}
        </div>
        <div class="tab-tools">
          <button class="icon-btn" data-act="copy" aria-label="Copy this file" title="Copy">${ICONS.copy}</button>
          <button class="icon-btn" data-act="md" aria-label="Download this file" title="Download this file">${ICONS.download}</button>
        </div>
      </div>
      <div role="tabpanel" id="gen-panel"><textarea class="output" readonly spellcheck="false" aria-label="File preview"></textarea></div>
      <div class="use">
        <h3>Use with Claude Code</h3>
        <div class="use-row">
          <button class="btn primary" data-act="zip">${ICONS.archive} Download ZIP</button>
          <button class="btn" data-act="copy">${ICONS.copy} Copy this file</button>
          <button class="btn" data-act="md">${ICONS.download} Download this file</button>
        </div>
        <p><b>Claude Code:</b> unzip it into your project and say <code class="folder-hint"></code>, or put the folder in <code>.claude/skills/</code> so Claude uses it automatically.</p>
        <p><b>Teammates with Refboard:</b> <em>Import project ZIP…</em> on their board adds these references, with your notes, to their Refboard. Exporting again later and re-importing adds what's new.</p>
        <p class="privacy">The ZIP has the screenshots and the page text Refboard saved. Check them for private information before you share it.</p>
      </div>
    </div>`;

  const opts = () => ({
    project: $('[name=project]', dlg).value.trim(),
    includeHtml: $('[name=html]', dlg).checked,
    includeSites: $('[name=site]', dlg).checked,
    includeDesignMd: $('[name=designmd]', dlg).checked,
    includeVideos: $('[name=videos]', dlg).checked,
    brief: $('[name=brief]', dlg).value.trim(),
    appVersion: APP_VERSION,
  });
  // One project keeps its id, so a teammate who imports it again gets the same project.
  const exportBoard = (o) => {
    const name = o.project || oneBoard?.name || 'References';
    return { id: oneBoard?.id || `shared-${slug(name, 40)}`, name, folder: oneBoard?.folder || name, createdAt: oneBoard?.createdAt || Date.now(), brief: o.brief, ownTokens: oneBoard?.ownTokens };
  };
  const zipFolder = (board) => slug(board.name, 40);
  // File names inside the ZIP come from the pins themselves, not from wherever they were written.
  const exportPins = () => pins.map(({ files, downloads, ...p }) => p);
  const output = $('.output', dlg);
  const refresh = () => {
    const o = opts();
    const board = exportBoard(o);
    output.value = buildProjectFiles(board, exportPins(), o).find((f) => f.name === tab)?.data || '';
    $('#gen-panel', dlg).setAttribute('aria-labelledby', `gtab-${slug(tab)}`);
    output.setAttribute('aria-label', `Preview of ${tab}`);
    $('.folder-hint', dlg).textContent = `Read ${zipFolder(board)}/SKILL.md and follow it`;
  };

  dlg.oninput = refresh;
  dlg.onkeydown = (e) => {
    const t = e.target.closest?.('[role="tab"]');
    const next = t && tabKey(e, FILES.map(([k]) => k), t.dataset.tab);
    if (next) $(`[data-tab="${next}"]`, dlg).click();
  };
  dlg.onclick = async (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    const t = e.target.closest('[data-tab]');
    if (t) {
      tab = t.dataset.tab;
      dlg.querySelectorAll('[data-tab]').forEach((b) => {
        b.setAttribute('aria-selected', String(b === t));
        b.tabIndex = b === t ? 0 : -1;
      });
      t.focus();
      return refresh();
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'copy') {
      await navigator.clipboard.writeText(output.value);
      toast(`Copied ${tab}`);
    }
    if (act === 'md') download(tab, output.value, tab.endsWith('.css') ? 'text/css' : 'text/markdown');
    if (act === 'zip') {
      const btn = e.target.closest('[data-act]');
      // Claude needs to know what you want: one line, if no reference has a note.
      const o0 = opts();
      const err = $('#export-error', dlg);
      const fail = (field, text) => {
        err.hidden = false;
        err.textContent = text;
        $(`[name=${field}]`, dlg).focus();
      };
      if (!exportPins().some((p) => !p.phoneOf && p.note?.trim()) && !o0.brief) return fail('brief', 'Add one line first: what should Claude take from these references, and what should it ignore? None of them has a note.');
      if (!o0.project && (!oneBoard || oneBoard.id === db.DEFAULT_BOARD.id)) return fail('project', 'Give the project a name: it becomes the folder name and the title of the brief.');
      err.hidden = true;
      if (oneBoard && oneBoard.id !== db.DEFAULT_BOARD.id && o0.brief !== (oneBoard.brief || '')) await db.updateBoard(oneBoard, { brief: o0.brief });
      if (!(await okWithoutRecordings(exportPins(), 'Download anyway'))) return;
      btn.disabled = true;
      try {
        const o = opts();
        const board = exportBoard(o);
        const files = buildProjectFiles(board, exportPins(), o).map((f) => ({ name: f.name, data: f.data }));
        for (const { id } of pins) {
          const p = await db.getPinFull(id);
          if (!p) continue;
          const paths = pinPaths(p);
          const add = (rel, src) => safeImg(src) && files.push({ name: rel, data: dataUrlToBytes(src) });
          if (paths.screenshot) add(paths.screenshot, p.image);
          if (paths.contactSheet) add(paths.contactSheet, p.contactSheet);
          (paths.frames || []).forEach((rel, i) => add(rel, p.frames[i]?.image));
          if (o.includeVideos && paths.video && p.video) files.push({ name: paths.video, data: new Uint8Array(await p.video.arrayBuffer()) });
        }
        const zip = createZip(files.map((f) => ({ ...f, name: `${zipFolder(board)}/${f.name}` })));
        download(`${zipFolder(board)}.zip`, new Blob([zip], { type: 'application/zip' }));
        toast(`Exported ${plural(pins.length, 'reference')} as ${zipFolder(board)}.zip`);
      } catch (err) {
        toast(`Export failed: ${err.message}`);
      } finally {
        btn.disabled = false;
      }
    }
  };

  refresh();
  returnFocusOnClose(dlg, '#generate');
  dlg.showModal();
}

$('#version').textContent = `Refboard v${chrome.runtime.getManifest().version}`;

chrome.commands.getAll().then((cmds) => {
  for (const kbd of document.querySelectorAll('[data-shortcut]')) {
    const s = cmds.find((c) => c.name === kbd.dataset.shortcut)?.shortcut;
    kbd.textContent = s || 'not set';
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'pinsChanged') load();
});

load();
