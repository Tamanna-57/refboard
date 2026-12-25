import { listBoards, createBoard, getBoard, getPin, savePin, deletePin, uid, getStorageMode, DEFAULT_BOARD } from './lib/db.js';
import { downloadFiles, downloadPath, removeDownloads, showInFolder, ROOT } from './lib/downloads.js';
import { pinPaths } from './lib/paths.js';
import { crop, thumbnail } from './lib/images.js';

const BOARD_URL = chrome.runtime.getURL('src/board/board.html');
const OFFSCREEN_URL = 'src/offscreen/offscreen.html';
const MAX_RECORDING_MS = 60000;

// Chrome allows about two screenshots per second, and a tab that was only just
// shown may not be painted yet ("image readback failed"): wait and retry instead of failing.
async function captureTab(windowId) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    } catch (err) {
      if (attempt >= 3 || !/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|image readback failed/i.test(String(err?.message || err))) throw err;
      await new Promise((r) => setTimeout(r, 550));
    }
  }
}

/* ---------- projects ---------- */

async function activeProjectId() {
  const { activeProjectId: id, lastBoardId } = await chrome.storage.local.get(['activeProjectId', 'lastBoardId']);
  const boards = await listBoards();
  return boards.find((b) => b.id === (id || lastBoardId))?.id || DEFAULT_BOARD.id;
}

// A project id from a message: '__new:<name>' creates the project; anything
// that isn't an existing project falls back to the active one.
async function resolveBoardId(value) {
  if (typeof value === 'string' && value.startsWith('__new:')) {
    const board = await createBoard(value.slice(6));
    await chrome.storage.local.set({ activeProjectId: board.id });
    return board.id;
  }
  if (value && (await listBoards()).some((b) => b.id === value)) return value;
  return activeProjectId();
}

/* ---------- offscreen document (recording + writing files) ---------- */

let creating = null;
async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existing.length) return;
  creating ||= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: ['USER_MEDIA', 'BLOBS'],
      justification: 'Record the selected area of the tab and save captures into the folder you chose.',
    })
    .catch((err) => {
      if (!/single offscreen/i.test(String(err))) throw err;
    })
    .finally(() => (creating = null));
  await creating;
}

async function offscreen(msg) {
  await ensureOffscreen();
  return chrome.runtime.sendMessage({ ...msg, target: 'offscreen' });
}

async function offscreenOpen() {
  return (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
}

/* ---------- writing files to disk ---------- */

// 'downloads' (default): Downloads/Refboard/<Project>/…   'folder': a folder the user picked.
const storageMode = getStorageMode;

// Writes a pin's media (screenshot / video / frames) into its project folder.
async function persistPin(id) {
  try {
    const pin = await getPin(id);
    if (!pin) return false;
    if ((await storageMode()) === 'folder') return !!(await offscreen({ type: 'syncPin', id }))?.synced;
    const board = await getBoard(pin.boardId);
    const { urls = [] } = (await offscreen({ type: 'blobUrls', id })) || {};
    try {
      const ids = await downloadFiles(urls.map((u) => ({ filename: downloadPath(board.folder, u.rel), url: u.url })));
      const fresh = await getPin(id);
      if (!fresh) return removeDownloads(ids).then(() => false); // deleted meanwhile
      // Moved to another project or renamed: remove the old copies, now that the new ones exist.
      if (urls.length) await removeDownloads(Object.fromEntries(Object.entries(fresh.downloads || {}).filter(([name]) => !(name in ids))));
      await savePin({ ...fresh, files: { ...pinPaths(fresh), folder: board.folder }, downloads: ids, synced: true });
      const first = Object.values(ids)[0];
      if (first) await chrome.storage.local.set({ [`lastDownload:${board.id}`]: first, lastDownloadId: first });
      chrome.runtime.sendMessage({ type: 'pinsChanged' }).catch(() => {});
      return true;
    } finally {
      offscreen({ type: 'revoke', urls: urls.map((u) => u.url) }).catch(() => {});
    }
  } catch (err) {
    console.warn('Could not write files', err);
    const pin = await getPin(id);
    if (pin) await savePin({ ...pin, synced: false });
    return false;
  }
}

async function unpersistPin({ downloads, files }) {
  if (downloads) await removeDownloads(downloads);
  if (files && (await storageMode()) === 'folder') await offscreen({ type: 'removePinFiles', pin: { files } }).catch(() => {});
}

async function whereSaved(board) {
  if ((await storageMode()) === 'folder') return `your folder/${board.folder}`;
  return `Downloads/${ROOT}/${board.folder}`;
}

/* ---------- phone view ---------- */

// "Save a phone view too" (board → settings): after a page or section is saved,
// open the same page in a 390px-wide window, measure it and save that screenshot
// as a linked reference. Needs host access, which the user grants once (optional).
const PHONE = { width: 390, height: 844 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function phoneViewOn() {
  const { phoneView } = await chrome.storage.local.get('phoneView');
  return !!phoneView && (await chrome.permissions.contains({ origins: ['<all_urls>'] }));
}

async function waitForLoad(tabId, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await chrome.tabs.get(tabId)).status === 'complete') return;
    await wait(200);
  }
}

