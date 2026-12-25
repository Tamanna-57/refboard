// Builds a full DESIGN.md for one site from the design system Refboard
// measured on it (pin.site), plus helpers that summarise it for prompts.
// Pure functions, no browser APIs.

import { describeScenes, describeUnmeasured } from './motion.js';

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const code = (v) => (v === undefined || v === null || v === '' ? '' : `\`${v}\``);

function table(headers, rows) {
  if (!rows.length) return '';
  return [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
}

/* ---------- color math ---------- */

function rgb(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function luminance(hex) {
  const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const { r, g, b } = rgb(hex);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return Math.round(((x + 0.05) / (y + 0.05)) * 10) / 10;
}

export const wcag = (ratio) => (ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA large' : 'fails');

/* ---------- reading a system ---------- */

export function siteOf(pin) {
  return pin.site || pin.analysis?.system || null;
}

const byRole = (sys, role) => sys.colors.filter((c) => c.role === role);
const first = (sys, ...roles) => roles.map((r) => byRole(sys, r)[0]).find(Boolean);

// The best readable text color on a given background.
// Prefers the site's own colors; falls back to black/white only if none is readable.
function textOn(sys, bgHex) {
  const rank = (list) => list.map((c) => ({ ...c, ratio: contrast(c.hex.slice(0, 7), bgHex.slice(0, 7)) })).sort((a, b) => b.ratio - a.ratio);
  const own = rank(sys.colors.filter((c) => c.hex !== bgHex && /^Text|Background|Surface|Primary|Accent/.test(c.role) && c.hex.length === 7));
  if (own[0]?.ratio >= 4.5) return own[0];
  return rank([{ hex: '#ffffff' }, { hex: '#000000' }])[0];
}

function familiesByUsage(sys) {
  const fams = sys.typography?.families || [];
  return {
    display: fams.find((f) => f.usage.includes('display')) || fams[0],
    body: fams.find((f) => f.usage.includes('body')) || fams[0],
    ui: fams.find((f) => f.usage.includes('ui')),
  };
}

// The shape of the controls comes from the real buttons, not from any fully
// rounded element (an avatar or a dot used to make square buttons "pill-shaped").
export function radiusCharacter(sys) {
  const parts = [];
  const btn = sys.components?.buttons?.[0];
  if (btn) {
    const r = parseFloat(btn.styles?.['border-radius'] ?? '0') || 0;
    const h = btn.size?.height || 0;
    parts.push(r >= 999 || (h && r >= h / 2 - 1) ? 'pill-shaped buttons' : r <= 1 ? 'square-cornered buttons' : `${Math.round(r)}px rounded buttons`);
  }
  const card = sys.components?.cards?.[0];
  const containers = card ? parseFloat(card.styles?.['border-radius']) : (sys.radius || []).filter((x) => !x.full).map((x) => parseFloat(x.value)).sort((a, b) => b - a)[0];
  if (containers) parts.push(`${Math.round(containers)}px rounded containers`);
  if (!btn && (sys.radius || []).some((x) => x.full)) parts.push('fully rounded small elements');
  return parts.join(' and ') || (sys.radius?.length ? 'rounded corners' : 'square corners');
}

/* ---------- what a color is used on, theme, scroll behaviour ---------- */

// "2 buttons, 1 link, 1 active state": why a color got its role.
export function colorUses(c) {
  const u = c?.uses;
  if (!u) return '';
  return [u.buttons && `${u.buttons} button${u.buttons === 1 ? '' : 's'}`, u.links && `${u.links} link${u.links === 1 ? '' : 's'}`, u.active && `${u.active} active state${u.active === 1 ? '' : 's'}`].filter(Boolean).join(', ');
}

// "Captured in light mode … the site also has a dark theme …"
export function themeLines(theme) {
  if (!theme?.mode) return [];
  const lines = [`Captured in **${theme.mode}** mode (the computer was set to ${theme.prefersDark ? 'dark' : 'light'}).`];
  if (theme.otherTheme) {
    const attr = Object.entries(theme.attrs || {})[0];
    const how = [
      theme.followsSystem && 'follows the system setting (`prefers-color-scheme`)',
      theme.switchedBySelector && (attr ? `switches with \`${attr[0]}="${attr[1]}"\`` : 'switches with a class on the page'),
      theme.toggle && `has a theme toggle${theme.toggle.label ? ` ("${theme.toggle.label}")` : ''}`,
    ].filter(Boolean);
    const stored = theme.stored ? ` and remembers the choice (${Object.entries(theme.stored).map(([k, v]) => `\`${k}=${v}\``).join(', ')})` : '';
    lines.push(`The site also has a **${theme.otherTheme}** theme: it ${how.join(', ') || 'defines one in its CSS'}${stored}. It may open in ${theme.otherTheme} mode for someone else, so the screenshots show only one of the two.`);
  }
  return lines;
}

// Variables that differ between the two themes: [name, light, dark].
export function themeVarRows(theme) {
  const v = theme?.vars;
  if (!v) return [];
  const names = [...new Set([...Object.keys(v.light || {}), ...Object.keys(v.dark || {})])];
  return names.filter((n) => (v.light?.[n] ?? '') !== (v.dark?.[n] ?? '')).slice(0, 30).map((n) => [n, v.light?.[n] ?? '—', v.dark?.[n] ?? '—']);
}

// Special effects and parts that couldn't be measured, for one reference.
export function unmeasuredOf(pin) {
  const list = pin.kind === 'recording' ? pin.motionAnalysis?.unmeasured || pin.motion?.unmeasured : pin.analysis?.unmeasured?.length ? pin.analysis.unmeasured : siteOf(pin)?.unmeasured;
  return describeUnmeasured(list || []);
}

// Scroll behaviour blocks for one reference: measured in a recording, else read from the layout.
export function behaviourOf(pin) {
  if (pin.kind === 'recording') return pin.motionAnalysis?.behaviour || [];
  return describeScenes(pin.analysis?.scrollScenes || siteOf(pin)?.scrollScenes || {});
}

/* ---------- one-paragraph summary ---------- */

export function siteSummary(sys) {
  const primary = first(sys, 'Primary');
  const bg = first(sys, 'Background');
  const { display, body } = familiesByUsage(sys);
  const parts = [];
  parts.push(`${sys.colors.length} colors${primary ? ` led by ${primary.hex}` : ''}${bg ? ` on ${bg.hex}` : ''}`);
  if (display) parts.push(display === body ? `${display.family} for all text` : `${display.family} for display and ${body?.family || 'a sans-serif'} for body`);
  if (sys.spacing?.base) parts.push(`a ${sys.spacing.base}px spacing grid`);
  parts.push(radiusCharacter(sys));
  if (sys.shadows?.length) parts.push(`${sys.shadows.length} shadow level${sys.shadows.length === 1 ? '' : 's'}`);
  return parts.join(', ') + '.';
}

/* ---------- full DESIGN.md ---------- */

function componentBlock(title, list) {
  if (!list?.length) return [];
  const out = [`### ${title}`, ''];
  list.forEach((v, i) => {
    const label = list.length > 1 ? `**Variant ${i + 1}**${v.sample ? ` (e.g. "${v.sample}")` : ''}, ${v.share}% of ${title.toLowerCase()}` : v.sample ? `e.g. "${v.sample}"` : '';
    if (label) out.push(label, '');
    out.push(table(['Property', 'Value'], Object.entries(v.styles).map(([k, val]) => [k, code(val)])), '');
  });
  return out;
}

function guidance(sys) {
  const rules = [];
  const primary = first(sys, 'Primary');
  const bg = first(sys, 'Background');
  const text = first(sys, 'Text Primary', 'Text Secondary');
  const { display, body } = familiesByUsage(sys);
  const els = sys.typography?.elements || {};

  if (bg && text) rules.push(`Page background \`${bg.hex}\` with body text \`${text.hex}\` (contrast ${contrast(bg.hex.slice(0, 7), text.hex.slice(0, 7))}:1, ${wcag(contrast(bg.hex.slice(0, 7), text.hex.slice(0, 7)))}).`);
  if (primary) {
    const on = textOn(sys, primary.hex);
    const uses = colorUses(primary);
    rules.push(`Use Primary \`${primary.hex}\` for main calls to action and brand blocks${uses ? ` (the site uses it on ${uses})` : ''}. Put \`${on.hex}\` text on it (contrast ${on.ratio}:1, ${wcag(on.ratio)}).`);
  }
  const accents = byRole(sys, 'Accent');
  if (accents.length) rules.push(`Accents (${accents.map((a) => `\`${a.hex}\``).join(', ')}) are for highlights, badges and small details, not large areas.`);
  const content = byRole(sys, 'Content');
  if (content.length) rules.push(`Content colors (${content.map((a) => `\`${a.hex}\``).join(', ')}) fill one or two large areas (a feature card, an image backdrop). They belong to that content, not to the brand: don't use them for buttons or links.`);
  if (sys.theme?.otherTheme) rules.push(`This was captured in ${sys.theme.mode} mode; the site also has a ${sys.theme.otherTheme} theme (see Theme). Build ${sys.theme.mode} unless asked otherwise.`);
  if (display && els.h1) rules.push(`Headings: ${display.family} ${els.h1.weight}${els.h1.transform ? `, ${els.h1.transform}` : ''}${els.h1.letterSpacing && els.h1.letterSpacing !== 'normal' ? `, letter-spacing ${els.h1.letterSpacing}` : ''}. The h1 is ${els.h1.size}.`);
  if (body && els.p) rules.push(`Body text: ${body.family} ${els.p.size}, line-height ${els.p.lineHeight}.`);
  if (sys.spacing?.base) rules.push(`Keep spacing on a ${sys.spacing.base}px grid: use multiples of ${sys.spacing.base}px for padding, margins and gaps.`);
  const btn = sys.components?.buttons?.[0];
  if (btn) {
    const s = btn.styles;
    rules.push(`Buttons: ${[s['border-radius'] && `radius ${s['border-radius']}`, s.padding && `padding ${s.padding}`, s['text-transform'] && s['text-transform'], s['font-weight'] && `weight ${s['font-weight']}`].filter(Boolean).join(', ')}.`);
  }
  const card = sys.components?.cards?.[0];
  if (card) rules.push(`Cards: ${[card.styles['border-radius'] && `radius ${card.styles['border-radius']}`, card.styles.padding && `padding ${card.styles.padding}`, card.styles['box-shadow'] ? 'soft shadow' : card.styles.border ? 'thin border' : 'flat fill'].filter(Boolean).join(', ')}.`);
  if (sys.motion?.durations?.length) rules.push(`Motion: ${sys.motion.durations.slice(0, 3).join(' / ')} with \`${sys.motion.easings[0] || 'ease'}\`.`);
  rules.push('Reuse these tokens instead of inventing new colors, sizes or radii. Never copy the site’s logo, product names, copy or photos.');
  return rules;
}

