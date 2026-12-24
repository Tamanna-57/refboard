import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildProjectFiles, cubicBezierOf, shadowLayers } from '../src/lib/project-docs.js';
import { analyzeMotion } from '../src/lib/motion.js';
import { revealMotion } from './motion.test.js';

const site = JSON.parse(fs.readFileSync(new URL('./fixtures/site-system.json', import.meta.url)));
const analysis = JSON.parse(fs.readFileSync(new URL('./fixtures/page-analysis.json', import.meta.url)));
const board = { id: 'b1', name: 'Tape Shop', folder: 'Tape Shop', createdAt: 1 };
const t0 = Date.UTC(2026, 9, 22, 10, 0, 0);
const base = { hostname: 'tapeco.test', url: 'https://tapeco.test/', pageTitle: 'TapeCo — Stick By You', boardId: 'b1', tags: [], site };

export const pins = [
  { ...base, id: 'a', kind: 'page', createdAt: t0, title: 'TapeCo home', note: 'Loud lime brand, chunky uppercase headings', categories: ['Color', 'Typography'], image: 'data:image/png;base64,AA', analysis },
  { ...base, id: 'b', kind: 'element', createdAt: t0 + 1000, title: 'Card: Masking tape', note: 'Card with badge and ghost button', categories: ['Component'], image: 'data:image/png;base64,AA',
    analysis: { ...analysis, selector: 'div.grid > div.card', size: { width: 363, height: 234 }, keyStyles: { display: 'block', padding: '32px', 'background-color': 'rgb(255, 255, 255)', 'border-radius': '24px', 'box-shadow': 'rgba(1,57,0,.08) 0px 12px 32px 0px' } } },
  { ...base, id: 'c', kind: 'recording', createdAt: t0 + 2000, title: 'Motion: Card reveal', note: 'Cards should rise in one by one on scroll', categories: ['Animation'],
    videoType: 'video/webm', video: {}, duration: 3200, region: { width: 1200, height: 700 }, frames: [{ t: 0, image: 'x' }, { t: 600, image: 'x' }, { t: 1200, image: 'x' }], contactSheet: 'x',
    motion: revealMotion, motionAnalysis: analyzeMotion(revealMotion) },
];

const files = Object.fromEntries(buildProjectFiles(board, pins, { date: t0 }).map((f) => [f.name, f.data]));

test('writes the full set of files (no per-site copy when everything is from one site)', () => {
  assert.deepEqual(Object.keys(files), ['SKILL.md', 'DESIGN.md', 'PROMPT.md', 'references.md', 'tokens.css', 'tokens.json', 'tailwind.theme.css', 'tailwind.theme.js', 'refboard.json']);
  const withSites = buildProjectFiles(board, pins, { date: t0, includeSites: true }).map((f) => f.name);
  assert.ok(withSites.includes('sites/tapeco-test.DESIGN.md'));
});

test('DESIGN.md has every section with real values', () => {
  const md = files['DESIGN.md'];
  for (const h of ['## 1. Visual direction', '## 2. Color', '### Contrast pairings', '## 3. Typography', '### Text styles', '## 4. Spacing & layout', '## 5. Shape & elevation', '## 6. Components', '### Button', '#### Primary button', ':hover', '### Patterns you picked', '## 7. Motion & interaction', '### Motion tokens', '### Recorded effects', '## 8. Do’s and don’ts', '## 9. Implementation']) {
    assert.ok(md.includes(h), `missing ${h}`);
  }
  assert.match(md, /`--color-primary` \| `#b6fe00`/);
  assert.match(md, /Base unit:\*\* 4px/);
  assert.match(md, /frames\/2026-10-22_\d{6}_tapeco-test_motion-card-reveal_c\/contact-sheet\.jpg/);
  assert.match(md, /when it scrolls into view \| .*fades in/);
  assert.match(md, /@keyframes scroll-x/);
});