async function capturePhoneView(pin, returnTo) {
  if (pin.phoneOf || !/^https?:/.test(pin.url || '') || !(await phoneViewOn())) return null;
  const win = await chrome.windows.create({ url: pin.url, type: 'popup', width: PHONE.width + 16, height: PHONE.height + 90, focused: true });
  const tabId = win.tabs[0].id;
  try {
    await waitForLoad(tabId);
    // Make the page area exactly 390 CSS px wide, whatever the window frame adds.
    const [{ result: inner }] = await chrome.scripting.executeScript({ target: { tabId }, func: () => innerWidth });
    if (inner !== PHONE.width) {
      const w = await chrome.windows.get(win.id);
      await chrome.windows.update(win.id, { width: w.width + PHONE.width - inner });
    }
    await wait(1500); // web fonts, entrance animations
    await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/scenes.js', 'src/content/analyze.js'] });
    const selector = pin.kind === 'element' ? pin.analysis?.selector : null;
    const [{ result: spot }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (sel) => {
        const el = sel && document.querySelector(sel);
        if (el) el.scrollIntoView({ block: 'start', behavior: 'instant' });
        return { found: !!el, viewport: { width: innerWidth, height: innerHeight } };
      },
      args: [selector],
    });
    await wait(700);
    const [{ result: data }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (sel) => {
        const el = sel && document.querySelector(sel);
        const d = el ? window.__refboardAnalyze.element(el) : window.__refboardAnalyze.page();
        const r = el?.getBoundingClientRect();
        return { ...d, rect: r ? { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.min(r.width, innerWidth), height: Math.min(r.bottom, innerHeight) - Math.max(0, r.top) } : null };
      },
      args: [spot.found ? selector : null],
    });
    let image = await chrome.tabs.captureVisibleTab(win.id, { format: 'png' });
    if (data.rect && data.rect.height > 40) image = await crop(image, data.rect, spot.viewport);
    const { rect, viewport, ...rest } = data;
    return await storePin({
      ...rest,
      kind: pin.kind,
      title: `Phone view: ${pin.title}`,
      board: pin.boardId,
      image,
      phoneOf: pin.id,
      phoneWidth: spot.viewport.width,
      categories: pin.categories || [],
      tags: [...new Set([...(pin.tags || []), 'phone'])],
      source: 'phone',
    });
  } catch (err) {
    console.warn('Phone view failed', err);
    return null;
  } finally {
    await chrome.windows.remove(win.id).catch(() => {});
    if (returnTo) await chrome.windows.update(returnTo, { focused: true }).catch(() => {});
  }
}

// After a save; never makes the save itself fail or wait.
function phoneViewLater(pin, windowId) {
  phoneViewOn().then((on) => on && capturePhoneView(pin, windowId)).catch(() => {});
}

/* ---------- saving ---------- */

async function storePin(input) {
  const boardId = await resolveBoardId(input.board);
  const { board, ...rest } = input;
  const pin = {
    id: uid(),
    createdAt: Date.now(),
    categories: [],
    tags: [],
    note: '',
    designMd: null,
    ...rest,
    boardId,
    thumb: input.image ? await thumbnail(input.image) : null,
  };
  await savePin(pin);
  chrome.runtime.sendMessage({ type: 'pinsChanged' }).catch(() => {});
  pin.synced = await persistPin(pin.id);
  return pin;
}

