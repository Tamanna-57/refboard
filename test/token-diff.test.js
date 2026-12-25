import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeColor, parseCssVars, compareTokens, buildTokensDiffMd } from '../src/lib/token-diff.js';

test('colors are normalized from hex, rgb() and hsl()', () => {
  assert.equal(normalizeColor('#FFF'), '#ffffff');
  assert.equal(normalizeColor('rgb(29, 78, 216)'), '#1d4ed8');
  assert.equal(normalizeColor('rgba(0, 0, 0, .5)'), '#00000080');
  assert.equal(normalizeColor('rgb(100% 0% 0%)'), '#ff0000');
  assert.equal(normalizeColor('hsl(0 100% 50%)'), '#ff0000');
  assert.equal(normalizeColor('oklch(0.6 0.1 250)'), null);
});

test('variables are read with comments removed and var() resolved', () => {
  const v = parseCssVars('/* --nope: 1px; */ :root { --brand: #f3b44a; --btn-bg: var(--brand); --gap: var(--missing, 12px); }');
  assert.equal(v.has('--nope'), false);
  assert.equal(v.get('--btn-bg'), '#f3b44a');
  assert.equal(v.get('--gap'), '12px');
});

test('same, new and conflicting tokens', () => {
  const mine = ':root { --bg: #fffcf0; --ink: #16140e; --primary: #c3e93c; --font-sans: "General Sans", sans-serif; --space-3: 13px; --radius-card: 1rem; }';
  const ref = [
    { token: '--color-background', value: '#fffcf0', group: 'color' },
    { token: '--color-primary', value: '#f3b44a', group: 'color' },
    { token: '--color-text-primary', value: '#17150f', group: 'color' }, // within a hair: same
    { token: '--color-content', value: '#1d4ed8', group: 'color' },
    { token: '--font-body', value: '"General Sans", Helvetica, sans-serif', group: 'font' },
    { token: '--text-sm', value: '13px', group: 'type size' }, // 13px gap is not a 13px font size
    { token: '--radius-2', value: '16px', group: 'radius' }, // 1rem
  ];
  const { rows, counts } = compareTokens(mine, ref);
  const status = Object.fromEntries(rows.map((r) => [r.token, `${r.status}${r.yours ? ` ${r.yours}` : ''}`]));
  assert.deepEqual(status, {
    '--color-background': 'same --bg',
    '--color-primary': 'conflict --primary',
    '--color-text-primary': 'same --ink',
    '--color-content': 'new',
    '--font-body': 'same --font-sans',
    '--text-sm': 'new',
    '--radius-2': 'same --radius-card',
  });
  assert.deepEqual(counts, { same: 4, new: 2, conflict: 1 });
  const md = buildTokensDiffMd('Portfolio', compareTokens(mine, ref));
  assert.match(md, /\*\*4 same, 2 new, 1 conflict\*\*/);
  assert.match(md, /## Only the new tokens[\s\S]*--color-content: #1d4ed8;/);
  assert.match(md, /\| `--color-primary` \| `#f3b44a` \| `--primary` \| `#c3e93c` \|/);
});
