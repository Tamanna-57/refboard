// Builds the files Refboard writes into a project folder when you click Build
// (and into the ZIP from Export): DESIGN.md, SKILL.md, PROMPT.md, references.md,
// tokens (css, json, Tailwind v3 and v4), one DESIGN.md per source site, any
// DESIGN.md files the user attached, and refboard.json (to restore the board).
// The folder is laid out so it can be handed to Claude Code as-is, or dropped
// into .claude/skills/ as a skill. Pure functions, no browser APIs.

import { consolidate } from './generate.js';
import { siteOf, siteSummary, buildSiteDesignMd, contrast, wcag, fontTokenNames, colorUses, themeLines, themeVarRows, behaviourOf, unmeasuredOf } from './design-md.js';
import { analyzeMotion } from './motion.js';
import { compareTokens, buildTokensDiffMd } from './token-diff.js';
import { slug, pinPaths } from './paths.js';

/* ---------- markdown helpers ---------- */

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const code = (v) => (v === undefined || v === null || v === '' ? '—' : `\`${v}\``);
function table(headers, rows) {
  if (!rows.length) return '';
  return [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
}
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const hex2 = (n) => Math.round(n).toString(16).padStart(2, '0');
// "rgba(1, 57, 0, 0.08) 0px 2px" → "#01390014 0px 2px"
const hexify = (v) => String(v).replace(/rgba?\(([^)]+)\)/g, (m, inner) => {
  const [r, g, b, a = 1] = inner.split(/[\s,/]+/).filter(Boolean).map(parseFloat);
  return a < 0.05 ? 'transparent' : '#' + hex2(r) + hex2(g) + hex2(b) + (a < 1 ? hex2(a * 255) : '');
});
const toMs = (v) => (typeof v === 'number' ? v : String(v).endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);
// A YAML double-quoted scalar (JSON strings are valid YAML), so ': ' or '#' in a
// project name can't break the frontmatter.
const yamlString = (v) => JSON.stringify(String(v));
const KIND_LABEL = { element: 'Section', page: 'Screenshot', recording: 'Recording' };

// Keep in sync with MOTION_WORDS in src/content/picker.js.
export const MOTION_WORDS = /\b(anim\w*|scroll\w*|motion|hover\w*|transition\w*|parallax|sticky|pin(ned)?|reveal\w*|fade\w*|slid\w*|carousel|marquee|stagger\w*|easing|bounc\w*|spring\w*|morph\w*)\b/i;
export const isAboutMotion = (p) => p.categories?.includes('Animation') || MOTION_WORDS.test(`${p.note || ''} ${p.useFor || ''}`);

// Stills that are about motion, from sites that have no recording in this set:
// Claude can't see movement in a screenshot, so Build and Export warn first.
export function motionWithoutRecording(pins) {
  const recorded = new Set(pins.filter((p) => p.kind === 'recording').map((p) => p.hostname));
  return pins.filter((p) => p.kind !== 'recording' && isAboutMotion(p) && !recorded.has(p.hostname));
}

function filesOf(pin) {
  return pin.files?.screenshot || pin.files?.video ? pin.files : pinPaths(pin);
}

// Attached DESIGN.md files (from other tools), one per pin that has one.
function attachedFiles(pins) {
  return pins.filter((p) => p.designMd?.text).map((p) => ({ pin: p, name: `attached/${slug(p.hostname, 30)}-${slug(p.id, 8)}.md`, data: p.designMd.text }));
}

/* ---------- the short brief ---------- */

// Phone views are extra screenshots of another reference: they stay out of the merged tokens.
const mainOf = (pins) => pins.filter((p) => !p.phoneOf);
const phoneFor = (pins, pin) => pins.find((p) => p.phoneOf === pin.id);

