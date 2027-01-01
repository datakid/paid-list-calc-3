# LX Search 6

A medicine search and pricing calculator built for handling many calculations at once. Static site, no build step, no CDN calls. It also opens straight from disk.

## Release pass
- **Startup**: the app now waits for every script before starting. On a slow first load it could start before `manage.js` and show an empty list.
- **Search**: name sorting shares one collator. Same order, less work per keystroke.
- **Look**: quieter decimals, matching hover and selected rows, slightly smaller sidebar totals, clearer dividers in dark mode.
- **Feel**: press feedback on icon and add buttons, a short pulse on the calculation that received an item, no stuck hover on touch. Movement uses transforms only and respects reduced motion.
- **Phones**: the search hint fits on one line.

## Latest update to 6
- **Numbers**: larger prices, costs and totals, thousands separated on screen, decimals set smaller. Copied text, CSV, JSON and print keep plain numbers.
- **Live cost**: typing a quantity in a row turns its price into the cost and packs for that quantity.
- **Add button** in the search bar once a medicine and quantity are ready. Enter still works.
- **Phones**: every row has an add button that opens the quantity sheet.
- **Lines** read as quantity = packs, with move and remove always visible.
- **Offline**: a service worker keeps a saved copy of the app. It uses the network first and falls back to the copy when the network fails or takes over 4 seconds. Without worker support, from disk or inside a frame, the app runs as before.

## What's new in 6

### Layout
- **Three panes**: calculations on the left, medicines in the middle, the open calculation on the right. On narrower screens the left pane becomes a number strip; on phones the calculation is a bottom sheet with its own switcher.
- The full medicine list is always visible, with recent items above it.
- Sort, unit, source and tier are in one **Filter** menu that stays open while you combine options.
- Adding to the open calculation highlights the line instead of showing a toast. Toasts appear when an item lands elsewhere, or on phones.

### Managing
- **Paste a list** (`Alt L`, or paste several lines into search). Reads `concor 5 x30`, `Amaryl 2, 60`, `30 tab lasix 40`, two columns from a sheet, or a copied summary. Each line can be corrected or skipped before adding. Uncertain matches are flagged. The whole batch is one undo step.
- **Select several lines**: click a line's icon (`Shift` click for a range), then move, copy or remove them together. Dragging one selected line moves them all.
- **Redo** (`Ctrl/⌘ Shift Z`) alongside undo.
- **By medicine** view in All calculations: packs per calculation, with total need, packs and cost.
- **Print** a clean slip for one or all calculations (`Ctrl/⌘ P` also works).
- **Quick pack amounts** in the medicine details, and a **shortcuts** sheet (`?`).

### Look
- Every neutral is mixed from the open calculation's hue at very low chroma, so switching calculation gently re-tints the workspace. Light and dark.
- One self-hosted typeface, Atkinson Hyperlegible Next (33 KB, SIL Open Font License), chosen because it keeps similar characters such as 0/O and 1/l distinct. Arabic text uses the system font.

## Carried over from 5.5
Command syntax (`x30`, `x2p`, `@450`, `#2`), rounding rules, board drag and drop, merge, duplicate, import, JSON and CSV export, catalog refresh, command palette. Saved calculations and settings load unchanged when v6 is served from the same address as v5.5.

## Files
```
index.html          markup and inline SVG icons
css/app.css         all styles, including phone and print
fonts/              self-hosted font
data/drugs.json     source of truth for the medicine list
js/data.js          built-in copy of drugs.json
js/theme-boot.js    sets the theme before first paint
js/engine.js        parsing, search, rounding, cost (rules unchanged from 5.5)
js/store.js         calculations, undo/redo, batch operations, saving, migration
js/ui.js            icons, toasts, clipboard, popover, focus trap
js/palette.js       command palette
js/app.js           rendering, events, keyboard
js/manage.js        multi-select, paste a list, totals by medicine, print, shortcuts
js/selftest.js      156 tests
js/offline.js       registers the service worker when available
sw.js               saved copy for offline use; add new app files to its list and raise the cache number
```

## Entry points
- `index.html`: the app
- `index.html?selftest=1`: runs the tests, results in the console

## Storage
Browser `localStorage`, same keys and schema version (4) as 5.5: `lx_workspace`, `lx_catalog`, `lx_rounding`, `lx_min_one`, `lx_add_mode`, `lx_default_qty`, `lx_engine`, `lx_theme_mode`, `lx_recent`. Data belongs to one browser and one address. To move it, use Settings → Back up all calculations, then Import a file.

## Not done yet
- Drag and drop on touch (tap menus and multi-select are used instead)
- Rounding overrides per medicine
- Not published yet; no public URL
