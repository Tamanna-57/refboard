import { CATEGORIES } from '../lib/constants.js';
import { folderStatus } from '../lib/fsstore.js';
import { getStorageMode } from '../lib/db.js';

const $ = (sel) => document.querySelector(sel);
const send = (msg) => chrome.runtime.sendMessage(msg);
const FOLDER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
$('#version').textContent = `v${chrome.runtime.getManifest().version}`;

function status(text, isError = false) {
  const el = $('#status');
  el.hidden = false;
  el.textContent = text;
  el.className = isError ? 'error' : '';
}

/* ---------- active project + folder ---------- */

let boards = [];
let activeId = null;
async function renderProjects() {
  const res = await send({ type: 'getBoards' });
  boards = res.boards;
  activeId = res.lastBoardId;
  const select = $('#project');
  select.innerHTML = '';
  for (const b of boards) select.add(new Option(b.name, b.id, false, b.id === activeId));
  select.add(new Option('+ New project…', '__new'));
  $('#new-project').hidden = true;
  const board = boards.find((b) => b.id === activeId);
  const el = $('#folder');
  const mode = await getStorageMode();
  const folder = await folderStatus();
  const ok = mode !== 'folder' || folder.state === 'granted';
  el.classList.toggle('warn', !ok);
  const path = mode === 'folder' ? `${folder.name}/${board?.folder || ''}` : `Downloads/Refboard/${board?.folder || ''}`;
  if (ok) {
    el.innerHTML = FOLDER_ICON;
    el.append(`${path} `);
    const a = Object.assign(document.createElement('a'), { href: '#', textContent: 'Show' });
    a.onclick = async (e) => {
      e.preventDefault();
      const r = await send({ type: 'showInFolder', boardId: board?.id });
      if (r && !r.ok) status(r.error, true);
    };
    if (mode !== 'folder') el.append(a);
  } else el.innerHTML = `Folder needs reconnecting. <a href="#" data-open-board>Reconnect</a>`;
}

$('#project').onchange = async () => {
  const select = $('#project');
  const input = $('#new-project');
  if (select.value === '__new') {
    input.hidden = false;
    input.focus();
    return;
  }
  input.hidden = true;
  await send({ type: 'setActiveProject', id: select.value });
  await renderProjects();
};

async function createProject(name) {
  await send({ type: 'setActiveProject', id: `__new:${name}` });
  await renderProjects();
}

$('#new-project').onkeydown = async (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    return renderProjects(); // back to the active project
  }
  if (e.key !== 'Enter' || !e.target.value.trim()) return;
  await createProject(e.target.value.trim());
};

document.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-open-board]')) return;
  e.preventDefault();
  await send({ type: 'openBoard' });
  window.close();
});

$('#open-board').onclick = async () => {
  await send({ type: 'openBoard' });
  window.close();
};

/* ---------- capture actions ---------- */

const commands = await chrome.commands.getAll();
for (const kbd of document.querySelectorAll('[data-shortcut]')) {
  const s = commands.find((c) => c.name === kbd.dataset.shortcut)?.shortcut;
  kbd.textContent = s || 'no shortcut';
}

const { recording } = await send({ type: 'recStatus' });
if (recording) {
  $('[data-run="record-area"]').classList.add('recording');
  $('#record-label').textContent = 'Stop recording';
  $('#record-hint').textContent = 'Saves the video, key frames and motion data';
}

document.querySelector('.actions').onclick = async (e) => {
  const run = e.target.closest('[data-run]')?.dataset.run;
  if (!run) return;
  let res;
  if (run === 'quick-screenshot') res = await send({ type: 'quickScreenshot', tabId: tab.id });
  if (run === 'start-picker') res = await send({ type: 'startPicker', tabId: tab.id });
  if (run === 'record-area') res = recording ? await send({ type: 'recStop' }) : await send({ type: 'startPicker', tabId: tab.id, mode: 'record' });
  if (res?.ok) window.close();
  else status(res?.error || 'That did not work on this page.', true);
};

$('#set-shortcut').onclick = (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
};

/* ---------- whole page with a note ---------- */

for (const c of CATEGORIES) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'chip';
  b.textContent = c;
  b.setAttribute('aria-pressed', 'false');
  b.onclick = () => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
  $('#categories').appendChild(b);
}

$('#page-form').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('#save-page');
  // "+ New project…" picked: create it from the typed name, or keep the active project.
  let board = $('#project').value;
  if (board === '__new') {
    const name = $('#new-project').value.trim();
    board = name ? `__new:${name}` : activeId;
  }
  btn.disabled = true;
  btn.textContent = 'Saving…';
  const res = await send({
    type: 'savePage',
    tabId: tab.id,
    windowId: tab.windowId,
    fields: {
      note: $('#note').value.trim(),
      categories: [...document.querySelectorAll('#categories .chip[aria-pressed="true"]')].map((b) => b.textContent),
      tags: $('#tags').value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
      board,
    },
  });
  btn.disabled = false;
  btn.textContent = 'Save whole page';
  if (res?.ok) {
    status(`Saved to ${res.boardName || 'your project'}`);
    $('#page-form').reset();
    document.querySelectorAll('#categories .chip').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    await renderProjects();
  } else {
    status(res?.error || 'Could not save this page.', true);
  }
};

await renderProjects();

// "Phone view too": the same setting as on the board. It needs access to sites,
// which Chrome only lets an extension ask for on a click like this one.
const phoneToggle = $('#phone-view');
(async () => {
  const { phoneView } = await chrome.storage.local.get('phoneView');
  phoneToggle.checked = !!phoneView && (await chrome.permissions.contains({ origins: ['<all_urls>'] }));
})();
phoneToggle.addEventListener('change', async () => {
  if (!phoneToggle.checked) {
    await chrome.storage.local.set({ phoneView: false });
    await chrome.permissions.remove({ origins: ['<all_urls>'] }).catch(() => {});
    return;
  }
  const granted = await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
  phoneToggle.checked = granted;
  await chrome.storage.local.set({ phoneView: granted });
});
