# loft3d

Interactive 3D models of homes (one or two floors) with furniture at real IKEA sizes.
Each home is a **project**: its house and furniture in **`projects/<id>/`** (Kan's loft: `projects/aoyuan-loft/`, the default; a hidden one-floor example: `projects/demo-studio/`), with shared IKEA products, prefabs and materials in **`catalog/`** (see [Data files](#data-files) and [Projects](#projects)). The app is **Vite + TypeScript + React + react-three-fiber (three.js)** and builds to a normal static site in `dist/` (published on GitHub Pages).

**Design**: [docs/design.md](docs/design.md): goals and roles, the architecture as built and why, the data model, the edit / save flow, the test strategy, the phase history (issue → PR), plan vs built, what is parked, and the GitHub token security note. **A PR that changes the architecture or the data model, or adds a new phase, must update `docs/design.md` in the same PR** (a unit test checks that the repo paths it names exist).

## Use

```bash
npm install
npm run dev            # Vite dev server
npm run check          # validate catalog/ + every projects/*/, print the IKEA item list and the 清单 totals (node check.ts)
npm run schema         # regenerate schema/*.schema.json from src/schema.ts (a unit test fails when they are stale)
npm run typecheck      # tsc --noEmit
npm test               # vitest unit tests (builder transforms, walk physics, 2D plan SVG, schemas, composeLayout, formatter, GitHub save); frozen test furniture, see Tests and live data
npm run build          # check + vite build -> dist/ (base path /interior-design/)
npm run verify         # typecheck + check + test + build
npm run new-project -- <id> [--name "…"] [--floors 1|2] [--size 6x5]   # scaffold projects/<id>/ (docs/new-house.md; note the --)
```

Needs Node ≥ 22.18 (`check.ts` runs TypeScript directly in Node). `dist/` must be served over http (`npm run preview`, or GitHub Pages); it no longer opens from disk.

Controls: **3D / 2D plan toggle** (2D = top-down plan of one floor with walls, stair treads, door swings, dimension chains in mm, the other floor's outline dashed when the floors differ in depth; tap an item for its size and distance to the side walls), orbit/zoom, 1F / 2F / both-floors toggle (two-floor houses only), first-person walk (WASD/arrows + mouse; touch on phone; 第一人称漫游 starts at the `entry` spot, else the first labelled one) with one start button per labelled walk spot. **标签** (item labels, in 3D and in the 2D plan) is off when the page opens; the button turns them on (not remembered). **Panel**: 收起 / 展开 folds it; on narrow screens (< 600 px wide) it starts folded, and while it is open a tap on the 3D view or the 2D plan folds it (the same tap still rotates, pans or selects); wide screens keep it open. URL: `?p=<id>` picks the project ([Projects](#projects)); hash presets `#all`, `#f1`, `#f2`, `#plan-f1`, `#plan-f2`, `#plan-f2-<itemId>` (2D with that item selected), `#walk-<spot>` for every key in `walkSpots` (`#walk-entry`, `#walk-nook`, …); in a one-floor house `f2` falls back to `f1`. `?soft` forces the software renderer (it is also used automatically when WebGL is not available); it is a parameter of its own (`?soft&p=demo-studio`), an id containing "soft" does not count.

## Projects

- Every folder `projects/<id>/` (`project.json`, `house.json`, `furniture.json`) is bundled into the site; the folder name is the id (check.ts enforces it).
- **Which one opens**: `?p=<id>` opens that project. Without `?p` the project whose `project.json` has `"default": true` opens (`check.ts` requires exactly one, and it must not be hidden). An unknown id opens the default project with a note. There is no "last used" memory.
- **Switcher**: with more than one listed project the panel title becomes a dropdown of project names; choosing one loads the page again as `?p=<id>` (other parameters such as `?soft` kept) **without the hash**, because walk spots and item ids differ between projects. With one listed project the title is plain text. Unsaved edits are autosaved per project (`interior-design:v2:<id>:edits`), so switching loses nothing; while a 保存 runs the page is covered, so the dropdown cannot be used then.
- **Hidden** projects (`"hidden": true`) never appear in the dropdown; they open only via `?p=<id>` (the example `?p=demo-studio`). When one is open and there is a dropdown, it shows 「示例 / 隐藏项目」 as its (unlisted) value.
- Per project: the title and description (`house.json` `meta.title` / `meta.description`; the title falls back to the project name), walk buttons, floors, the autosave and saved-base keys, the GitHub save path `projects/<id>/furniture.json`, and the 清单 / 下载改动 file names.
- **One-floor houses** (`house.json` `"levels": 1`, no `dims.F2`): no floor buttons, no 移到 2F/1F, the 清单 shows 按商品 / 按物件 (no floor names), `#f2` / `#plan-f2` show 1F, and check.ts rejects anything on a 2F (items, labels, walk spots, `floors["2"]`, stairs, `views.f2`).
- **Schemes (多方案)**: a project can have several furniture layouts for the same house. `projects/<id>/furniture.json` is the **main scheme** (optional `name`, default 主方案); the others are `projects/<id>/schemes/<sid>.json` (the same format plus a required `name`; `<sid>` is made by the app from the time, `s-<base36 ms>`, and never reused). The page opens main unless `?s=<sid>` asks for another one (no "last used" memory; an unknown or deleted sid opens main with a note). The scheme dropdown next to the title (always shown) switches (page reload; `?p`, other parameters and the hash kept) and has 另存为新方案… / 改名… / 删除方案 (GitHub token needed; delete never for main). Autosave and saved base are per scheme: main keeps `interior-design:v2:<id>:edits` / `:saved`, the others use the storage id `<id>~<sid>`. Schemes created or deleted on this device before the site has them (their PR is not merged and deployed yet) are kept in `interior-design:v2:<id>:schemes` with the PR number (pending ones open from their saved base, deleted ones are hidden). The 清单's **对比** compares with another scheme's repo version. Promoting a scheme to main is done by the designer. Details: [docs/editor.md](docs/editor.md) section 6.
- **New house**: `npm run new-project -- <id>` writes a placeholder house that `npm run check` accepts; then build it from the floor plan following **[docs/new-house.md](docs/new-house.md)**. The site and `check.ts` include every project, so **a broken project (also the hidden demo) blocks the deploy**.

**清单 (shopping list)**: the **清单** button next to 收起 (in 3D and 2D, phone and desktop) opens the IKEA list of the furniture in the scene, **including unsaved editor edits** (added, duplicated and deleted items, floor changes; a 「含未保存的改动」 note shows then). It updates live.
- **按商品**: one row per product (same product and status merged, quantities summed) with the items that use it; **按楼层**: 1F / 2F, one row per buy line; tapping a row opens the 2D plan with that item selected (`#plan-f<level>-<id>`, edit mode not needed; `?p` stays). A one-floor house shows **按物件** instead (the same rows without floor headers) and no floor names in the rows or the CSV (column 物件).
- Every row shows qty, unit price (from `catalog/ikea.json`; 「未定价」 when the product has none) and subtotal; the product name links to its ikea.cn page; `priceNote` and the buy line's note are shown under it. Rows with `"status": "owned"` are greyed out and count as 已有.
- Footer: **要买合计** (priced lines to buy), **已有**, **未定价 N 件** (pieces without a price), 「价格截至 …」 (the oldest – newest `priceDate` in the list) and the budget bar 要买合计 / 预算 (`project.json` `budget`), red when over budget. Delivery and assembly are not in the list or the budget.
- **下载 CSV**: the rows of the current view as `<projectId>-清单.csv` (UTF-8 with BOM, CRLF, every field quoted; columns 商品, 尺寸, 数量, 单价, 小计, 状态, 楼层/物件, 链接, then 要买合计 / 已有 lines; text starting with `= + - @` gets a leading `'`). **打印**: the browser's print with only the list on the page.
- Prices are entered by hand from ikea.cn (the agent fills them in, Kan checks them); quantity, status and price are not editable in the app.

**2D editor (编辑)** (for editing in 3D see **3D editing** below): in the 2D plan, the **编辑** button (bottom toolbar) turns on edit mode; off, the plan behaves exactly as before.
- Tap an item to select it; tap the selected item again to select the next item stacked under that point (coffee table → rug); tap empty floor to deselect.
- Press on the **selected** item (or within 24 px of its outline) and drag to move it, with a mouse or one finger. Moves go in 5 cm steps relative to where the drag started; a footprint edge within 10 cm of a wall face snaps flush to it (only at 0/90/180/270°). Shift-drag = no snapping. Pressing elsewhere pans, two fingers zoom; a second finger ends a drag.
- Toolbar for the selected item: ◀▲▼▶ nudge (1 cm / 5 cm step toggle; arrow keys on a desktop, Shift = 5 cm), ⟲90° / ⟳90° and an angle input (rotation about the footprint centre), **离左墙 / 离窗墙** (mm from the footprint edge to the x = 0 wall / the z = 0 window wall; Enter or leaving the field applies it), **复原这件** (back to the repo position). The outline turns red when the item overlaps another piece of furniture, a wall or a walk collider (it never blocks the move).
- **复制一件** (duplicate): a copy of the selected item 30 cm away (+x; +z, −x or −z when +x would leave the floor), selected. Parts and `buy` are copied, the `label` is not; name = the name + " 2" (or the next free number), id = the next free `-N` (`dining-chair-1` → `dining-chair-3`, `sofa` → `sofa-2`; house, furniture, added and deleted ids all count).
- **＋ 添加** (add): a picker with the floor-standing prefabs `lisabo-chair`, `kallax-2x2-doors`, `pax-100` (ids `dining-chair-N`, `kallax-N`, `pax-N`) and the wall frame `silverhojden-50x70` (id `frame-N`). A floor-standing item stands with its footprint centred in the current 2D view, on the shown floor; the frame goes on the house wall face nearest the view centre where it fits, facing into the room, with its own picture (a `poster` part) and `mount`. The new item is selected and gets the prefab's `buy` lines (shopping list).
- **删除** (delete, or the Delete key): the selected item leaves the scene (no confirmation: undo brings it back). A furniture.json item is kept as a tombstone until the change is applied; an added item just disappears.
- **移到 2F / 移到 1F**: same x, z on the other floor; the plan switches to it. The outline turns red with a note when the footprint stands over the 2F stairwell void (`house.floors["2"].holes`) or past the 1F end (`dims.D1`, the entry wall).
- Undo / redo: ↶ / ↷, Ctrl/⌘+Z, Ctrl/⌘+Shift+Z, Ctrl+Y (one drag / add / duplicate / delete / floor change = one step, up to 200; 复原这件 and 全部丢弃 are steps too).
- **Autosave**: unsaved edits are kept in this browser's localStorage as an **Edits v2** JSON (`interior-design:v2:<projectId>:edits`, see below) and applied on the next load. The repo wins whenever it changed since: a move whose base differs from the repo pose, or a delete whose base hash differs from the repo item, is dropped with a note; moves of items no longer in the repo are dropped with a note; entries the repo already has (the change was applied) are dropped silently; an added item whose id now exists in the repo is dropped when the repo item is the same apart from its pose, else renamed to the next free id with a note. A phase-2a autosave (`interior-design:v1:<projectId>:overrides`, moves only) is migrated on load and removed once the v2 key is written. Drafts are per device; two open tabs overwrite each other. Since phase 3 the 77×77 KALLAX with doors is one product (`kallax-77x77-doors`): added or duplicated KALLAX items in an older draft get their `kallax-77x77` / `kallax-door-insert` buy lines rewritten on load (and in `apply-edits`); a pending delete of `kallax-1` / `kallax-2` from before the change no longer matches the repo item and is dropped with the usual note.
- **复制改动** copies a list of the changes (moves and floor changes from → to in mm and degrees, `elev` in mm when it is not 0 or changed, added items with their source item or prefab, deleted items) and the Edits v2 JSON, to send to the designer/agent (where the clipboard is not available a text box opens instead). The agent applies it with `npm run apply-edits <file>` (below). **全部丢弃** drops all unsaved edits (asks first; undoable).
- **保存** (edit mode, phase 4a; PR flow since issue #46) commits all unsaved edits as **one commit** to the branch `editor/<projectId>` (never to `main`) that changes the open scheme's file only (`projects/<id>/furniture.json`, or `schemes/<sid>.json`; the message names the scheme) (GitHub Contents API, a fine-grained token pasted in **⚙ 设置**, stored in this device's localStorage). Conflicts with newer repo changes are listed by item (下载冲突的改动 / 只保存其余 / 取消); the result is validated against the remote catalog and house first (nothing is committed when it fails); a 409 retries once. The commit goes into the open PR from that branch, or a new PR into `main` (title 「编辑器保存：<project>」, body = the change lines; after a merged or closed PR the branch is first reset to `main`); the token also needs **Pull requests: Read and write** (checked before the first commit). 另存为 / 改名 / 删除 use the same branch and PR. Kan merges the PR on GitHub once CI (`build`) is green. After the save the page reloads from the saved file (kept in localStorage while the PR is open; dropped once the build has the merge commit, or with a note when the PR was closed unmerged) and shows 「已提交到 PR #n · 合并后生效」 (with an Update branch hint when GitHub says the PR is behind or has conflicts). **下载改动** saves the Edits v2 JSON (with `"scheme"`: `"main"` or the sid) as `<projectId>[-<sid>]-改动-YYYYMMDD-HHmm.json` (share sheet on iOS) for people without a token; the agent applies it with `npm run apply-edits <file>`. How to use it and how to create the token: **[docs/editor.md](docs/editor.md)** (Chinese).
- **Wall items** (furniture with `mount`: pictures, frames, mirrors, picture ledges). In edit mode every wall item on the shown floor is drawn as a purple bar along its wall face, also the ones hung above the plan cut; tap the bar or the wall behind it (a strip at least 44 px wide) to select it. Wall-item hits come after the items under the point, so where a ledge hangs over a shelf, tap again to cycle to it. A wall item only slides along its wall: drag (5 cm steps, Shift = free), ▲▼ or ◀▶ along the wall (the arrows across it are disabled), arrow keys and one distance input (离窗墙 or 离左墙). It stays inside the free stretch of its wall face: the face is joined over every house wall with a face on that line (the entry mirror: bathroom wall + shaft) and cut by every wall, window or door that reaches into the 5 cm in front of it (the 2F corridor pillar, the bedroom partition, the bathroom door). No rotation, no floor change (moving to another wall: ask the designer). **离地** (mm, the bottom of the item above the floor under it: the 2F recess step counts) + ▲ / ▼ (one step = the 1 cm / 5 cm toggle; rapid presses are one undo step); clamped to the floor and the ceiling (`dims.CEIL1` / `CEIL2`); the height is stored as `elev` and the item is rebuilt at it. The outline turns red on furniture, other wall items, house colliders / walls / windows and house fixtures (AC units, radiators, beams) at its height; the wall it hangs on never counts. **复制一件** puts the copy on the same wall stretch next to the original (its width + 10 cm along the wall, else the other side), at the same height.
- Only furniture moves. House items and furniture with `"locked": true` (curtains; `nook-frames`, which lean on a shelf; the bedroom wall lamps, which belong to the bed; the `entry` label with its TJUSIG hooks; `entry-niche-decor`, the key tray and scented sticks standing in the shoe-cabinet niche) can be selected but not moved, copied or deleted.
- **多选** (multi-select, edit mode only): move several items together (a table with its chairs, a sofa with its coffee table and rug). With **多选** on, a tap on an item adds it to the group or takes it out again; the tap acts on the topmost item under the point (no cycling), a tap on empty floor does nothing. On a desktop Shift+click or ⌘+click also turns 多选 on and toggles the item (Ctrl+click is not used: it opens the context menu on macOS). Only movable floor-standing furniture on the shown floor can join: wall items show 「挂墙物件不能多选」, locked and house items 「固定物件不能多选」. With 2 or more members the toggle shows the count (多选 3), the plan draws every member's outline plus a dashed rect around the group and the size card shows 「已选 N 件」 with the group's size and distances. Press on any member (or within 24 px of its outline, where no other item is under the point) to drag the whole group: 5 cm steps, and when every member stands at a right angle the group's outer rect snaps flush to a wall within 10 cm (so a chair sticking out past its table stops at the wall); Shift = free. A one-finger drag elsewhere still pans (no box select). The toolbar keeps ◀▲▼▶ / arrow keys (rapid presses are one undo step), the step toggle, ⟲90° / ⟳90° (the group turns as one piece about the centre of its outer rect), 离左墙 / 离窗墙 (of the outer rect) and **删除** (all members); there is no angle input, 离地, 复制一件, 移到 2F/1F or 复原这件 for a group. Each group action is one undo step; undo / redo of it selects the group again (on its floor). Members never collide with each other; an outline turns red when it hits a non-member or the house, or stands off its floor (never blocks). Escape, a floor switch, leaving 2D or leaving edit mode clears the group; with one member left the editor is back to single selection; turning 多选 off keeps the last tapped item selected. A group is not saved: Edits v2, 复制改动 and `apply-edits` still have one entry per item.

**3D editing (phase 6)**: the 编辑 toggle and the edit toolbar are also in the 3D orbit view (not in walk mode). Same rules, undo, autosave and save as in 2D (everything goes through the edit store).
- A tap picks with the perspective camera against the shown floors and the stairs: the nearest hit decides; see-through meshes (the faded outer walls, glass, sheer curtains: transparent with opacity < 0.5) are passed through, an opaque mesh that is not a pickable item (a wall, a slab, the stair railing) blocks. Tapping the selection again cycles to the next item behind it; empty space deselects. Locked and house items select read-only. Outside edit mode a tap shows the frame and the size card too.
- The selected item gets an orange bounding-box frame (red when it overlaps something or stands off its floor) and an HTML size card above the toolbar: name, plan size, 离左墙 / 离窗墙 (the same bounds as the 2D card) and 离地 for wall items.
- Press on the selected movable item (its mesh must be the nearest blocking hit, or within 24 px of its projected bounding box with nothing else in front) and drag: the item moves on the horizontal plane through the first hit point, so it stays under the pointer, with the 2D rules (5 cm steps from the start, 10 cm wall snap, Shift = free). Wall items move on their wall face plane: across = along the wall, up / down = 离地 (5 cm steps, clamped to the floor under it and the ceiling; the height follows live). When the plane is nearly edge-on (< 8°), the point is behind the camera, or farther than 15 m or 2.5 × the grab point's distance (whichever is more: the overview cameras are 13–18 m away on a desktop, ~30 m on an upright phone), the item keeps its last pose. A press elsewhere orbits / zooms; the camera stays still during a drag. Release = one undo step; Escape and pointercancel cancel it (also Escape in 2D); a second finger commits it.
- Toolbar: undo / redo, ◀▲▼▶ (world axes, as in 2D), ⟲90° / ⟳90°, angle, distances, 离地 ▲▼, 复制一件, 删除, 移到 2F/1F (by the item's own floor), 复原这件, 保存 / 下载改动; keyboard as in 2D. 添加 and 多选 are 2D only. In 只看 1F / 只看 2F, an item that ends up on the other floor (移到, undo / redo) switches the shown floor, camera unchanged. In 两层 the 2F slab hides most 1F furniture: use 只看 1F. The selection is kept when switching 3D ↔ 2D if the item is on the shown floor (3D 两层 → 2D opens the selected item's floor).

**Edits v2** (autosave, 复制改动, `apply-edits` input):

```jsonc
{ "version": 2,
  "moves":   { "<repoId>": { "base": {"pos": [x, z], "rotY": 0, "level": 1, "elev": 0}, "value": { ...same fields } } },  // base = repo pose when the edit started
  "added":   { "<newId>": { "item": { /* a furniture.json item */ }, "from"?: "<sourceId>" | "prefab:<name>" } },
  "deleted": { "<repoId>": { "base": "<hash of the whole repo item>" } } }
```

To apply copied edits: save the 复制改动 text (or just its JSON) to a file and run `npm run apply-edits <file>` (`--project projects/<id>`, default aoyuan-loft; the scheme comes from the JSON's `"scheme"` (absent = main) and `--scheme <sid>` must match it; `--dry-run`; `--force` skips conflicting entries). It uses `applyEdits()` from `src/edit/apply.ts`, validates the result (schema + cross-file checks) and writes `furniture.json` with `formatJson`; an entry whose base no longer matches the repo is a conflict, and nothing is written unless `--force`. Added items go right after their source item (else at the end). Then `npm run check` and `npm run build`.

To move furniture by hand: in `projects/<id>/furniture.json` change the item's `pos` ([x, z] of its origin, metres) and/or `rotY` (degrees); its parts and label move with it. Then `npm run check` and `npm run build`. House items (`house.json`: shell, rooms, kitchen, radiators, beams …) are fixed and use absolute coordinates.

### Tests and live data

The editor's saves (`projects/<id>/furniture.json`, `projects/<id>/schemes/`) reach `main` through a PR (`editor/<id>`, #46) once its CI passes, so **tests must not depend on the live `projects/*/furniture.json` or `schemes/`**: any save that passes `npm run check` must leave `npm test` green. The unit tests use frozen copies, `tests/fixtures/projects/{aoyuan-loft,demo-studio}/furniture.json` (taken from commit a163577), with the live `project.json`, `house.json` and `catalog/` (only developer commits change those). `tests/loft.ts` is the one redirect point: `readData(rel)` / `dataPath(rel)` map `projects/<id>/furniture.json` to the fixture; `fixtureProject(id)`, `files` and `layout` are the composed test project (no schemes); `copyProject(id, dir)` makes a temp copy with the fixture. Tests on live data assert only invariants (schemas, `formatJson` layout, the house's fixed items).

The fixtures are updated **by hand**, never refreshed from the live files (that would break the tests that rely on their ids and counts). It is needed only when a product, prefab or material they use is removed or renamed in `catalog/`, when a house change makes them invalid, or on a schema migration: the zod and `crossCheck` fixture tests in `tests/project.test.ts` then fail and name the file. Edit the fixture like any data file (keep the `formatJson` layout) and adjust the tests that relied on what changed.

### Browser checks (Playwright, Firefox)

`tools/shot.mjs` takes a **dist directory or a site URL**. Given a directory it starts `vite preview` in the same process, so the server and the browser run in one command (needed in sandboxes where each command has its own network). The E2E tools (`walktest`, `edittest`, `listtest`, `savetest`, `schemetest`, `projecttest`, `readonlytest`) test the **fixture site** by default: they build it themselves from a temp copy of the repo with the frozen test furniture laid over `projects/<id>/` and every `projects/*/schemes/` removed (`buildFixtureSite()` in `tools/preview.mjs`; see [Tests and live data](#tests-and-live-data)), so an editor save cannot break them. Pass a dist directory (with an `index.html`) or a URL as the first argument to test that site with the live data instead, as before; their checks use fixed item ids, so that only passes while the live furniture still has them.

```bash
npm run build
node tools/shot.mjs dist shots all f1 f2 plan-f1 plan-f2 walk-nook   # screenshots with ?soft into shots/
node tools/shot.mjs dist shots-s f1 f2 --scheme <sid>                 # the same for another scheme (adds &s=<sid>; default main)
node tools/walktest.mjs                                               # scripted walks; read the log: no STUCK, every probe "blocked ok"
node tools/edittest.mjs [shots]                                       # editor E2E (2D: drag, undo, autosave, duplicate / add / delete / floor change, v1 migration, wall items, 多选; 3D: pick, drag, wall item up, Escape, floor follow); exits 1 on a failed check
node tools/listtest.mjs [shots]                                       # 清单 E2E (totals computed from the JSON files, 按楼层 + row tap, delete / undo in the editor, CSV, print media, phone); exits 1 on a failed check
node tools/savetest.mjs [shots]                                       # 保存到 GitHub E2E (api.github.com + version.json mocked: token dialog, 下载改动, errors, save + reload, 已上线, conflicts); exits 1 on a failed check
node tools/schemetest.mjs [shots]                                     # 多方案 E2E (mocked GitHub: no-token state, 另存为 → pending scheme opens, check.ts on the created file, ?s switch keeps the hash, autosave per scheme, 对比, 改名, 删除 + tombstone, create after delete, deleted ?s with leftover edits); aoyuan-loft only
node tools/projecttest.mjs [shots]                                    # 多项目 E2E (?p=demo-studio one-floor UI, autosave / CSV / 下载改动 names, 清单 link keeps ?p, default / unknown project); exits 1 on a failed check
node tools/readonlytest.mjs [shots]                                   # READ_ONLY E2E: builds its own read-only + editable sites from a temp copy with an extra scheme (no dist argument); hidden controls, seeded localStorage ignored and unchanged, 清单 CSV / 对比, #scheme switch
node tools/imgdiff.mjs <dirA> <dirB> <views...>                       # pixel-diff two screenshot folders
```

`shot`, `walktest`, `edittest`, `listtest` and `savetest` take `--project <id>` (default `aoyuan-loft`; the page is opened as `?soft&p=<id>`). The editor, 清单 and save checks use the loft's (fixture) furniture, so they are meant for the default project; `walktest` runs the loft's scripted legs for aoyuan-loft and a generic smoke walk (each direction from the start spot must move and stay inside the house) for any other project.

`npm run screenshots` does the build first (live data); `npm run walktest` runs walktest on the fixture site. They use `playwright-core` with Firefox (`npx playwright-core install firefox` if it is not cached).

## Files

| File | What |
|---|---|
| `projects/<id>/project.json` | Project id (= folder name), name, currency, budget, `default` / `hidden` |
| `projects/<id>/house.json` | **The house**: title / description, number of floors, dimensions, floors, stairs, camera views, 2D plan dimensions/doors/notes, walk spots (with button labels), and the fixed items (shell, rooms, built-ins) in absolute coordinates |
| `projects/<id>/furniture.json` | **The furniture** (the main scheme): movable items, each with an origin `pos`, its parts in local coordinates and its IKEA `buy` lines |
| `projects/<id>/schemes/<sid>.json` | Other furniture layouts of the same house (多方案): the same format with a required `name` |
| `projects/aoyuan-loft/`, `projects/demo-studio/` | Kan's two-floor loft (default) and the hidden one-floor example (`?p=demo-studio`) |
| `docs/design.md` | Design document as built: architecture and why, data model, edit / save flow, tests, phases (issue → PR), plan vs built, parked items, token security note. Update it with every architecture / data-model change or new phase |
| `docs/new-house.md` | How to build a new house from a floor plan (coordinates, shell parts, floors, stairs, views, walk spots, the checklist) |
| `catalog/ikea.json`, `catalog/prefabs.json`, `catalog/materials.json` | Shared IKEA products (id, display name, size, CNY price + date + ikea.cn link), prefab part lists, materials |
| `schema/*.schema.json` | JSON Schemas of the data files (generated by `npm run schema`; editors use them through each file's `"$schema"`) |
| `index.html` | Page shell and CSS; loads `src/main.tsx` |
| `src/main.tsx` | Entry: picks the project (`?p`, else the default) from `src/projects.ts` and composes it, builds the title dropdown, asks GitHub for the state of the PRs this device saved to (with a token, before building the page), uses the saved base of a recent GitHub save instead of the bundled furniture.json while it is not in the build (`src/save/savedBase.ts`), loads the editor autosave (localStorage, v1 migrated) and builds the scene's furniture from it (deleted items left out, moves applied, added items composed like `composeLayout`), creates the `Viewer` with the edit store, mounts the React app |
| `src/projects.ts` | Every `projects/*/` (and its `schemes/*.json`) + the catalog, bundled eagerly (`import.meta.glob`); pure `pickProject()` (?p / default / unknown), `switcherProjects()`, `projectUrl()` (drops `?s` and the hash) |
| `src/schemes.ts` | 多方案: scheme ids, paths, storage ids, `pickScheme` (?s), `schemeUrl`, the list, the local index of pending / deleted schemes (`pruneIndex`) |
| `src/ui/SchemeMenu.tsx` | The scheme dropdown (switch, 另存为新方案 / 改名 / 删除方案 dialogs) and the 下载改动 offer for a deleted scheme's leftover edits |
| `src/project.ts` | `composeLayout()`: project files + catalog → the in-memory `Layout` (house items first); `itemComposer()` turns one file item into a layout item (`ikea` strings from `buy`), also used by the editor for added items; file types |
| `src/schema.ts` | zod schemas of the data files (only check.ts, tests and `npm run schema` use them; not in the browser bundle) |
| `src/validate.ts` | Cross-file checks (products, prefabs, materials incl. the builder's own, duplicate ids, the views each floor needs, nothing on a 2F in a one-floor house); warnings: unpriced products, catalog currency ≠ project currency |
| `src/format.ts` | Deterministic JSON formatter for the data files (2-space indent, objects/arrays up to 120 chars on one line) |
| `src/layout.ts` | TypeScript types of the composed in-memory `Layout` |
| `src/viewer.ts` | The viewer (imperative, outside React state): scene, lights, cameras, orbit and 2D plan controls, walk mode, URL presets, 2D and 3D picking (items with `pick: false` cannot be clicked), the editor's drags in both views, test hooks `window.__dbg` / `__rendered` / `__ready` |
| `src/ui/App.tsx` | React UI: panel title / project dropdown, buttons (floor buttons for two floors only, walk buttons from the labelled walk spots), walk pad, hint line, and the react-three-fiber `<Canvas>` that hosts the renderer (WebGL, or `SoftRenderer` through the `gl` factory with `frameloop="never"`) |
| `src/ui/Plan2D.tsx` | 2D plan overlay as React SVG elements (all layout texts escaped by React); in edit mode the selection is its rotated outline, red when it collides or stands where its floor has no floor (with a note); a 多选 group = every member's outline + a dashed outer rect and the 「已选 N 件」 card |
| `src/ui/ShoppingList.tsx` | 清单 overlay: 按商品 / 按楼层 rows from the edit store's items, totals, budget bar, CSV download, print |
| `src/shopping.ts` | Pure shopping list: `shoppingList(items, catalog)` (rows by product and by floor, totals, price dates), `toCsv`, money format; shared by the UI, check.ts and the tests |
| `src/ui/EditBar.tsx` | 2D edit toolbar (编辑, undo/redo, 添加 + prefab picker, 多选 toggle + group row, nudge, rotate, wall distances, 复原这件, 复制一件, 移到 2F/1F, 删除, unsaved badge, 复制改动, 全部丢弃, the save buttons from SaveDialog.tsx) and the autosave notes |
| `src/edit/geom.ts` | Pure editor geometry: delta snap, wall snap, oriented boxes (SAT), rotation about the footprint centre |
| `src/edit/model.ts` | Editor rules on top of the builder's item records: which items move (`movable`), footprint, collisions (per-mesh boxes vs other furniture on the floor, house walk colliders and plan walls; meshes under 3 cm such as rugs never collide), drag pose, floor check (`floorProblem`: 2F void, past the 1F end), 多选 group drag (wall snap on the outer rect) and rotate |
| `src/edit/edits.ts` | Edits v2 data helpers: types, item hash, next free id / name, parse / serialize, `migrateItem` (old KALLAX buy lines in saved added items) |
| `src/edit/apply.ts` | `applyEdits(furniture, edits)`: pure, browser-safe; used by `npm run apply-edits` and the GitHub save (conflicts also as `conflictIds`) |
| `src/edit/store.ts` | Unsaved edits (moves, added, deleted), undo/redo history (group steps for 多选: `commitMany` / `removeMany`), localStorage autosave (load, v1 migration, reconcile with the repo), 复制改动 text |
| `src/save/github.ts` | GitHub REST client for the save (verify token, read / write one file via the Contents API, branch refs, pull requests, the PR permission check, `cache: 'no-store'`), UTF-8 base64, Chinese error messages (401 / 403 (Contents or Pull requests) / rate limit / 404 / network) |
| `src/save/pr.ts` | The PR flow (issue #46): `prepareBranch` (open PR → reuse; else permission check, create / reset / reuse `editor/<id>`), `finishPr` (create the PR after the commit), `viaPr` (wraps every editor action), `fetchPrStates` (on load) |
| `src/save/save.ts` | `saveEdits()` (the open scheme's file), `createScheme()` (另存为: the same build step, then PUT without sha, 422 → another sid), `renameScheme()`, `deleteScheme()`: read the file + sha → `applyEdits` → conflicts → validate against the remote catalog + house (zod via a lazy import, `crossCheck`) → `formatJson` → PUT, 409 retried once; commit message |
| `src/save/savedBase.ts` | The saved furniture.json kept after a save until the site's build has it (`fate`, `pickBase`: open PR → kept, merged → until the build has the merge commit, closed → dropped with a note, unknown → date rule, 24 h / 7 days with a PR), `watchDeploy` (polls `version.json`, only for old saves without a PR) |
| `src/save/device.ts` | Token in localStorage (set / forget), 下载改动 file name + share / download |
| `src/buildInfo.ts` | The commit sha + date the bundle was built from (vite `define`) |
| `src/ui/SaveDialog.tsx` | 保存 / 下载改动 / ⚙ 设置 buttons, token settings, conflict and error dialogs, the deploy status banner |
| `docs/editor.md` | User guide (Chinese): editing, 保存到 GitHub, creating the token, 下载改动, iOS storage note |
| `src/three/builder.ts` | Builds three.js objects, colliders, fading walls, labels and the walking floor-height function from the layout; keeps a record per item; after the build `placeItem()` moves one (group, its colliders in place, labels), `addItem()` / `removeItem()` add or take out one (colliders / plan rects spliced in place, geometries and label textures disposed; shared materials kept) |
| `src/three/canvasArt.ts` | Label sprites and poster pictures drawn on canvases (`makeLabel`, `makePoster`, `LANDSCAPES`, seeded PRNG) |
| `src/three/pick3d.ts` | 3D pick order from raycast hits (`pickHits`: hidden / see-through meshes skipped, an opaque non-item mesh blocks), pure |
| `src/three/highlight.ts` | `SelFrame`: the selected item's frame in 3D (12 thin box meshes, orange / red, never picked, no shadows) |
| `src/three/walk.ts` | First-person walk physics (`blocked`, `stepPlayer`), pure functions |
| `src/three/soft.ts` | Software z-buffer renderer used when WebGL is unavailable or with `?soft` (flat shading; canvas textures such as posters are sampled with perspective-correct UVs) |
| `check.ts` | Validates `catalog/` and every `projects/*/` in Node (zod schemas + cross-file checks, id = folder, exactly one default), warns about unused catalog entries, builds each scene; `node check.ts projects/<id>` checks one project; `--root <dir>` checks another repo-like folder |
| `tests/` | vitest unit tests; `tests/fixtures/projects/<id>/furniture.json` = frozen test furniture, `tests/loft.ts` = the test data helper ([Tests and live data](#tests-and-live-data)) |
| `tools/schema.ts` | Writes `schema/*.schema.json` |
| `tools/new-project.ts` | `npm run new-project -- <id>`: scaffolds `projects/<id>/` (placeholder shell, views, entry spot) that check.ts accepts |
| `tools/apply-edits.ts` | `npm run apply-edits <edits.json>`: writes 2D-editor edits (复制改动) into `furniture.json`, validated |
| `tools/migrate-1b.ts` | One-off phase-1b migration from the old `layout.json` with its acceptance diff (kept until the migration is signed off) |
| `tools/shot.mjs`, `tools/walktest.mjs`, `tools/edittest.mjs`, `tools/listtest.mjs`, `tools/savetest.mjs`, `tools/projecttest.mjs`, `tools/readonlytest.mjs`, `tools/imgdiff.mjs`, `tools/preview.mjs` | Browser screenshots, walk smoke test, editor E2E (2D + 3D), 清单 E2E, GitHub save E2E, 多项目 E2E, READ_ONLY E2E, pixel diff, in-process `vite preview` helper (+ the tools' `--project` option and the fixture site build, `siteArgs` / `buildFixtureSite`) |

## Data files

Coordinates are metres: **x** = across the flat (0 = left wall, `dims.W` = right wall; in the loft 0 = the kitchen wall), **z** = depth (0 = the window end, `dims.D` = the far end; in the loft the big window and the entry), **y** = up. More in [docs/new-house.md](docs/new-house.md). Many dimensions are estimated from the floor plan and photos; not for construction.
Every file has `"$schema"` (its JSON Schema in `schema/`) and `"schemaVersion": 1`. The files are written by `src/format.ts` (`formatJson`): keep that layout when editing by hand (a unit test checks it).
`src/project.ts` (`composeLayout`) merges a project and the catalog into one in-memory layout: house items first, then furniture; materials = catalog + the house's `materials` overrides.

```jsonc
// catalog/ikea.json — one entry per IKEA product; currency = the prices' currency (check.ts warns when it is not the project's)
{ "currency": "CNY",
  "products": [ { "id": "kallax-77x77-doors", "name": "KALLAX 搁架 带门", "size": "77×77", "note"?: "...",
    "price"?: 419,                    // per unit as sold on ikea.cn (≥ 0); no price = 「未定价」 in the 清单
    "priceDate"?: "2026-12-13",       // YYYY-MM-DD the price was read; required with price, not allowed without
    "url"?: "https://www.ikea.cn/cn/zh/p/…/",   // the product page (https)
    "priceNote"?: "一对（2 片）" } ] }  // what a set's price covers (shown under the product in the 清单)
// catalog/prefabs.json — reusable part lists ("$name" materials are filled from the item's "vars")
{ "prefabs": { "lisabo-chair": { "note"?: "...", "buy"?: [{ "product": "lisabo-chair" }], "parts": [...] } } }  // buy: what an item added in the editor (添加) gets
// catalog/materials.json — MeshStandardMaterial options; "side": "double"
{ "materials": { "oak": { "color": "#c39a6b", "roughness": 0.6 }, ... } }

// projects/<id>/project.json
{ "id": "aoyuan-loft", "name": "Kan 的西安 Loft", "currency": "CNY", "budget"?: 50000,   // id = the folder name; budget: the 清单 budget bar, in the project currency (IKEA only; no delivery / assembly)
  "default"?: true,           // the project the site opens without ?p= (exactly one)
  "hidden"?: true }           // not in the project dropdown; only via ?p=<id> (examples)

// projects/<id>/house.json
{
  "meta": { "title"?: "...", "description"?: "..." },                      // page / panel title (default: the project name) and the panel paragraph
  "levels"?: 1,                                                             // floors: 1 or 2 (default 2)
  "dims": { "W": 3.4, "D": 11.07, "D1": 9.27, "F2": 2.8, "CEIL1": 2.65, "CEIL2": 2.25, "TOP": 5.05 },   // D = 2F depth, D1 = 1F depth, F2 = 2F floor height (two floors only), CEIL1 / CEIL2 = ceiling above each floor
  "materials"?: { "oak": { ... } },                                        // optional overrides / additions to the catalog
  "floors": { "2": { "holes": [{x,z}], "raised": [{x,z,h}] } },          // walkable 2F floor: void + raised step
  "stairs": { "kind": "steps", "risers": 13, "materials": { "tread": "stone" }, "steps": [{ "poly": [[x, z], ...], "riser": 1, "under"? }] },
                              // or "kind": "dogleg" with "lower": { x, zStart, treads, tread }, "winder": { zEnd, steps: [{ x, riser }] }, "upper": { x, zEnd, treads }
  "views": { "all": { "p": [...], "t": [...] }, "f1": {...}, "f2": {...} },  // orbit camera position + target; all + one per floor are required
  "plan2d": { "1": { "chains": [{ "axis": "z", "at": 3.85, "side": 1, "ticks": [0, 1.0, 5.5] }], "doors": [{ "hinge", "closed", "open" }] } },  // 2D mode
  "walkSpots": { "entry": { "x", "z", "level", "yaw", "pitch", "eye"?, "label"?: "入户" } },   // label: a 漫游起点 button (in file order)
  "items": [ { "id": "kitchen", "level": 1, "group"?: "stair", "pick"?: false, "parts": [...] } ]   // fixed; absolute coordinates (pos optional)
}

// projects/<id>/furniture.json (the main scheme; "name"?: shown in the scheme dropdown, default 主方案)
// projects/<id>/schemes/<sid>.json: the same with a required "name" and "$schema": "../../../schema/scheme.schema.json"
{ "name"?: "沙发靠窗", "items": [ {
  "id": "coffee-table", "name": "茶几",
  "level": 1,                 // 1 or 2: part y values are measured from that floor
  "pos": [1.775, 2.3],        // item origin (x, z); parts and label.at are local to it (required)
  "elev": 2.2,                // optional: origin height above the floor (wall items: set by 离地; left out when 0)
  "rotY": 180,                // optional: degrees about the vertical axis
  "prefab": "pax-100",        // optional: parts from catalog/prefabs.json
  "buy": [ { "product": "lack-coffee-table", "qty"?: 1, "status"?: "buy" | "owned", "note"?: "..." } ],
  "pick": false,              // optional: cannot be clicked in the 2D plan
  "mount": "+x",              // optional: a wall item; the local direction its face points (into the room): "+x" / "-x" / "+z" / "-z"
  "locked": true,             // optional: the 2D editor cannot move it (curtains, things that belong to other furniture); not with mount.
                              // A locked item may have just a label + buy lines (no parts / prefab)
  "note": "...",
  "label": { "text": "...", "sub": "...", "at": [x, y, z], "always": true, "level": 2 },
  "parts": [ ... ]
} ] }
```

The 2D size card and `check.ts` list show each `buy` line as the product's `name` + `size`, ` ×qty` when more than 1, and the line's `note` in （）.

`check.ts` fails on: zod schema errors (unknown fields, part types, ids that are not kebab-case …), unknown `buy.product`, prefab or material (in `mat`, poster `frame`, `vars`, `stairs.materials`, and the names the builder uses itself: `glass`, `brass`, `white`, `window`, `bulb`, `wall`, `oak`), duplicate item ids across house + furniture, and anything the builder rejects. It warns about catalog entries no project uses, products in `buy` lines without a price (one line listing them) and a catalog `currency` other than the project's, and prints each project's 清单 totals (要买 / 已有 / 未定价).

Part types (`"t"`):

| t | Fields |
|---|---|
| `box` | `x`, `y`, `z` ranges `[from, to]`, `mat`, `collide`?, `cast`?, `plan`? (`wall` / `window` / `door` / `none` in the 2D plan; `wall`/`wallIn`/`window` materials are drawn automatically when they cross 1.2 m) |
| `seams` | thin floor joints merged into one mesh: `x`, `z`, `y`?, `w`?, `grid` [dx, dz] + `origin`? (tiles) or `planks` { `w`, `len` } (boards along z) |
| `wall` | like `box`, plus outward normal `n`; fades when the camera is outside |
| `rbox` | centre `c`, `size`, `rotX` / `rotY` (radians; the item-level `rotY` is in degrees). Never both on one part |
| `cyl` | `at` [x, z], `y` range, `r` (or `[top, bottom]`), `seg`?, `open`?; lying on its side: `axis` (`x` / `z`) + centre `c` [x, y, z] + `len` (along the axis) instead of `at` / `y` (`[top, bottom]`: top = the + end), e.g. the wall clock (`pugg-clock` prefab) |
| `sphere` | `at` [x, y, z], `r`, `seg` [w, h]?, `scale`? |
| `rod` | `x`, `from` [y, z], `to` [y, z], `size` [w, t] |
| `light` | point light: `at`, `color`, `intensity`, `distance`, `decay` |
| `collider` | walk-mode obstacle only: `x`, `z` ranges, `maxH`? (only blocks walkers lower than this, e.g. a room under the stairs) |
| `glassPanel` | glass balustrade with brass cap: `x`, `z`, base `y`, `h`? |
| `slopedRail` | stair balustrade + handrail: `x`, `from` / `to` = [floor y, z] |
| `shapeWall` | wall with `holes` (`rect` / `arch`): `x`, `h`, `z`, `depth`, `n`, `fadeCenter` |
| `archWindow` | arched glass + grid: `x`, `y` [sill, arch start], `z`, `bars`, `rails` |
| `spiralChandelier` | the existing brass chandelier |
| `poster` | printed picture on a wall: centre `at` [x, y, z], `size` [w, h], `face` (`+x` / `-x` / `+z` / `-z`, into the room), `style` (`landscape` / `lp` / `bluenote` / `bw`), `landscape`: `scene` (`ridge` / `sea` / `fells-dawn` / `fells-day` / `fells-dusk` / `fells-night` / `pine` / `birch`, presets in `LANDSCAPES` in `src/three/canvasArt.ts`) + `seed`? (varies the shapes; deterministic), `lp`: `title` (`\|` = line break) + `sub`? + `bg`? / `fg`?, `bluenote` / `bw` (typographic, currently unused): `title` + `sub`?; optional frame `frame` (material, e.g. `brass` / `black`) + `border`? + `depth`?. The picture is drawn on a canvas by `makePoster` in `src/three/canvasArt.ts` (drawn shapes only, no photos); in Node (`check.ts`) it falls back to a flat background colour. One material per distinct picture (all fields except placement and frame) |

## GitHub Pages

`.github/workflows/pages.yml` runs `tsc --noEmit`, `npm run check` and the unit tests, builds the site (`dist/`, including `version.json` = the commit sha, date and `readOnly`) and deploys it to GitHub Pages on every push to `main` (or run it by hand from the Actions tab). On a pull request into `main` (the editor's saves, issue #46, and agent PRs) the same job `build` runs the checks and the build without deploying (the Pages steps and the `deploy` job are skipped; a newer push to the PR cancels the running one). A ruleset on `main` can require the status check `build` (docs/editor.md).
One-time setup on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**. The site is then at `https://<user>.github.io/interior-design/`: `base` in `vite.config.ts` is that sub-path, so change it if the repo is renamed or forked under another name.

### Read-only site (`READ_ONLY`)

A build with the environment variable `READ_ONLY` = `true` or `1` (any case, spaces trimmed; anything else or unset = editable) is **view only**: no 编辑 button or edit toolbar, no 保存 / ⚙ 设置 / 下载改动 / 复制改动, no deploy banner, no 方案操作 in the scheme dropdown, and no 下载改动 box for leftover edits. It never reads or writes localStorage: autosaved edits, saved bases and the local scheme index on the device are ignored (and left as they are), so the page always shows the repo version. 3D / 2D / 漫游, 清单 (下载 CSV, 对比) and switching schemes and projects still work. The build logs the mode and `dist/version.json` has `readOnly: true|false`. There is no URL unlock.

- **GitHub Pages**: set a **repository-level** Actions variable: **Settings → Secrets and variables → Actions → Variables → New repository variable**, `READ_ONLY` = `true`. The build step reads `${{ vars.READ_ONLY }}`; nothing is hard-coded in `pages.yml`. The next deploy (push to `main` or a manual run) is read-only; delete the variable or set it to `false` to make the site editable again. Don't use an *environment* variable on `github-pages`: it only reaches jobs that declare that environment, and the build job deliberately doesn't (the environment's required reviewers would then gate the build and its checks too).
- **Editing is local only**: `npm run dev` (editable by default) and save from there. To try the read-only mode locally: `READ_ONLY=true npm run dev`, or `READ_ONLY=true npm run build`. `.env` files don't set it (Vite only exposes `VITE_*` from them, and `vite.config.ts` reads `process.env`).
- **Hiding buttons is not security**: anyone can still run the editor locally or call the GitHub API. The real protection against saving is the GitHub token, which lives only in the browser of a device where someone pasted it (docs/editor.md §3).
