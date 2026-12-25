// Injected into the page while a recording runs. Collects what Claude cannot
// see in a video file: the exact animations the browser is running (CSS
// animations/transitions with keyframes, duration, easing), how elements inside
// the recorded area move and fade over time (this also catches JS-driven
// effects such as GSAP), and what the user did (scroll / hover / click), so the
// trigger of each effect can be worked out.
//
// window.__refboardMotion.start(rect) … .stop() → data
(() => {
  const SAMPLE_MS = 100;
  const STATE_CLASS = /^(is-|has-)|(^|-)(active|current|selected|visible|hidden|open|opened|closed|show|shown|in-view|inview|animated|loaded)$/i;
  const MAX_ELEMENTS = 160;
  const SAMPLE_BUDGET_MS = 6; // never spend more than this per sample, so the page stays smooth
  const PROPS = ['transform', 'opacity', 'filter', 'clipPath', 'backgroundColor', 'color', 'width', 'height', 'boxShadow', 'borderRadius'];

  function selectorFor(el) {
    const parts = [];
    while (el && el.nodeType === 1 && parts.length < 3) {
      let part = el.tagName.toLowerCase();
      if (el.id && /^[a-zA-Z][\w-]*$/.test(el.id)) {
        parts.unshift(`${part}#${el.id}`);
        break;
      }
      // State classes (open, is-active…) come and go: the same element must keep one name.
      const cls = [...el.classList].filter((c) => /^[a-zA-Z][\w-]*$/.test(c) && c.length < 30 && !STATE_CLASS.test(c)).slice(0, 2);
      if (cls.length) part += '.' + cls.join('.');
      parts.unshift(part);
      el = el.parentElement;
    }
    return parts.join(' > ');
  }

  const label = (el) => (el.getAttribute?.('aria-label') || el.innerText || el.alt || '').replace(/\s+/g, ' ').trim().slice(0, 40);

  function intersects(r, box) {
    return r.right > box.left && r.left < box.left + box.width && r.bottom > box.top && r.top < box.top + box.height;
  }

  function animationInfo(a, t0) {
    const effect = a.effect;
    const timing = effect?.getComputedTiming?.() || {};
    const target = effect?.target;
    let keyframes = [];
    try {
      keyframes = (effect.getKeyframes() || []).slice(0, 12).map((k) => {
        const out = { offset: Math.round((k.computedOffset ?? k.offset ?? 0) * 100) / 100 };
        for (const [p, v] of Object.entries(k)) if (!['offset', 'computedOffset', 'composite', 'easing'].includes(p)) out[p] = String(v).slice(0, 120);
        if (k.easing && k.easing !== 'linear') out.easing = k.easing;
        return out;
      });
    } catch {
      /* cross-origin or unsupported */
    }
    return {
      type: a.constructor?.name === 'CSSTransition' ? 'transition' : a.constructor?.name === 'CSSAnimation' ? 'css-animation' : 'web-animation',
      name: a.animationName || a.transitionProperty || a.id || '',
      target: target ? selectorFor(target) : '',
      targetText: target ? label(target) : '',
      duration: typeof timing.duration === 'number' ? Math.round(timing.duration) : null,
      delay: Math.round(timing.delay || 0),
      easing: effect?.getTiming?.().easing || 'linear',
      iterations: timing.iterations === Infinity ? 'infinite' : timing.iterations,
      direction: timing.direction,
      fill: timing.fill,
      seenAt: Math.round(performance.now() - t0),
      keyframes,
    };
  }

  let state = null;

  function sample() {
    const s = state;
    const t = Math.round(performance.now() - s.t0);
    s.scroll.push([t, Math.round(scrollX), Math.round(scrollY)]);
    for (const a of document.getAnimations()) {
      if (s.seenAnims.has(a)) continue;
      s.seenAnims.add(a);
      const target = a.effect?.target;
      if (target && target.closest?.('refboard-picker, refboard-rec')) continue;
      if (s.animations.length < 120) s.animations.push(animationInfo(a, s.t0));
    }
    // Round-robin through the tracked elements within a small time budget per tick.
    const started = performance.now();
    const n = s.tracked.length;
    for (let k = 0; k < n; k++) {
      if (performance.now() - started > SAMPLE_BUDGET_MS) break;
      const rec = s.tracked[(s.cursor + k) % n];
      s.lastIndex = (s.cursor + k) % n;
      const cs = rec.cs;
      for (const p of PROPS) {
        const v = cs[p];
        if (v !== rec.last[p]) {
          rec.series[p] ||= [[0, rec.last[p]]];
          rec.series[p].push([t, v]);
          rec.last[p] = v;
        }
      }
      // Only sticky/fixed elements can move relative to the page while scrolling;
      // reading positions is expensive, so only those are measured.
      if (rec.pinned) {
        const r = rec.el.getBoundingClientRect();
        const y = Math.round(r.top + scrollY);
        const x = Math.round(r.left + scrollX);
        if (x !== rec.lastPos[0] || y !== rec.lastPos[1]) {
          rec.series.position ||= [[0, `${rec.lastPos[0]},${rec.lastPos[1]}`]];
          rec.series.position.push([t, `${x},${y}`]);
          rec.lastPos = [x, y];
        }
      }
    }
    s.cursor = (s.lastIndex + 1) % Math.max(1, n);
    s.sceneTracker?.sample(t);
  }

  const DRAG_PX = 8;
  const EVENT_TYPES = ['scroll', 'mouseover', 'click', 'pointerdown', 'pointermove', 'pointerup'];
  const interesting = (node) => node?.closest?.('a, button, [role=button], input, [class*=card], li, img') || node;

  // Which element scrolls: the page, or an inner container (some sites scroll a
  // wrapper div, so window.scrollY stays near 0). Keeps how far it went.
  function trackScroll(e, t) {
    const target = e.target;
    const el = target === document || target === document.documentElement || target === document.body || target === window ? null : target;
    if (el && el.nodeType !== 1) return null;
    const top = Math.round(el ? el.scrollTop : scrollY);
    const key = el ? selectorFor(el) : 'page';
    const sc = (state.scrollers[key] ||= { target: key, from: top, min: top, max: top, last: top, travelled: 0 });
    sc.travelled += Math.abs(top - sc.last);
    sc.min = Math.min(sc.min, top);
    sc.max = Math.max(sc.max, top);
    sc.last = top;
    state.lastScrollAt = t;
    return { key, top };
  }

  function onEvent(e) {
    if (!state) return;
    const t = Math.round(performance.now() - state.t0);
    if (e.type === 'scroll') {
      const at = trackScroll(e, t);
      if (!at || t - (state.lastScrollEvt || -1000) < 150) return;
      state.lastScrollEvt = t;
      state.events.push({ t, type: 'scroll', y: at.top, ...(at.key !== 'page' ? { scroller: at.key } : {}) });
      return;
    }
    if (e.type === 'pointermove') {
      if (e.movementX || e.movementY) state.lastMoveAt = t;
      return;
    }
    if (e.composedPath?.().some((n) => n.tagName === 'REFBOARD-REC')) return;
    if (e.type === 'pointerdown') {
      state.down = { x: e.clientX, y: e.clientY, t, el: e.target };
      return;
    }
    if (e.type === 'pointerup') {
      // Press, move, release: a drag (on a slider, a ring, a carousel), not a click.
      const d = state.down;
      state.down = null;
      if (!d) return;
      const dx = Math.round(e.clientX - d.x);
      const dy = Math.round(e.clientY - d.y);
      if (Math.hypot(dx, dy) <= DRAG_PX) return;
      state.lastDragAt = t;
      const el = interesting(d.el);
      if (el?.nodeType === 1 && state.events.length < 300) state.events.push({ t: d.t, type: 'drag', target: selectorFor(el), text: label(el), dx, dy, ms: t - d.t });
      return;
    }
    if (e.type === 'click' && t - (state.lastDragAt ?? -1e9) < 100) return; // the click a drag ends with
    const el = interesting(e.target);
    if (!el || el.nodeType !== 1 || el.closest('refboard-rec')) return;
    if (e.type === 'mouseover') {
      // A hover means the pointer moved onto the element. Content scrolling (or
      // animating) under a still pointer fires mouseover too, sometimes even before
      // the scroll event: without real pointer movement it isn't a hover.
      const moved = t - (state.lastMoveAt ?? -1e9) <= 250;
      if (!moved) return;
      if (state.lastHover === el) return;
      state.lastHover = el;
      if (state.events.length < 300) state.events.push({ t, type: 'hover', target: selectorFor(el), text: label(el), moved });
      return;
    }
    if (state.events.length < 300) state.events.push({ t, type: 'click', target: selectorFor(el), text: label(el) });
  }

  /* ---------- small on-page indicator, kept outside the recorded area ---------- */

  function indicator(rect, onStop, shortcut) {
    const host = document.createElement('refboard-rec');
    host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        ${window.__refboardUi?.css || ''}
        .pill { display: flex; align-items: center; gap: 8px; background: var(--rb-ink, #17101f); color: #fff; border-radius: var(--rb-r-pill, 999px); padding: 6px 6px 6px 12px;
                font-size: var(--rb-fs-sm, 12px); font-weight: 600; box-shadow: var(--rb-shadow); }
        .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--rb-rec, #ff3b30); animation: blink 1s steps(1, end) infinite; }
        @keyframes blink { 50% { opacity: .3 } }
        .btn.dark { border-radius: var(--rb-r-pill, 999px); padding: 4px 10px; }
        small { color: var(--rb-on-ink-2, #b9a9d6); font-weight: 500; }
      </style>
      <div class="pill" role="status"><span class="dot" aria-hidden="true"></span><span class="time" aria-label="Recording time">0:00</span><small>${shortcut ? `${shortcut} to stop` : ''}</small><button class="btn dark">Stop</button></div>`;
    root.querySelector('button').onclick = onStop;
    document.documentElement.appendChild(host);
    // Pick the corner furthest from the recorded area; hide it if the area fills the screen.
    const w = 230;
    const h = 40;
    const spots = [
      [innerWidth - w - 12, 12], [12, 12], [innerWidth - w - 12, innerHeight - h - 12], [12, innerHeight - h - 12],
    ];
    const free = spots.find(([x, y]) => !intersects({ left: x, top: y, right: x + w, bottom: y + h }, rect));
    if (free) Object.assign(host.style, { left: free[0] + 'px', top: free[1] + 'px' });
    else host.style.display = 'none';
    // The pill is in the recorded tab: change it as rarely as possible (a smooth
    // blink or a needless repaint makes the page produce, and Refboard capture,
    // extra frames). The dot blinks in two steps, the time changes once a second.
    const started = Date.now();
    const time = root.querySelector('.time');
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      const text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      if (time.textContent !== text) time.textContent = text;
    }, 250);
    return () => {
      clearInterval(timer);
      host.remove();
    };
  }

  window.__refboardMotion = {
    start(rect, { shortcut } = {}) {
      if (state) return;
      const box = { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
      // Track what's in the area now, plus what will scroll into it (up to 3 screens below, 1 above).
      const reach = { left: box.left, top: box.top - innerHeight, width: box.width, height: box.height + innerHeight * 4 };
      const candidates = [];
      for (const el of document.body.querySelectorAll('*')) {
        if (candidates.length > 6000) break;
        if (el.closest('refboard-picker, refboard-rec, svg *')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4 || !intersects(r, reach)) continue;
        candidates.push({ el, area: r.width * r.height, inView: intersects(r, box) });
      }
      // Prefer mid-sized elements (cards, images, headings) over tiny spans and huge wrappers.
      const viewportArea = innerWidth * innerHeight;
      const score = (c) => Math.abs(Math.log((c.area + 1) / (viewportArea * 0.05))) - (c.inView ? 0.5 : 0);
      candidates.sort((a, b) => score(a) - score(b));
      const tracked = candidates.slice(0, MAX_ELEMENTS).map(({ el }) => {
        const cs = getComputedStyle(el); // live object: reading it later gives current values
        const r = el.getBoundingClientRect();
        const last = {};
        for (const p of PROPS) last[p] = cs[p];
        return {
          el, cs, last, series: {}, lastPos: [Math.round(r.left + scrollX), Math.round(r.top + scrollY)],
          pinned: cs.position === 'sticky' || cs.position === 'fixed',
          info: { selector: selectorFor(el), tag: el.tagName.toLowerCase(), text: label(el), transition: cs.transition, animation: cs.animationName !== 'none' ? `${cs.animationName} ${cs.animationDuration} ${cs.animationTimingFunction}` : '' },
        };
      });
      state = {
        t0: performance.now(), startedAt: Date.now(), rect: box, viewport: { width: innerWidth, height: innerHeight }, url: location.href,
        tracked, seenAnims: new Set(), animations: [], events: [], scroll: [], cursor: 0, lastIndex: 0,
        // The page's position when recording started, so "down to … from …" is right.
        scrollers: { page: { target: 'page', from: Math.round(scrollY), min: Math.round(scrollY), max: Math.round(scrollY), last: Math.round(scrollY), travelled: 0 } },
      };
      // Animations already running when recording starts (loops, marquees…)
      for (const a of document.getAnimations()) {
        state.seenAnims.add(a);
        const target = a.effect?.target;
        if (target && !target.closest?.('refboard-picker, refboard-rec')) state.animations.push({ ...animationInfo(a, state.t0), seenAt: 0, alreadyRunning: true });
      }
      // Pinned, scroll-driven sections and what clicks open (src/content/scenes.js).
      state.unmeasured = window.__refboardScenes?.unmeasured() || [];
      const live = window.__refboardScenes?.findLive();
      if (live) {
        state.sceneTracker = window.__refboardScenes.tracker(live.scenes);
        state.timelines = live.timelines;
        state.clicks = window.__refboardScenes.watchClicks();
      }
      state.timer = setInterval(sample, SAMPLE_MS);
      for (const type of EVENT_TYPES) window.addEventListener(type, onEvent, { capture: true, passive: true });
      state.stopIndicator = indicator(box, () => chrome.runtime.sendMessage({ type: 'recStop' }), shortcut);
    },

    stop() {
      if (!state) return null;
      const s = state;
      state = null;
      clearInterval(s.timer);
      s.stopIndicator?.();
      for (const type of EVENT_TYPES) window.removeEventListener(type, onEvent, { capture: true });
      const changes = [];
      const moved = new Map(); // element → vertical page-position change
      const transformed = new Set(s.tracked.filter((r) => r.series.transform).map((r) => r.el));
      const insideTransformed = (el) => {
        for (let p = el.parentElement; p; p = p.parentElement) if (transformed.has(p)) return true;
        return false;
      };
      for (const rec of s.tracked) {
        const pos = rec.series.position;
        // A transform animation (on the element or a parent) also moves the box;
        // that's not scroll-linked movement.
        if (pos && (rec.series.transform || insideTransformed(rec.el))) delete rec.series.position;
        else if (pos) moved.set(rec.el, Number(pos.at(-1)[1].split(',')[1]) - Number(pos[0][1].split(',')[1]));
      }
      for (const rec of s.tracked) {
        // Sticky/parallax: report the outermost element that moved, not each of its children.
        const dy = moved.get(rec.el);
        if (dy !== undefined) {
          for (let p = rec.el.parentElement; p; p = p.parentElement) {
            if (moved.has(p) && Math.abs(moved.get(p) - dy) < 3) {
              delete rec.series.position;
              break;
            }
          }
        }
        for (const [prop, series] of Object.entries(rec.series)) {
          if (series.length < 2) continue;
          changes.push({ ...rec.info, prop, samples: series.length, series: series.length > 40 ? [...series.slice(0, 20), ...series.slice(-20)] : series });
        }
      }
      return {
        startedAt: s.startedAt,
        duration: Math.round(performance.now() - s.t0),
        rect: s.rect,
        viewport: s.viewport,
        url: s.url,
        animations: s.animations,
        changes: changes.slice(0, 300),
        events: s.events,
        scroll: s.scroll.filter((_, i) => i % 3 === 0),
        // Every element that scrolled, the one that moved most first.
        scrollers: Object.values(s.scrollers).sort((a, b) => b.travelled - a.travelled).slice(0, 3).map(({ last, ...sc }) => ({ ...sc, to: last })),
        scenes: s.sceneTracker?.result() || [],
        timelines: s.timelines || [],
        reveals: s.clicks?.stop() || [],
        // Canvases, 3D rings, curved text…: what the measurements can't explain.
        unmeasured: [...new Map([...(s.unmeasured || []), ...(window.__refboardScenes?.unmeasured() || [])].map((u) => [u.selector, u])).values()],
      };
    },

    active: () => !!state,
  };
})();
