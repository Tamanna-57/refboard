// Injected into the page before analyze.js and motion.js. Finds scroll-driven
// "scenes" (a section that stays pinned while you scroll through a long track,
// changing what it shows) and watches what a click opens. A coding agent can't
// work this out from a screenshot, and it's what you need to rebuild the pattern:
//
//   Pattern: pinned section, scroll-driven
//   Length: 6300px of scroll, 10 slides, about 600px each
//   On screen: one slide at a time, with progress dashes
//   On click: "Open" raises a detail sheet
//
// window.__refboardScenes.find()          → scenes on the page, read from the layout
// window.__refboardScenes.tracker(scenes) → { sample(t), result() } while recording
// window.__refboardScenes.watchClicks()   → { stop() → reveals } while recording
(() => {
  const MAX_SCENES = 4;
  const STATE_CLASS = /(^|-)(active|is-|current|selected|visible|show|open|in-view)/i;
  const own = (el) => el.closest?.('refboard-picker, refboard-rec, refboard-toast');

  function selectorFor(el) {
    const parts = [];
    while (el && el.nodeType === 1 && parts.length < 3) {
      let part = el.tagName.toLowerCase();
      if (el.id && /^[a-zA-Z][\w-]*$/.test(el.id)) {
        parts.unshift(`${part}#${el.id}`);
        break;
      }
      // State classes (is-active, current…) change while scrolling: leave them out.
      const cls = [...el.classList].filter((c) => /^[a-zA-Z][\w-]*$/.test(c) && c.length < 30 && !STATE_CLASS.test(c)).slice(0, 2);
      if (cls.length) part += '.' + cls.join('.');
      parts.unshift(part);
      el = el.parentElement;
    }
    return parts.join(' > ');
  }

  const label = (el) => (el?.getAttribute?.('aria-label') || el?.innerText || el?.value || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const isShown = (el) => {
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity) > 0.15;
  };
  // Opacity of an element including its parents (a slide fades out by its wrapper often).
  const opacityOf = (el, stop) => {
    let o = 1;
    for (let n = el; n && n !== stop?.parentElement && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.visibility === 'hidden' || s.display === 'none') return 0;
      o *= parseFloat(s.opacity);
    }
    return o;
  };
  const visibleArea = (r) => Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
  const signature = (el) => `${el.tagName}.${[...el.classList].filter((c) => !STATE_CLASS.test(c)).slice(0, 1).join('')}`;

  // Repeated siblings inside a container: slides (big) and progress markers (small).
  function groupsIn(container) {
    const groups = [];
    const walk = (node, depth) => {
      if (depth > 5 || groups.length > 40) return;
      const kids = [...node.children].filter((k) => !own(k));
      const bySig = new Map();
      for (const k of kids) {
        const sig = signature(k);
        bySig.set(sig, [...(bySig.get(sig) || []), k]);
      }
      for (const list of bySig.values()) if (list.length >= 3) groups.push(list);
      for (const k of kids) if (k.children.length) walk(k, depth + 1);
    };
    walk(container, 0);
    return groups;
  }

  function progressOf(groups, slides, sceneRect) {
    // A row of small, equal markers (dashes, dots), ideally one per slide.
    const small = groups
      .map((list) => ({ list, rects: list.map((el) => el.getBoundingClientRect()) }))
      .filter(({ list, rects }) => list !== slides && rects.every((r) => r.width > 0 && r.height > 0 && r.width <= 120 && r.height <= 60))
      .sort((a, b) => Math.abs(a.list.length - (slides?.length || a.list.length)) - Math.abs(b.list.length - (slides?.length || b.list.length)));
    if (small.length) {
      const { list, rects } = small[0];
      const w = rects.reduce((s, r) => s + r.width, 0) / rects.length;
      const h = rects.reduce((s, r) => s + r.height, 0) / rects.length;
      const kind = w >= h * 2.5 ? 'dashes' : Math.abs(w - h) <= 3 && w <= 16 ? 'dots' : 'markers';
      const vertical = rects.length > 1 && Math.abs(rects[1].left - rects[0].left) < 2;
      return { kind, count: list.length, vertical, selector: selectorFor(list[0].parentElement) };
    }
    // Or a counter such as "01 / 10".
    const counter = [...document.querySelectorAll('span, div, p, small')].find((el) => {
      if (el.children.length > 2 || !sceneRect) return false;
      const t = el.textContent.trim();
      if (!/^\d{1,3}\s*[/–-]\s*\d{1,3}$/.test(t)) return false;
      const r = el.getBoundingClientRect();
      return r.top >= sceneRect.top - 2 && r.bottom <= sceneRect.bottom + 2;
    });
    return counter ? { kind: 'counter', count: Number(counter.textContent.split(/[/–-]/)[1]), selector: selectorFor(counter) } : null;
  }

  function describeScene(el, kind, length, trackEl) {
    const rect = el.getBoundingClientRect();
    const area = rect.width * rect.height || 1;
    const groups = groupsIn(el);
    // Slides: the repeated group with the biggest members (at least a sixth of the scene).
    const slides = groups
      .map((list) => ({ list, avg: list.reduce((s, k) => s + k.getBoundingClientRect().width * k.getBoundingClientRect().height, 0) / list.length }))
      .filter((g) => g.avg >= area / 6)
      .sort((a, b) => b.avg - a.avg)[0]?.list || null;
    let layout = null;
    if (slides) {
      const rs = slides.map((s) => s.getBoundingClientRect());
      const shown = slides.filter((s, i) => visibleArea(rs[i]) > 0 && opacityOf(s, el) > 0.5);
      const sameTop = rs.every((r) => Math.abs(r.top - rs[0].top) < 4);
      const stacked = rs.every((r) => Math.abs(r.top - rs[0].top) < 4 && Math.abs(r.left - rs[0].left) < 4);
      layout = stacked ? 'stacked' : sameTop ? 'horizontal track' : 'vertical list';
      layout = shown.length <= 1 ? (stacked ? 'one at a time (stacked, swapped while scrolling)' : sameTop ? 'one at a time (a horizontal track that slides as you scroll)' : 'one at a time') : layout === 'horizontal track' ? 'a horizontal track that moves as you scroll' : layout;
    }
    return {
      kind,
      selector: selectorFor(el),
      // The section's own heading, not the first slide's.
      title: label([...el.querySelectorAll('h1, h2, h3')].find((h) => !slides?.some((s) => s.contains(h)))) || el.getAttribute('aria-label') || '',
      length: Math.round(length),
      height: Math.round(rect.height),
      viewportHeight: innerHeight,
      slides: slides ? slides.length : 0,
      slideSelector: slides ? selectorFor(slides[0]) : null,
      perSlide: slides ? Math.round(length / slides.length / 10) * 10 : null,
      layout,
      progress: progressOf(groups, slides, rect),
      trackSelector: trackEl ? selectorFor(trackEl) : null,
      // Kept for the recording tracker; not serialized.
      _el: el,
      _slides: slides,
    };
  }

  function find() {
    const found = [];
    const add = (el, kind, length, trackEl) => {
      if (found.some((f) => f._el.contains(el) || el.contains(f._el))) return;
      found.push(describeScene(el, kind, length, trackEl));
    };
    // GSAP ScrollTrigger pins: the pinned element sits in a .pin-spacer whose
    // extra height (padding) is the scroll length of the pin.
    for (const spacer of document.querySelectorAll('.pin-spacer')) {
      const pinned = spacer.firstElementChild;
      if (!pinned || found.length >= MAX_SCENES) continue;
      const length = spacer.offsetHeight - pinned.offsetHeight;
      if (length > innerHeight * 0.4) add(pinned, 'pinned (GSAP ScrollTrigger)', length, spacer);
    }
    // position: sticky inside a much taller track: stays on screen for track − own height.
    let checked = 0;
    for (const el of document.body.querySelectorAll('*')) {
      if (found.length >= MAX_SCENES || checked > 8000) break;
      checked++;
      if (own(el) || el.offsetHeight < innerHeight * 0.45) continue;
      const s = getComputedStyle(el);
      if (s.position !== 'sticky') continue;
      const track = el.parentElement;
      const length = track ? track.offsetHeight - el.offsetHeight : 0;
      if (length >= innerHeight * 0.6) add(el, 'pinned (position: sticky)', length, track);
    }
    // CSS scroll-driven animations (animation-timeline: scroll() / view()).
    const timelines = [];
    for (const a of document.getAnimations()) {
      const type = a.timeline?.constructor?.name;
      if (type !== 'ScrollTimeline' && type !== 'ViewTimeline') continue;
      const target = a.effect?.target;
      if (!target || own(target) || timelines.length >= 12) continue;
      timelines.push({ type: type === 'ViewTimeline' ? 'view()' : 'scroll()', name: a.animationName || a.id || '', selector: selectorFor(target) });
    }
    return { scenes: found, timelines };
  }

  const serialize = (scenes) => scenes.map(({ _el, _slides, ...rest }) => rest);

  // While recording: which slide is showing at each sample, and whether the scene
  // stayed put while the page scrolled (that's what "pinned" means on screen).
  // The element that scrolls a scene: the page, or an inner container.
  function scrollerOf(el) {
    for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (/(auto|scroll|overlay)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 20) return n;
    }
    return null;
  }

  function tracker(scenes) {
    const log = scenes.map(() => []);
    const scrollers = scenes.map((sc) => scrollerOf(sc._el));
    return {
      sample(t) {
        scenes.forEach((sc, i) => {
          if (!sc._el.isConnected || log[i].length > 1200) return;
          const r = sc._el.getBoundingClientRect();
          let active = -1;
          let best = 0;
          (sc._slides || []).forEach((s, j) => {
            const v = visibleArea(s.getBoundingClientRect()) * opacityOf(s, sc._el);
            if (v > best + 1) {
              best = v;
              active = j;
            }
          });
          log[i].push([t, Math.round(scrollers[i] ? scrollers[i].scrollTop : scrollY), Math.round(r.top), active]);
        });
      },
      result() {
        return serialize(scenes).map((sc, i) => {
          const rows = log[i];
          // Rows where the scene was on screen and holding its position while scrolling.
          const pinnedRows = rows.filter((row, k) => k && Math.abs(row[2] - rows[k - 1][2]) <= 2 && row[1] !== rows[k - 1][1] && row[2] < innerHeight && row[2] > -sc.height);
          const changes = [];
          for (let k = 1; k < rows.length; k++) if (rows[k][3] !== rows[k - 1][3] && rows[k][3] >= 0 && rows[k - 1][3] >= 0) changes.push(rows[k][1]);
          const steps = changes.slice(1).map((y, k) => Math.abs(y - changes[k])).filter((d) => d > 20).sort((a, b) => a - b);
          return {
            ...sc,
            observed: {
              pinnedWhileScrolling: pinnedRows.length >= 2,
              slidesSeen: new Set(rows.map((r) => r[3]).filter((a) => a >= 0)).size,
              slideChanges: changes.length,
              measuredPerSlide: steps.length ? Math.round(steps[Math.floor(steps.length / 2)] / 10) * 10 : null,
              scrolledThrough: rows.length ? Math.abs(rows.at(-1)[1] - rows[0][1]) : 0,
            },
          };
        });
      },
    };
  }

  // What a click opens: the biggest overlay that wasn't there before, and how it came in.
  function overlays(minVisible = 0.3) {
    const out = [];
    const candidates = document.querySelectorAll('dialog, [role="dialog"], [aria-modal="true"], body *');
    let n = 0;
    for (const el of candidates) {
      if (++n > 6000) break;
      if (own(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height < innerWidth * innerHeight * 0.18 || visibleArea(r) < r.width * r.height * minVisible) continue;
      const s = getComputedStyle(el);
      const layered = s.position === 'fixed' || s.position === 'absolute' || el.tagName === 'DIALOG' || el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true';
      if (layered && isShown(el) && parseFloat(s.opacity) > 0.15) out.push(el);
    }
    return out;
  }

  function watchClicks() {
    const reveals = [];
    const pending = new Set(); // clicks whose result isn't in yet
    const t0 = performance.now();
    // What the watcher saw (for tests and debugging): clicks, looks, layers, errors.
    const stats = { clicks: 0, looks: 0, before: null, found: null, errors: [] };
    const guarded = (fn) => () => {
      try {
        fn();
      } catch (err) {
        stats.errors.push(String(err));
      }
    };
    let down = null;
    const onDown = (e) => (down = { x: e.clientX, y: e.clientY });
    const onClick = (e) => {
      stats.clicks++;
      // The click that ends a drag (on a ring, a slider) didn't open anything.
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) {
        stats.drags = (stats.drags || 0) + 1;
        return;
      }
      if (reveals.length >= 10 || own(e.target)) return;
      const target = e.target.closest?.('a, button, [role=button], summary, [onclick], [data-action]') || e.target;
      const before = new Set(overlays());
      const t = Math.round(performance.now() - t0);
      // Where each layer starts: a sheet often waits just off screen before it's
      // opened, so note every layer now, then again a few times while things
      // move (one early look is easily too early on a slow machine).
      const snap = (el) => ({ rect: el.getBoundingClientRect(), opacity: parseFloat(getComputedStyle(el).opacity) });
      const early = new Map(overlays(0).filter((el) => !before.has(el)).map((el) => [el, snap(el)]));
      const job = { timers: [] };
      for (const ms of [60, 160, 300]) {
        job.timers.push(setTimeout(guarded(() => {
          for (const el of overlays(0.02)) if (!before.has(el) && !early.has(el)) early.set(el, snap(el));
        }), ms));
      }
      const clickedAt = performance.now();
      // final: watching stopped, so decide now. Otherwise, if nothing has come in
      // yet (a slow page or machine), look again a little later, for up to 3s.
      job.finish = (final = false) => {
        stats.looks++;
        stats.before = before.size;
        const now = overlays().filter((el) => !before.has(el));
        stats.found = now.length;
        const areaOf = (x) => x.getBoundingClientRect().width * x.getBoundingClientRect().height;
        // A sheet usually comes with a full-screen backdrop: the panel is the
        // biggest new layer that doesn't cover the whole screen.
        const panels = now.filter((x) => areaOf(x) < innerWidth * innerHeight * 0.95);
        // Real overlay layers first (dialog roles, then fixed position), then size:
        // a slide that happened to change at the same moment is not what the click opened.
        const rank = (x) => (x.tagName === 'DIALOG' || x.getAttribute('role') === 'dialog' || x.getAttribute('aria-modal') === 'true' ? 2 : 0) + (getComputedStyle(x).position === 'fixed' ? 1 : 0);
        const el = (panels.length ? panels : now).sort((a, b) => rank(b) - rank(a) || areaOf(b) - areaOf(a))[0];
        if (!el && !final && performance.now() - clickedAt < 3000) {
          job.timers.push(setTimeout(guarded(() => job.finish()), 400));
          return;
        }
        pending.delete(job);
        job.timers.forEach(clearTimeout);
        if (!el) return;
        const r = el.getBoundingClientRect();
        const wide = r.width >= innerWidth * 0.6;
        const tall = r.height >= innerHeight * 0.85;
        const kind = wide && r.bottom >= innerHeight - 2 && r.top > innerHeight * 0.05 ? 'sheet' : tall && !wide ? 'drawer' : tall && wide ? 'full-screen panel' : 'modal';
        const start = early.get(el);
        let entrance = '';
        if (start) {
          const dy = start.rect.top - r.top;
          const dx = start.rect.left - r.left;
          if (dy > 30) entrance = 'slides up from the bottom';
          else if (dy < -30) entrance = 'slides down from the top';
          else if (dx > 30) entrance = 'slides in from the right';
          else if (dx < -30) entrance = 'slides in from the left';
          else if (start.opacity < parseFloat(getComputedStyle(el).opacity) - 0.2) entrance = 'fades in';
          else if (start.rect.width < r.width - 20) entrance = 'grows into place';
        }
        reveals.push({
          t,
          trigger: label(target) || target.tagName.toLowerCase(),
          triggerSelector: selectorFor(target),
          kind,
          entrance,
          selector: selectorFor(el),
          size: { width: Math.round(r.width), height: Math.round(r.height) },
        });
      };
      pending.add(job);
      job.timers.push(setTimeout(guarded(() => job.finish()), 900));
    };
    const safe = (e) => {
      try {
        onClick(e);
      } catch (err) {
        stats.errors.push(String(err));
      }
    };
    document.addEventListener('click', safe, true);
    document.addEventListener('pointerdown', onDown, true);
    return {
      stop() {
        document.removeEventListener('click', safe, true);
        document.removeEventListener('pointerdown', onDown, true);
        // Stopped right after a click: look now rather than lose it.
        for (const job of [...pending]) {
          try {
            job.finish(true);
          } catch (err) {
            stats.errors.push(String(err));
          }
        }
        return reveals;
      },
      stats: () => ({ ...stats, pending: pending.size }),
    };
  }

  /* ---------- effects the CSS can't explain ---------- */

  // A ring of items placed in 3D (rotateY/rotateX + translateZ on each child):
  // reads each child's angle and distance from its matrix3d.
  function ring3d(el) {
    const kids = [...el.children].slice(0, 80);
    if (kids.length < 3) return null;
    const items = [];
    for (const k of kids) {
      const m = /^matrix3d\(([^)]+)\)/.exec(getComputedStyle(k).transform);
      if (!m) continue;
      const n = m[1].split(',').map(Number);
      const y = { angle: (Math.atan2(n[8], n[0]) * 180) / Math.PI, radius: Math.hypot(n[12], n[14]) };
      const x = { angle: (Math.atan2(n[6], n[5]) * 180) / Math.PI, radius: Math.hypot(n[13], n[14]) };
      items.push({ y, x });
    }
    if (items.length < 3) return null;
    for (const axis of ['y', 'x']) {
      const angles = items.map((i) => Math.round(((i[axis].angle % 360) + 360) % 360)).sort((a, b) => a - b);
      const radii = items.map((i) => i[axis].radius);
      const r = radii.reduce((s, v) => s + v, 0) / radii.length;
      if (new Set(angles).size < 3 || r < 20 || radii.some((v) => Math.abs(v - r) > r * 0.15)) continue;
      const steps = angles.slice(1).map((a, i) => a - angles[i]).filter((d) => d > 0).sort((a, b) => a - b);
      return { axis: axis === 'y' ? 'vertical' : 'horizontal', count: items.length, radius: Math.round(r), step: steps.length ? Math.round(steps[Math.floor(steps.length / 2)]) : null };
    }
    return null;
  }

  // Text set around a circle: one rotated element per letter.
  function letterRing(el) {
    const kids = [...el.children];
    if (kids.length < 8 || kids.length > 200) return null;
    const angles = new Set();
    for (const k of kids) {
      if (k.children.length || k.textContent.trim().length > 2) return null;
      const t = getComputedStyle(k).transform;
      const m = /^matrix\(([^)]+)\)/.exec(t);
      if (!m) continue;
      const [a, b] = m[1].split(',').map(Number);
      angles.add(Math.round((Math.atan2(b, a) * 180) / Math.PI));
    }
    return angles.size >= Math.min(8, kids.length * 0.6) ? { count: kids.length } : null;
  }

  const LIBRARIES = [[/three(\.module)?(\.min)?\.js|\/three@|three\.core/i, 'Three.js'], [/pixi/i, 'PixiJS'], [/babylon/i, 'Babylon.js'], [/spline/i, 'Spline'], [/lottie|bodymovin/i, 'Lottie'], [/rive/i, 'Rive'], [/\bogl\b/i, 'OGL']];
  function librariesOnPage() {
    const srcs = [...document.scripts].map((s) => s.src).join(' ');
    return LIBRARIES.filter(([re]) => re.test(srcs)).map(([, name]) => name);
  }

  // Everything big and visual that the measured CSS can't describe, page-wide.
  // measured: geometry Refboard could read (3D rings, letter rings, curved SVG text);
  // otherwise only where it is, how big, and that its content couldn't be measured.
  function unmeasured() {
    const out = [];
    const libs = librariesOnPage();
    const add = (item, el) => {
      if (out.length >= 10 || out.some((o) => o._el.contains(el) || el.contains(o._el))) return;
      const r = el.getBoundingClientRect();
      out.push({ ...item, selector: selectorFor(el), size: { width: Math.round(r.width), height: Math.round(r.height) }, top: Math.round(r.top + scrollY), _el: el });
    };
    for (const c of document.querySelectorAll('canvas')) {
      const r = c.getBoundingClientRect();
      if (r.width < 240 || r.height < 160 || own(c)) continue;
      const engine = c.getAttribute('data-engine') || ''; // Three.js labels its canvas
      add({ kind: 'canvas', measured: false, engine: engine ? engine.split(' ')[0] : libs.find((l) => !/Lottie|Rive/.test(l)) || '' }, c);
    }
    for (const v of document.querySelectorAll('video, iframe, lottie-player, dotlottie-player, rive-canvas, spline-viewer, model-viewer')) {
      const r = v.getBoundingClientRect();
      if (r.width < 240 || r.height < 160 || own(v)) continue;
      add({ kind: v.tagName.toLowerCase(), measured: false }, v);
    }
    for (const tp of document.querySelectorAll('svg textPath')) {
      const svg = tp.closest('svg');
      if (svg && !own(svg)) add({ kind: 'textPath', measured: true, letters: tp.textContent.trim().length }, svg);
    }
    let n = 0;
    for (const el of document.body.querySelectorAll('*')) {
      if (++n > 8000 || out.length >= 10) break;
      if (el.childElementCount < 3 || own(el)) continue;
      const ring = ring3d(el);
      if (ring) add({ kind: 'ring3d', measured: true, ...ring }, el);
      else {
        const letters = letterRing(el);
        if (letters) add({ kind: 'letterRing', measured: true, ...letters }, el);
      }
    }
    return out;
  }

  window.__refboardScenes = {
    unmeasured: () => unmeasured().map(({ _el, ...rest }) => rest),
    unmeasuredIn(el) {
      return unmeasured().filter((u) => u._el.contains(el) || el.contains(u._el)).map(({ _el, ...rest }) => rest);
    },
    find() {
      const { scenes, timelines } = find();
      return { scenes: serialize(scenes), timelines };
    },
    findLive: find,
    // Scenes that contain, or sit inside, a picked section.
    relatedTo(el) {
      const { scenes, timelines } = find();
      return { scenes: serialize(scenes.filter((sc) => sc._el.contains(el) || el.contains(sc._el))), timelines };
    },
    tracker,
    watchClicks,
  };
})();
