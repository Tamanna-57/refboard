// Compares the tokens Refboard measured with the project's own tokens.css, so the
// brief can say what's already there ("same"), what to add ("new") and where the
// two disagree ("conflicts"). Pure functions, no browser APIs.

const NAMED = { white: '#ffffff', black: '#000000', transparent: 'transparent' };

const hex2 = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

function hslToHex(h, s, l) {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return '#' + hex2(f(0) * 255) + hex2(f(8) * 255) + hex2(f(4) * 255);
}

// Any CSS color we can read without a browser → "#rrggbb" (or "#rrggbbaa"); null otherwise.
export function normalizeColor(v) {
  const s = String(v || '').trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    return h.length === 6 || h.length === 8 ? `#${h.slice(0, 6)}${h.length === 8 && h.slice(6) !== 'ff' ? h.slice(6) : ''}` : null;
  }
  m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    const [r, g, b] = parts.slice(0, 3).map((x) => (x.endsWith('%') ? parseFloat(x) * 2.55 : parseFloat(x)));
    const a = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    return '#' + hex2(r) + hex2(g) + hex2(b) + (a < 1 ? hex2(a * 255) : '');
  }
  m = /^hsla?\(([^)]+)\)$/.exec(s);
  if (m) {
    const [h, sat, l] = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    return hslToHex(h, sat, l);
  }
  return null;
}

