# Refboard — pre-launch review

> **Status: review only. Nothing has been fixed yet.**
> Read the items below and reply with the IDs you want fixed (for example "fix all P1 and P2", or "fix everything except D4").
> Reviewed on 2026-12-22 against v0.4.0 (commit `1650c53`).

## How this was checked

- Read every source file (about 6,100 lines) and ran `npm test` (all tests pass).
- Loaded the extension in a real Chromium (Playwright + Xvfb) on a test page that uses modern CSS (oklch colors, `@layer`, range media queries). Ran every flow that can be automated: whole-page save, rapid screenshots, the picker, toasts, board, popup, the recorder module and the downloads API.
- Ran an axe-core accessibility scan and a keyboard-only walk-through of the board, the dialogs, the popup and the picker panel.
- **Verified live** means I reproduced it in Chromium. **From the code** means I found it by reading and didn't reproduce it.
- Not tested: a real tab recording from start to finish (Chrome only allows tab capture after a real shortcut press or click), file paths on Windows and macOS, and the "choose your own folder" mode (File System Access API).

## Priorities

| Priority | Meaning | Count |
|---|---|---|
| **P1** | Fix before you post: it loses data, deletes files, or breaks a main feature | 10 |
| **P2** | Should fix: a real bug in a less common path, or something a reviewer will notice | 19 |
| **P3** | Polish and hardening | 21 |

---

## 1. Bugs

### B1. Deleting an imported reference can delete an unrelated file on your computer — P1, security, verified live
- **Where:** `src/lib/downloads.js:54`, `src/lib/db.js:118-128`, `src/board/board.js:445-475` (Restore), `src/lib/project-docs.js:531`
- **What happens:** backups and `refboard.json` store each capture's Chrome download IDs. On another computer or Chrome profile, those IDs belong to other downloads. When you delete that reference, Refboard calls `chrome.downloads.removeFile(id)`. That API deletes **any** download in the profile, not only Refboard's (the comment in `downloads.js` says otherwise). In my test it deleted a file the user had downloaded themselves.
- **Fix:** drop `downloads` when importing or restoring. Before `removeFile`, check that the download was made by this extension (`byExtensionId`) and that its path ends with the expected `Refboard/<folder>/<file>`.

### B2. Closing the tab while recording loses the recording and can block later recordings — P1, verified live
- **Where:** `src/lib/recorder.js:180-182`, `src/background.js:304-331`
- **What happens:** when the tab closes, the capture stream ends and the MediaRecorder stops by itself. `stop()` then waits for a "stopped" event that already fired, so it never finishes (reproduced: it hung). Nothing is saved, the red **REC** badge stays on, and the background keeps waiting on that stuck stop, so later stop requests wait on it too until Chrome restarts the service worker.
- **Fix:** if the recorder is already inactive, finish right away. Also listen for `chrome.tabs.onRemoved` to stop and save (or cancel) the recording and clear the badge.

### B3. Two captures in the same second overwrite each other — P1, verified live
- **Where:** `src/lib/paths.js:21-28`
- **What happens:** file names are only date + time (to the second) + site + title. Two quick screenshots of the same page got the same file name, so the second replaced the first, and deleting either reference deletes the file the other one points to.
- **Fix:** add a short unique part from the reference ID to the file name.

### B4. "Import backup" overwrites newer data and removes recording videos — P1, from the code
- **Where:** `src/lib/db.js:118-128`
- **What happens:** import writes every backed-up reference over the existing one with the same ID, so newer notes and tags go back to the old version. Backups don't contain videos, so every existing recording loses its video in Chrome. If you then move that recording to another project, Refboard deletes the old files (including the video) and can't write a new one, so the video is gone from disk too.
- **Fix:** on import, skip references that already exist (or keep whichever is newer), never drop an existing video, and tell the user how many were skipped.

### B5. Every generated `SKILL.md` has invalid YAML — P1, verified with a YAML parser
- **Where:** `src/lib/project-docs.js:382` (also `src/lib/design-md.js:247` when the project name contains `: `)
- **What happens:** the `description:` line always contains `: ` ("…references for Tape Shop: colors, …") and isn't quoted. YAML reads that as a new key, so strict parsers reject the file. The README tells people to drop this folder into `.claude/skills/`, so the skill may fail to load or lose its description and never trigger.
- **Fix:** write the description as a quoted string, and add a test that parses the frontmatter.

