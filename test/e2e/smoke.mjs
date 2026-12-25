// Browser smoke test: loads the extension in Chromium and checks the things unit
// tests can't (the page analyzer, saving, the board's keyboard access, the popup).
//
//   npm install && npx playwright install chromium
//   npm run test:e2e            (Linux without a display: xvfb-run -a npm run test:e2e)
//
// The extension is copied to a temp folder with access to every page, so the test
// doesn't need a keyboard shortcut or toolbar click to grant it (activeTab).
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'refboard-e2e-'));
const EXT = path.join(tmp, 'ext');
fs.mkdirSync(EXT);
for (const f of ['manifest.json', 'src', 'icons']) fs.cpSync(path.join(ROOT, f), path.join(EXT, f), { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json')));
manifest.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(manifest));

const site = fs.readFileSync(path.join(ROOT, 'test/e2e/site.html'));
const scrollSite = fs.readFileSync(path.join(ROOT, 'test/e2e/scroll.html'));
const server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(req.url.startsWith('/scroll') ? scrollSite : site));
await new Promise((r) => server.listen(0, r));
const SITE = `http://localhost:${server.address().port}/`;

const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
  headless: false,
  viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
const errors = [];
const watch = (p, label) => p.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
let failures = 0;
const check = (ok, label, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
};

