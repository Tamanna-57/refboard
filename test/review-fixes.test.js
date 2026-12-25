// Fixes from a designer's review of a real export: say what couldn't be measured,
// don't contradict yourself, ask for the user's intent, and only mention files
// that are there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildProjectFiles } from '../src/lib/project-docs.js';
import { buildSiteDesignMd, radiusCharacter, siteSummary } from '../src/lib/design-md.js';
import { describeUnmeasured, cssSnippet, layoutToTransform } from '../src/lib/motion.js';

const site = JSON.parse(fs.readFileSync(new URL('./fixtures/site-system.json', import.meta.url)));
const analysis = JSON.parse(fs.readFileSync(new URL('./fixtures/page-analysis.json', import.meta.url)));
const t0 = Date.UTC(2026, 11, 25, 10, 0, 0);
const effects = [
  { kind: 'ring3d', measured: true, axis: 'vertical', count: 10, radius: 420, step: 36, selector: 'section.ring-stage > div.ring', size: { width: 220, height: 280 }, top: 1800 },
  { kind: 'canvas', measured: false, engine: 'three.js', selector: 'main > canvas.glow', size: { width: 640, height: 360 }, top: 2600 },
  { kind: 'letterRing', measured: true, count: 25, selector: 'div.badge', size: { width: 160, height: 160 }, top: 1860 },
];
const common = { hostname: 'studio.test', url: 'https://studio.test/', pageTitle: 'Studio', boardId: 'b1', tags: [], categories: [] };
const page = { ...common, id: 'p1', kind: 'page', createdAt: t0, title: 'Studio home', note: '', image: 'data:image/png;base64,AA', site: { ...site, unmeasured: effects }, analysis };
const board = { id: 'b1', name: 'Portfolio', folder: 'Portfolio', createdAt: 1 };
const filesOf = (b, pins) => Object.fromEntries(buildProjectFiles(b, pins, { date: t0 }).map((f) => [f.name, f.data]));

test('1. special effects are described, or said to be unmeasurable', () => {
  const d = describeUnmeasured(effects);
  assert.match(d[0].text, /^A 3D ring of 10 items around the vertical axis \(`section\.ring-stage > div\.ring`\) about 1,800px down the page: radius about 420px, 36° apart\. Built with CSS 3D transforms: perspective on the parent, rotateY\(\) then translateZ\(420px\) on each item\./);
  assert.equal(d[0].measured, true);
  assert.match(d[1].text, /A 640×360 `<canvas>` .*drawn by script \(three\.js\)\. \*\*Couldn't be measured:\*\*/);
  assert.equal(d[1].measured, false);
  assert.match(d[2].text, /Text set around a circle \(`div\.badge`\).*25 letters, each rotated/);

  const f = filesOf(board, [page]);
  assert.match(f['PROMPT.md'], /\*\*Special effects:\*\* a 3D ring of 10 items \(radius ~420px, 36° apart\); text set around a circle \(25 letters\); couldn't be measured: a 640×360 <canvas> \(three\.js\) about 2,600px down the page, so build it from the frames and notes/);
  assert.match(f['DESIGN.md'], /### Special effects and what couldn’t be measured[\s\S]*A 3D ring of 10 items[\s\S]*\*\*Couldn't be measured:\*\*/);
  assert.match(f['references.md'], /\*\*Not measured:\*\* A 640×360 `<canvas>`/);
  assert.match(buildSiteDesignMd(page), /## Special effects and what couldn’t be measured\n\n- A 3D ring of 10 items/);
});

test('1b. an effect captured twice (it moved in between) is listed once', () => {
  const moved = { ...page, id: 'p2', createdAt: t0 + 1000, site: { ...site, unmeasured: [{ ...effects[0], top: 1789 }] } };
  const prompt = filesOf(board, [page, moved])['PROMPT.md'];
  assert.equal(prompt.match(/a 3D ring of 10 items/g).length, 1);
});

test('3a. the control shape comes from the real buttons', () => {
  // Square buttons on a page that also has a fully rounded avatar: not "pill-shaped controls".
  const square = { ...site, radius: [{ value: '17px', count: 1 }, { value: '9999px', count: 4, full: true }], components: { buttons: [{ styles: { 'border-radius': '0px' }, size: { width: 120, height: 40 } }] } };
  assert.equal(radiusCharacter(square), 'square-cornered buttons and 17px rounded containers');
  assert.doesNotMatch(siteSummary(square), /pill/);
  const pill = { ...square, components: { buttons: [{ styles: { 'border-radius': '9999px' }, size: { width: 120, height: 40 } }] } };
  assert.match(radiusCharacter(pill), /^pill-shaped buttons/);
  const rounded = { ...square, components: { buttons: [{ styles: { 'border-radius': '6px' }, size: { width: 120, height: 40 } }] } };
  assert.match(radiusCharacter(rounded), /^6px rounded buttons/);
});

test('3b. width changes are rebuilt with transform, as the rules say', () => {
  const hover = { kind: 'measured', trigger: { type: 'hover' }, targets: [{ selector: 'div.card' }], count: 1, properties: ['width'], from: '300px', to: '360px', duration: 300, easing: 'ease' };
  const css = cssSnippet(hover);
  assert.match(css, /transform: scaleX\(1\.2\)/);
  assert.match(css, /transition: transform 300ms ease/);
  assert.doesNotMatch(css, /transition: width|^\s*width:/m);
  assert.match(css, /Measured: width 300px → 360px\. Rebuilt with transform: scale\(\)/);
  // Scroll in: styled at its final size, starts scaled down.
  const reveal = layoutToTransform([{ prop: 'width', from: '120px', to: '480px', duration: 500 }], 'scroll');
  assert.deepEqual(reveal.parts, [{ prop: 'transform', from: 'scaleX(0.25)', to: 'none', duration: 500, easing: undefined }]);
});

test('4. the user\'s one line comes first, and missing intent is called out', () => {
  const withLine = filesOf({ ...board, brief: 'copy the ring and the wipe, ignore the colours' }, [page]);
  assert.match(withLine['PROMPT.md'], /\n- \*\*In your words:\*\* copy the ring and the wipe, ignore the colours\n/);
  assert.doesNotMatch(withLine['PROMPT.md'], /\*\*Take:\*\*/);
  const without = filesOf(board, [page]);
  assert.match(without['PROMPT.md'], /\*\*Take:\*\* no notes: ask the user what to take before you build/);
});

test('5. only folders that exist are mentioned, and a missing phone view is said', () => {
  const rec = { ...common, id: 'r1', kind: 'recording', createdAt: t0, title: 'Motion: ring', note: 'the ring turning', videoType: 'video/mp4', video: {}, duration: 4000, region: { width: 800, height: 600 }, contactSheet: 'x', frames: [{ t: 0, image: 'x' }], site, analysis };
  const f = filesOf(board, [rec]);
  assert.doesNotMatch(f['SKILL.md'], /screenshots\//);
  assert.doesNotMatch(f['DESIGN.md'], /screenshots in `screenshots\/`/);
  assert.match(f['PROMPT.md'], /there is no phone view, so take small screens from the breakpoints in DESIGN\.md §4/);
  const withShot = filesOf(board, [page]);
  assert.match(withShot['SKILL.md'], /`screenshots\/`/);
});