// Scroll behaviour of every reference, recordings first (they're measured), one per section.
function behaviourBlocks(pins) {
  const seen = new Set();
  const out = [];
  for (const p of [...pins].sort((a, b) => (b.kind === 'recording') - (a.kind === 'recording'))) {
    for (const b of behaviourOf(p)) {
      const key = `${p.hostname}|${b.selector}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...b, pin: p });
    }
  }
  return out;
}

// Special effects of every reference, measured ones first, one per element and site.
function specialEffects(pins) {
  const seen = new Map();
  // One entry per element: a ring you dragged sits at a slightly different place in each capture.
  for (const p of pins) for (const u of unmeasuredOf(p)) if (!seen.has(`${p.hostname}|${u.key}`)) seen.set(`${p.hostname}|${u.key}`, { ...u, pin: p });
  return [...seen.values()].sort((a, b) => b.measured - a.measured);
}

const oneLine = (b) => b.lines.filter((l) => !/^Seen while recording/.test(l)).map((l) => l.replace(/^(Pattern|Length|On screen|On click|On): /, '')).join('; ');

// The picture to look at first: what moves, else the section the notes are about.
function openFirst(pins) {
  const main = mainOf(pins);
  const rec = main.find((p) => p.kind === 'recording' && behaviourOf(p).length) || main.find((p) => p.kind === 'recording');
  const scene = main.find((p) => p.kind !== 'recording' && behaviourOf(p).length && p.note);
  const noted = main.find((p) => p.kind === 'element' && p.note) || main.find((p) => p.note);
  const pick = rec || scene || noted || main[0];
  if (!pick) return null;
  const f = filesOf(pick);
  return { pin: pick, file: f.contactSheet || f.screenshot || f.video, why: pick.kind === 'recording' ? 'key frames of the motion, numbered' : `“${pick.title}”` };
}

// Up to ten lines: the goal, what to take and ignore, the behaviour, the first picture.
function briefSummary(board, pins, ctx = {}) {
  const main = mainOf(pins);
  const uses = [...new Set(main.map((p) => p.useFor).filter(Boolean))];
  const takes = main.filter((p) => p.note);
  const ignores = [...new Set(main.map((p) => p.ignore).filter(Boolean))];
  const blocks = behaviourBlocks(main);
  const special = specialEffects(main);
  const first = openFirst(pins);
  const theme = main.map((p) => siteOf(p)?.theme).find((t) => t?.mode);
  const phones = pins.filter((p) => p.phoneOf);
  const many = (list, fmt) => (list.length > 3 ? `${list.slice(0, 3).map(fmt).join('; ')}; and ${list.length - 3} more (references.md)` : list.map(fmt).join('; '));
  return [
    // The user's own line comes first: it's the most useful thing in the folder.
    board.brief
      ? `- **In your words:** ${board.brief}${uses.length ? ` (for ${uses.join('; ')})` : ''}`
      : `- **Goal:** ${uses.length ? uses.join('; ') : `UI for ${board.name}`}, from ${plural(main.length, 'reference')}.`,
    takes.length ? `- **Take:** ${many(takes, (p) => `${p.note} _(${p.hostname})_`)}` : board.brief ? null : '- **Take:** no notes: ask the user what to take before you build',
    `- **Ignore:** ${ignores.length ? `${ignores.join('; ')}. Also` : 'Always'} logos, brand names, copy and photos.`,
    blocks.length ? `- **Behaviour:** ${oneLine(blocks[0])}${blocks.length > 1 ? ` (and ${blocks.length - 1} more in DESIGN.md §7)` : ''}` : null,
    special.length ? `- **Special effects:** ${[special.filter((u) => u.measured).map((u) => u.short).join('; '), special.filter((u) => !u.measured).length ? `couldn't be measured: ${special.filter((u) => !u.measured).map((u) => u.short).join('; ')}, so build ${special.filter((u) => !u.measured).length === 1 ? 'it' : 'them'} from the frames and notes` : ''].filter(Boolean).join('; ')} (DESIGN.md §7)` : null,
    first?.file ? `- **Open first:** ${code(first.file)} (${first.why})${phones.length ? `; phone views (390px) are in \`screenshots/\` too` : '; there is no phone view, so take small screens from the breakpoints in DESIGN.md §4'}` : null,
    theme ? `- **Theme:** captured ${theme.mode}${theme.otherTheme ? `; the site also has a ${theme.otherTheme} theme. Build ${theme.mode} unless asked` : ''}.` : null,
    ctx.diff ? `- **Your tokens:** ${ctx.diff.counts.same} same, ${ctx.diff.counts.new} new, ${ctx.diff.counts.conflict} conflicting → \`tokens.diff.md\`. Reuse yours; add only the new ones.` : null,
    '- **Trust:** values marked _measured_ were read from the live page; color roles, token names, base units and motion triggers are _guessed_.',
    '- **Values:** `DESIGN.md` (the system), `references.md` (every capture and its files), `tokens.css`.',
  ].filter(Boolean);
}

// Every token in tokens.css as { token, value, group }, for comparing with the user's own.
function refTokenList(tokens, pins, mt) {
  let group = '';
  const GROUP = { color: 'color', type: 'type size', spacing: 'spacing', radius: 'radius', elevation: 'shadow', motion: 'duration' };
  return tokenLines(tokens, pins, mt).flatMap((l) => {
    const c = /\/\* (\w+) \*\//.exec(l);
    if (c) {
      group = GROUP[c[1]] || c[1];
      return [];
    }
    const m = /^\s*(--[\w-]+):\s*(.+);$/.exec(l);
    if (!m) return [];
    const g = m[1].startsWith('--font-') ? 'font' : m[1].startsWith('--ease-') ? 'easing' : group;
    return [{ token: m[1], value: m[2], group: g }];
  });
}

/* ---------- gathering the system from many references ---------- */

function sitesOf(pins) {
  const seen = new Map();
  for (const p of pins) {
    const sys = siteOf(p);
    if (sys?.colors && !seen.has(p.hostname)) seen.set(p.hostname, { host: p.hostname, sys, pin: p });
  }
  return [...seen.values()];
}

// The site whose system wins for a focus area: one tagged with it, else the most-referenced.
function leadSite(pins, sites, category) {
  const tagged = pins.find((p) => p.categories?.includes(category) && siteOf(p)?.colors);
  if (tagged) return sites.find((s) => s.host === tagged.hostname);
  const counts = new Map();
  pins.forEach((p) => counts.set(p.hostname, (counts.get(p.hostname) || 0) + 1));
  return [...sites].sort((a, b) => (counts.get(b.host) || 0) - (counts.get(a.host) || 0))[0];
}

function motionTokens(pins, sites) {
  const durations = new Map();
  const easings = new Map();
  const add = (map, k, src) => {
    if (k === undefined || k === null || k === '' || k === 'linear' || Number.isNaN(k)) return;
    const e = map.get(k) || { value: k, n: 0, sources: new Set() };
    e.n++;
    e.sources.add(src);
    map.set(k, e);
  };
  for (const s of sites) {
    for (const d of s.sys.motion?.durations || []) {
      const v = Math.round(toMs(d));
      if (v > 0 && v <= 2000) add(durations, v, s.host);
    }
    for (const e of s.sys.motion?.easings || []) add(easings, e, s.host);
  }
  for (const p of pins.filter((x) => x.kind === 'recording')) {
    for (const e of motionOf(p).effects) {
      if (e.durationSource === 'css' && e.duration > 0 && e.duration <= 2000) add(durations, Math.round(e.duration), p.hostname);
      if (e.easing) add(easings, e.easing, p.hostname);
    }
  }
  const ds = [...durations.values()].sort((a, b) => a.value - b.value).slice(0, 6);
  // Named in order, so the scale reads naturally: fast < base < slow < slower…
  const names = ds.length <= 3 ? ['fast', 'base', 'slow'] : ds.length === 4 ? ['fast', 'base', 'slow', 'slower'] : ['instant', 'fast', 'base', 'slow', 'slower', 'slowest'];
  const durationTokens = ds.map((d, i) => ({ token: `--duration-${names[i]}`, ms: d.value, sources: [...d.sources] }));
  const es = [...easings.values()].sort((a, b) => b.n - a.n).slice(0, 4);
  const easeNames = ['standard', 'emphasized', 'gentle', 'alt'];
  const easingTokens = es.map((e, i) => ({ token: `--ease-${easeNames[i]}`, value: e.value, sources: [...e.sources] }));
  return { durationTokens, easingTokens };
}

function motionOf(pin) {
  return pin.motionAnalysis || analyzeMotion(pin.motion);
}

// Filled buttons are Primary (brand-colored or the first filled one), then Secondary.
function buttonNames(list, primaryHex) {
  const filled = list.filter((v) => v.styles['background-color']);
  const primary = filled.find((v) => primaryHex && v.styles['background-color'].toLowerCase() === primaryHex.toLowerCase()) || filled[0];
  const used = {};
  return list.map((v) => {
    let name = v === primary ? 'Primary' : v.styles['background-color'] ? 'Secondary' : v.styles.border ? 'Outline' : 'Ghost';
    used[name] = (used[name] || 0) + 1;
    return used[name] > 1 ? `${name} ${used[name]}` : name;
  });
}

/* ---------- sections of DESIGN.md ---------- */

function referenceBoard(pins) {
  return table(
    ['#', 'Reference', 'Type', 'What to take from it', 'File'],
    pins.map((p, i) => {
      const f = filesOf(p);
      return [i + 1, `${p.title} (${p.hostname})`, p.phoneOf ? `Phone view (${p.phoneWidth || 390}px)` : KIND_LABEL[p.kind] || p.kind, p.note || (p.categories?.length ? `Focus: ${p.categories.join(', ')}` : '—'), code(f.screenshot || f.contactSheet || f.video)];
    }),
  );
}

function visualDirection(pins, sites, tokens) {
  const out = ['## 1. Visual direction', ''];
  const primary = tokens.colors.items.find((c) => /^primary/i.test(c.role));
  const fonts = tokens.fonts.items;
  const lines = [];
  if (primary) lines.push(`Built around ${primary.hex} as the brand color`);
  if (fonts.length) lines.push(`${fonts.map((f) => f.family).slice(0, 2).join(' and ')} typography`);
  if (lines.length) out.push(`**In one line:** ${lines.join(', with ')}.`, '');
  for (const s of sites) out.push(`- **${s.host}:** ${siteSummary(s.sys)}`);
  if (sites.length) out.push('');
  out.push('### Reference board', '', referenceBoard(pins), '');
  for (const s of sites.filter((x) => x.sys.theme?.mode)) {
    out.push(`### Theme${sites.length > 1 ? ` (${s.host})` : ''}`, '', ...themeLines(s.sys.theme), '');
    const rows = themeVarRows(s.sys.theme);
    if (rows.length) out.push(table(['Variable', 'Light', 'Dark'], rows.map(([n, l, d]) => [code(n), code(l), code(d)])), '');
  }
  return out;
}

const ROLE_ORDER = ['primary', 'accent', 'content', 'background', 'surface', 'text', 'border'];
const roleRank = (role) => {
  const i = ROLE_ORDER.findIndex((r) => String(role).toLowerCase().startsWith(r));
  return i < 0 ? ROLE_ORDER.length : i;
};

function colorSection(tokens, sites) {
  // Listed by role (brand first), not by how much of the page each one covers.
  const items = tokens.colors.items.map((c, i) => ({ c, i })).sort((a, b) => roleRank(a.c.role) - roleRank(b.c.role) || a.i - b.i).map((x) => x.c);
  if (!items.length) return [];
  const out = ['## 2. Color', '', tokens.colors.src.tagged ? `Taken from the references you tagged **Color**.` : 'Merged from all references (tag a reference with **Color** to make it the source).', ''];
  // What each color is used on, from the site it came from: that's why it got its role.
  const usesOf = (c) => sites.map((s) => s.sys.colors.find((x) => x.hex === c.hex)).map(colorUses).find(Boolean) || '';
  out.push(table(['Token', 'Value (measured)', 'Role (guessed)', 'Used on', 'Source'], items.map((c) => [code(c.token), code(c.hex), c.role, usesOf(c) || c.roles.join(', '), c.sources.join(', ')])), '');
  // Contrast pairings: every text-ish color on every background-ish color.
  const bgs = items.filter((c) => /background|surface|primary/i.test(c.role) && c.hex.length === 7).slice(0, 5);
  const texts = items.filter((c) => /text|primary|accent/i.test(c.role) && c.hex.length === 7).slice(0, 6);
  const pairs = [];
  for (const b of bgs) for (const t of texts) if (b.hex !== t.hex && contrast(t.hex, b.hex) >= 3) pairs.push([t, b, contrast(t.hex, b.hex)]);
  pairs.sort((a, b) => b[2] - a[2]);
  if (pairs.length) {
    out.push('### Contrast pairings', '', 'Use the pairs marked AA or better for body text; "AA large" only for headings 24px+ or bold 19px+.', '');
    out.push(table(['Text', 'On background', 'Contrast', 'WCAG'], pairs.slice(0, 12).map(([t, b, r]) => [`${code(t.hex)} ${t.role}`, `${code(b.hex)} ${b.role}`, `${r}:1`, wcag(r)])), '');
  }
  out.push('### Rules', '');
  const primary = items.find((c) => /^primary/i.test(c.role));
  const bg = items.find((c) => /^background/i.test(c.role));
  if (primary) out.push(`- ${code(primary.token)} (${primary.hex}) is for primary actions and brand moments${usesOf(primary) ? ` (the site uses it on ${usesOf(primary)})` : ''}. Use it sparingly so it stays loud.`);
  const content = items.filter((c) => /^content/i.test(c.role));
  if (content.length) out.push(`- ${content.map((c) => `${code(c.token)} (${c.hex})`).join(', ')} fill${content.length === 1 ? 's' : ''} one or two large areas on the site (a feature card, an image backdrop): content, not brand. Don't use for buttons or links.`);
  if (bg) out.push(`- Page background is ${code(bg.token)} (${bg.hex}); cards and raised areas use the Surface colors.`);
  out.push('- Never introduce new hex values in components: add a token first.', '');
  return out;
}

function typographySection(tokens, sites, pins) {
  const fonts = tokens.fonts.items;
  if (!fonts.length) return [];
  const out = ['## 3. Typography', ''];
  out.push('### Families', '', table(['Family', 'Role', 'Weights', 'Fallback stack', 'Source'], fonts.map((f) => [f.family, f.usage?.join(', ') || 'text', f.weights.join(', '), code(f.stack), f.sources.join(', ')])), '');
  out.push('> These are the families the sites load. If a font isn’t licensed for your project, pick the closest available family and keep the scale and weights.', '');
  const scale = tokens.typeScale.items.slice().sort((a, b) => parseFloat(a.size) - parseFloat(b.size));
  if (scale.length) {
    out.push('### Type scale', '', 'Sizes, weights and line heights are measured; the token names are Refboard’s.', '', table(['Token', 'Size', 'Weight', 'Line height', 'Tracking', 'Family', 'Used on'], scale.map((t) => [code(t.name ? `--${t.name}` : ''), t.size, t.weight, t.lineHeight, t.letterSpacing, t.family, (t.tags || []).join(', ')])), '');
  }
  const lead = leadSite(pins, sites, 'Typography');
  const els = Object.entries(lead?.sys.typography?.elements || {});
  if (els.length) {
    out.push(`### Text styles (from ${lead.host})`, '', table(['Style', 'Family', 'Size', 'Weight', 'Line height', 'Tracking', 'Case', 'Color'], els.map(([k, v]) => [code(k), v.family, v.size, v.weight, v.lineHeight, v.letterSpacing, v.transform || '—', v.color || '—'])), '');
  }
  return out;
}

function spacingSection(pins, sites) {
  const lead = leadSite(pins, sites, 'Layout');
  if (!lead) return [];
  const sp = lead.sys.spacing || {};
  const l = lead.sys.layout || {};
  const out = ['## 4. Spacing & layout', '', `From ${lead.host}${pins.some((p) => p.categories?.includes('Layout')) ? ' (tagged Layout)' : ''}.`, ''];
  if (sp.base) {
    out.push(`- **Base unit:** ${sp.base}px (guessed from the measured values below). Keep padding, margins and gaps on multiples of it.`);
    out.push(`- **Spacing tokens:** ${[1, 2, 3, 4, 6, 8, 12, 16, 24].map((n) => `\`--space-${n}\` ${n * sp.base}px`).join(' · ')}`);
  }
  if (sp.scale?.length) out.push(`- **Values seen on the site:** ${sp.scale.join(', ')}`);
  if (l.containerWidths?.length) out.push(`- **Container max-widths:** ${l.containerWidths.map((w) => `${w}px`).join(', ')}`);
  if (l.gridColumns?.length) out.push(`- **Grid columns:** ${l.gridColumns.join(', ')}`);
  if (lead.sys.breakpoints?.length) out.push(`- **Breakpoints:** ${lead.sys.breakpoints.map((b) => `${b}px`).join(', ')}`);
  const phones = pins.filter((p) => p.phoneOf);
  if (phones.length) out.push(`- **Phone views (${phones[0].phoneWidth || 390}px wide):** ${phones.map((p) => `${code(filesOf(p).screenshot)} (${p.title.replace(/^Phone view: /, '')})`).join(', ')}. Build the small-screen layout from these, not from guesses.`);
  out.push('');
  return out;
}

function shapeSection(tokens) {
  if (!tokens.radii.items.length && !tokens.shadows.items.length) return [];
  const out = ['## 5. Shape & elevation', ''];
  if (tokens.radii.items.length) out.push('### Radius', '', table(['Token', 'Value', 'Source'], tokens.radii.items.map((r, i) => [code(`--radius-${i + 1}`), code(r.value), r.sources.join(', ')])), '');
  if (tokens.shadows.items.length) out.push('### Elevation', '', table(['Token', 'Value', 'Source'], tokens.shadows.items.map((s, i) => [code(`--shadow-${i + 1}`), code(s.value), s.sources.join(', ')])), '');
  return out;
}

function stateRows(v) {
  const rows = [];
  for (const [state, decl] of Object.entries(v.states || {})) rows.push([`:${state}`, Object.entries(decl).map(([k, val]) => `${k}: ${val}`).join('; ')]);
  return rows;
}

function componentSpec(title, v, extra = []) {
  const out = [`#### ${title}`, ''];
  if (v.sample) out.push(`Example label: “${v.sample}”${v.size ? ` · rendered size ${v.size.width}×${v.size.height}px` : ''} · ${v.count} on the page`, '');
  out.push(table(['Property', 'Value'], [...Object.entries(v.styles).map(([k, val]) => [k, code(val)]), ...extra]), '');
  const states = stateRows(v);
  if (states.length) out.push('States:', '', table(['State', 'Changes'], states.map(([s, c]) => [code(s), c])), '');
  else out.push('_No hover/focus styles were found in the site’s CSS for this component; add a visible focus ring._', '');
  if (v.transition) out.push(`Transition: ${code(v.transition)}`, '');
  return out;
}

function componentsSection(pins, sites, tokens) {
  const lead = leadSite(pins, sites, 'Component');
  const out = ['## 6. Components', ''];
  const c = lead?.sys.components || {};
  const primaryHex = tokens.colors.items.find((x) => /^primary/i.test(x.role))?.hex;
  if (lead && Object.values(c).some((v) => v?.length)) {
    out.push(`Specs measured on ${lead.host}${pins.some((p) => p.categories?.includes('Component')) ? ' (tagged Component)' : ''}. Values are exact computed styles; states come from the site’s CSS.`, '');
    if (c.buttons?.length) {
      out.push('### Button', '');
      const names = buttonNames(c.buttons, primaryHex);
      // Primary first, then the rest in the order they're used.
      c.buttons.map((v, i) => [names[i], v]).sort((a, b) => (a[0] === 'Primary' ? -1 : b[0] === 'Primary' ? 1 : 0))
        .forEach(([name, v]) => out.push(...componentSpec(`${name} button`, v)));
    }
    if (c.inputs?.length) out.push('### Input', '', ...c.inputs.flatMap((v, i) => componentSpec(i ? `Input ${i + 1}` : 'Text input', v)));
    if (c.cards?.length) out.push('### Card', '', ...c.cards.flatMap((v, i) => componentSpec(i ? `Card ${i + 1}` : 'Card', v)));
    if (c.badges?.length) out.push('### Badge', '', ...c.badges.flatMap((v, i) => componentSpec(i ? `Badge ${i + 1}` : 'Badge', v)));
    if (c.links?.length) out.push('### Link', '', ...c.links.flatMap((v) => componentSpec('Text link', v)));
  }
  const sections = pins.filter((p) => p.kind === 'element');
  if (sections.length) {
    out.push('### Patterns you picked', '', 'Sections saved from the references. Rebuild the pattern with this project’s tokens; match the intent, not the pixels.', '');
    for (const p of sections) {
      const f = filesOf(p);
      const ks = p.analysis?.keyStyles || {};
      const layout = ['display', 'flex-direction', 'justify-content', 'align-items', 'gap', 'grid-template-columns', 'padding', 'max-width', 'position']
        .filter((k) => ks[k]).map((k) => [k, code(hexify(ks[k]))]);
      const look = ['background-color', 'background-image', 'color', 'border', 'border-radius', 'box-shadow', 'backdrop-filter', 'font-family', 'font-size', 'font-weight', 'transition']
        .filter((k) => ks[k]).map((k) => [k, code(hexify(ks[k]))]);
      out.push(`#### ${p.title}`, '', `- **From:** ${p.hostname} (${p.url})`, `- **Screenshot:** ${code(f.screenshot)}`, `- **Intent:** ${p.note || '_no note_'}`);
      if (p.analysis?.size) out.push(`- **Size when captured:** ${p.analysis.size.width}×${p.analysis.size.height}px`);
      out.push('');
      if (layout.length) out.push('Layout:', '', table(['Property', 'Value'], layout), '');
      if (look.length) out.push('Look:', '', table(['Property', 'Value'], look), '');
    }
  }
  return out.length > 2 ? out : [];
}

function motionSection(pins, sites, mt) {
  const recordings = pins.filter((p) => p.kind === 'recording');
  const keyframes = sites.flatMap((s) => (s.sys.keyframes || []).filter((k) => k.used).map((k) => ({ ...k, host: s.host })));
  const loops = sites.flatMap((s) => (s.sys.runningAnimations || []).filter((a) => a.iterations === 'infinite').map((a) => ({ ...a, host: s.host })));
  const seenHover = new Set();
  const hovers = sites.flatMap((s) => Object.entries(s.sys.components || {}).flatMap(([kind, list]) => (list || []).filter((v) => v.transition && v.states?.hover).map((v) => ({ kind, v, host: s.host }))))
    .filter(({ kind, v }) => {
      const key = kind + JSON.stringify(v.states.hover) + v.transition;
      return !seenHover.has(key) && seenHover.add(key);
    });
  const blocks = behaviourBlocks(pins);
  const special = specialEffects(pins);
  if (!recordings.length && !keyframes.length && !mt.durationTokens.length && !hovers.length && !blocks.length && !special.length) return [];
  const out = ['## 7. Motion & interaction', ''];
  if (special.length) {
    out.push('### Special effects and what couldn’t be measured', '', 'Effects that aren’t plain CSS. Where Refboard could read the geometry it’s given; where it couldn’t, the screenshots and key frames are the source.', '');
    out.push(...special.map((u) => `- ${u.text} _(${u.pin.hostname})_`), '');
  }
  if (blocks.length) {
    out.push('### Scroll behaviour', '', 'How each section behaves as you scroll and click. Build this structure first; the effects below fill it in.', '');
    for (const b of blocks) {
      const where = `${b.pin.hostname}, ${b.pin.kind === 'recording' ? 'measured while recording' : 'read from the page layout'}`;
      const head = b.title && b.title !== b.selector ? `**${b.title}** (${where}): \`${b.selector}\`` : `\`${b.selector}\` (${where})`;
      out.push(`${head}${b.slideSelector ? `, slides \`${b.slideSelector}\`` : ''}`, '', '```', ...b.lines, '```', '');
    }
  }
  if (mt.durationTokens.length || mt.easingTokens.length) {
    out.push('### Motion tokens', '');
    out.push(table(['Token', 'Value', 'Source'], [...mt.durationTokens.map((d) => [code(d.token), `${d.ms}ms`, d.sources.join(', ')]), ...mt.easingTokens.map((e) => [code(e.token), code(e.value), e.sources.join(', ')])]), '');
  }
  if (recordings.length) {
    out.push('### Recorded effects', '', 'Each recording has a video, a contact sheet (key frames in one image, numbered with timestamps) and the individual frames. Open the contact sheet to see the motion; the numbers below are measured from the live page.', '');
    recordings.forEach((p, i) => {
      const f = filesOf(p);
      const m = motionOf(p);
      out.push(`#### R${i + 1}. ${p.title}`, '');
      out.push(`- **From:** ${p.hostname} (${p.url})`);
      if (p.note) out.push(`- **What I want:** ${p.note}`);
      out.push(`- **Files:** video ${code(f.video)}, contact sheet ${code(f.contactSheet)}, ${plural((f.frames || []).length, 'frame')} in ${code((f.frames?.[0] || '').split('/').slice(0, 2).join('/') + '/')}`);
      out.push(`- **Recorded area:** ${p.region?.width}×${p.region?.height}px for ${(p.duration / 1000).toFixed(1)}s`);
      const steps = (p.frames || []).map((fr, k) => (fr.label ? `${k + 1} (${fr.label})` : null)).filter(Boolean);
      if (steps.length) out.push(`- **Click steps:** frames ${steps.join(', ')}: before, during and after each click`);
      out.push(`- **Summary:** ${m.summary}`, '');
      if (m.effects.length) {
        out.push(table(['#', 'Trigger (guessed from what you did)', 'What happens', 'Duration', 'Easing', 'Stagger'], m.effects.slice(0, 12).map((e, j) => [j + 1, e.trigger.text, e.what || e.text, e.duration ? (e.durationSource === 'css' ? `${e.duration}ms (measured, CSS)` : `~${e.duration}ms (estimated from samples)`) : 'follows scroll', e.easing ? `${code(e.easing)}${e.durationSource === 'css' ? '' : ' (guessed)'}` : '—', e.stagger ? `~${e.stagger}ms` : '—'])), '');
        const snippets = m.effects.filter((e) => e.css).slice(0, 4);
        if (snippets.length) out.push('Starting point:', '', '```css', snippets.map((e) => `/* ${e.name} — ${e.trigger.text} */\n${e.css}`).join('\n\n'), '```', '');
      }
    });
  }
  if (hovers.length) {
    out.push('### Interaction feedback', '', table(['Component', 'Hover / focus change', 'Transition', 'Source'], hovers.slice(0, 8).map(({ kind, v, host }) => [kind.replace(/s$/, ''), Object.entries(v.states.hover).map(([k, val]) => `${k}: ${val}`).join('; '), code(v.transition), host])), '');
  }
  if (keyframes.length || loops.length) {
    out.push('### Keyframe animations used by the sites', '');
    for (const k of keyframes.slice(0, 6)) out.push(`- ${code(k.name)} (${k.host})`, '', '```css', k.css, '```', '');
    for (const a of loops.slice(0, 6)) out.push(`- Looping: ${code(a.name)} on ${code(a.target)}, ${a.duration}ms (${a.host})`);
    if (loops.length) out.push('');
  }
  out.push('### Motion rules', '', '- Animate `transform` and `opacity` only (plus color for hovers); never animate layout properties like width/top. Where the site changes a width or height, the CSS above already rebuilds it with `transform: scale()`.', '- Wrap every non-essential animation in `@media (prefers-reduced-motion: no-preference)`.', '- Scroll reveals: add a class with an IntersectionObserver (threshold ≈ 0.2) and use the recorded duration, easing and stagger.', '- Reuse the motion tokens above instead of new durations.', '');
  return out;
}