export function buildSiteDesignMd(pin, opts = {}) {
  const sys = siteOf(pin);
  const name = pin.pageTitle?.split(/[|—–-]/)[0].trim() || pin.hostname;
  if (!sys?.colors) {
    return `# ${name}\n\n> This reference was saved with an older version of Refboard, so no full design system was captured. Save it again to get one.\n`;
  }
  const date = new Date(opts.date || pin.createdAt || Date.now()).toISOString().slice(0, 10);
  const t = sys.typography || {};
  const out = [
    `# ${name}`,
    '',
    '> **Measured** values were read from the live page. Color **roles**, token **names** and the spacing **base unit** are guessed by Refboard from how things are used.',
    '',
    '## Overview',
    '',
    `- **Site:** ${pin.hostname} (${pin.url})`,
    pin.description ? `- **Description:** ${pin.description}` : null,
    `- **Captured:** ${date} with Refboard${sys.stats?.truncated ? ' (very large page, so a sample of it was scanned)' : ''}`,
    `- **Character:** ${siteSummary(sys)}`,
    '',
    '## Colors',
    '',
    table(['Token', 'Value', 'Role (guessed)', 'Used on', 'Text %', 'Background %'], sys.colors.map((c) => [code(c.token), code(c.hex), c.role, colorUses(c), c.usage.text, c.usage.background])),
    '',
    ...(sys.theme?.mode ? ['## Theme', '', ...themeLines(sys.theme), '', ...(themeVarRows(sys.theme).length ? [table(['Variable', 'Light', 'Dark'], themeVarRows(sys.theme).map(([n, l, d]) => [code(n), code(l), code(d)])), ''] : [])] : []),
    '## Typography',
    '',
    '### Font families',
    '',
    table(['Family', 'Used for', 'Weights', 'Share of text', 'Stack'], (t.families || []).map((f) => [f.family, f.usage.join(', ') || 'text', f.weights.join(', '), `${f.share}%`, code(f.stack)])),
    '',
    '### Type scale',
    '',
    table(['Token', 'Size', 'Weights', 'Line height', 'Letter spacing', 'Transform', 'Used on'], (t.scale || []).map((s) => [code(s.name), s.size, s.weights.join(', '), s.lineHeight, s.letterSpacing, s.transform || '', s.usedOn.join(', ')])),
    '',
  ];
  const els = Object.entries(t.elements || {});
  if (els.length) {
    out.push('### Element styles', '', table(['Element', 'Family', 'Size', 'Weight', 'Line height', 'Letter spacing', 'Color', 'Example'], els.map(([k, v]) => [code(k), v.family, v.size, v.weight, v.lineHeight, v.letterSpacing, v.color || '', v.sample])), '');
  }
  if (t.weights?.length) out.push(`**Weight scale:** ${t.weights.join(', ')}`, '');
  if (t.lineHeights?.length) out.push(`**Line-height ratios:** ${t.lineHeights.join(', ')}`, '');

  out.push('## Spacing', '', sys.spacing?.base ? `Base unit: **${sys.spacing.base}px** (guessed from the values below, which are measured):` : 'Values in use:', '', (sys.spacing?.scale || []).map(code).join(' '), '');
  if (sys.radius?.length) out.push('## Border radius', '', table(['Value', 'Uses'], sys.radius.map((r) => [code(r.value), r.count])), '');
  if (sys.shadows?.length) out.push('## Elevation', '', table(['Token', 'Value', 'Uses'], sys.shadows.map((s) => [code(s.name), code(s.value), s.count])), '');
  const scenes = describeScenes(sys.scrollScenes || {});
  if (scenes.length) {
    out.push('## Scroll behaviour', '', 'Read from the page layout (a recording also measures it while you scroll).', '');
    for (const b of scenes) out.push(`\`${b.selector}\`${b.title ? ` (${b.title})` : ''}`, '', '```', ...b.lines, '```', '');
  }
  const special = describeUnmeasured(sys.unmeasured || []);
  if (special.length) out.push('## Special effects and what couldn’t be measured', '', ...special.map((u) => `- ${u.text}`), '');
  const m = sys.motion || {};
  if (m.durations?.length || m.animations?.length) {
    out.push('## Motion', '');
    if (m.durations?.length) out.push(`- **Durations:** ${m.durations.map(code).join(', ')}`);
    if (m.easings?.length) out.push(`- **Easing:** ${m.easings.map(code).join(', ')}`);
    if (m.animations?.length) out.push(`- **Keyframe animations:** ${m.animations.map(code).join(', ')}`);
    out.push('');
  }
  const l = sys.layout || {};
  if (l.containerWidths?.length || l.gridColumns?.length || sys.breakpoints?.length) {
    out.push('## Layout', '');
    if (l.containerWidths?.length) out.push(`- **Container max-widths:** ${l.containerWidths.map((w) => `${w}px`).join(', ')}`);
    if (l.gridColumns?.length) out.push(`- **Grid columns:** ${l.gridColumns.join(', ')}`);
    if (sys.breakpoints?.length) out.push(`- **Breakpoints:** ${sys.breakpoints.map((b) => `${b}px`).join(', ')}`);
    out.push('');
  }
  const c = sys.components || {};
  if (Object.values(c).some((v) => v?.length)) {
    out.push('## Components', '', ...componentBlock('Buttons', c.buttons), ...componentBlock('Inputs', c.inputs), ...componentBlock('Cards', c.cards), ...componentBlock('Badges', c.badges), ...componentBlock('Links', c.links));
  }
  const vars = Object.entries(sys.cssVars || {});
  if (vars.length) out.push('## CSS variables defined by the site', '', '```css', ':root {', ...vars.slice(0, 80).map(([k, v]) => `  ${k}: ${v};`), '}', '```', '');
  out.push('## Usage guidance for AI agents', '', ...guidance(sys).map((r) => `- ${r}`), '');
  return out.filter((x) => x !== null).join('\n');
}

/* ---------- token names ---------- */

// Role-based font token names: the main body family, the display family, then alternates.
export function fontTokenNames(fonts) {
  const names = new Map();
  const body = fonts.find((f) => f.usage?.includes('body')) || fonts[0];
  const display = fonts.find((f) => f !== body && f.usage?.includes('display'));
  let alt = 1;
  for (const f of fonts) names.set(f, f === body ? 'body' : f === display ? 'display' : `alt-${alt++}`);
  return names;
}
