// The look of everything Refboard draws on web pages: the picker panel, the
// toast after a capture and the recording pill. One place, so the three stay
// in step with each other and with src/lib/theme.css.
//
// A classic script (content scripts can't import modules): the background
// injects it before picker.js, motion.js and the toast, which read window.__refboardUi.
window.__refboardUi = {
  css: `
    :host {
      all: initial;
      --rb-font: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
      --rb-mono: ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
      --rb-ink: #0a0a0a;
      --rb-ink-hover: #262626;
      --rb-on-ink-1: #2a2a2a;
      --rb-on-ink-1-hover: #3a3a3a;
      --rb-on-ink-2: #a3a3a3;
      --rb-surface: #ffffff;
      --rb-surface-2: #f4f4f4;
      --rb-surface-3: #ececec;
      --rb-border: #e3e3e3;
      --rb-text: #0a0a0a;
      --rb-text-2: #4a4a4a;
      --rb-text-3: #6b6b6b;
      --rb-danger: #c62828;
      --rb-rec: #ff3b30;
      --rb-r-sm: 6px;
      --rb-r-md: 8px;
      --rb-r-lg: 12px;
      --rb-r-xl: 14px;
      --rb-r-pill: 999px;
      --rb-fs-xs: 11px;
      --rb-fs-sm: 12px;
      --rb-fs-base: 13px;
      --rb-fs-md: 14px;
      --rb-fs-lg: 16px;
      --rb-shadow: 0 12px 32px rgba(0, 0, 0, 0.28);
    }
    * { box-sizing: border-box; font-family: var(--rb-font); }
    [hidden] { display: none !important; }
    svg { display: block; flex: none; }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap; line-height: 1.2;
      border: 1px solid var(--rb-border); background: var(--rb-surface); color: var(--rb-text);
      border-radius: var(--rb-r-md); padding: 8px 12px; font-size: var(--rb-fs-base); font-weight: 500; cursor: pointer;
    }
    .btn:hover { background: var(--rb-surface-2); }
    .btn.primary { background: var(--rb-ink); border-color: var(--rb-ink); color: #fff; }
    .btn.primary:hover { background: var(--rb-ink-hover); }
    .btn.dark { border: 0; background: var(--rb-on-ink-1); color: #fff; border-radius: var(--rb-r-sm); padding: 5px 9px; font-size: var(--rb-fs-sm); font-weight: 600; }
    .btn.dark:hover { background: var(--rb-on-ink-1-hover); }
    .btn:disabled { opacity: 0.6; cursor: default; }
    .icon-btn {
      display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0;
      border: 0; background: none; border-radius: var(--rb-r-sm); color: var(--rb-text-2); cursor: pointer;
    }
    .icon-btn:hover { background: var(--rb-surface-3); color: var(--rb-text); }
    .icon-btn svg { width: 18px; height: 18px; }
    .input {
      display: block; width: 100%; border: 1px solid var(--rb-border); border-radius: var(--rb-r-md); padding: 8px 10px;
      font-size: var(--rb-fs-base); color: var(--rb-text); background: var(--rb-surface); outline: none;
    }
    .input:focus { border-color: var(--rb-ink); }
    .input.dark { border-color: #333; background: #141414; color: #fff; }
    .input.dark:focus { border-color: #fff; }
    .chip {
      border: 1px solid var(--rb-border); background: var(--rb-surface); color: var(--rb-text-2);
      border-radius: var(--rb-r-sm); padding: 4px 10px; font-size: var(--rb-fs-sm); cursor: pointer;
    }
    .chip[aria-pressed="true"] { background: var(--rb-ink); border-color: var(--rb-ink); color: #fff; }
    .btn:focus-visible, .icon-btn:focus-visible, .chip:focus-visible { outline: 2px solid var(--rb-ink); outline-offset: 2px; }
    .btn.dark:focus-visible { outline-color: #fff; }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition: none !important; animation: none !important; }
    }
  `,
  icons: {
    logo: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2.2 28 9.1v13.8L16 29.8 4 22.9V9.1Z" fill="#0a0a0a" stroke="#0a0a0a" stroke-width="2.4" stroke-linejoin="round"/><path d="M11.6 9.4h8.8v13.2L16 19.4l-4.4 3.2Z" fill="#fff"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
  },
};