test('SKILL.md is a valid Claude Code skill pointing at the folder', () => {
  const s = files['SKILL.md'];
  assert.match(s, /^---\nname: tape-shop-design\ndescription: "Design system and visual references for Tape Shop/);
  assert.match(s, /contact-sheet\.jpg/);
  assert.match(s, /## Before you finish/);
});

test('tokens are consistent across css, json and tailwind', () => {
  assert.match(files['tokens.css'], /--color-primary: #b6fe00;/);
  assert.match(files['tokens.css'], /--duration-\w+: 600ms;/);
  assert.match(files['tokens.css'], /--font-display: Impact/);
  const json = JSON.parse(files['tokens.json']);
  assert.equal(json.color.primary.$value, '#b6fe00');
  assert.match(files['tailwind.theme.js'], /"primary": "var\(--color-primary\)"/);
});

test('restore file keeps metadata and file paths but no media', () => {
  const r = JSON.parse(files['refboard.json']);
  assert.equal(r.pins.length, 3);
  assert.equal(r.pins[0].image, undefined);
  assert.match(r.pins[0].files.screenshot, /^screenshots\/.*\.png$/);
  assert.match(r.pins[2].files.video, /^recordings\/.*\.webm$/);
});

// The frontmatter as a YAML parser sees it: every value must be a plain word or a
// double-quoted string, so ': ' or '#' inside it can't start a new key or a comment.
function frontmatter(md) {
  const [, body] = md.match(/^---\n([\s\S]*?)\n---\n/);
  return Object.fromEntries(body.split('\n').map((line) => {
    const [, key, value] = line.match(/^([a-z]+): (.*)$/);
    return [key, value.startsWith('"') ? JSON.parse(value) : value];
  }));
}

test('SKILL.md frontmatter stays valid YAML whatever the project is called', () => {
  const tricky = { ...board, name: 'Client: Acme #2 "v1"' };
  const fm = frontmatter(buildProjectFiles(tricky, pins, { date: t0 }).find((f) => f.name === 'SKILL.md').data);
  assert.equal(fm.name, 'client-acme-2-v1-design');
  assert.match(fm.description, /^Design system and visual references for Client: Acme #2 "v1": what to take/);
  assert.doesNotMatch(frontmatter(files['SKILL.md']).name, /[: ]/);
});

test('tokens.json follows the W3C design-token (DTCG) types', () => {
  const json = JSON.parse(files['tokens.json']);
  for (const t of Object.values(json.easing)) {
    assert.equal(t.$type, 'cubicBezier');
    assert.ok(Array.isArray(t.$value) && t.$value.length === 4 && t.$value.every(Number.isFinite), JSON.stringify(t));
  }
  for (const t of Object.values(json.shadow)) {
    for (const layer of [].concat(t.$value)) assert.deepEqual(Object.keys(layer).slice(0, 5), ['color', 'offsetX', 'offsetY', 'blur', 'spread']);
  }
  assert.deepEqual(cubicBezierOf('ease-out'), [0, 0, 0.58, 1]);
  assert.deepEqual(cubicBezierOf('cubic-bezier(0.2, 0.8, 0.2, 1)'), [0.2, 0.8, 0.2, 1]);
  assert.equal(cubicBezierOf('steps(4, end)'), null);
  assert.deepEqual(shadowLayers('#0000001a 0px 4px 12px 0px, inset rgba(0, 0, 0, 0.1) 0px 1px 0px 0px')[1], { color: 'rgba(0, 0, 0, 0.1)', offsetX: '0px', offsetY: '1px', blur: '0px', spread: '0px', inset: true });
});

test('Tailwind v4 theme uses @theme with the same tokens', () => {
  const css = files['tailwind.theme.css'];
  assert.match(css, /@theme \{/);
  assert.match(css, /--color-primary: #b6fe00;/);
  assert.match(css, /--spacing: 1px;/);
});

test('refboard.json never carries this profile\'s download ids', () => {
  const withIds = pins.map((p) => ({ ...p, downloads: { 'Refboard/Tape Shop/x.png': 7 } }));
  const r = JSON.parse(buildProjectFiles(board, withIds, { date: t0 }).find((f) => f.name === 'refboard.json').data);
  assert.ok(r.pins.every((p) => !('downloads' in p)));
});

test('export options: sites, attached DESIGN.md and HTML', () => {
  const withMd = pins.map((p, i) => (i === 0 ? { ...p, designMd: { name: 'DESIGN.md', text: '# TapeCo by hand' } } : p));
  const names = (o) => buildProjectFiles(board, withMd, { date: t0, ...o }).map((f) => f.name);
  assert.ok(names({}).some((n) => /^attached\/tapeco-test-a\.md$/.test(n)));
  assert.ok(!names({ includeSites: false }).some((n) => n.startsWith('sites/')));
  assert.ok(!names({ includeDesignMd: false }).some((n) => n.startsWith('attached/')));
  const refs = (o) => buildProjectFiles(board, withMd, { date: t0, ...o }).find((f) => f.name === 'references.md').data;
  assert.match(refs({}), /Attached DESIGN\.md:\*\* `attached\/tapeco-test-a\.md`/);
  assert.doesNotMatch(refs({}), /HTML structure/);
});