try {
  const isOurs = (w) => w.url().endsWith('/src/background.js');
  let sw = ctx.serviceWorkers().find(isOurs);
  while (!sw) sw = await ctx.waitForEvent('serviceworker').then((w) => (isOurs(w) ? w : null));
  const extId = sw.url().split('/')[2];

  const page = await ctx.newPage();
  watch(page, 'site');
  await page.goto(SITE);
  const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url).id, SITE);
  const windowId = await sw.evaluate(async (id) => (await chrome.tabs.get(id)).windowId, tabId);

  // The analyzer on a page written with modern CSS.
  const data = await sw.evaluate(async (id) => {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['src/content/scenes.js', 'src/content/analyze.js'] });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: id }, func: () => window.__refboardAnalyze.page() });
    return result;
  }, tabId);
  const sys = data.site;
  const hexes = sys.colors.map((c) => c.hex);
  check(sys.components.buttons.length >= 2, 'oklch() button is detected', JSON.stringify(sys.components.buttons));
  check(hexes.includes('#277fff'), 'oklch() colors are converted to hex', hexes.join(' '));
  check(sys.cssVars['--brand'], 'CSS variables inside @layer are read', JSON.stringify(sys.cssVars));
  check(sys.breakpoints.includes(768), 'range media queries (width >= 48rem) are read', JSON.stringify(sys.breakpoints));
  check(hexes.includes('#7828c8'), 'web components (shadow DOM) are scanned', hexes.join(' '));

  // A portfolio page: pinned work section, amber buttons next to one big blue card, light + dark themes.
  const scroll = await ctx.newPage();
  watch(scroll, 'scroll page');
  await scroll.goto(`${SITE}scroll`);
  const scrollTab = await sw.evaluate(async (url) => (await chrome.tabs.query({})).find((t) => t.url === url).id, `${SITE}scroll`);
  const run = (func) => sw.evaluate(async ([id, f]) => {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: id }, func: new Function(`return (${f})()`) });
    return result;
  }, [scrollTab, func.toString()]);
  await sw.evaluate((id) => chrome.scripting.executeScript({ target: { tabId: id }, files: ['src/content/scenes.js', 'src/content/analyze.js'] }), scrollTab);
  const p = (await run(() => window.__refboardAnalyze.page())).site;
  const role = (hex) => p.colors.find((c) => c.hex === hex)?.role;
  check(role('#f3b44a') === 'Primary', 'the primary color comes from buttons and links, not area', p.colors.map((c) => `${c.hex} ${c.role}`).join(', '));
  check(role('#1d4ed8') === 'Content', 'a big one-off colored card is a content color', role('#1d4ed8'));
  check(p.theme?.mode === 'light' && p.theme.otherTheme === 'dark' && p.theme.toggle && p.theme.vars.dark['--bg'] === '#0b0d14', 'light theme captured, dark theme and toggle found', JSON.stringify(p.theme));
  const sc = p.scrollScenes?.scenes?.[0];
  check(sc && sc.length === 6300 && sc.slides === 10 && sc.progress?.kind === 'dashes' && /one at a time/.test(sc.layout), 'pinned scroll section: 6300px, 10 slides, progress dashes', JSON.stringify(sc));
  // Chrome pauses animations and slows timers in a background tab: the tab you
  // record is always the one in front, so make sure this one is too.
  await scroll.bringToFront();
  await scroll.evaluate(() => scrollTo({ top: document.querySelector('.work-track').offsetTop + 1300, behavior: 'instant' }));
  await scroll.waitForTimeout(600);
  await run(() => {
    window.__clicks = window.__refboardScenes.watchClicks();
    return true;
  });
  const open = await scroll.locator('.slide.is-active .open').boundingBox();
  await scroll.mouse.click(open.x + open.width / 2, open.y + open.height / 2);
  // However slow the machine: wait until the sheet is in place, then stop watching.
  await scroll.waitForFunction(() => Math.abs(document.querySelector('.sheet').getBoundingClientRect().bottom - innerHeight) < 2, null, { timeout: 10000 });
  await scroll.waitForTimeout(200);
  const reveals = await run(() => window.__clicks.stop());
  const clickStats = await run(() => window.__clicks.stats());
  const sheetState = await scroll.evaluate(() => { const el = document.querySelector('.sheet'); const r = el.getBoundingClientRect(); return { open: el.classList.contains('open'), top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight, visibility: document.visibilityState }; });
  check(reveals[0]?.trigger === 'Open' && reveals[0].kind === 'sheet' && reveals[0].entrance === 'slides up from the bottom', '"Open" raises a sheet that slides up', JSON.stringify({ reveals, sheetState, clickStats }));
  // Effects the CSS can't explain: measured where possible, otherwise named as not measured.
  const fx = p.unmeasured || [];
  const ring = fx.find((u) => u.kind === 'ring3d');
  check(ring?.count === 10 && ring.radius === 420 && ring.step === 36 && ring.axis === 'vertical', 'a 3D ring is measured: 10 items, 420px radius, 36° apart', JSON.stringify(fx));
  check(fx.some((u) => u.kind === 'letterRing' && u.count >= 20), 'text set around a circle is found', JSON.stringify(fx));
  check(fx.some((u) => u.kind === 'canvas' && u.measured === false && u.engine === 'three.js'), 'a Three.js canvas is named as not measured', JSON.stringify(fx));

  // What you did while recording: how far you scrolled, a drag (not a click), no fake hovers.
  await scroll.evaluate(() => {
    document.querySelector('.sheet').classList.remove('open');
    scrollTo({ top: 0, behavior: 'instant' });
  });
  await sw.evaluate((id) => chrome.scripting.executeScript({ target: { tabId: id }, files: ['src/content/ui-theme.js', 'src/content/motion.js'] }), scrollTab);
  await run(() => {
    window.__refboardMotion.start({ x: 0, y: 0, width: 1280, height: 800 });
    return true;
  });
  // First drag the ring, then scroll down about 3,000px and back up with the pointer still.
  await scroll.evaluate(() => document.querySelector('.ring-stage').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await scroll.waitForTimeout(400);
  const stage = await scroll.locator('.ring-stage').boundingBox();
  await scroll.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await scroll.mouse.down();
  for (let i = 1; i <= 10; i++) await scroll.mouse.move(stage.x + stage.width / 2 - i * 30, stage.y + stage.height / 2);
  await scroll.mouse.up();
  await scroll.waitForTimeout(300);
  await scroll.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await scroll.waitForTimeout(700);
  for (let i = 0; i < 15; i++) {
    await scroll.mouse.wheel(0, 200); // the pointer stays still while the page scrolls under it
    await scroll.waitForTimeout(60);
  }
  await scroll.waitForTimeout(900);
  for (let i = 0; i < 14; i++) {
    await scroll.mouse.wheel(0, -200);
    await scroll.waitForTimeout(60);
  }
  await scroll.waitForTimeout(900);
  const motion = await run(() => window.__refboardMotion.stop());
  const main = motion.scrollers?.[0];
  check(main && main.max >= 2500 && main.to < main.max - 1000, 'scrolling down and back up keeps how far you went', JSON.stringify(motion.scrollers));
  const drag = motion.events.find((e) => e.type === 'drag');
  check(drag && drag.dx <= -250 && !motion.events.some((e) => e.type === 'click'), 'dragging the ring is a drag, not a click', JSON.stringify(motion.events.filter((e) => e.type !== 'scroll')));
  check(!motion.events.some((e) => e.type === 'hover' && e.moved === false), 'content scrolling under a still pointer is not a hover', JSON.stringify(motion.events.filter((e) => e.type === 'hover')));
  await scroll.close();

  // Saving, as the popup does.
  const board = await ctx.newPage();
  watch(board, 'board');
  await board.goto(`chrome-extension://${extId}/src/board/board.html`);
  await page.bringToFront();
  await page.waitForTimeout(1000); // let the tab paint before the first screenshot
  const send = (msg) => board.evaluate((m) => chrome.runtime.sendMessage(m), msg);
  const summary = await board.evaluate(async (d) => (await import('../lib/motion.js')).analyzeMotion(d).summary, motion);
  check(/scrolled down to [\d,]+px, then back up to/.test(summary) && /You dragged on/.test(summary), 'the motion summary says how far you scrolled and that you dragged', summary);
  const saved = [];
  for (let i = 0; i < 3; i++) saved.push(await send({ type: 'savePage', tabId, windowId, fields: { board: i === 0 ? '__new' : 'inbox' } }));
  check(saved.every((r) => r.ok), 'three screenshots in a row are all saved', JSON.stringify(saved));
  check(saved[0].boardName === 'Inbox', 'an unknown project falls back to the active one', saved[0].boardName);
  const names = await board.evaluate(async (ids) => {
    const db = await import('../lib/db.js');
    return Promise.all(ids.map(async (id) => (id ? (await db.getPin(id))?.files?.screenshot : null)));
  }, saved.map((r) => r.id || null));
  check(new Set(names).size === 3, 'each screenshot gets its own file name', names.join(' | '));

  // Picking an element under the cursor saves its resting look, not its :hover transition.
  await page.evaluate(() => (document.querySelector('.btn-rgb').style.transitionDuration = '1s'));
  await page.hover('h1');
  await sw.evaluate(async (id) => {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['src/content/analyze.js', 'src/content/ui-theme.js', 'src/content/picker.js'] });
  }, tabId);
  const btn = await page.locator('.btn-rgb').boundingBox();
  await page.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2);
  await page.waitForTimeout(300);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => document.activeElement?.tagName === 'REFBOARD-PICKER', null, { timeout: 10000 });
  for (let i = 0; i < 14; i++) await page.keyboard.press('Tab'); // take -> ignore, use it for, 8 focus tags, tags, project, Re-pick, Save
  await page.keyboard.press('Enter');
  const picked = await board.evaluate(async () => {
    const db = await import('../lib/db.js');
    for (let i = 0; i < 50; i++) {
      const pin = (await db.listPins()).find((p) => p.kind === 'element');
      if (pin) {
        await db.deletePin(pin.id); // the checks below count the three screenshots
        return pin.analysis.palette.map((c) => c.hex);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  });
  check(picked?.includes('#ff5500'), 'picking a button saves its resting color, not its hover transition', JSON.stringify(picked));

  // The board, with the keyboard only.
  await board.bringToFront();
  await board.reload();
  await board.waitForSelector('.card-open');
  const reached = [];
  for (let i = 0; i < 30; i++) {
    await board.keyboard.press('Tab');
    reached.push(await board.evaluate(() => document.activeElement.className));
  }
  check(reached.includes('card-open') && reached.includes('trash'), 'cards and their delete buttons are reachable with Tab', reached.join(', '));
  await board.focus('.card-open');
  await board.keyboard.press('Enter');
  await board.waitForSelector('#detail[open]');
  check(true, 'Enter opens a card');
  await board.keyboard.press('Escape');
  check(await board.evaluate(() => document.activeElement.classList.contains('card-open')), 'closing the dialog returns focus to the card');

  // Export uses the same generator as Build; the skill's frontmatter must stay valid YAML.
  await board.click('#generate');
  await board.fill('#generator [name=project]', 'Client: Acme #2');
  await board.click('#generator [data-tab="SKILL.md"]');
  const skill = await board.$eval('#generator .output', (t) => t.value);
  const description = skill.match(/^description: (.*)$/m)?.[1] || '';
  check(description.startsWith('"') && JSON.parse(description).includes('Client: Acme #2'), 'SKILL.md description is quoted', description);

  // No reference has a note: Download ZIP asks for one line first.
  await board.click('#generator [data-act=zip]');
  const asked = await board.$eval('#export-error', (e) => (e.hidden ? '' : e.textContent));
  check(/Add one line first/.test(asked), 'Export asks for one line when no reference has a note', asked);
  await board.fill('#generator [name=brief]', 'copy the card layout, ignore the colors');
  check(/In your words:\*\* copy the card layout, ignore the colors/.test(await board.$eval('#generator .output', (t) => t.value)) || (await board.click('#generator [data-tab="PROMPT.md"]'), /In your words:\*\* copy the card layout/.test(await board.$eval('#generator .output', (t) => t.value))), 'the one line leads the brief', await board.$eval('#generator .output', (t) => t.value.slice(0, 300)));

  // Share: the exported ZIP brings the references back on another board.
  const zip = await board.evaluate(() => new Promise((resolve) => {
    const original = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      if (blob.type === 'application/zip') blob.arrayBuffer().then((b) => resolve([...new Uint8Array(b)]));
      return original(blob);
    };
    document.querySelector('#generator [data-act=zip]').click();
  }));
  await board.keyboard.press('Escape');
  const zipPath = path.join(tmp, 'shared.zip');
  fs.writeFileSync(zipPath, Buffer.from(zip));
  await board.evaluate(async () => {
    const db = await import('../lib/db.js');
    for (const p of await db.listPins()) await db.deletePin(p.id);
  });
  await board.reload();
  await board.evaluate(() => (document.querySelector('#toast span').textContent = ''));
  await board.setInputFiles('#import-zip-file', zipPath);
  await board.waitForFunction(() => /new|failed|No Refboard/.test(document.querySelector('#toast span').textContent) && !/Writing|Reading/.test(document.querySelector('#toast span').textContent), null, { timeout: 30000 });
  const back = await board.evaluate(async () => {
    const db = await import('../lib/db.js');
    const pins = await db.listPins();
    return { n: pins.length, images: (await Promise.all(pins.map((p) => db.getPinFull(p.id)))).filter((p) => p.image).length };
  });
  check(back.n === 3 && back.images === 3, 'a shared project ZIP imports with its screenshots', `${await board.$eval('#toast span', (s) => s.textContent)} ${JSON.stringify(back)}`);

  // The popup fits in Chrome's 600px popup.
  const popup = await ctx.newPage();
  watch(popup, 'popup');
  await popup.setViewportSize({ width: 392, height: 600 });
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForSelector('#project option', { state: 'attached' });
  const height = await popup.evaluate(() => Math.ceil(document.querySelector('main').getBoundingClientRect().bottom + 16));
  check(height <= 600, 'popup fits in 600px', `${height}px`);

  check(errors.length === 0, 'no errors in any page', errors.join('\n      '));
} finally {
  await ctx.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
