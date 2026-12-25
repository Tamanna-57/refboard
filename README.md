# Refboard

**Turn the websites you admire into a design brief your AI coding agent can follow.**

Refboard is a Chrome extension for collecting design references while you browse. Press a shortcut to save a screenshot, pick a section, or screen-record an animation. Refboard keeps the picture, your note on what you want from it, and the exact design values it measured on the live page. **Build** then writes a project folder with `DESIGN.md`, design tokens and a Claude Code skill (`SKILL.md`), so Claude can build your UI from real values instead of guessing from a screenshot.

![Refboard in 15 seconds: pick a section of a website, add a note, see the design system and motion Refboard measured, then build a folder for Claude Code](docs/demo.gif)

## Why not just paste a screenshot into Claude?

A screenshot shows a "blue-ish pill button". Refboard records `#22864a`, a radius of `999px`, `padding: 13px 22px`, its hover state and its 200ms transition. On top of that it saves:

- **Exact values, not guesses.** Colors with roles, type scale, spacing grid, radii, shadows, breakpoints, and components with their `:hover`/`:focus` states, read from the page's own CSS.
- **Your intent.** Three short fields on each reference tell Claude what to **take** ("projects changing as I scroll"), what to **ignore** ("their colors and dark theme") and what to **use it for** ("my Work section").
- **How the page behaves, not just how it looks.** A pinned, scroll-driven section comes out as *"pinned section, scroll-driven; 6300px of scroll, 10 slides, about 600px each; one slide at a time, with progress dashes; "Open" raises a detail sheet"*, ready to build from.
- **Motion Claude can't watch.** For recordings, key frames, a contact sheet and measured motion: durations, easing and stagger, worked out from the browser's own animation data, plus frames from before, during and after each click.
- **Pages an agent can't reach.** You capture from your own browser, so logged-in app screens and effects that need scrolling or hovering work too.
- **A library, not one-offs.** References build up over weeks, organized by project, and everything is a plain file on your computer.

## Install