### B6. Modern CSS colors (oklch, lab, `color()`) are ignored — P1, verified live
- **Where:** `src/content/analyze.js:15-21` (`parseColor`), `:41` (`hexify`), `:185` (`hasBg`), `:243-247`
- **What happens:** Chrome reports these colors as `oklch(…)`, not `rgb(…)`, and the analyzer only reads `rgb()`. On Tailwind v4 sites, which use oklch everywhere, most colors are missing, the brand color is never found, and buttons and badges aren't detected. On my test page it found 2 colors and missed the oklch button and badge. Converting through a canvas `fillStyle` doesn't work either (also tested).
- **Fix:** paint the color into a 1×1 canvas and read the pixel back with `getImageData`, then use that in `parseColor` and `hexify`.

### B7. CSS variables inside `@layer` and `(width >= 48rem)` breakpoints are missed — P2, verified live
- **Where:** `src/content/analyze.js:526-537`
- **What happens:** the stylesheet walk only goes into `@media` blocks, so variables declared inside `@layer` or `@supports` are skipped. The breakpoint pattern only matches `min-width:`/`max-width:`, not the range syntax Tailwind v4 uses. The test page returned no CSS variables and only 1 of its 2 breakpoints.
- **Fix:** go into every rule that has child rules, and also match `width >= / <= / > / <`.

### B8. The popup can save into a project that doesn't exist — P1, verified live
- **Where:** `src/popup/popup.js:48-57`, `:135`; `src/background.js:56-63`
- **What happens:** pick "+ New project…", then click **Save whole page** without pressing Enter. The reference is saved with project ID `__new`. It only shows under "All references", project counts are wrong (All 3 / Inbox 2), and no project's Build includes it.
- **Fix:** when "+ New project…" is selected, create the project from the typed name (or use the active project); never accept an unknown project ID.

### B9. Some on-page toasts throw an error and can't be closed with Esc — P2, verified live
- **Where:** `src/background.js:224-237`
- **What happens:** the "Saving recording…", "Recording failed" and "Refboard could not do that here" toasts remove the Undo and Add note buttons, then try to attach click handlers to them. That throws "Cannot set properties of null", which shows up in the website's console, and the Esc handler is never added.
- **Fix:** attach those handlers only when the toast has a reference ID.

### B10. Some project names can never be saved to disk — P2, verified live
- **Where:** `src/lib/db.js:66-71` (`folderName`)
- **What happens:** Chrome rejects folder names like `con`, `nul`, `aux.backup` or names that start with a dot, on every OS. Every capture in such a project stays "not written", and Build fails with "Invalid filename". Names with accents or non-Latin letters (`Café`, `日本`) also failed in my Linux test. That's probably the container's locale, so please check one on your machine.
- **Fix:** rename Windows-reserved names (CON, PRN, AUX, NUL, COM1–9, LPT1–9) and strip leading dots in `folderName`.

### B11. A failed recording start leaves the recorder running, so later recordings fail — P2, from the code
- **Where:** `src/background.js:280-302`, `:305-309`
- **What happens:** if anything fails after the hidden recorder has started (for example the page navigates away), Refboard forgets the recording, but the recorder keeps running. The 60-second auto-stop then does nothing, and every later recording fails with "A recording is already running" until Chrome restarts.
- **Fix:** on failure, tell the offscreen document to cancel. Also make stop ask the offscreen document directly when no recording is on record.

### B12. "Export ZIP" leaves out recordings and describes them wrongly — P2, from the code
- **Where:** `src/lib/generate.js:196-241`, `:331-333`; `src/board/board.js:842-846`
- **What happens:** the ZIP has no video, frames, contact sheet or motion data for recordings, and `PROMPT.md` calls a recording "the whole page (visible viewport)". The ZIP also uses an older, much shorter DESIGN.md generator than **Build files**, so the two outputs differ.
- **Fix:** build the ZIP from the same `buildProjectFiles()` that Build uses, plus each reference's media.