function rulesSection(tokens, sites, pins) {
  const doList = [];
  const dont = [];
  const lead = leadSite(pins, sites, 'Component');
  const base = sites.map((s) => s.sys.spacing?.base).find(Boolean);
  if (tokens.colors.items.length) doList.push('Use color tokens by role (primary, surface, text-*) and the contrast pairings above.');
  if (base) doList.push(`Keep spacing on the ${base}px grid.`);
  const btn = lead?.sys.components?.buttons?.[0];
  if (btn?.styles['border-radius']) doList.push(`Give buttons the measured shape: radius ${btn.styles['border-radius']}, padding ${btn.styles.padding || '—'}.`);
  doList.push('Include hover, focus-visible and active states for every interactive element.');
  doList.push('Follow the intent in the notes for each reference.');
  dont.push('Copy logos, product names, copy, photos or illustrations from the reference sites.');
  dont.push('Add colors, font sizes, radii or durations that aren’t tokens.');
  dont.push('Use the Primary color for large backgrounds unless a reference explicitly does.');
  dont.push('Ship motion without a reduced-motion fallback.');
  return ['## 8. Do’s and don’ts', '', '**Do**', '', ...doList.map((x) => `- ${x}`), '', '**Don’t**', '', ...dont.map((x) => `- ${x}`), ''];
}