1. Download this repo: **Code → Download ZIP** on the [main page](https://github.com/Tamanna-57/refboard), then unzip it. You get a folder called `refboard-main` with `manifest.json` directly inside: that's the latest version. (Or clone the repo.) Keep the folder somewhere permanent, such as Documents: Chrome loads Refboard from it every time.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose that folder (the one with `manifest.json` directly inside it).
4. Pin the Refboard icon to the toolbar. Its popup shows the version you're running.

Requires Chrome 116 or newer. There's no build step and nothing to install: it's plain JavaScript. It should also work in other Chromium browsers (Edge, Brave, Arc), but it's only tested in Chrome.

### Quick start: from a website to Claude Code

1. **Make a project.** Click the Refboard icon → **Open board** → **+ New project**, and name it after what you're building (say, "Portfolio work section"). New captures go into it.
2. **Optional: phone views.** Tick **Phone view too** in the popup. Chrome asks once for access to sites; after that every page or section you save also gets a 390px-wide screenshot.
3. **Save a section.** On a site you like, press <kbd>Ctrl+Shift+Y</kbd> (<kbd>⌘+Shift+Y</kbd> on a Mac), click the section, and fill in **Take** ("projects changing as I scroll"), **Ignore** ("their colors and dark theme") and **Use it for** ("my Work section"). Click **Save**.
4. **Record anything that moves.** If it scrolls, hovers, drags or animates, click **Record this area** in the same panel (or press <kbd>Ctrl+Shift+E</kbd> and draw a box). Scroll, hover, click or drag through the effect, then press <kbd>Ctrl+Shift+E</kbd> again, or **Stop**. When Refboard asks what Claude should take from the recording, write one line.
5. **Export.** On the board, open the project → **Export** → write one line about what to take and what to ignore → **Download ZIP**. (**Build files** writes the same folder into `Downloads/Refboard/<project>/` instead.)
6. **Give it to Claude Code.** Unzip the folder into your code project and tell Claude: *"Read portfolio-work-section/SKILL.md and follow it."* Or put the folder in `.claude/skills/` and Claude uses it whenever it works on UI.
7. **Check the version.** `PROMPT.md` starts with "Made with Refboard v…"; it should match the version in the popup and in `manifest.json` on GitHub.

Don't share an export of someone else's site publicly: it contains their screenshots, video and text. For a public demo, capture your own work.

### Updating to a new version

Your references stay in Chrome, tied to the folder Refboard is loaded from, so update **that same folder**:

1. Download the new ZIP and unzip it (or `git pull` in your clone).
2. Copy everything from the new folder **into your existing Refboard folder** and choose **Replace**. Not sure which folder that is? `chrome://extensions` → Refboard → **Details** → *Source*.
3. In `chrome://extensions`, click the **Reload ↻** arrow on Refboard's card. Until you do, Chrome keeps running the old version, even with the new files on disk.
4. Reload the websites you capture from (Ctrl+R).

Check the popup shows the new version number, and that exports start with "Made with Refboard v…" and that number. Don't click **Remove** to update: it deletes the references saved in Chrome. Don't load a second copy from another folder either: it starts empty and fights over the shortcuts.

## Capture while browsing

| Shortcut | What it does |
|---|---|
| <kbd>Ctrl+Shift+S</kbd> (<kbd>⌘+Shift+S</kbd>) | **Screenshot:** saves the visible page into the active project, with the site's measured design system. A small message on the page lets you **Add note** or **Undo**. |
| <kbd>Ctrl+Shift+Y</kbd> (<kbd>⌘+Shift+Y</kbd>) | **Pick a section:** click an element or drag a box, then fill in **Take**, **Ignore** and **Use it for**, focus tags and the project. If your words are about motion (or you tag it Animation), the panel offers **Record this area**: it saves the section and starts recording the same area. <kbd>↑</kbd>/<kbd>↓</kbd> grow or shrink the selection, <kbd>Enter</kbd> picks, <kbd>Esc</kbd> cancels. |
| <kbd>Ctrl+Shift+E</kbd> (<kbd>⌘+Shift+E</kbd>) | **Record an area:** draw a box (or click an element) and recording starts. Press the shortcut again, or **Stop**, to finish (60 seconds at most). Closing the tab also stops and saves the recording. |
| Toolbar icon | Switch the active project, run any of the above, or save the whole page with a note. |
| Right-click menu | The same actions, even without shortcuts. |

**Shortcuts not working?** Chrome skips a suggested shortcut if another extension already uses it. Check or change them at `chrome://extensions/shortcuts`, or use **Change shortcuts** in the popup.

<p>
  <img src="docs/screenshots/picker.png" alt="Picking a section on a web page: the Save to Refboard panel with a screenshot of the section, a note, focus tags and the project" width="66%">
  <img src="docs/screenshots/popup.png" alt="The Refboard popup: active project, Screenshot, Record an area and Pick a section, each with its shortcut" width="30%">
</p>

## Where everything is saved

There's nothing to set up: captures go to **Downloads/Refboard/&lt;Project&gt;/** as you take them. To save somewhere else, open the board and click **Use a different folder…** (existing captures are written there too). After a browser restart Chrome may ask you to **Reconnect folder** once; captures made in the meantime are kept and written as soon as you do.

Create projects with **+ New project** on the board (or in the popup). The **active project** is where shortcuts save. Each project is a folder:

```
Refboard/
  Fieldnote study/              ← one folder per project
    SKILL.md                    ← Claude Code skill: a 10-line summary, then what's here
    DESIGN.md                   ← the design system (written by Build files)
    PROMPT.md                   ← the short brief: goal, take, ignore, behaviour, picture to open first
    references.md               ← every capture, its note and its files
    tokens.css                  ← CSS variables for every token
    tokens.json                 ← the same tokens in W3C Design Tokens (DTCG) format
    tailwind.theme.css          ← Tailwind v4 @theme block (tailwind.theme.js for v3)
    screenshots/                ← written the moment you capture
    recordings/                 ← .mp4 or .webm
    frames/<recording>/         ← key frames + contact-sheet.jpg (numbered, with timestamps)
    tokens.diff.md              ← same / new / conflicting, if you pasted your project's tokens
    sites/<site>.DESIGN.md      ← the full measured system of each site (when there's more than one)
    attached/                   ← DESIGN.md files you attached from other tools
    refboard.json               ← every reference in the project: used to share it or restore it
```

Screenshots, recordings and frames are written as you capture. The Markdown and token files are written when you click **Build files** on the project. In a folder you chose, `refboard.json` is also kept up to date after every capture.

## Using it with Claude Code

Point Claude at the project folder: *"Read Fieldnote study/SKILL.md and follow it."* Or copy the folder into your repo's `.claude/skills/` and Claude loads it automatically whenever it works on UI.

Both `SKILL.md` and `PROMPT.md` start with the same short summary: the goal, what to take, what to ignore, the scroll behaviour, which picture to open first, the theme, and how the tokens compare with yours. The values themselves are only in `DESIGN.md` and the token files, so Claude reads each number once.

To share references without the folder, select some (or none, for all) and click **Export**. You get the same files as **Build files**, plus screenshots and key frames (and optionally videos), in one ZIP.

![Export for Claude Code: a preview of DESIGN.md with options for site systems, HTML, attached files and videos](docs/screenshots/export.png)

## Share with your team

Like sharing a Pinterest board, but nothing is uploaded anywhere: a project travels as files.

**As a ZIP.** Open the project, click **Export → Download ZIP** and send the file. Your teammate clicks **Import project ZIP…** on their board and gets the project with your screenshots, notes and tags. When you add more, export again; importing it again adds what's new and your edits to notes.

**Through Git.** Keep the project in your repo, so it's versioned and Claude Code reads it from the same place:

1. On the board, click **Use a different folder…** and pick a folder in your repo, for example `my-app/design`. Every project is saved to `my-app/design/<Project>/`, with `refboard.json` kept up to date. Click **Build files** to refresh `DESIGN.md` and the tokens.
2. Commit and push `design/`.
3. Your teammate pulls, then clicks **Open project folder…** and picks `design` (or one project folder inside it). They get every reference. After the next `git pull`, opening it again adds new references and your note edits.

If your teammate's Refboard also saves into the repo's `design` folder, opening it doesn't copy anything: the board simply reads what's already there, and their captures land in the repo too. Imports never delete anything and never change references the teammate made themselves.

Recordings make large files (about 90 MB per minute). If that's too much for your repo, add `design/*/recordings/` to `.gitignore`: the contact sheets and key frames are what Claude reads.

## What Refboard measures

Every saved reference stores two layers: **this section** (what you picked) and **the whole site's design system**. Open a reference and its **Design system** tab shows the site's system; its **DESIGN.md** tab has it ready to copy.

- **Colors with roles:** Primary, Accent, Content, Background, Surface, Text Primary / Secondary / Light, Border. The Primary is the color used most on **buttons, links and active states**, not the one covering the most area; a big one-off block (a blue feature card) is labelled a **content color**. Near-duplicates are merged and each color gets a token name. Modern color formats (`oklch()`, `lab()`, `color()`) are converted to hex.
- **Theme:** whether the page was light or dark when you captured it, whether the site also has the other theme (system setting, a `data-theme` attribute, a toggle, a remembered choice), and the variables of both themes.
- **Scroll behaviour:** sections that stay pinned while you scroll (`position: sticky`, GSAP ScrollTrigger pins), with their scroll length, number of slides, distance per slide, whether one slide shows at a time and any progress dashes, dots or counter; CSS scroll-driven animations; and, in recordings, what a click opens (a sheet, drawer or modal) and how it comes in.
- **Typography:** each font family, what it's used for (display / body / UI) and its share of the text; a named size scale (`text-xs` … `text-5xl`); weights and line heights; real h1–h4, paragraph, link and button styles.
- **Spacing:** the values in use, and the base unit (4px or 8px grid) when the site follows one.
- **Radius, elevation and motion:** radii, shadow levels, durations, easing, keyframe animations.
- **Layout:** container widths, grid columns and breakpoints from the site's media queries (including the `width >= 48rem` form).
- **Components:** button variants, inputs, cards, badges and links, with exact styles, live previews, and their `:hover` / `:focus` / `:active` states and transitions.
- **CSS variables** the site defines, including those inside `@layer`.
- **Guidance for AI agents:** contrast-checked color pairings and rules such as "keep spacing on a 4px grid" or "buttons are pill-shaped".

Every value says how far to trust it: **measured** values were read from the live page; color roles, token names, the spacing base unit and motion triggers are **guessed** by Refboard.

![A reference's Design system tab: colors with token names and roles, then typography](docs/screenshots/design-system.png)

### Focus tags decide which reference wins

When references disagree, focus tags pick the winner: typography tokens come from references tagged **Typography**, colors from **Color**, radius and shadows from **Component**, spacing from **Layout**, motion from **Animation**. If no reference has the tag, Refboard merges them all. So you can take colors from site A and type from site B.

### Recordings come with frames and motion data

Claude can't watch video files. So for every recording Refboard also saves **key frames** (where something visibly changed), a **contact sheet** that shows them in one image, numbered with timestamps, and **measured motion**: the browser's own animation data (CSS animations and transitions with their keyframes, duration and easing), how elements in the area moved and faded over time (this catches JavaScript-driven effects too), and what you did (scroll, hover, click). That becomes effects such as *"3 cards move up 40px and fade in when they scroll into view, 600ms cubic-bezier(0.2, 0.8, 0.2, 1), staggered ~120ms"*, each with a CSS starting point, in `DESIGN.md` §7. Clicks while recording keep three labelled frames (before, during, after), and a pinned section is measured as you scroll through it.

If a reference is about motion but its site has no recording, **Build files** and **Export** say so before they write anything: Claude can't see movement in a screenshot.

What you did is read carefully: how far you scrolled (down to the deepest point and back, also when the site scrolls an inner container rather than the page), drags on a ring or slider (never mistaken for clicks), and hovers only where the pointer really moved (content scrolling under a still pointer isn't a hover).

### Special effects, and what couldn't be measured

Some effects aren't plain CSS. Refboard measures the ones it can read, such as **a 3D ring of items** (how many, radius, degrees apart) and **text set around a circle**, and says plainly when it **couldn't measure** something: a `<canvas>` drawn by WebGL or Three.js, a video, an embedded page or an animation player. Then Claude knows to build that part from the screenshots, key frames and your notes, instead of guessing.

## On the board

![The Refboard board: a project with saved screenshots and sections, each with its note, colors and focus tags](docs/screenshots/board.png)

| Action | How |
|---|---|
| Organize | Projects, focus tags (Layout, Typography, Color, Component, Animation…), free tags and search. |
| Edit a reference | Click a card (or Tab to it and press Enter): edit the note and tags, move it to another project (its files move too), see the section styles, the site's design system and its DESIGN.md. Recordings have **Motion** and **Frames** tabs. |
| Fix a mistake | **Undo** right after saving; on the board, the trash button on a card, the trash in an open reference, or **Select** several → **Delete**. Deleting also removes the files, and **Undo** brings them back. |
| Build | Open a project → **Build files**. |
| Say what you want | **Export** and **Build files** ask for one line ("copy the ring and the wipe, ignore the colors") when no reference has a note, and an export from the Inbox needs a project name. After a recording, Refboard asks what Claude should take from it right away. |
| Compare with your tokens | Open a project → **Your tokens** → paste your `tokens.css`. Build and Export then add `tokens.diff.md`: which reference tokens you already have (**same**), which to add (**new**) and which disagree with yours (**conflicts**). |
| Phone views | Tick **Phone view too** in the popup (or **Save a phone view too** at the bottom of the board's sidebar). Every page or section you save then also gets a 390px-wide screenshot, measured at that width, as a linked reference. |
| Export | Select references (or none, for all) → **Export** → **Download ZIP**. |
| Share | **Export** a project as a ZIP; **Import project ZIP…** or **Open project folder…** to add a teammate's (see [Share with your team](#share-with-your-team)). |
| Back up | **Export backup** saves everything except videos to one JSON file. **Import backup** adds what's missing and leaves existing references as they are. |
| Restore | Chrome data cleared? **Open project folder…** and pick your Refboard folder: the board is rebuilt from each project's `refboard.json` and media. |

## Privacy and permissions

Everything stays on your computer. Refboard has no server, no account and no analytics, and sends nothing anywhere. The only network requests it makes are the board loading each saved site's favicon.

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | Read the design of the tab you're on, only after you press a shortcut, click the icon or use the right-click menu. Refboard can't see your other tabs. |
| `tabCapture`, `offscreen` | Record the visible tab when you ask it to (video only, no sound). |
| `downloads`, `downloads.ui` | Write captures into Downloads/Refboard, and hide Chrome's download bubble while it does. |
| `storage`, `unlimitedStorage` | Keep your references and settings in Chrome, including videos, which can be large. |
| `contextMenus` | The right-click menu. |
| Access to sites (optional) | Only if you turn on **Save a phone view too**: Refboard then opens the page you just saved in a narrow window to screenshot it. Chrome asks first, and turning the option off gives the access back. |

**Careful with logged-in pages:** a capture of your email, a dashboard or an admin screen contains what was on screen, and its saved HTML and text samples do too. Check a project before you share it or commit its folder to a public repository. Imported projects are checked too: only Refboard's own kinds of files and links are accepted from a shared ZIP or folder.

## Limits

- Screenshots capture what's visible; scroll a tall section into view first.
- Recording captures the visible part of the current tab only (not other windows), up to 60 seconds, without sound. The video shows the whole tab; the key frames and contact sheet show the area you drew. Keep the tab in front while recording.
- Videos are recorded at a steady 30 fps and at most 1920 px on the long side (a Retina screen records at 1920×1200, not 2880×1800). Capturing more makes the page itself stutter while you record, and the video uneven.
- Chrome doesn't let extensions run on `chrome://` pages or the Chrome Web Store.
- Stylesheets served from another domain (common with CDNs) can't be read by extensions, so their hover states, keyframes, breakpoints and CSS variables are missing. Computed styles (colors, fonts, spacing, components) are still measured.
- Closed shadow roots in web components can't be read; open ones are scanned.
- Colors are converted to sRGB hex, so wide-gamut (P3) colors are clipped to the nearest sRGB value.
- Font previews use a site's fonts only if they're installed on your computer; the names are always recorded.
- Scroll behaviour is found for `position: sticky`, GSAP ScrollTrigger pins and CSS scroll timelines. Sections that a scroll library moves with transforms are only described when you record them.
- A phone view is the site in a 390px-wide browser window: the layout responds to the width, but it isn't a full phone emulation (no touch, desktop user agent).

## Development

```
manifest.json            Manifest V3
src/background.js        service worker: shortcuts, active project, screenshots, recording, toasts
src/offscreen/           hidden page: records the tab and writes files to a chosen folder
src/content/analyze.js   injected: measures the page's design system
src/content/picker.js    injected: hover/click/drag picker (save mode and record mode)
src/content/motion.js    injected while recording: animation data, element motion, scroll/hover/click
src/content/ui-theme.js  injected: the shared look of everything Refboard draws on a page
src/popup/               toolbar popup
src/board/               the board page
src/lib/db.js            IndexedDB storage (projects, references, media, settings)
src/lib/fsstore.js       writes into a chosen folder (File System Access API)
src/lib/downloads.js     writes into Downloads/Refboard (chrome.downloads)
src/lib/paths.js         file names inside a project folder
src/lib/images.js        thumbnails and cropping
src/lib/recorder.js      records the tab, picks key frames, builds the contact sheet
src/lib/motion.js        turns motion data into effects + CSS (pure functions)
src/lib/project-docs.js  DESIGN.md, SKILL.md, PROMPT.md, references.md, tokens (pure functions)
src/lib/design-md.js     per-site DESIGN.md (pure functions)
src/lib/generate.js      merges many references into one set of tokens (pure functions)
src/lib/zip.js           a small ZIP writer
src/lib/unzip.js         reads ZIPs (stored or deflate) for Import project ZIP
src/lib/share.js         finds and imports shared projects (ZIP or folder)
src/lib/theme.css        design tokens and base controls for the board and popup
test/                    unit tests (Node 20+): npm test
test/e2e/                browser smoke test: loads the extension in Chromium
scripts/pack.mjs         builds dist/refboard-v<version>.zip
```

```bash
npm test
```

```bash
npm install && npx playwright install chromium && npm run test:e2e
```

```bash
npm run pack
```

`npm test` runs the unit tests (no install needed). `npm run test:e2e` loads the extension in Chromium and checks the analyzer, saving, the board's keyboard access and the popup; on Linux without a display, run it under `xvfb-run -a`. `npm run pack` builds the ZIP to attach to a release. GitHub Actions runs all three on every push.

## Roadmap

- [x] Save pages and sections with notes, tags and projects; section picker; full design-system extraction
- [x] Project folders on disk, keyboard shortcuts, area screen recording with motion analysis
- [x] DESIGN.md, SKILL.md and tokens (CSS, DTCG JSON, Tailwind v3 and v4) per project
- [x] Share projects with a team as a ZIP or through a Git repo
- [ ] Full-page (scrolling) screenshots
- [ ] Optional AI pass (Claude API, your own key) to turn rough notes into a polished brief
- [ ] MCP server so Claude Code can read projects directly

## License

[MIT](LICENSE) © 2026 Tamanna Arora