### B13. The board loads every full-size image and video into memory — P2, from the code
- **Where:** `src/board/board.js:39`, `:863`; `src/lib/db.js:51-54`
- **What happens:** screenshots are stored as base64 text inside each reference. On every board load and every capture, the board reads all of them plus all key frames, contact sheets and videos. With a few dozen high-DPI screenshots (3–6 MB each) the board gets slow and can crash.
- **Fix:** store media as Blobs in a separate database store and keep references light (details plus a thumbnail). Load full media only when you open a reference or write files. This needs a database upgrade (version 3), so it's the biggest change on this list.

### B14. Switching the save location leaves old captures behind — P2, from the code
- **Where:** `src/board/board.js:355-370`
- **What happens:** after switching between Downloads/Refboard and a chosen folder, older captures aren't copied. Build then writes `references.md`, `DESIGN.md` and `refboard.json` that point to screenshots in the other location.
- **Fix:** when the location changes, mark every reference as "not written" (or offer "Copy existing captures") and write them again.

### B15. References from a deleted project point at files in the old folder — P2, from the code
- **Where:** `src/lib/db.js:101-106`
- **What happens:** deleting a project moves its references to the Inbox, but their files stay in the old folder and Refboard still points there. Building the Inbox then lists files that aren't in the Inbox folder.
- **Fix:** after moving them, write each reference again (moving to another project already works this way).

### B16. Saving in the detail dialog can undo work the background just did — P2, from the code
- **Where:** `src/board/board.js:713`, `:728-735`, `:757`
- **What happens:** the dialog saves the copy of the reference it loaded when it opened. If that capture finished writing its files while the dialog was open (likely for a large recording), **Save changes** erases the saved file info. The card then shows "not written yet", and deleting it leaves its files on disk.
- **Fix:** re-read the reference just before saving and change only the edited fields.

### B17. The analyzer silently misses styles it can't read — P2 (at least document it), from the code
- **Where:** `src/content/analyze.js:117-127`, `:275-296`, `:523-544`
- **What happens:** stylesheets served from another domain (very common with CDNs) can't be read, so their hover and focus states, keyframes, breakpoints and variables are missing. Web components (shadow DOM) aren't scanned, and hover rules written with CSS nesting (`&:hover`) are skipped. None of this is mentioned in the README's Limits.
- **Fix:** add it to Limits. Optionally go into shadow roots and nested rules.

### B18. `tokens.json` isn't valid W3C design-token format — P3, from the code
- **Where:** `src/lib/project-docs.js:491-505`
- **What happens:** easing tokens are typed `cubicBezier` but hold text like `ease`, and shadows are CSS strings instead of objects. Tools that follow the spec (Style Dictionary in DTCG mode) will reject them.
- **Fix:** write `cubicBezier` values as `[x1, y1, x2, y2]` and shadows as `{ color, offsetX, offsetY, blur, spread }`, or stop calling the file W3C format.

### B19. The website can read what you type into the picker panel — P3, security, from the code
- **Where:** `src/content/picker.js:20`, `src/background.js:204`
- **What happens:** the panel and toast use an *open* shadow root, so the page's own scripts can read your note and tags and click Save or Undo.
- **Fix:** use `attachShadow({ mode: 'closed' })`.

### B20. Image URLs go into the board's HTML unescaped — P3, security, from the code
- **Where:** `src/board/board.js:142`, `:667-668`, `:691`
- **What happens:** a crafted backup or `refboard.json` can inject markup (links, forms, styles) into the board. Scripts are blocked by Chrome's extension security policy, but a full-page fake link still works.
- **Fix:** escape these values, and only accept `data:image/…` or `blob:` URLs on import and restore.

### B21. Rapid screenshots show Chrome's raw error, and a failed picker capture saves silently — P3, verified live
- **Where:** `src/background.js:462-471`, `src/content/picker.js:369-379`
- **What happens:** Chrome allows 2 captures per second. The third shows "This request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota." In the picker, a failed capture still opens the panel, and the reference is saved with no screenshot and no warning.
- **Fix:** wait and retry once on that error; in the picker, show "Screenshot failed — try again" instead of saving without an image.