const rgbOf = (hex) => {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const colorClose = (a, b) => {
  if (!a || !b || a === 'transparent' || b === 'transparent') return a === b;
  const [x, y] = [rgbOf(a), rgbOf(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) <= 6 && (a.length > 7) === (b.length > 7);
};

// "1.5rem" → 24, "200ms" → 200, "0.2s" → 200; null if not a plain length/time.
function number(v) {
  const m = /^(-?[\d.]+)(px|rem|em|ms|s)?$/.exec(String(v).trim());
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[2] === 'rem' || m[2] === 'em' ? n * 16 : m[2] === 's' ? n * 1000 : n;
}

const firstFamily = (v) => String(v).split(',')[0].trim().replace(/^["']|["']$/g, '').toLowerCase();
const squash = (v) => String(v).toLowerCase().replace(/\s+/g, ' ').replace(/\s*([(),])\s*/g, '$1').trim();

// Every "--name: value" in a stylesheet (comments removed), with var() resolved.
export function parseCssVars(text) {
  const vars = new Map();
  const css = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) vars.set(m[1].toLowerCase(), m[2].trim());
  const resolve = (v, depth = 0) => (depth > 4 ? v : v.replace(/var\((--[\w-]+)(?:\s*,\s*([^)]+))?\)/g, (all, name, fallback) => (vars.has(name.toLowerCase()) ? resolve(vars.get(name.toLowerCase()), depth + 1) : fallback || all)));
  for (const [k, v] of vars) vars.set(k, resolve(v));
  return vars;
}

// Common names for the same role, so "--primary" in your file meets "--color-primary".
const ALIASES = {
  '--color-primary': ['--primary', '--brand', '--color-brand', '--accent', '--color-accent'],
  '--color-background': ['--bg', '--background', '--color-bg', '--page-bg', '--surface-0'],
  '--color-surface': ['--surface', '--card', '--color-card', '--bg-elevated'],
  '--color-text-primary': ['--text', '--fg', '--foreground', '--ink', '--color-text', '--color-fg', '--color-ink'],
  '--color-text-secondary': ['--muted', '--text-muted', '--color-muted', '--text-2', '--ink-2'],
  '--font-body': ['--font', '--font-sans', '--font-family', '--font-base', '--sans', '--font-text'],
  '--font-display': ['--font-heading', '--font-headings', '--font-serif', '--font-title'],
};

// A number only counts as the same token if your variable's name fits the group:
// 16px as a font size isn't the same token as a 16px gap.
const NAME_FITS = {
  'type size': /text|font|fs|size|type/,
  radius: /radius|round|corner|(^|-)r-/,
  spacing: /space|spacing|gap|pad|margin|gutter/,
  duration: /dur|duration|time|speed|transition|motion/,
  easing: /ease|easing|curve|bezier|motion/,
  shadow: /shadow|elev|depth/,
  font: /font|family|sans|serif|mono|type/,
};
const fits = (group, name) => !NAME_FITS[group] || NAME_FITS[group].test(name);

function kindOf(token, value) {
  if (normalizeColor(value)) return 'color';
  if (/^--font-/.test(token)) return 'font';
  if (number(value) !== null) return 'number';
  return 'text';
}

function sameValue(kind, a, b) {
  if (kind === 'color') return colorClose(normalizeColor(a), normalizeColor(b));
  if (kind === 'font') return firstFamily(a) === firstFamily(b);
  if (kind === 'number') return number(b) !== null && Math.abs(number(a) - number(b)) <= 0.5;
  return squash(a) === squash(b);
}

// refTokens: [{ token, value, group }] → { rows: [{ ...ref, status, yours, yourValue }], counts }
export function compareTokens(ownText, refTokens) {
  const own = parseCssVars(ownText);
  const rows = refTokens.map((ref) => {
    const kind = kindOf(ref.token, ref.value);
    const match = [...own].find(([name, v]) => fits(ref.group, name) && (kind === 'font' || kindOf('', v) === kind) && sameValue(kind, ref.value, v));
    if (match) return { ...ref, status: 'same', yours: match[0], yourValue: match[1] };
    const names = [ref.token, ...(ALIASES[ref.token] || [])];
    const named = names.map((n) => (own.has(n) ? [n, own.get(n)] : null)).find(Boolean);
    if (named) return { ...ref, status: 'conflict', yours: named[0], yourValue: named[1] };
    return { ...ref, status: 'new', yours: null, yourValue: null };
  });
  const counts = { same: 0, new: 0, conflict: 0 };
  for (const r of rows) counts[r.status]++;
  return { rows, counts, ownCount: own.size };
}

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const table = (headers, rows) => (rows.length ? [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n') : '');

export function buildTokensDiffMd(boardName, diff) {
  const { rows, counts, ownCount } = diff;
  const by = (s) => rows.filter((r) => r.status === s);
  const out = [
    `# ${boardName}: reference tokens compared with yours`,
    '',
    `Your tokens.css has ${ownCount} variables. Of the ${rows.length} tokens Refboard measured: **${counts.same} same, ${counts.new} new, ${counts.conflict} conflict${counts.conflict === 1 ? '' : 's'}**.`,
    '',
    '- **Same:** you already have this value. Use your token; don’t add a second one.',
    '- **New:** not in your project. Add it (the CSS is at the bottom).',
    '- **Conflict:** you have this token (or a common alias of it) with a different value. Keep yours unless the brief says the reference should win.',
    '',
  ];
  if (counts.conflict) out.push('## Conflicts', '', table(['Reference token', 'Reference value', 'Your token', 'Your value', 'Group'], by('conflict').map((r) => [`\`${r.token}\``, `\`${r.value}\``, `\`${r.yours}\``, `\`${r.yourValue}\``, r.group])), '');
  if (counts.new) out.push('## New', '', table(['Token', 'Value', 'Group'], by('new').map((r) => [`\`${r.token}\``, `\`${r.value}\``, r.group])), '');
  if (counts.same) out.push('## Same', '', table(['Reference token', 'Value', 'Your token'], by('same').map((r) => [`\`${r.token}\``, `\`${r.value}\``, `\`${r.yours}\``])), '');
  if (counts.new) out.push('## Only the new tokens', '', '```css', ':root {', ...by('new').map((r) => `  ${r.token}: ${r.value};`), '}', '```', '');
  return out.join('\n');
}