async function injectAnalyzer(tabId) {
  // scenes.js first: analyze.js and motion.js use it to describe scroll behaviour.
  await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/scenes.js', 'src/content/analyze.js'] });
}

// After the extension is reloaded or updated, tabs that were already open keep
// the old version's globals and leftover UI, which blocked the new picker from
// starting. Clear all of that before every injection.
function resetPage() {
  try {
    window.__refboardTeardown?.();
  } catch {}
  document.querySelectorAll('refboard-picker, refboard-toast').forEach((n) => n.remove());
  window.__refboardPickerActive = false;
  delete window.__refboardTeardown;
  delete window.__refboardAnalyze;
  delete window.__refboardScenes;
}

async function injectUi(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/ui-theme.js'] });
}

async function startPicker(tabId, mode = 'save') {
  await chrome.scripting.executeScript({ target: { tabId }, func: resetPage });
  await injectAnalyzer(tabId);
  await injectUi(tabId);
  await chrome.scripting.executeScript({ target: { tabId }, func: (m) => (window.__refboardPickerMode = m), args: [mode] });
  await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/picker.js'] });
}

async function savePage(tabId, windowId, fields) {
  // Remove any open picker/panel first so it doesn't end up in the screenshot.
  await chrome.scripting.executeScript({ target: { tabId }, func: resetPage });
  await injectAnalyzer(tabId);
  const shot = await captureTab(windowId);
  const [{ result: data }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => window.__refboardAnalyze.page(),
  });
  // Leave the page's scrollbars out of the screenshot (a strip of up to 30px on
  // the right or bottom; anything bigger is the page's own layout, not a scrollbar).
  const { viewport: v, ...rest } = data;
  const bar = (full, inner) => full - inner > 0 && full - inner <= 30;
  const width = v && bar(v.width, v.clientWidth) ? v.clientWidth : v?.width;
  const height = v && bar(v.height, v.clientHeight) ? v.clientHeight : v?.height;
  const image = v && (width < v.width || height < v.height) ? await crop(shot, { x: 0, y: 0, width, height }, v) : shot;
  return storePin({ ...rest, ...fields, kind: 'page', title: fields.title || data.title, image });
}

// Ctrl/Cmd+Shift+S: save the visible screen straight into the active project.
async function quickScreenshot(tab) {
  const pin = await savePage(tab.id, tab.windowId, { source: 'shortcut' });
  phoneViewLater(pin, tab.windowId);
  const board = await getBoard(pin.boardId);
  await toast(tab.id, { text: `Screenshot saved to ${board.name}`, pinId: pin.id, sub: pin.synced ? await whereSaved(board) : 'Saved in Chrome; open the board to write it to your folder', folder: pin.synced });
}

/* ---------- on-page toast after a shortcut capture ---------- */