### B22. Recording an element that sticks out on the left records the wrong area — P3, from the code
- **Where:** `src/content/picker.js:387`
- **What happens:** `x` is clamped to 0 but the width isn't reduced, so the key frames and motion tracking include extra area on the right.
- **Fix:** reduce the width by the amount that was clamped (and do the same for `y`/height).

### B23. Smaller compatibility gaps — P3, from the code
- `manifest.json` has no `minimum_chrome_version`, although the README says Chrome 116+.
- `tailwind.theme.js` is in Tailwind v3 format (`module.exports`). Tailwind v4 projects need `@theme` CSS instead, so offer both or say which version.

---

## 2. Accessibility (WCAG 2.2 AA)

axe-core results: board 8 serious, detail dialog 8 serious, generator 5 serious + 1 critical (unlabeled textarea), popup 6 serious + 3 moderate. The keyboard walk-through found the grid can't be reached at all.

| ID | Issue | WCAG | Priority |
|---|---|---|---|
| **A1** | Reference cards can't be reached or opened with the keyboard: Tab skips the whole grid, and the trash button only appears on mouse hover (`board.js:138`, `board.css:177`). Use a real `<button>` per card and show trash on `:focus-within`. Verified live. | 2.1.1 (A) | P1 |
| **A2** | Secondary text `--text-3: #8c8c8c` is 3.1–3.4:1 on the backgrounds (needs 4.5:1). It's used for labels, counts, section headings, inactive tabs and hints, and is hard-coded again in `picker.js`. `#6b6b6b` gives 5.3:1 on white and 4.9:1 on the page background. | 1.4.3 (AA) | P2 |
| **A3** | Closing a dialog drops focus to `<body>` instead of the card that opened it. The generator's output textarea has no label. | 2.4.3, 4.1.2 | P2 |
| **A4** | Toasts (board and on-page) aren't announced to screen readers. Add `role="status"` / `aria-live="polite"`. | 4.1.3 (AA) | P2 |
| **A5** | Some fields are labelled only by placeholder text: popup note, tags and new-project name, and the picker's "New board name". The "Focus" chip groups have no group label. | 3.3.2, 1.3.1 | P2 |
| **A6** | Meaning shown by color alone: the active project is a red dot, and "not written yet" is an orange dot (tooltip only). The same red also means "recording". Add a text label or icon. | 1.4.1 (A) | P2 |
| **A7** | Tabs have `role="tab"` but no `tabpanel`, no `aria-controls`, and no arrow-key navigation. | 4.1.2 | P3 |
| **A8** | The output textareas remove the focus outline (`.output { outline: none }`) without a replacement. | 2.4.7 | P3 |
| **A9** | Tag filter buttons are about 21px tall (minimum 24px). | 2.5.8 | P3 |
| **A10** | `prefers-reduced-motion` is ignored: the picker box glide and the blinking REC dot. | 2.3.3 (best practice) | P3 |
| **A11** | The popup has no `<main>` landmark or heading. | best practice | P3 |

---

## 3. Design system and UI polish

| ID | Issue | Priority |
|---|---|---|
| **D1** | One thing, two names: the picker says "Board", "+ New board…" and "New board name", and the detail dialog says "Board", while the popup, sidebar and README say "project". Use "Project" everywhere. | P2 |
| **D2** | The popup is taller than Chrome's 600px popup limit, so it scrolls and **Save whole page** sits below the fold (seen in the screenshot). | P2 |
| **D3** | The **Export ZIP** button opens a dialog titled "Generate for Claude Code" with copy and download options. Name the button after what it opens (for example "Export…"). | P3 |
| **D4** | Few tokens: 16 font sizes in use (including 10.5, 11.5, 12.5, 13.5 and 14.5px), 11 radius values against one `--radius` token, no spacing scale, about 90 hard-coded hex colors, and 3 different reds for "danger" (`#c62828`, `#c41d12`, `#ff3b30`). Add type, radius and status-color tokens and use them. | P3 |
| **D5** | The in-page UI (picker, toast, recording pill) copies the theme by hand in 3 places, so the styles will drift apart. Share one style string. | P3 |
| **D6** | Mixed icon styles: SVG icons on the board, a 📁 emoji in the popup, and text glyphs (▼ ▲ × ● ✓) elsewhere. | P3 |
| **D7** | `board.css:263-266` repeats lines 259–262 exactly. | P3 |
| **D8** | Screenshots and thumbnails include the website's scrollbar strip on the right. Crop to `document.documentElement.clientWidth`. | P3 |
| **D9** | Copy: "1 button styles" (plural), "Added to your board" (should say project), and native `prompt()` / `confirm()` / `alert()` boxes for new project, rename, delete and recording errors look unfinished next to the rest of the UI. | P3 |

