// The short brief (summary first), scroll behaviour, theme, colors by use, phone
// views, click steps, the comparison with the project's own tokens, and the
// warning for motion references without a recording.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildProjectFiles, motionWithoutRecording } from '../src/lib/project-docs.js';
import { buildSiteDesignMd, themeLines, colorUses } from '../src/lib/design-md.js';
import { analyzeMotion, describeScenes } from '../src/lib/motion.js';
import { pickKeyFrames, labelClickSteps } from '../src/lib/recorder.js';
import { revealMotion } from './motion.test.js';

const base = JSON.parse(fs.readFileSync(new URL('./fixtures/site-system.json', import.meta.url)));
const analysis = JSON.parse(fs.readFileSync(new URL('./fixtures/page-analysis.json', import.meta.url)));
const scene = {
  kind: 'pinned (position: sticky)', selector: 'section#work > div.work', title: 'Selected work', length: 6300, height: 800, viewportHeight: 800,
  slides: 10, slideSelector: 'div.work > div.slides > article.slide', perSlide: 630, layout: 'one at a time', progress: { kind: 'dashes', count: 10 },
};
const site = {
  ...base,
  colors: [
    { ...base.colors[0], uses: { buttons: 2, links: 1, active: 1 } },
    { hex: '#1d4ed8', role: 'Content', usage: { text: 0, background: 4, border: 0 }, uses: { buttons: 0, links: 0, active: 0 }, weight: 500000, tags: ['div'], token: '--color-content' },
    ...base.colors.slice(1),
  ],
  theme: {
    mode: 'light', prefersDark: false, attrs: { 'html[data-theme]': 'light' }, classes: [], followsSystem: true, switchedBySelector: true, otherTheme: 'dark',
    toggle: { selector: 'header > button.theme', label: 'Toggle theme' }, stored: { 'nw-theme': 'light' },
    vars: { light: { '--bg': '#fffcf0', '--ink': '#16140e' }, dark: { '--bg': '#0b0d14', '--ink': '#eeeae0' } },
  },
  scrollScenes: { scenes: [scene], timelines: [] },
};
// As the analyzer writes it: the flat palette comes from the measured colors.
analysis.palette = site.colors.map((c) => ({ hex: c.hex, weight: c.weight, roles: [c.usage.background >= c.usage.text ? 'background' : 'text'], role: c.role }));
const board = { id: 'b1', name: 'Portfolio', folder: 'Portfolio', createdAt: 1, ownTokens: ':root { --bg: #f4f3ef; --primary: #ff0066; --font-sans: Impact, sans-serif; }' };
const t0 = Date.UTC(2026, 11, 24, 18, 0, 0);
const common = { hostname: 'studio.test', url: 'https://studio.test/', pageTitle: 'Studio', boardId: 'b1', tags: [], categories: [], site };
const recMotion = {
  ...revealMotion,
  startedAt: t0,
  scenes: [{ ...scene, observed: { pinnedWhileScrolling: true, slidesSeen: 4, slideChanges: 3, measuredPerSlide: 600, scrolledThrough: 2400 } }],
  reveals: [{ t: 2600, trigger: 'Open', kind: 'sheet', entrance: 'slides up from the bottom', selector: 'body > div.sheet' }],
};
const pins = [
  { ...common, id: 'p1', kind: 'page', createdAt: t0, title: 'Studio home', note: 'projects changing as I scroll', ignore: 'their colors and dark theme', useFor: 'my Work section', image: 'data:image/png;base64,AA', analysis: { ...analysis, system: site } },
  { ...common, id: 'p2', kind: 'element', createdAt: t0 + 1000, title: 'Work slides', note: 'the progress dashes', image: 'data:image/png;base64,AA', analysis: { ...analysis, selector: 'section#work', scrollScenes: { scenes: [scene], timelines: [] }, system: site } },
  {
    ...common, id: 'p3', kind: 'recording', createdAt: t0 + 2000, title: 'Motion: Work', note: 'how slides swap', categories: ['Animation'], videoType: 'video/mp4', video: {}, duration: 3200,
    region: { width: 1200, height: 700 }, contactSheet: 'x', motion: recMotion, motionAnalysis: analyzeMotion(recMotion),
    frames: [{ t: 0, image: 'x' }, { t: 2500, image: 'x', label: 'before "Open"' }, { t: 2750, image: 'x', label: 'during "Open"' }, { t: 3400, image: 'x', label: 'after "Open"' }],
  },
  // A phone view: listed with its original, never merged into the tokens.
  { ...common, id: 'p4', kind: 'page', createdAt: t0 + 3000, title: 'Phone view: Studio home', phoneOf: 'p1', phoneWidth: 390, tags: ['phone'], image: 'data:image/png;base64,AA',
    site: { ...site, colors: [{ hex: '#ff00aa', role: 'Primary', usage: { text: 50, background: 50, border: 0 }, weight: 9e9, tags: ['div'], token: '--color-primary' }] } },
];
const files = Object.fromEntries(buildProjectFiles(board, pins, { date: t0, appVersion: '0.7.1' }).map((f) => [f.name, f.data]));

