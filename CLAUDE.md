# Refboard — project notes

## Status (v0.6.0)

The pre-launch review of v0.4.0 found 50 issues (B = bugs, A = accessibility, D = design, R = repo). All are fixed, including R1 (MIT license, © Tamanna Arora). Fixing also turned up **B24** and **B25**, which are fixed too. v0.6.0 adds sharing projects with a team, as a ZIP or through a Git repo (see the README).

How the fixes were checked:

- **Unit tests:** `npm test`, 30 tests.
- **Browser smoke test:** `npm run test:e2e`, 16 checks, run in CI.
- **Manual live runs in Chromium:** 30 checks in Downloads mode (with real files on disk), 7 in chosen-folder mode (using the origin-private file system as the folder), a database upgrade from v0.4.0 data, and the recorder with a stream that ends early.
- **axe-core:** 0 violations on the board, detail dialog, export dialog and popup (31 before).

Not verified: a real tab recording from start to finish (Chrome only allows tab capture after a real shortcut press or click), and Windows/macOS file paths.

| ID | Issue (v0.4.0) | Status |
|---|---|---|
| B1 | Deleting an imported reference could delete an unrelated download | Fixed: ids dropped on import/restore/refboard.json; `removeDownloads` only removes downloads made by Refboard at the expected path (verified live) |
| B2 | Closing the tab while recording hung the recorder and lost the recording | Fixed: stop works after the stream ends; closing the tab saves the recording (recorder verified; full tab path not testable) |
| B3 | Same-second captures shared a file | Fixed: file names end with part of the capture id |
| B4 | Import overwrote newer data and dropped videos | Fixed: import adds only what's missing |
| B5 | SKILL.md frontmatter was invalid YAML | Fixed: quoted description (checked with PyYAML and tests) |
| B6 | oklch/lab/color() colors ignored | Fixed: converted by painting one pixel |
| B7 | `@layer` variables and range breakpoints missed | Fixed |
| B8 | Popup saved into a project that didn't exist | Fixed; the DB upgrade moves existing ghost references to the Inbox |
| B9 | Some toasts threw and ignored Esc | Fixed |
| B10 | Reserved / dot-first project names couldn't be written | Fixed: `_con`, leading dots stripped, existing folders repaired |
| B11 | A failed start left the recorder running | Fixed: cancelled on failure; stop also asks the recorder directly |
| B12 | Export ZIP dropped recordings | Fixed: Export = Build's files + screenshots, frames, optional videos |
| B13 | Board loaded every full-size image | Fixed: media in its own IndexedDB store (DB v3, with migration) |
| B14 | Switching save location stranded old captures | Fixed: everything is written again to the new place |
| B15 | Deleted project's references pointed at the old folder | Fixed: their files move to the Inbox |
| B16 | Detail dialog saved a stale copy | Fixed: re-reads before saving |
| B17 | Analyzer silently skipped some styles | Fixed for shadow DOM, CSS nesting, @import, adopted sheets; cross-origin sheets documented in Limits |
| B18 | tokens.json didn't follow DTCG types | Fixed: cubicBezier arrays, shadow objects |
| B19 | Page scripts could read the picker panel | Fixed: closed shadow roots |
| B20 | Unescaped image URLs in board HTML | Fixed: escaped and limited to data:/blob: images; imports sanitized |
| B21 | Rapid screenshots failed; picker saved without an image | Fixed: retried; picker shows "Try again" |
| B22 | Recording area clamped wrongly | Fixed |
| B23 | No minimum Chrome version; Tailwind v3 only | Fixed: `minimum_chrome_version` 116; `tailwind.theme.css` for v4 |
| **B24** | **New:** in Downloads mode, Build saved `SKILL.md` as `SKILL.txt` (Chrome renames files whose type doesn't match the extension) | Fixed: each file gets a matching type (verified live) |
| **B25** | **New (v0.6.0):** picking an element under the cursor saved colors and shadows from halfway through its hover transition | Fixed: the picker's overlay stays up until the element is measured (checked in the smoke test) |
| A1–A11 | Keyboard access, contrast, focus return, live regions, labels, color-only meaning, tabs, focus outlines, target size, reduced motion, popup landmarks | Fixed (axe: 0 violations) |
| D1–D9 | Board/Project naming, popup height, Export naming, tokens, shared in-page theme, icons, duplicate CSS, scrollbar in screenshots, copy and native dialogs | Fixed |
| R1 | No LICENSE | Fixed: MIT, © 2026 Tamanna Arora |
| R2–R7 | Screenshots, README, privacy section, package.json, CI, release ZIP | Fixed (`npm run pack` builds the release ZIP) |

## Working on this repo

- No build step: load the folder with **Load unpacked** at `chrome://extensions`, and click **Reload** there after changes.
- `npm test`: unit tests for the pure functions in `src/lib` (Node 20+, no install).
- `npm run test:e2e`: loads the extension in Chromium (after `npm install && npx playwright install chromium`); use `xvfb-run -a` on Linux without a display. CI runs both on every push.
- `npm run pack`: builds `dist/refboard-v<version>.zip` for a release.
- Bump the version in both `manifest.json` and `package.json`.

### Things that are easy to get wrong

- **Storage:** heavy media (screenshot, video, contact sheet, frame images) lives in the `media` store. `getPin`/`listPins` return light records with `pin.media` flags; use `getPinFull` when you need the images. `savePin` with a light record leaves media alone; with media fields it replaces them. Changing the schema means bumping `DB_VERSION` and adding a migration in `db.js`.
- **Downloads:** `chrome.downloads.removeFile` works on any download in the profile, so always go through `removeDownloads` (it checks the download is ours). Give every file a MIME type that matches its extension (`mimeFor`), or Chrome renames it.
- **Content scripts** (`src/content/*`) are classic scripts injected with `chrome.scripting`; they can't `import`. Keep `CATEGORIES` in `picker.js` in sync with `src/lib/constants.js`, and inject `ui-theme.js` before anything that draws on a page. Use closed shadow roots for in-page UI.
- **Colors:** violet on lavender (`#6d28d9`, `#e1d2fc`, `#f3ecfe`, ink `#17101f`), no green. The tokens live in `src/lib/theme.css`; keep `src/content/ui-theme.js` and `icons/logo.svg` in step, and re-run `scripts/make-icons.py` after changing the logo color. Text must stay at 4.5:1 or better.
- **Generated files:** Build and Export both use `buildProjectFiles` in `project-docs.js`; add a unit test with every change there. YAML values in SKILL.md must stay quoted.
- **Data from outside** (backups, `refboard.json`, shared ZIPs and folders) goes through `sanitizePin` before it's stored or shown.
- **Sharing** (`src/lib/share.js`): `refboard.json` is the project's index. Importing adds missing references and never deletes. References that came from a share carry `sharedAt`; only those take the sharer's newer text fields on re-import, so a teammate's own references are never overwritten. In folder mode, `fsstore.js` rewrites a project's `refboard.json` after every write or delete; keep it indented so Git can diff and merge it.