function tailwindTheme(tokens, pins, mt) {
  const base = pins.map((p) => siteOf(p)?.spacing?.base).find(Boolean);
  const colors = Object.fromEntries(tokens.colors.items.map((c) => [c.token.replace('--color-', ''), `var(${c.token})`]));
  const theme = {
    colors,
    fontFamily: Object.fromEntries(tokens.fonts.items.map((f) => [fontTokenNames(tokens.fonts.items).get(f), f.stack.split(',').map((x) => x.trim().replace(/^["']|["']$/g, ''))])),
    fontSize: Object.fromEntries(tokens.typeScale.items.filter((t) => t.name).map((t) => [t.name.replace('text-', ''), t.size])),
    spacing: base ? Object.fromEntries([1, 2, 3, 4, 6, 8, 12, 16, 24].map((n) => [n, `${n * base}px`])) : undefined,
    borderRadius: Object.fromEntries(tokens.radii.items.map((r, i) => [`r${i + 1}`, r.value])),
    boxShadow: Object.fromEntries(tokens.shadows.items.map((s, i) => [`e${i + 1}`, s.value])),
    transitionDuration: Object.fromEntries(mt.durationTokens.map((d) => [d.token.replace('--duration-', ''), `${d.ms}ms`])),
    transitionTimingFunction: Object.fromEntries(mt.easingTokens.map((e) => [e.token.replace('--ease-', ''), e.value])),
  };
  return `// Generated by Refboard for Tailwind v3. Merge into tailwind.config.js → theme.extend\n// (Tailwind v4: use tailwind.theme.css instead.) Colors point at the CSS variables in tokens.css.\nmodule.exports = ${JSON.stringify(theme, null, 2)};\n`;
}

export function buildProjectDesignMd(board, pins, opts = {}) {
  const main = mainOf(pins);
  const tokens = consolidate(main);
  const sites = sitesOf(main);
  const mt = motionTokens(main, sites);
  const counts = ['page', 'element', 'recording'].map((k) => [k, pins.filter((p) => p.kind === k).length]).filter(([, n]) => n);
  const date = new Date(opts.date || Date.now()).toISOString().slice(0, 10);
  const out = [
    `# ${board.name} — Design System`,
    '',
    `> Built by Refboard${opts.appVersion ? ` v${opts.appVersion}` : ''} on ${date} from ${plural(pins.length, 'reference')} (${counts.map(([k, n]) => plural(n, KIND_LABEL[k].toLowerCase())).join(', ')}) across ${plural(sites.length || new Set(pins.map((p) => p.hostname)).size, 'site')}. This is the source of truth for UI work in this project: ${[
      'tokens live in `tokens.css`',
      pins.some((p) => filesOf(p).screenshot) && 'screenshots in `screenshots/`',
      pins.some((p) => p.kind === 'recording') && 'recordings and their key frames in `recordings/` and `frames/`',
    ].filter(Boolean).join(', ')}.`,
    '',
    '**How to read it:** _measured_ values were read from the live pages; color roles, token names, the spacing base unit and motion triggers are _guessed_ by Refboard. Start with the summary in `PROMPT.md` or `SKILL.md`.',
    '',
    '**Contents:** 1. Visual direction · 2. Color · 3. Typography · 4. Spacing & layout · 5. Shape & elevation · 6. Components · 7. Motion & interaction · 8. Do’s and don’ts · 9. Implementation',
    '',
    ...visualDirection(pins, sites, tokens),
    ...colorSection(tokens, sites),
    ...typographySection(tokens, sites, main),
    ...spacingSection(pins, sites),
    ...shapeSection(tokens),
    ...componentsSection(main, sites, tokens),
    ...motionSection(main, sites, mt),
    ...rulesSection(tokens, sites, main),
    '## 9. Implementation',
    '',
    '- Import `tokens.css` once (e.g. in your global stylesheet) and use the variables everywhere.',
    '- Using Tailwind v4? Import `tailwind.theme.css` after Tailwind; its `@theme` block maps every token. Tailwind v3: merge `tailwind.theme.js` into `theme.extend`.',
    '- Machine-readable tokens (W3C Design Tokens / DTCG format, as read by Style Dictionary) are in `tokens.json`.',
    sites.length && includeSitesFor(sites, opts) ? `- Full measured systems per source site: ${sites.map((s) => code(`sites/${slug(s.host, 40)}.DESIGN.md`)).join(', ')}.` : null,
    board.ownTokens ? '- `tokens.diff.md` compares these tokens with the ones you pasted from your project: reuse yours, add only the new ones.' : null,
    attachedFiles(pins).length && opts.includeDesignMd !== false ? `- DESIGN.md files you attached from other tools: ${attachedFiles(pins).map((f) => code(f.name)).join(', ')}.` : null,
    '',
  ];
  return out.filter((x) => x !== null).join('\n');
}

export function buildProjectSkillMd(board, pins, opts = {}) {
  const main = mainOf(pins);
  const sites = sitesOf(main);
  const name = `${slug(board.name, 40)}-design`;
  const recordings = main.filter((p) => p.kind === 'recording');
  const kinds = [main.some((p) => p.kind !== 'recording') && 'screenshots', recordings.length && 'screen recordings'].filter(Boolean).join(' and ');
  const attached = opts.includeDesignMd !== false ? attachedFiles(pins) : [];
  return [
    '---',
    `name: ${name}`,
    `description: ${yamlString(`Design system and visual references for ${board.name}: what to take and ignore from each, scroll behaviour, colors, typography, spacing, components with hover/focus states, and motion, measured from ${plural(main.length, 'saved reference')} with ${kinds || 'captures'}. Use whenever building, styling, animating or reviewing UI for ${board.name}.`)}`,
    '---',
    '',
    `# ${board.name} design`,
    '',
    `A design brief collected with Refboard: real websites the user saved, with their notes on what to take from each, and values measured on the live pages. (${madeWith(opts)}.)`,
    '',
    '## Summary',
    '',
    ...briefSummary(board, pins, { diff: opts.diff }),
    '',
    '## Files',
    '',
    table(['File', 'Use it for'], [
      [code('DESIGN.md'), 'Every value: color, type, spacing, components with states, scroll behaviour and motion. Read the section you need.'],
      [code('references.md'), 'Each capture: take / ignore / use it for, its files, its scroll behaviour.'],
      [code('tokens.css'), 'CSS variables for every token (`tailwind.theme.css` for Tailwind v4, `tailwind.theme.js` for v3, `tokens.json` for DTCG tools).'],
      opts.diff ? [code('tokens.diff.md'), 'Which of these tokens the project already has (same), lacks (new) or defines differently (conflicts).'] : null,
      pins.some((p) => filesOf(p).screenshot) ? [code('screenshots/'), `What each saved page or section looks like${pins.some((p) => p.phoneOf) ? ', and the phone views' : ''}.`] : null,
      recordings.length ? [code('frames/*/contact-sheet.jpg'), 'Key frames of each recording in one image, numbered with timestamps (and before/during/after for clicks). This is how you see the motion.'] : null,
      recordings.length ? [code('recordings/'), 'The original videos (for humans; you cannot play them).'] : null,
      sites.length && includeSitesFor(sites, opts) ? [code('sites/'), 'The complete measured system of each source site.'] : null,
      attached.length ? [code('attached/'), 'DESIGN.md files the user attached from other tools. Use them alongside DESIGN.md.'] : null,
    ].filter(Boolean)),
    '',
    '## Workflow',
    '',
    '1. Read the summary, then open the picture it names.',
    '2. Read `references.md`: what to take and what to ignore from each reference.',
    `3. Take exact values from \`DESIGN.md\`${opts.diff ? ' and map them onto the project’s own tokens (`tokens.diff.md`)' : '; if the project already has a theme, map them onto it'}.`,
    '4. Build the structure first (scroll behaviour, layout), then the look, then motion. Check the list below before you finish.',
    '',
    '## Rules',
    '',
    '- Use tokens only; no new hex values, sizes, radii or durations.',
    '- Every interactive element gets hover, focus-visible and active states (DESIGN.md §6).',
    '- Animate transform/opacity; respect `prefers-reduced-motion`.',
    '- Match the intent of the notes, not the pixels. Never copy logos, brand names, copy or imagery.',
    '- Trust _measured_ values; treat _guessed_ ones (roles, names, triggers) as a starting point.',
    '',
    '## Before you finish',
    '',
    '- [ ] Colors, type, spacing and radii come from the tokens',
    '- [ ] Text/background pairs are AA (DESIGN.md §2 contrast table)',
    '- [ ] Hover, focus and active states exist and match §6',
    behaviourBlocks(main).length ? '- [ ] Scroll behaviour matches §7: pinning, length, slides, progress, what clicks open' : null,
    recordings.length ? '- [ ] Motion matches the recorded trigger, duration, easing and stagger (§7)' : null,
    pins.some((p) => p.phoneOf) ? '- [ ] The small-screen layout matches the phone views' : '- [ ] Works at the breakpoints in §4',
    '',
  ].filter((x) => x !== null).join('\n');
}

// The short brief to paste into Claude Code: the summary and how to work.
const madeWith = (opts) => `Made with Refboard${opts.appVersion ? ` v${opts.appVersion}` : ''}`;

export function buildProjectPrompt(board, pins, opts = {}) {
  return [
    `# Build brief: ${board.name}`,
    '',
    `> ${madeWith(opts)} from ${plural(mainOf(pins).length, 'reference')}. Screenshots, key frames and recordings are in this folder.`,
    '',
    ...briefSummary(board, pins, { diff: opts.diff }),
    '',
    '## How to work',
    '',
    '1. Read `SKILL.md`, open the picture named above, then read `references.md` and the sections of `DESIGN.md` you need.',
    '2. Reply first with a short plan: the structure (scroll behaviour, layout), the tokens you’ll add or reuse, the components, the motion, and any questions.',
    '3. Build reusable, accessible components; match the intent of each note, not a pixel copy.',
    '',
  ].join('\n');
}

export function buildReferencesMd(board, pins, opts = {}) {
  const attached = new Map((opts.includeDesignMd !== false ? attachedFiles(pins) : []).map((f) => [f.pin.id, f.name]));
  const out = [`# References — ${board.name}`, '', `${plural(pins.length, 'capture')}, newest last.`, ''];
  pins.forEach((p, i) => {
    const f = filesOf(p);
    out.push(`## ${i + 1}. ${p.title}`, '');
    out.push(`- **Type:** ${KIND_LABEL[p.kind] || p.kind}${p.source === 'shortcut' ? ' (shortcut)' : ''}`);
    out.push(`- **Site:** ${p.hostname} — ${p.url}`);
    out.push(`- **Saved:** ${new Date(p.createdAt).toISOString().slice(0, 16).replace('T', ' ')}`);
    if (p.phoneOf) out.push(`- **Phone view of:** ${pins.find((x) => x.id === p.phoneOf)?.title || 'another reference'} (${p.phoneWidth || 390}px wide)`);
    out.push(`- **Take:** ${p.note || '_none_'}`);
    if (p.ignore) out.push(`- **Ignore:** ${p.ignore}`);
    if (p.useFor) out.push(`- **Use it for:** ${p.useFor}`);
    const phone = phoneFor(pins, p);
    if (phone) out.push(`- **Phone view:** ${code(filesOf(phone).screenshot)}`);
    if (p.categories?.length) out.push(`- **Focus:** ${p.categories.join(', ')}`);
    if (p.tags?.length) out.push(`- **Tags:** ${p.tags.join(', ')}`);
    if (f.screenshot) out.push(`- **Screenshot:** ${code(f.screenshot)}`);
    if (f.video) out.push(`- **Video:** ${code(f.video)}`);
    if (f.contactSheet) out.push(`- **Contact sheet:** ${code(f.contactSheet)}`);
    if (p.kind === 'element' && p.analysis?.selector) out.push(`- **Element:** ${code(p.analysis.selector)}${p.analysis.size ? `, ${p.analysis.size.width}×${p.analysis.size.height}px` : ''}`);
    if (p.kind === 'recording') {
      const m = motionOf(p);
      out.push(`- **Motion:** ${m.summary}`);
      for (const e of m.effects.slice(0, 6)) out.push(`  - ${e.text}`);
    }
    for (const b of behaviourOf(p)) out.push(`- **Scroll behaviour** (\`${b.selector}\`): ${oneLine(b)}`);
    for (const u of unmeasuredOf(p)) out.push(`- **${u.measured ? 'Special effect' : 'Not measured'}:** ${u.text}`);
    const sys = siteOf(p);
    if (sys?.colors) out.push(`- **Site character:** ${siteSummary(sys)}`);
    if (sys?.theme?.mode && !p.phoneOf) out.push(`- **Theme:** ${themeLines(sys.theme).join(' ').replace(/\*\*/g, '')}`);
    if (attached.has(p.id)) out.push(`- **Attached DESIGN.md:** ${code(attached.get(p.id))} (${p.designMd.name})`);
    if (opts.includeHtml && p.kind === 'element' && p.analysis?.html) out.push('', '<details><summary>HTML structure (trimmed)</summary>', '', '```html', p.analysis.html, '```', '</details>');
    out.push('');
  });
  return out.join('\n');
}

// CSS easing → the four numbers of a DTCG cubicBezier token (null for steps() etc.).
const EASING_KEYWORDS = { ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1], linear: [0, 0, 1, 1] };
export function cubicBezierOf(easing) {
  const v = String(easing || '').trim();
  if (EASING_KEYWORDS[v]) return EASING_KEYWORDS[v];
  const m = v.match(/^cubic-bezier\(([^)]+)\)$/);
  const n = m ? m[1].split(',').map(Number) : [];
  return n.length === 4 && n.every(Number.isFinite) ? n : null;
}

// "#0000001a 0px 4px 12px 0px, inset #fff 0px 1px 0px 0px" → DTCG shadow objects.
export function shadowLayers(value) {
  return String(value || '')
    .split(/,(?![^(]*\))/)
    .map((layer) => {
      const inset = /\binset\b/.test(layer);
      const rest = layer.replace(/\binset\b/, '').trim();
      const color = rest.match(/#[0-9a-f]{3,8}\b|(?:rgba?|oklch|oklab|lab|lch|hsla?|hwb|color)\([^()]*\)|\btransparent\b/i)?.[0] || '#000000';
      const [offsetX = '0px', offsetY = '0px', blur = '0px', spread = '0px'] = rest.replace(color, '').trim().split(/\s+/).filter(Boolean).map((n) => (/^-?[\d.]+$/.test(n) ? `${n}px` : n));
      return { color, offsetX, offsetY, blur, spread, ...(inset ? { inset: true } : {}) };
    })
    .filter((l) => l.color);
}

// W3C Design Tokens (DTCG) format, as read by Style Dictionary.
export function buildTokensJson(tokens, pins, mt) {
  const base = pins.map((p) => siteOf(p)?.spacing?.base).find(Boolean);
  const group = (entries, type) => Object.fromEntries(entries.filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, { $value: v, $type: type }]));
  const json = {
    color: group(tokens.colors.items.map((c) => [c.token.replace('--color-', ''), c.hex]), 'color'),
    fontFamily: group(tokens.fonts.items.map((f) => [fontTokenNames(tokens.fonts.items).get(f), f.stack.split(',').map((x) => x.trim().replace(/^["']|["']$/g, ''))]), 'fontFamily'),
    fontSize: group(tokens.typeScale.items.filter((t) => t.name).map((t) => [t.name.replace('text-', ''), t.size]), 'dimension'),
    spacing: base ? group([1, 2, 3, 4, 6, 8, 12, 16, 24].map((n) => [String(n), `${n * base}px`]), 'dimension') : {},
    radius: group(tokens.radii.items.map((r, i) => [`r${i + 1}`, r.value]), 'dimension'),
    shadow: group(tokens.shadows.items.map((s, i) => { const l = shadowLayers(s.value); return [`e${i + 1}`, l.length > 1 ? l : l[0]]; }), 'shadow'),
    duration: group(mt.durationTokens.map((d) => [d.token.replace('--duration-', ''), `${d.ms}ms`]), 'duration'),
    easing: group(mt.easingTokens.map((e) => [e.token.replace('--ease-', ''), cubicBezierOf(e.value)]), 'cubicBezier'),
  };
  return JSON.stringify(json, null, 2) + '\n';
}

function tokenLines(tokens, pins, mt) {
  const lines = ['  /* color */'];
  for (const c of tokens.colors.items) lines.push(`  ${c.token}: ${c.hex};`);
  lines.push('  /* type */');
  const fontNames = fontTokenNames(tokens.fonts.items);
  tokens.fonts.items.forEach((f) => lines.push(`  --font-${fontNames.get(f)}: ${f.stack};`));
  const sizes = [...new Map(tokens.typeScale.items.filter((t) => t.name).map((t) => [t.name, t])).values()].sort((a, b) => parseFloat(a.size) - parseFloat(b.size));
  for (const t of sizes) lines.push(`  --${t.name}: ${t.size};`);
  const base = pins.map((p) => siteOf(p)?.spacing?.base).find(Boolean);
  if (base) {
    lines.push('  /* spacing */');
    for (const n of [1, 2, 3, 4, 6, 8, 12, 16, 24]) lines.push(`  --space-${n}: ${n * base}px;`);
  }
  if (tokens.radii.items.length) lines.push('  /* radius */', ...tokens.radii.items.map((r, i) => `  --radius-${i + 1}: ${r.value};`));
  if (tokens.shadows.items.length) lines.push('  /* elevation */', ...tokens.shadows.items.map((s, i) => `  --shadow-${i + 1}: ${s.value};`));
  if (mt.durationTokens.length || mt.easingTokens.length) {
    lines.push('  /* motion */', ...mt.durationTokens.map((d) => `  ${d.token}: ${d.ms}ms;`), ...mt.easingTokens.map((e) => `  ${e.token}: ${e.value};`));
  }
  return lines;
}

export function buildTokensCssFull(tokens, pins, mt) {
  return [
    '/* Generated by Refboard. Import once, then use the variables. */',
    ':root {',
    ...tokenLines(tokens, pins, mt),
    '}',
    '',
    '@media (prefers-reduced-motion: reduce) {',
    '  *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }',
    '}',
    '',
  ].join('\n');
}

// Tailwind v4 reads its theme from CSS: these variable names (--color-*, --font-*,
// --text-*, --radius-*, --shadow-*, --ease-*) become utilities such as bg-primary.
function tailwindThemeCss(tokens, pins, mt) {
  const base = pins.map((p) => siteOf(p)?.spacing?.base).find(Boolean);
  const lines = tokenLines(tokens, pins, mt).filter((l) => !/--space-/.test(l));
  if (base) lines.push('  /* spacing: p-4 = 4 × this */', `  --spacing: ${base / 4}px;`);
  return ['/* Generated by Refboard for Tailwind v4: @import "tailwindcss"; then @import "./tailwind.theme.css"; */', '@theme {', ...lines, '}', ''].join('\n');
}

// Pin metadata without the heavy image/video data, so the board can be rebuilt from the folder.
// Download ids only mean something in this Chrome profile, so they stay out.
export function buildRestoreJson(board, pins, opts = {}) {
  const lite = pins.map(({ image, thumb, video, frames, contactSheet, downloads, ...p }) => ({ ...p, files: filesOf({ image, video, frames, contactSheet, ...p }), frameTimes: (frames || []).map((f) => f.t) }));
  // Indented, so a project kept in Git gets readable diffs and fewer merge conflicts.
  return JSON.stringify({ app: 'refboard', version: 3, ...(opts.appVersion ? { appVersion: opts.appVersion } : {}), generatedAt: new Date(opts.date || Date.now()).toISOString(), project: board, pins: lite }, null, 2) + '\n';
}

// Per-site systems repeat DESIGN.md when everything comes from one site: then
// they're only written when asked for explicitly.
const includeSitesFor = (sites, opts) => (opts.includeSites === undefined ? sites.length > 1 : !!opts.includeSites);

// Everything Build writes (text files; media is written when captured).
// opts: includeSites (default true), includeDesignMd (default true), includeHtml (default false), date.
export function buildProjectFiles(board, pins, opts = {}) {
  const ordered = [...pins].sort((a, b) => a.createdAt - b.createdAt);
  const main = mainOf(ordered);
  const tokens = consolidate(main);
  const sites = sitesOf(main);
  const mt = motionTokens(main, sites);
  // The user's own tokens.css (pasted on the project): what's the same, new, conflicting.
  const diff = board.ownTokens ? compareTokens(board.ownTokens, refTokenList(tokens, main, mt)) : null;
  opts = { ...opts, diff };
  const files = [
    { name: 'SKILL.md', data: buildProjectSkillMd(board, ordered, opts) },
    { name: 'DESIGN.md', data: buildProjectDesignMd(board, ordered, opts) },
    { name: 'PROMPT.md', data: buildProjectPrompt(board, ordered, opts) },
    { name: 'references.md', data: buildReferencesMd(board, ordered, opts) },
    { name: 'tokens.css', data: buildTokensCssFull(tokens, main, mt) },
    { name: 'tokens.json', data: buildTokensJson(tokens, main, mt) },
    { name: 'tailwind.theme.css', data: tailwindThemeCss(tokens, main, mt) },
    { name: 'tailwind.theme.js', data: tailwindTheme(tokens, main, mt) },
    { name: 'refboard.json', data: buildRestoreJson(board, ordered, opts) },
  ];
  if (diff) files.splice(5, 0, { name: 'tokens.diff.md', data: buildTokensDiffMd(board.name, diff) });
  if (includeSitesFor(sites, opts)) for (const s of sites) files.push({ name: `sites/${slug(s.host, 40)}.DESIGN.md`, data: buildSiteDesignMd(s.pin, opts) });
  if (opts.includeDesignMd !== false) for (const f of attachedFiles(ordered)) files.push({ name: f.name, data: f.data });
  return files;
}