function pageToast({ text, pinId, sub, folder, askNote }) {
  document.querySelectorAll('refboard-toast').forEach((n) => n.remove());
  const ui = window.__refboardUi || { css: '' };
  const host = document.createElement('refboard-toast');
  host.style.cssText = 'all: initial; position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;';
  // Closed, so the page's own scripts can't read the note or press the buttons.
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      ${ui.css}
      .t { width: 320px; background: var(--rb-ink); color: #fff; border-radius: var(--rb-r-lg); padding: 12px 12px 12px 14px; box-shadow: var(--rb-shadow); font-size: var(--rb-fs-base); }
      .row { display: flex; align-items: center; gap: 8px; }
      b { flex: 1; font-weight: 600; }
      small { display: block; color: var(--rb-on-ink-2); margin-top: 3px; font-size: var(--rb-fs-sm); }
      input { margin-top: 10px; }
      .row2 { margin-top: 8px; }
      .row2[hidden] { display: none; }
    </style>
    <div class="t" role="status" aria-live="polite"><div class="row"><b></b><button class="btn dark" data-a="note">Add note</button><button class="btn dark" data-a="undo">Undo</button></div><small></small><div class="row2"><button class="btn dark" data-a="show">Show in folder</button></div></div>`;
  root.querySelector('b').textContent = text;
  root.querySelector('small').textContent = sub || 'Esc to dismiss';
  root.querySelector('.row2').hidden = !folder;
  root.querySelector('[data-a="show"]').onclick = () => chrome.runtime.sendMessage({ type: 'showInFolder', pinId });
  document.documentElement.appendChild(host);
  let timer = setTimeout(() => host.remove(), 6000);
  const keep = () => clearTimeout(timer);
  host.addEventListener('pointerenter', keep);
  for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, (e) => e.stopPropagation());
  if (pinId) {
    root.querySelector('[data-a="undo"]').onclick = async () => {
      keep();
      await chrome.runtime.sendMessage({ type: 'deletePin', id: pinId });
      root.querySelector('b').textContent = 'Removed';
      root.querySelectorAll('button').forEach((b) => b.remove());
      setTimeout(() => host.remove(), 1000);
    };
    root.querySelector('[data-a="note"]').onclick = () => {
      keep();
      if (root.querySelector('input')) return;
      const input = document.createElement('input');
      input.className = 'input dark';
      input.placeholder = askNote ? 'What should Claude take from this recording? Enter to save' : 'What should Claude take from this? Enter to save';
      input.setAttribute('aria-label', 'Note');
      root.querySelector('.t').appendChild(input);
      input.focus();
      input.onkeydown = async (e) => {
        if (e.key === 'Escape') host.remove();
        if (e.key !== 'Enter') return;
        await chrome.runtime.sendMessage({ type: 'updatePin', id: pinId, patch: { note: input.value.trim() } });
        root.querySelector('small').textContent = 'Note saved';
        input.remove();
        timer = setTimeout(() => host.remove(), 1500);
      };
    };
    // After a recording, ask right away: a note written now is what Claude needs most.
    if (askNote) root.querySelector('[data-a="note"]').click();
  } else {
    root.querySelectorAll('[data-a="note"], [data-a="undo"]').forEach((b) => b.remove());
  }
  document.addEventListener('keydown', function esc(e) {
    if (e.key === 'Escape' && !e.composedPath().includes(host)) {
      host.remove();
      document.removeEventListener('keydown', esc);
    }
  });
}

async function toast(tabId, opts) {
  // Nothing of Refboard's own may appear in a tab while it's being recorded.
  if ((await getRec())?.tabId === tabId) return;
  try {
    await injectUi(tabId);
    await chrome.scripting.executeScript({ target: { tabId }, func: pageToast, args: [opts] });
  } catch {
    /* tab closed, or a page Chrome doesn't let extensions touch */
  }
}

/* ---------- recording ---------- */

const getRec = async () => (await chrome.storage.session.get('rec')).rec || null;

async function shortcutFor(name) {
  return (await chrome.commands.getAll()).find((c) => c.name === name)?.shortcut || '';
}

// Ctrl/Cmd+Shift+E: draw an area to record, or stop the running recording.
async function toggleRecording(tab) {
  const rec = await getRec();
  if (rec) return stopRecording();
  await startPicker(tab.id, 'record');
}

async function setRecBadge(on) {
  if (on) await chrome.action.setBadgeBackgroundColor({ color: '#ff3b30' });
  await chrome.action.setBadgeText({ text: on ? 'REC' : '' });
}

async function startRecording(msg, tab) {
  if (await getRec()) throw new Error('A recording is already running.');
  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  // Measure the site's design system first, so the recording carries it too.
  const [{ result: data }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.__refboardAnalyze.page() });
  const boardId = await activeProjectId();
  const meta = {
    url: data.url, hostname: data.hostname, pageTitle: data.pageTitle, favicon: data.favicon, description: data.description,
    title: msg.title ? `Motion: ${msg.title}` : `Motion: ${data.hostname}`, site: data.site, analysis: data.analysis, boardId, source: 'shortcut',
  };
  await injectUi(tab.id);
  // A message still on screen (say from a screenshot a moment ago) would be recorded.
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.querySelectorAll('refboard-toast').forEach((n) => n.remove()) });
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/content/motion.js'] });
  // Nothing is on record, so anything still running in the recorder is a leftover.
  await offscreen({ type: 'recCancel' }).catch(() => {});
  const res = await offscreen({ type: 'recStart', streamId, rect: msg.rect, viewport: msg.viewport, meta, maxMs: MAX_RECORDING_MS });
  if (!res?.ok) throw new Error(res?.error || 'Could not start recording.');
  try {
    const shortcut = await shortcutFor('record-area');
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (rect, s) => window.__refboardMotion.start(rect, { shortcut: s }),
      args: [msg.rect, shortcut],
    });
    await chrome.storage.session.set({ rec: { tabId: tab.id, startedAt: Date.now() } });
    await setRecBadge(true);
  } catch (err) {
    // Don't leave the recorder running with nothing on record.
    await offscreen({ type: 'recCancel' }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.__refboardMotion?.stop() }).catch(() => {});
    await chrome.storage.session.remove('rec');
    await setRecBadge(false);
    throw err;
  }
}

// Saves the running recording. Also called when the recorded tab is closed or
// the capture ends by itself; then there is no tab to read motion from or to show a toast in.
let stopping = null;
function stopRecording() {
  stopping ||= (async () => {
    const rec = await getRec();
    if (!rec && !((await offscreenOpen()) && (await offscreen({ type: 'recActive' }).catch(() => null))?.active)) return;
    await chrome.storage.session.remove('rec');
    await setRecBadge(false);
    const tabId = rec?.tabId;
    let motion = null;
    if (tabId) {
      try {
        [{ result: motion }] = await chrome.scripting.executeScript({ target: { tabId }, func: () => window.__refboardMotion?.stop() || null });
      } catch {
        /* tab closed or navigated away */
      }
    }
    // End the capture before showing anything, or the message ends up in the video.
    await offscreen({ type: 'recHalt' }).catch(() => {});
    if (tabId) await toast(tabId, { text: 'Saving recording…', sub: 'Picking key frames and measuring motion' });
    const res = await offscreen({ type: 'recStop', motion });
    if (!res?.ok) return tabId && toast(tabId, { text: 'Recording failed', sub: res?.error });
    const synced = await persistPin(res.id);
    const pin = await getPin(res.id);
    const board = await getBoard(pin?.boardId);
    if (!tabId) return;
    await toast(tabId, {
      text: `Recording saved to ${board.name}`,
      pinId: res.id,
      folder: synced,
      askNote: true,
      sub: `${res.seconds}s · ${res.frames} key frame${res.frames === 1 ? '' : 's'} · ${res.effects} effect${res.effects === 1 ? '' : 's'} measured${synced ? ` · ${await whereSaved(board)}` : ''}`,
    });
  })().finally(() => (stopping = null));
  return stopping;
}

// Closing the recorded tab saves what was recorded so far.
chrome.tabs.onRemoved.addListener(async (tabId) => {
  if ((await getRec())?.tabId === tabId) stopRecording();
});

/* ---------- messages ---------- */

const handlers = {
  async getBoards() {
    return { boards: await listBoards(), lastBoardId: await activeProjectId() };
  },
  async setActiveProject(msg) {
    await chrome.storage.local.set({ activeProjectId: await resolveBoardId(msg.id) });
    return { ok: true, id: await activeProjectId() };
  },
  async captureRect(msg, sender) {
    const shot = await captureTab(sender.tab.windowId);
    return { image: await crop(shot, msg.rect, msg.viewport) };
  },
  async savePin(msg, sender) {
    const pin = await storePin(msg.pin);
    phoneViewLater(pin, sender?.tab?.windowId);
    return { ok: true, id: pin.id };
  },
  async updatePin(msg) {
    const pin = await getPin(msg.id);
    if (!pin) return { ok: false, error: 'Not found' };
    await savePin({ ...pin, ...msg.patch });
    chrome.runtime.sendMessage({ type: 'pinsChanged' }).catch(() => {});
    return { ok: true };
  },
  async deletePin(msg) {
    const pin = await getPin(msg.id);
    await deletePin(msg.id);
    if (pin) await unpersistPin(pin);
    chrome.runtime.sendMessage({ type: 'pinsChanged' }).catch(() => {});
    return { ok: true };
  },
  async persistPin(msg) {
    return { ok: true, synced: await persistPin(msg.id) };
  },
  async unpersistPin(msg) {
    await unpersistPin(msg);
    return { ok: true };
  },
  async showInFolder(msg) {
    if ((await storageMode()) === 'folder') return { ok: false, error: 'Open the folder you chose in File Explorer / Finder.' };
    let id;
    if (msg.pinId) {
      const pin = await getPin(msg.pinId);
      const ids = pin?.downloads || {};
      id = Object.entries(ids).find(([k]) => /contact-sheet|screenshots\//.test(k))?.[1] ?? Object.values(ids)[0];
    }
    if (!id && msg.boardId) id = (await chrome.storage.local.get(`lastDownload:${msg.boardId}`))[`lastDownload:${msg.boardId}`];
    if (!id) id = (await chrome.storage.local.get('lastDownloadId')).lastDownloadId;
    await showInFolder(id);
    return { ok: true };
  },
  async startPicker(msg) {
    await startPicker(msg.tabId, msg.mode);
    return { ok: true };
  },
  async savePage(msg) {
    const pin = await savePage(msg.tabId, msg.windowId, msg.fields);
    phoneViewLater(pin, msg.windowId);
    return { ok: true, id: pin.id, boardName: (await getBoard(pin.boardId)).name };
  },
  async quickScreenshot(msg) {
    const tab = await chrome.tabs.get(msg.tabId);
    await quickScreenshot(tab);
    return { ok: true };
  },
  async recordRegion(msg, sender) {
    try {
      await startRecording(msg, sender.tab);
      return { ok: true };
    } catch (err) {
      await toast(sender.tab.id, { text: 'Refboard could not start recording', sub: friendlyError(err) });
      return { ok: false, error: friendlyError(err) };
    }
  },
  async recStop() {
    await stopRecording();
    return { ok: true };
  },
  async recStatus() {
    return { recording: !!(await getRec()) };
  },

  async openBoard() {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
    const existing = contexts.find((c) => c.documentUrl?.startsWith(BOARD_URL));
    if (existing) {
      await chrome.tabs.update(existing.tabId, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
    } else {
      await chrome.tabs.create({ url: BOARD_URL });
    }
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target === 'offscreen') return false;
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler(msg, sender)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: friendlyError(err) }));
  return true;
});

async function runShortcut(command, tab) {
  if (!tab?.id) return;
  try {
    if (command === 'start-picker') await startPicker(tab.id);
    if (command === 'quick-screenshot') await quickScreenshot(tab);
    if (command === 'record-area') await toggleRecording(tab);
  } catch (err) {
    console.warn(err);
    await toast(tab.id, { text: 'Refboard could not do that here', sub: friendlyError(err) });
  }
}

chrome.commands.onCommand.addListener(runShortcut);

// Right-click menu: works even without keyboard shortcuts, and grants activeTab.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'quick-screenshot', title: 'Save screenshot to Refboard', contexts: ['all'] });
    chrome.contextMenus.create({ id: 'start-picker', title: 'Pick a section to save in Refboard', contexts: ['all'] });
    chrome.contextMenus.create({ id: 'record-area', title: 'Record an area (Refboard)', contexts: ['all'] });
    chrome.contextMenus.create({ id: 'board', title: 'Open Refboard', contexts: ['all'] });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'board') return handlers.openBoard();
  runShortcut(info.menuItemId, tab);
});

function friendlyError(err) {
  const text = String(err?.message || err);
  if (/cannot be scripted|chrome:\/\/|Cannot access|extensions gallery/i.test(text)) {
    return 'Chrome does not let extensions read this page (browser pages and the Web Store are blocked).';
  }
  if (/activeTab|not been invoked|Extension has not been invoked/i.test(text)) {
    return 'Use the shortcut, the toolbar icon or the right-click menu on this tab first.';
  }
  if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND/.test(text)) {
    return 'Too many screenshots at once. Wait a second and try again.';
  }
  return text;
}