---

## 4. Repo, README and launch readiness

| ID | Issue | Priority |
|---|---|---|
| **R1** | **No LICENSE file.** Without one, nobody may legally use, copy or fork the code, even though it's public. MIT is the usual choice for a project like this (you decide). | P1 |
| **R2** | **The README has no screenshot or demo GIF.** That's the first thing people look for when they open the repo from LinkedIn. A 10–20 second GIF of shortcut → picker → board → Build sells it best. | P1 |
| **R3** | The README contradicts itself and is out of date. "Set up once" says to click **Choose folder**, but the default is Downloads/Refboard with no setup (and that button is now "Use a different folder…"). "Project layout" misses `downloads.js`, `zip.js` and `constants.js`. "Limits" misses B6/B17. It says "Build" in some places and "Build files" in others. | P2 |
| **R4** | No privacy or permissions section. People are careful with extensions that read pages, so say that everything stays on the computer and nothing is sent anywhere (the board does load favicons from saved sites). Explain each permission: `activeTab`, `scripting`, `downloads`, `tabCapture`, `offscreen`, `unlimitedStorage`. | P2 |
| **R5** | `package.json` description is from v0.1 ("…turn them into prompts") and has no `license` or `repository` fields. | P3 |
| **R6** | No CI. A GitHub Actions workflow that runs `npm test` on each push adds a green check to the repo. There are no tests for the browser code (analyzer, picker, file names); a small Playwright smoke test like the one used for this review would have caught B3, B6 and B8. | P3 |
| **R7** | Not on the Chrome Web Store, so installing means "Load unpacked". A downloadable ZIP on a GitHub Release makes that easier. | P3 |

**FYI, not a defect:** every code commit in the history is authored by `Claude <noreply@anthropic.com>`, and anyone who opens the commit list will see that. That's fine, but saying "built with Claude Code" in your post means nobody is surprised.

---

## 5. What's already good (keep it)

- **Privacy-friendly permissions:** no host permissions, only `activeTab`, and nothing is sent to a server.
- **Generators are pure functions with unit tests:** DESIGN.md, SKILL.md, tokens, motion analysis and ZIP.
- **Undo after every save and delete.** Shortcuts can be changed, and errors on `chrome://` pages are explained.
- **Sensible recorder design:** Chrome's own encoder handles the video and key frames are grabbed separately, so the video stays smooth.
- **Readable code** with comments that explain *why*.

---

## 6. Suggested order and decisions needed

**Order:**
1. Data safety: B1, B2, B3, B4, B16
2. Output that Claude Code reads: B5, B6, B7, B12
3. Flow bugs: B8–B11, B14, B15, B21
4. Accessibility A1–A6, naming D1, popup height D2
5. LICENSE, README rewrite with screenshots/GIF and privacy section, CI (R1–R6)
6. Storage refactor B13 as its own change (it upgrades the database)

**Decisions for you:**
- **License:** MIT, or another?
- **B13 storage refactor:** do it now, or after posting? (Everything else is independent of it.)
- **UI word:** use "Project" everywhere (recommended)?
- **README visuals:** I can generate screenshots from a demo page, but a short GIF you record on real sites looks more genuine.

---

## Working on this repo

- No build step: load the folder with **Load unpacked** at `chrome://extensions`. Run `npm test` (Node 20+).
- `src/content/*.js` are injected with `chrome.scripting` as classic scripts and can't `import`, so keep `CATEGORIES` in `picker.js` in sync with `src/lib/constants.js`.
- `src/lib/*.js` generators are pure functions; add a unit test with every change there.
- Bump the version in both `manifest.json` and `package.json`.