test('every file says which Refboard made it', () => {
  assert.match(files['PROMPT.md'], /^# Build brief: Portfolio\n\n> Made with Refboard v0\.7\.1 from 3 references\./);
  assert.match(files['SKILL.md'], /\(Made with Refboard v0\.7\.1\.\)/);
  assert.match(files['DESIGN.md'], /> Built by Refboard v0\.7\.1 on /);
  assert.equal(JSON.parse(files['refboard.json']).appVersion, '0.7.1');
});

test('PROMPT.md is the short brief: goal, take, ignore, behaviour, first picture', () => {
  const p = files['PROMPT.md'];
  const summary = p.split('\n## How to work')[0].split('\n').filter((l) => l.startsWith('- '));
  assert.ok(summary.length <= 10, `${summary.length} summary lines`);
  assert.match(p, /\*\*Goal:\*\* my Work section, from 3 references\./);
  assert.match(p, /\*\*Take:\*\* projects changing as I scroll _\(studio\.test\)_/);
  assert.match(p, /\*\*Ignore:\*\* their colors and dark theme\. Also logos/);
  assert.match(p, /\*\*Behaviour:\*\* pinned section, scroll-driven \(position: sticky\); 6300px of scroll, 10 slides, about 600px each \(measured while recording\); one slide at a time, with progress dashes; "Open" raises a detail sheet \(slides up from the bottom\)/);
  assert.match(p, /\*\*Open first:\*\* `frames\/[^`]+\/contact-sheet\.jpg` \(key frames of the motion/);
  assert.match(p, /\*\*Theme:\*\* captured light; the site also has a dark theme/);
  assert.match(p, /\*\*Your tokens:\*\* \d+ same, \d+ new, \d+ conflicting → `tokens\.diff\.md`/);
});

test('SKILL.md starts with the same summary and no longer repeats the token values', () => {
  const s = files['SKILL.md'];
  assert.match(s, /## Summary\n\n- \*\*Goal:\*\*/);
  assert.doesNotMatch(s, /Quick reference|Motion to reproduce/);
  assert.match(s, /tokens\.diff\.md/);
  assert.match(s, /The small-screen layout matches the phone views/);
});

test('DESIGN.md marks measured and guessed values, and describes the behaviour', () => {
  const d = files['DESIGN.md'];
  assert.match(d, /_measured_ values were read from the live pages; color roles, token names, the spacing base unit and motion triggers are _guessed_/);
  assert.match(d, /\| Token \| Value \(measured\) \| Role \(guessed\) \| Used on \| Source \|/);
  assert.match(d, /`#b6fe00` \| Primary \| 2 buttons, 1 link, 1 active state/);
  assert.match(d, /`--color-content` \(#1d4ed8\) fills one or two large areas/);
  assert.match(d, /### Scroll behaviour[\s\S]*```\nPattern: pinned section, scroll-driven \(position: sticky\)\nLength: 6300px of scroll, 10 slides, about 600px each \(measured while recording\)\nOn screen: one slide at a time, with progress dashes\nOn click: "Open" raises a detail sheet \(slides up from the bottom\)/);
  assert.match(d, /Click steps:\*\* frames 2 \(before "Open"\), 3 \(during "Open"\), 4 \(after "Open"\)/);
  assert.match(d, /Phone views \(390px wide\):\*\* `screenshots\/[^`]+\.png` \(Studio home\)/);
  assert.match(d, /### Theme[\s\S]*\| `--bg` \| `#fffcf0` \| `#0b0d14` \|/);
  assert.match(d, /\(measured, CSS\)/);
  assert.doesNotMatch(d, /### Intent/);
});

test('references.md has take / ignore / use it for, the phone view and the behaviour', () => {
  const r = files['references.md'];
  assert.match(r, /\*\*Take:\*\* projects changing as I scroll/);
  assert.match(r, /\*\*Ignore:\*\* their colors and dark theme/);
  assert.match(r, /\*\*Use it for:\*\* my Work section/);
  assert.match(r, /\*\*Phone view:\*\* `screenshots\/[^`]+phone-view[^`]+\.png`/);
  assert.match(r, /\*\*Phone view of:\*\* Studio home \(390px wide\)/);
  assert.match(r, /\*\*Scroll behaviour\*\* \(`section#work > div\.work`\): pinned section, scroll-driven/);
});

test('phone views stay out of the tokens', () => {
  assert.doesNotMatch(files['tokens.css'], /#ff00aa/);
  assert.match(files['tokens.css'], /--color-primary: #b6fe00;/);
});

test('tokens.diff.md compares with the tokens pasted on the project', () => {
  const t = files['tokens.diff.md'];
  assert.ok(t, 'tokens.diff.md is written');
  assert.match(t, /\| `--color-background` \| `#f4f3ef` \| `--bg` \|/); // same
  assert.match(t, /\| `--color-primary` \| `#b6fe00` \| `--primary` \| `#ff0066` \|/); // conflict
  assert.match(t, /--color-content: #1d4ed8;/); // new
  const without = buildProjectFiles({ ...board, ownTokens: undefined }, pins, { date: t0 }).map((f) => f.name);
  assert.ok(!without.includes('tokens.diff.md'));
});

test('per-site files only when there is more than one site', () => {
  assert.ok(!Object.keys(files).some((n) => n.startsWith('sites/')));
  const other = { ...pins[0], id: 'q1', hostname: 'other.test', url: 'https://other.test/' };
  const names = buildProjectFiles(board, [...pins, other], { date: t0 }).map((f) => f.name);
  assert.ok(names.includes('sites/studio-test.DESIGN.md') && names.includes('sites/other-test.DESIGN.md'));
});

test('a reference about motion without a recording from its site is flagged', () => {
  const still = { ...common, id: 's1', kind: 'page', title: 'Hero', note: 'the parallax on scroll', hostname: 'elsewhere.test' };
  const tagged = { ...common, id: 's2', kind: 'element', title: 'Card', categories: ['Animation'], hostname: 'elsewhere.test' };
  const plain = { ...common, id: 's3', kind: 'page', title: 'Footer', note: 'the link colors', hostname: 'elsewhere.test' };
  assert.deepEqual(motionWithoutRecording([still, tagged, plain]).map((p) => p.id), ['s1', 's2']);
  // studio.test has a recording, so its stills about scrolling are covered.
  assert.deepEqual(motionWithoutRecording(pins), []);
});

test('the site DESIGN.md explains roles, theme and scroll behaviour', () => {
  const md = buildSiteDesignMd(pins[0], { date: t0 });
  assert.match(md, /\| Token \| Value \| Role \(guessed\) \| Used on \|/);
  assert.match(md, /## Theme\n\nCaptured in \*\*light\*\* mode \(the computer was set to light\)\.\nThe site also has a \*\*dark\*\* theme: it follows the system setting \(`prefers-color-scheme`\), switches with `html\[data-theme\]="light"`, has a theme toggle \("Toggle theme"\) and remembers the choice \(`nw-theme=light`\)/);
  assert.match(md, /## Scroll behaviour[\s\S]*Length: 6300px of scroll, 10 slides, about 630px each \(from the layout\)/);
  assert.match(md, /Content colors \(`#1d4ed8`\) fill one or two large areas/);
  assert.equal(colorUses({ uses: { buttons: 1, links: 0, active: 2 } }), '1 button, 2 active states');
  assert.deepEqual(themeLines(null), []);
});

test('describeScenes also reports CSS scroll timelines and stray clicks', () => {
  const b = describeScenes({ timelines: [{ type: 'view()', name: 'reveal', selector: 'section > img' }], reveals: [{ trigger: 'Menu', kind: 'drawer', entrance: 'slides in from the right' }] });
  assert.match(b[0].lines[0], /animation-timeline: view\(\)/);
  const c = describeScenes({ reveals: [{ trigger: 'Menu', kind: 'drawer', entrance: 'slides in from the right' }] });
  assert.deepEqual(c[0].lines, ['On click: "Menu" opens a drawer (slides in from the right)']);
});

test('clicks while recording keep a before, during and after frame', () => {
  const candidates = Array.from({ length: 40 }, (_, i) => ({ t: i * 150, diff: i % 7 }));
  labelClickSteps(candidates, [{ t: 3000, text: 'Open' }]);
  const labels = candidates.filter((c) => c.label).map((c) => `${c.t} ${c.label}`);
  assert.deepEqual(labels, ['3000 before "Open"', '3300 during "Open"', '3900 after "Open"']);
  const picked = pickKeyFrames(candidates, 8);
  assert.equal(picked.length, 8);
  assert.ok(picked.filter((c) => c.label).length === 3, 'labelled frames are always kept');
  assert.deepEqual(picked.map((c) => c.t), [...picked.map((c) => c.t)].sort((a, b) => a - b));
});
