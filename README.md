# Refboard

A Pinterest-style board for **website design references**, as a Chrome extension. Everything you save goes into **real project folders on your computer** that you can hand straight to Claude Code.

While browsing, press a shortcut to save a screenshot, pick a section of a page, or **screen-record an animation**. Refboard measures each site's design system (colors, typography, spacing, components with hover/focus states, motion). When you click **Build files**, it writes a professional `DESIGN.md` and a Claude Code `SKILL.md` into the project folder.

## Contents

- [Install](#install)
- [Update to a new version](#update-to-a-new-version)
- [Where your files are saved](#where-your-files-are-saved)
- [Capture while browsing](#capture-while-browsing)
- [Screen recordings](#screen-recordings)
- [The board](#the-board)
- [Build files for Claude Code](#build-files-for-claude-code)
- [What Refboard measures](#what-refboard-measures)
- [Troubleshooting](#troubleshooting)
- [Limits](#limits)
- [For developers](#for-developers)
- [Changelog](#changelog)

## Install

1. Download this repo (green **Code** button → **Download ZIP**) and extract it, or clone it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the extracted `refboard` folder.
4. Pin the Refboard icon to the toolbar.
5. Open `chrome://extensions/shortcuts` and check that all three Refboard shortcuts are set (see [Troubleshooting](#troubleshooting)).

No build step and no dependencies: it's plain JavaScript. Needs Chrome 116 or newer.

## Update to a new version

Chrome runs the extension from the folder you loaded. Clicking reload only re-reads that folder; it doesn't download anything.

1. Download the latest `main` from GitHub and extract it.
2. **Copy all the new files over your existing Refboard folder**, replacing the old ones. Don't load a different folder: Chrome would treat it as a new extension with an empty board.
3. In `chrome://extensions`, click reload ↻ on Refboard. The card (and the bottom of the board's sidebar) shows the version, e.g. **v0.4.0**.
4. Refresh any website tabs that were open.

To move to a fresh folder anyway: on the board, click **Export backup**, load the new folder, then use **Import backup**.

## Where your files are saved

Every **project** is its own subfolder. Create projects with **+ New project** on the board or in the popup. The project picked in the popup is the **active project**, and all shortcuts save into it.

You have two choices:

| Option | Where | Setup |
|---|---|---|
| **Downloads** (default) | `Downloads/Refboard/<Project>/` | None. **Show in folder** on the board or popup opens it in File Explorer / Finder. |
| **Your own folder** | `<folder you chose>/<Project>/` | On the board, click **Use a different folder…** and pick or create a folder. After a browser restart Chrome may ask you to **Reconnect folder** (one click on the board). Captures made before that are kept and written as soon as you reconnect. |

Inside each project folder:

```
Tape Shop/                      ← one folder per project
  SKILL.md                      ← Claude Code skill: what's here and how to use it
  DESIGN.md                     ← the design system
  PROMPT.md                     ← kickoff brief with your notes
  references.md                 ← every capture, its note and files
  tokens.css · tokens.json · tailwind.theme.js
  screenshots/                  ← pages and sections you saved
  recordings/                   ← videos (.mp4 or .webm)
  frames/<recording>/           ← key frames + contact-sheet.jpg
  sites/<site>.DESIGN.md        ← full measured system of each source site
  refboard.json                 ← lets the board be restored from the folder
```

Screenshots, recordings and frames are written **as soon as you capture**. The Markdown files and tokens are written when you click **Build files**.

Subfolders inside a project (or projects inside projects) aren't supported yet. Use one project per brief.

## Capture while browsing

| Shortcut | What it does |
|---|---|
| <kbd>Ctrl+Shift+S</kbd> (Mac <kbd>⌘+Shift+S</kbd>) | **Screenshot:** saves the visible screen into the active project instantly, together with the site's measured design system. A small toast offers **Add note**, **Undo** and **Show in folder**. |
| <kbd>Ctrl+Shift+E</kbd> (Mac <kbd>⌘+Shift+E</kbd>) | **Record an area:** draw a box around the animation (or click an element) and recording starts. Press the shortcut again, or **Stop**, to finish. See [Screen recordings](#screen-recordings). |
| <kbd>Ctrl+Shift+Y</kbd> (Mac <kbd>⌘+Shift+Y</kbd>) | **Pick a section:** click an element or drag a box, then add a note, focus tags and project. <kbd>↑</kbd>/<kbd>↓</kbd> make the selection bigger or smaller, <kbd>Enter</kbd> picks, <kbd>Esc</kbd> cancels, **Re-pick** starts over. |
| Toolbar popup | Switch the active project, run any of the three actions, or save the whole page with a note. |
| Right-click menu | The same three actions, even without shortcuts. |

## Screen recordings

Recordings are built so that both you **and Claude** can use them:

- **Video:** Chrome's own encoder records the visible tab at its real resolution, at up to 60 fps (about 44 fps measured in testing), with no extra processing per frame, so it stays smooth. Up to 60 seconds, no sound.
- **Key frames:** up to 16 images of **the area you drew**, taken where something visibly changed. Plus a **contact sheet** that shows them all in one image, numbered with timestamps. Claude can't play videos, so this is how it sees the motion.
- **Measured motion:** while you record, Refboard reads the browser's own animation data (CSS animations and transitions with keyframes, duration and easing). It also tracks how elements move and fade, which catches JavaScript-driven effects too, and what you did (scroll, hover, click).

Refboard turns this into plain descriptions with a CSS starting point. For example: *"3 cards move up 40px and fade in when they scroll into view, 600ms cubic-bezier(0.2, 0.8, 0.2, 1), one after another every ~120ms"*. Open a recording on the board to see its **Motion** and **Frames** tabs.

Tips:
- Keep the tab in front while recording. Chrome stops sending frames from background tabs.
- Draw the box around the part that moves; the key frames only show that area.
- Scroll, hover and click during the recording the way a visitor would, so the triggers get measured.

## The board

Open it from the popup (**Open board**) or the right-click menu.

| Action | How |
|---|---|
| Organize | Projects in the sidebar, focus tags (Layout, Typography, Color, Component, Animation…), free tags and search |
| Active project | Open a project → **Set as active project** (or pick it in the popup) |
| Edit a reference | Click a card: edit the note and tags, or move it to another project (its files move too). Tabs show the section's styles, the site's **Design system**, and its **DESIGN.md**. Recordings also have **Motion** and **Frames**. |
| Delete | Hover a card → trash icon; or open it → trash in the header (or <kbd>Delete</kbd>); or **Select** several → **Delete**. Files are removed too, and **Undo** brings everything back. |
| Build | Open a project → **Build files** |
| Export ZIP | Select references (or none for all) → **Export ZIP**, to share without the folder |
| Backup | **Export backup** / **Import backup** (a JSON file) |
| Restore | If Chrome's data was cleared, **Restore from folder** rebuilds the board from each project's `refboard.json` and media |

## Build files for Claude Code

Open a project and click **Build files**. Refboard writes into the project folder:

- **`DESIGN.md`**, in nine sections:
  1. Visual direction (your notes plus a reference board)
  2. Color, with contrast-checked text/background pairings
  3. Typography (families, type scale, heading/body/link/button styles)
  4. Spacing and layout (base grid, container widths, breakpoints)
  5. Shape and elevation
  6. Components, with exact styles and **:hover / :focus / :active** states
  7. Motion and interaction (motion tokens, every recorded effect with trigger, timing, stagger and CSS)
  8. Do's and don'ts
  9. Implementation notes
- **`SKILL.md`**: a Claude Code skill describing the folder, the workflow, a quick token reference, the motion to reproduce, and a checklist.
- **`PROMPT.md`** (kickoff brief), **`references.md`** (index of every capture), **`tokens.css`**, **`tokens.json`**, **`tailwind.theme.js`**, `sites/*.DESIGN.md` and `refboard.json`.

**Using it:** point Claude Code at the folder ("Read `Tape Shop/SKILL.md` and follow it"). Or copy the project folder into your repo's `.claude/skills/`, so Claude uses it automatically whenever it works on UI there.

**Focus tags decide which reference wins.** When references disagree:
- Colors come from references tagged **Color**, typography from **Typography**, spacing from **Layout**, radius and shadows from **Component**, and motion from **Animation**.
- If no reference has the tag, Refboard merges all of them. So you can take colors from one site and type from another.

**Your own DESIGN.md (optional):** if you have one from another tool (for example DESIGN.md Inspector), open the reference → Details → **Attach .md file**, and it's included in prompts too.

## What Refboard measures

Each reference stores two layers: **the section you picked** and **the whole site's design system**.

- **Colors with roles:** Primary, Accent, Background, Surface, Text Primary / Secondary / Light, Border. Near-duplicates are merged, and each color gets a token name.
- **Typography:** each font family with its use (display / body / UI) and its share of the text; a named size scale (`text-xs` … `text-5xl`); weight and line-height scales; real h1–h4, paragraph, link and button styles.
- **Spacing:** values in use, and the base unit (4px or 8px grid) when the site follows one.
- **Radius, elevation, motion:** radius values, shadow levels, durations, easing, `@keyframes` in use, running loops.
- **Layout:** container widths, grid columns, breakpoints (from the site's media queries).
- **Components:** button variants, inputs, cards, badges and links, with exact styles, live previews, interaction states and transitions.
- **CSS variables** the site defines.
- **Guidance for AI agents:** contrast-checked pairings and rules such as "keep spacing on a 4px grid".

## Troubleshooting

| Problem | Fix |
|---|---|
| A shortcut does nothing | Open `chrome://extensions/shortcuts`. If a Refboard shortcut says **Not set**, another extension already uses that key: click the pencil and press a different key. The right-click menu always works. |
| Only one shortcut is listed | Chrome is still running an old copy. Follow [Update to a new version](#update-to-a-new-version) and check the version number. |
| Changes don't show after reload | Same cause: copy the new files into the folder Chrome loads (`chrome://extensions` → Refboard → **Details** → **Source** shows which folder). |
| "Refboard was updated. Refresh this page" | The tab was open during the update. Press F5 and try again. |
| Can't find the files | Click **Show in folder** on the board or popup. In your-own-folder mode, they're in that folder under the project's name. |
| Folder says "Reconnect" | Click **Reconnect folder** on the board (Chrome asks again after a restart). |
| Recording is choppy | Keep the tab in front, close heavy tabs, and record a smaller area. |

## Limits

- Screenshots capture what's visible on screen; scroll a tall section into view first.
- Recording covers the visible part of the current tab only (not other windows or apps). The video shows the whole tab; key frames and the contact sheet show your area.
- Chrome blocks extensions on `chrome://` pages and the Chrome Web Store.
- Font previews use the site's fonts only if they're installed on your computer; the names are always recorded.

## For developers

```
manifest.json            Manifest V3
src/background.js        service worker: shortcuts, active project, screenshots, recording flow, saving files, toasts
src/offscreen/           hidden page: records the tab, makes blob URLs, writes to a chosen folder
src/content/analyze.js   injected: measures the page's design system
src/content/picker.js    injected: hover/click/drag picker (save mode and record mode)
src/content/motion.js    injected while recording: animation data, element motion, scroll/hover/click
src/popup/               toolbar popup
src/board/               the board page
src/lib/db.js            IndexedDB storage (projects, references, settings, storage mode)
src/lib/downloads.js     default storage: Downloads/Refboard via chrome.downloads
src/lib/fsstore.js       optional storage: a folder the user picked (File System Access API)
src/lib/paths.js         file names inside a project folder
src/lib/recorder.js      native tab recording, key-frame selection, contact sheet
src/lib/motion.js        turns motion data into effects + CSS (pure functions)
src/lib/project-docs.js  DESIGN.md, SKILL.md, PROMPT.md, references.md, tokens (pure functions)
src/lib/design-md.js     per-site DESIGN.md (pure functions)
src/lib/generate.js      prompt + ZIP export (pure functions)
test/                    unit tests: npm test (Node 20+)
```

Run the tests with `npm test`.

## Changelog

**0.4.0**
- Smooth screen recording: Chrome's native encoder, capture at the tab's real resolution, H.264/VP8. Measured 44 fps instead of 18.
- Up to 16 key frames per recording, spread through the animation and taken without slowing the video.
- Lighter motion measurement, so the recorded page doesn't stutter.
- Files go to `Downloads/Refboard/<Project>/` by default, with **Show in folder**. A folder you already chose keeps being used.

**0.3.0**
- Projects map to folders on disk; active project; Ctrl/Cmd+Shift+S / E / Y shortcuts and right-click menu.
- Area screen recording with key frames, contact sheet and motion analysis.
- **Build files**: professional `DESIGN.md`, `SKILL.md`, `PROMPT.md`, `references.md`, tokens (CSS, JSON, Tailwind).
- Component hover/focus/active states, `@keyframes` and running animations captured; Restore from folder.

**0.2.0**
- Full per-site design-system extraction, Design system and DESIGN.md tabs, smooth spotlight picker, visible delete with Undo.

**0.1.0**
- First version: save pages and sections with notes, tags and boards; prompt and DESIGN.md export; monochrome UI.

## Roadmap

- [ ] Subfolders inside a project
- [ ] Optional AI pass (Claude API, your own key) to turn rough notes into a polished brief
- [ ] MCP server so Claude Code can read projects directly
- [ ] Full-page (scrolling) screenshots
