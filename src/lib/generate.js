// Merges the measured styles of many saved pins into one set of design tokens
// (colors, fonts, type scale, spacing, radius, shadows, motion). Focus tags decide
// which references win for each group. Pure functions, no browser APIs.

export { slug } from './paths.js';

const MAX_COLORS = 16;

function hexToHsl(hex) {
  const n = parseInt(hex.slice(1, 7), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { s, l };
}

function colorRole(color) {
  const { s, l } = hexToHsl(color.hex);
  if (s > 0.35 && l > 0.15 && l < 0.85) return 'accent';
  if (color.roles.includes('background')) return 'surface';
  if (color.roles.includes('text')) return 'text';
  return 'border';
}

// Pins tagged with a category win for that category; otherwise every pin counts.
function sourcesFor(pins, category) {
  const tagged = pins.filter((p) => p.categories?.includes(category));
  return tagged.length ? { pins: tagged, tagged: true } : { pins, tagged: false };
}

function mergeColors(pins) {
  const map = new Map();
  for (const pin of pins) {
    const palette = pin.analysis?.palette || [];
    const total = palette.reduce((sum, c) => sum + c.weight, 0) || 1;
    for (const c of palette) {
      const key = c.hex.toLowerCase();
      const e = map.get(key) || { hex: key, weight: 0, roles: new Set(), sources: new Set(), votes: new Map() };
      e.weight += c.weight / total;
      c.roles.forEach((r) => e.roles.add(r));
      if (c.role) e.votes.set(c.role, (e.votes.get(c.role) || 0) + c.weight / total);
      e.sources.add(pin.hostname);
      map.set(key, e);
    }
  }
  const colors = [...map.values()]
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAX_COLORS)
    .map((c) => ({ ...c, roles: [...c.roles], sources: [...c.sources] }));
  const counters = {};
  return colors.map(({ votes, ...c }) => {
    // Semantic role measured on the page (Primary, Text Primary…) when we have one.
    const role = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] || colorRole(c);
    const base = role.toLowerCase().replace(/\s+/g, '-');
    counters[base] = (counters[base] || 0) + 1;
    return { ...c, role, token: `--color-${base}${counters[base] > 1 ? `-${counters[base]}` : ''}` };
  });
}

function mergeFonts(pins) {
  const families = new Map();
  for (const pin of pins) {
    for (const f of pin.analysis?.fonts || []) {
      const e = families.get(f.family) || { family: f.family, stack: f.stack, weights: new Set(), sources: new Set(), count: 0, usage: f.usage || [] };
      f.weights.forEach((w) => e.weights.add(w));
      e.sources.add(pin.hostname);
      e.count += f.count;
      families.set(f.family, e);
    }
  }
  return [...families.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((f) => ({ ...f, weights: [...f.weights].sort(), sources: [...f.sources] }));
}

function mergeTypeScale(pins) {
  const map = new Map();
  for (const pin of pins) {
    for (const t of pin.analysis?.typeScale || []) {
      const key = `${t.size}|${t.weight}`;
      if (!map.has(key)) map.set(key, { ...t, source: pin.hostname });
    }
  }
  return [...map.values()].sort((a, b) => parseFloat(b.size) - parseFloat(a.size)).slice(0, 12);
}

function mergeList(pins, field, limit) {
  const map = new Map();
  for (const pin of pins) {
    for (const v of pin.analysis?.[field] || []) {
      const e = map.get(v) || { value: v, sources: new Set() };
      e.sources.add(pin.hostname);
      map.set(v, e);
    }
  }
  return [...map.values()].slice(0, limit).map((e) => ({ value: e.value, sources: [...e.sources] }));
}

export function consolidate(pins) {
  const colorSrc = sourcesFor(pins, 'Color');
  const typeSrc = sourcesFor(pins, 'Typography');
  const layoutSrc = sourcesFor(pins, 'Layout');
  const compSrc = sourcesFor(pins, 'Component');
  const motionSrc = sourcesFor(pins, 'Animation');
  const spacing = mergeList(layoutSrc.pins, 'spacing', 12).sort((a, b) => parseFloat(a.value) - parseFloat(b.value));
  return {
    colors: { src: colorSrc, items: mergeColors(colorSrc.pins) },
    fonts: { src: typeSrc, items: mergeFonts(typeSrc.pins) },
    typeScale: { src: typeSrc, items: mergeTypeScale(typeSrc.pins) },
    spacing: { src: layoutSrc, items: spacing },
    radii: { src: compSrc, items: mergeList(compSrc.pins, 'radii', 8) },
    shadows: { src: compSrc, items: mergeList(compSrc.pins, 'shadows', 6) },
    motion: { src: motionSrc, items: mergeList(motionSrc.pins, 'transitions', 6) },
  };
}
