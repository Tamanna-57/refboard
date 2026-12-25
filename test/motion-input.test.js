// What you did while recording, read correctly: how far you scrolled (not just
// where you ended), drags (not clicks), and hovers (not content scrolling under
// a still pointer). From a designer's review of a real export.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeMotion, scrollRange, scrollText } from '../src/lib/motion.js';

const base = { duration: 9000, rect: { left: 0, top: 0, width: 1200, height: 700 }, viewport: { width: 1280, height: 800 }, url: 'https://studio.test/', animations: [], changes: [], scroll: [] };

test('reports how far down you went, not only where you ended', () => {
  // Down to 3,739px, then back up near the start: the old summary said "scrolled 202px".
  const m = analyzeMotion({ ...base, scrollers: [{ target: 'page', from: 0, min: 0, max: 3739, to: 202, travelled: 7276 }], events: [{ t: 100, type: 'scroll', y: 300 }] });
  assert.match(m.summary, /scrolled down to 3,739px, then back up to 202px/);
  assert.doesNotMatch(m.summary, /scrolled 202px/);
  assert.equal(m.scrolled, 3739);
});

test('an inner scrolling container is named', () => {
  assert.equal(scrollText({ target: 'main.wrapper', from: 0, min: 0, max: 2400, to: 2400, travelled: 2400 }), 'scrolled down to 2,400px inside `main.wrapper`');
});

test('older recordings fall back to the window samples', () => {
  const r = scrollRange({ scroll: [[0, 0, 0], [300, 0, 1800], [900, 0, 400]] });
  assert.deepEqual({ min: r.min, max: r.max, to: r.to }, { min: 0, max: 1800, to: 400 });
  assert.equal(scrollRange({ scroll: [[0, 0, 0], [300, 0, 0]] }), null);
});

// A ring that rotates while you drag it.
const ringTurn = { selector: 'div.ring', tag: 'div', text: 'Projects', prop: 'transform', transition: 'none', samples: 6,
  series: [[0, 'none'], [1300, 'matrix(0.94, 0.34, -0.34, 0.94, 0, 0)'], [1500, 'matrix(0.77, 0.64, -0.64, 0.77, 0, 0)'], [1700, 'matrix(0.5, 0.87, -0.87, 0.5, 0, 0)']] };

test('a drag is a drag, not a click', () => {
  const m = analyzeMotion({ ...base, events: [{ t: 1200, type: 'drag', target: 'div.ring', text: 'Projects', dx: -340, dy: 12, ms: 700 }], changes: [ringTurn] });
  const e = m.effects.find((x) => x.targets[0].selector === 'div.ring');
  assert.equal(e.trigger.type, 'drag');
  assert.equal(e.trigger.text, 'while dragging "Projects" (left 340px)');
  assert.match(m.summary, /You dragged on `div\.ring` \("Projects"\) \(left 340px\)/);
  assert.doesNotMatch(JSON.stringify(m), /on click/);
});

test('content scrolling under a still pointer is not a hover', () => {
  // A size change while scrolling; the only "hover" came from the page moving under the pointer.
  const grow = { selector: 'div.card', tag: 'div', text: 'Card', prop: 'width', transition: 'none', samples: 5, series: [[0, '300px'], [420, '340px'], [600, '380px']] };
  const events = [{ t: 300, type: 'scroll', y: 400 }, { t: 380, type: 'hover', target: 'div.card', text: 'Card', moved: false }];
  const m = analyzeMotion({ ...base, events, changes: [grow] });
  assert.equal(m.effects[0].trigger.type, 'scroll');
  // A real hover (the pointer moved) still counts.
  const real = analyzeMotion({ ...base, events: [{ t: 300, type: 'scroll', y: 400 }, { t: 380, type: 'hover', target: 'div.card', text: 'Card', moved: true }], changes: [grow] });
  assert.equal(real.effects[0].trigger.type, 'hover');
});
