# Design: the editable layout tool (as built)

This is the design document of loft3d, the editable 3D layout tool. It describes what was **actually built** and why, the
phases it was built in, and where the build differs from the original plan. It replaces the earlier design doc kept outside
the repo (Claude Docs, 「Interior-design 架构升级设计（可编辑布局工具）」, last content rev 26, issue #64).

Field-level details, commands and UI behaviour live in the [README](../README.md); the Chinese user guide is
[docs/editor.md](editor.md), and building a new house is [docs/new-house.md](new-house.md). This document links to them and
does not repeat them.

**Keep it current**: a PR that changes the architecture or the data model, or adds a new phase, updates this file in the same
PR (rule in the README). `tests/designDoc.test.ts` checks that the repo paths written in backticks here still exist (the test's header gives the exact rule: placeholders
such as `<id>` and globs are skipped).

## 1. Goals and roles

- **Kan** (the owner) plans the furnishing of the loft and edits the layout in the browser on a phone, a tablet or a desktop:
  move, rotate, add, duplicate and delete furniture in 2D and 3D, compare layouts (方案), and see the shopping list (清单)
  with the budget.
- **Family members** only view: walk through the model, look at the 清单, download its CSV. Kan's wife is a download-only
  user: she sees the site and its CSV, she does not edit. The [read-only build](#4-edit-and-save-flow) serves this.
- **The designer agent (Miles)** applies the bigger changes: new furniture and products, prices, house fixes, new features. It
  works through GitHub issues and PRs that Kan reviews and merges; it also applies edits sent as files
  (`npm run apply-edits`, see section 4) and promotes a scheme to the main scheme when asked.
- **IKEA only**: every buyable product is an IKEA product in `catalog/ikea.json` with its ikea.cn link.
- **Prices in CNY, entered by hand** from ikea.cn (the agent fills them in, Kan checks them; `priceDate` records when). They
  are not editable in the app.
- **Budget**: `budget` in `project.json`; the 清单 shows 要买合计 against it (IKEA items only; no delivery or assembly).

## 2. Architecture as built, and why

The app is Vite + TypeScript + React + react-three-fiber (three.js), built to a static site and published on GitHub Pages
(`.github/workflows/pages.yml`). There is no server: the data is bundled into the site, and saving talks to the GitHub API
straight from the browser.

- **An imperative `Viewer`, not a JSX scene.** The scene, lights, cameras, orbit / 2D plan / walk controls, picking and the
  editor's drags live in the `Viewer` class in `src/viewer.ts`. The three.js objects are built from the layout data by
  `src/three/builder.ts`, which keeps a record per item so that one item can be moved, added or removed without a rebuild.
  *Why*: the scene came from the single-file viewer (v11–v21) as imperative three.js code; porting it to R3F JSX components
  would have been a rewrite with no gain for a scene whose objects are generated from data, and imperative code keeps picking,
  dragging and walk physics in one place with plain unit-testable functions (`src/three/walk.ts`, `src/three/pick3d.ts`,
  `src/edit/geom.ts`).
- **R3F only hosts the canvas and the frame loop.** `src/ui/App.tsx` renders `<Canvas>` with the viewer's camera and scene; a
  small component inside it hands the renderer to the viewer and calls `viewer.frame()` from `useFrame`.
- **React reads state through subscribe / getSnapshot.** The `Viewer` and the edit store (`src/edit/store.ts`) each keep an
  immutable snapshot and a listener set; the React UI (panel, `EditBar`, `SaveDialog`, `ShoppingList`, `SchemeMenu`) reads them with
  `useSyncExternalStore` (the 2D plan `Plan2D` gets its input as props) and calls the viewer's action methods. *Why*: two small hand-written stores were enough; no state
  library is needed.
- **No zustand, no zundo, no drei.** The runtime dependencies are `react`, `react-dom`, `three` and `@react-three/fiber`
  (`package.json`). Undo / redo is a history in the edit store (up to 200 steps, `MAX_HISTORY`); labels are canvas sprites
  (`src/three/canvasArt.ts`), the 2D plan is React SVG (`src/ui/Plan2D.tsx`), the 3D size card is plain HTML.
- **Software rendering fallback.** When WebGL is not available (headless browsers in CI and sandboxes, some old devices), or
  with `?soft`, `src/three/soft.ts` (a small z-buffer renderer with the parts of the `WebGLRenderer` interface that R3F and the
  viewer use) is passed to `<Canvas gl={…}>` and draws on demand (`frameloop="never"`). *Why*: screenshots and E2E tests must
  run where there is no GPU, and the site must still show something on such devices.
- **All projects bundled at build time.** `src/projects.ts` loads every `projects/*/` (and their `schemes/*.json`) and the
  catalog with eager `import.meta.glob`, so the project and scheme are picked synchronously from the URL (`?p`, `?s`) and
  `src/main.tsx` stays simple. *Why*: the data is small, the site stays fully static, and a project cannot be half-loaded.
  The cost: a broken project (also the hidden demo) blocks the build, which `check.ts` catches first.
- **Build info.** `vite.config.ts` writes the commit sha / date and the read-only flag into the bundle (`src/buildInfo.ts`)
  and into `dist/version.json`, used to tell when a save has been deployed.

## 3. Data model (the why)

Field reference: README, [Data files](../README.md#data-files).

- **`catalog/` is shared, `projects/<id>/` is per home.** `catalog/ikea.json` (products, prices, links), `catalog/prefabs.json`
  (reusable part lists, e.g. what 添加 adds) and `catalog/materials.json` are the same for every project, so a price or a
  product fix is made once. A project folder has `project.json` (name, currency, budget, `default` / `hidden`), `house.json`
  (the fixed shell and built-ins, absolute coordinates, changed only by developer commits) and `furniture.json` (the movable
  items with an origin `pos` and local parts: the file the editor writes). *Why*: the editor must only ever write one small
  file, and the house must never change by accident.
- **Schemes** (`projects/<id>/schemes/<sid>.json`) are other furniture files for the same house; `furniture.json` is the main
  scheme. They have the same format, so every tool (editor, save, `apply-edits`, `check.ts`) handles them the same way.
- **zod schemas are the source of truth.** `src/schema.ts` holds the zod schemas; `npm run schema` (`tools/schema.ts`)
  generates the JSON Schemas in `schema/`, which the data files reference through `"$schema"` so editors can validate them.
  zod is used only by `check.ts`, the tests, the schema tool and the GitHub save (lazy import), not in the main bundle.
- **One JSON formatter.** `src/format.ts` (`formatJson`) writes every data file the same way (the browser save,
  `apply-edits`, the tools), so diffs in PRs show only the real change.
- **`check.ts`** validates the catalog and every project in Node (schemas, the cross-file checks in `src/validate.ts`, then a
  real scene build) and prints the 清单 totals. It runs in `npm run verify`, in CI and before every save is merged.
- **Composition.** `src/project.ts` (`composeLayout`) merges a project and the catalog into the in-memory `Layout`
  (`src/layout.ts`) that the builder and the 清单 (`src/shopping.ts`) use.

## 4. Edit and save flow

Details: README (2D editor, Edits v2, 保存) and [docs/editor.md](editor.md).

- **Edits v2.** Unsaved edits are kept as a diff against the repo version, not as a full copy: `moves` (with the base pose
  the move started from), `added` items and `deleted` tombstones (with a hash of the repo item). `src/edit/edits.ts` has the
  format, `src/edit/apply.ts` (`applyEdits`, pure) applies it. *Why*: a diff can be checked against a repo that changed
  meanwhile (an entry whose base no longer matches is a conflict, so the repo wins), and it is small enough to copy into a
  chat.
- **Autosave** to localStorage (`interior-design:v2:<storage id>:edits`, per project and scheme), reconciled with the repo on
  every load.
- **Without a token**: 复制改动 / 下载改动 give the Edits v2 JSON, and the agent applies it with `npm run apply-edits <file>`
  (`tools/apply-edits.ts`: validates, writes with `formatJson`).
- **保存 with a token** (`src/save/`): the open scheme's file is read from GitHub with its sha, the edits are applied,
  conflicts are shown, the result is validated against the remote catalog and house, and it is committed to the branch
  `editor/<projectId>` with a PR into `main` (`src/save/pr.ts`), never to `main` itself. CI (`build`) runs on the PR; Kan merges
  it. *Why*: a bad save cannot break the live site, and every save is reviewable.
- **Saved base.** Until the deployed site contains the save, the saved file is kept in localStorage and used instead of the
  bundled one (`src/save/savedBase.ts`), so the page does not jump back to the old layout after a reload.
- **`READ_ONLY` build.** A build with `READ_ONLY=true` has no edit controls and never reads or writes localStorage (the
  family's site). It is a build variable (`vite.config.ts`, GitHub Actions variable `vars.READ_ONLY`), not a URL switch.

```
 browser (editable build)                                        GitHub
 ────────────────────────                                        ──────
 2D / 3D edit ──▶ edit store ──▶ localStorage (Edits v2 autosave)
                     │
                     ├─ 复制改动 / 下载改动 ──▶ Edits v2 file ──▶ agent: npm run apply-edits ──▶ agent PR ─┐
                     │                                                                                     │
                     └─ 保存 (token) ──▶ read file + sha ──▶ applyEdits ──▶ validate ──▶ commit to           │
                                                                         editor/<id> ──▶ PR into main ──┤
                                                                                                         ▼
                        saved base in localStorage  ◀── reload ──           CI build ──▶ Kan merges ──▶ Pages deploy
                        (until version.json has the merge)                                (main)
```

## 5. Test strategy

Commands: README, [Tests and live data](../README.md#tests-and-live-data) and
[Browser checks](../README.md#browser-checks-playwright-firefox).

- **Frozen test fixtures.** Saves from the editor change the live `furniture.json` and `schemes/` without a developer, so the
  unit tests use frozen copies in `tests/fixtures/projects/` through one redirect helper, `tests/loft.ts` (#45). Tests on live
  data assert only invariants (schemas, formatter layout, the house's fixed items). Any save that passes `npm run check` must
  leave `npm test` green.
- **Unit tests** (vitest, `tests/`): builder transforms, walk physics, picking, editor geometry and rules, Edits v2 and
  `applyEdits`, the save and PR flow against mocked GitHub responses, the 清单, schemas and the formatter.
- **Browser E2E with Playwright and Firefox** (`tools/`): `tools/shot.mjs` (screenshots), `tools/walktest.mjs` (scripted walks),
  `tools/imgdiff.mjs` (pixel diff between two screenshot folders), and the feature checks (`tools/edittest.mjs`,
  `tools/listtest.mjs`, `tools/savetest.mjs`, `tools/schemetest.mjs`, `tools/projecttest.mjs`, `tools/readonlytest.mjs`). They
  start `vite preview` in the same process (sandboxes give each command its own network), use the software renderer (`?soft`)
  and test a fixture site built from the frozen furniture by default (`tools/preview.mjs`). Firefox, because headless Chrome
  cannot start in the agent's sandbox.

## 6. Phases

| Phase | Issue → PR | What was done | Difference from the original plan |
|---|---|---|---|
| Single-file viewer, v11–v21 | #1–#19 → #2–#20 | three.js viewer in one page, `layout.json`, soft renderer, walk mode, the loft modelled from the floor plan and photos | Before the plan; the starting point |
| 1a Vite + TS + R3F port | #21 → #22 | Vite + TypeScript + React app; R3F hosts the imperative viewer | Scene stayed imperative (no JSX scene, no drei) |
| 1b data migration | #23 → #24 | `layout.json` → `catalog/` + `projects/aoyuan-loft/`, zod schemas, `formatJson`, `check.ts`, acceptance diff (`tools/migrate-1b.ts`) | Project id `aoyuan-loft`, not `xian-loft` |
| 2a 2D editor | #25 → #26 | Drag / rotate / snap, collisions, undo, local autosave | Undo in the edit store, no zustand / zundo |
| 2b add / duplicate / delete | #27 → #28 | Add from prefabs, duplicate, delete, move between floors; Edits v2 | The original 2b (multi-scheme, IndexedDB drafts, three-way merge, zip) was cancelled on 2026-12-12 |
| 2c wall items | #29 → #30 | Wall items slide along their wall, 离地 height | — |
| 2d multi-select | #31 → #32 | 多选: move / rotate / delete a group | — |
| 3 shopping list | #33 → #34 | 清单 with prices, budget bar, CSV, print | — |
| 4a save to GitHub | #35 → #36 | 保存 via the Contents API with a fine-grained token | Committed straight to `main` at first (changed in #46 → #47) |
| 5 multi-project | #37 → #38 | `projects/<id>/`, `?p`, project dropdown, hidden demo `demo-studio`, `npm run new-project` | — |
| 6 3D drag | #39 → #40 | Edit mode in the 3D view: pick, drag, wall items up / down | — |
| Schemes (方案) | #41 → #42 | Several furniture layouts per house, `?s`, 另存为 / 改名 / 删除, 对比 | Planned as "versions = git history, no switching" |
| READ_ONLY build | #43 → #44 | View-only build for the family | — |
| Save via PR | #46 → #47 | Saves go to `editor/<id>` + a PR into `main`; first real editor PR: #53 | Replaces the direct commits to `main` of 4a |
| Test fixtures | #45 → #48 | Frozen test furniture, fixture site for the E2E tools | Added after saves started changing live data |
| Furniture and content | issues #49–#62, PRs #50–#63 | Kitchen, beds, desk nook, TV wall, hall runner, clock and decor, the 「保留工作区」 scheme (#53 is the editor save) | Content, not tool phases |
| 4b `.glb` import | — | Not built | Parked (section 8) |

## 7. Plan vs built

What rev 26 of the old doc planned, and what was built instead:

- **State**: planned a zustand + zundo store with 200-step undo. Built: undo / redo in `src/edit/store.ts` (still 200 steps)
  driven by the `Viewer`; no zustand, no zundo.
- **Scene**: planned drei (`Html`, `Grid`, `useGLTF`, `Bounds`, `OrbitControls`) and the scene as R3F JSX with `<primitive>`.
  Built: the imperative `Viewer`; R3F only hosts the canvas (section 2).
- **Source layout**: planned `src/engine/`, `src/scene/`, `src/store/`, `src/storage/`, `src/soft/`, `scripts/`, `tests/`, `e2e/`.
  Built: `src/edit/` (editor model and store), `src/save/` (GitHub save), `src/three/` (builder, soft renderer, walk, pick),
  `src/ui/` (React), top-level `src/*.ts` (projects, schema, format, validate, shopping, viewer), `tools/` (CLIs and the E2E
  scripts; no separate `e2e/`), `tests/` and `check.ts`.
- **Versions**: planned 方案 versions = git history, without switching between schemes. Built: real schemes (#41 → #42), e.g.
  the main scheme and 「保留工作区」, with a dropdown and 对比.
- **Save target**: planned commits straight to `main`. Built that first (#36), then changed to an `editor/<id>` branch + PR
  (#46 → #47).
- **Project id**: planned `xian-loft`. Built: `aoyuan-loft` (plus the hidden example `demo-studio`).
- **Models**: planned `.glb` import with `assets/*.glb` (phase 4). Not built (4b parked).
- **CSP**: planned a strict Content-Security-Policy. Not done: `index.html` has none (see section 9).
- **Original 2b**: multi-scheme + IndexedDB drafts + three-way merge + zip export; already cancelled on 2026-12-12 in rev 26.
  The built 2b is add / duplicate / delete, and multi-scheme came later as its own phase.

## 8. Not done / parked

- **4b `.glb` import** of 3D models: parked; furniture is still modelled from parts and prefabs.
- **Promoting a scheme to the main scheme** is done by the designer (agent) in a PR, not in the app.
- **`tools/migrate-1b.ts`**, the one-off phase-1b migration with its acceptance diff, is still in the repo until the migration
  is signed off; then it can be deleted.

## 9. Security note: the GitHub token

A known risk, not just a parked item.

- The fine-grained GitHub token used by 保存 is stored in **localStorage of `counterall.github.io`**. Every other GitHub Pages
  project of that account is served from the same origin (`https://counterall.github.io/<repo>/`), so a page of any of them
  could read the token.
- **Fix**: serve this site from its own **custom domain**, which gives it a separate origin (and separate localStorage).
- **What a leaked token can do**: with Contents read / write it can change any file in this repo (not the workflows, which
  need the Workflows permission), including committing straight to `main`, which then deploys; with Pull requests it can open
  and edit PRs. The app's own PR flow does not stop that: it only describes what the app does. It helps only together with a
  ruleset on `main` that requires a PR and the `build` check, with the token's owner not on the bypass list (optional today,
  docs/editor.md).
- **Mitigations, as set up per docs/editor.md section 3** (the app does not enforce them): a fine-grained token limited to
  this one repository with only Contents and Pull requests read / write, and an expiry date.
- There is no Content-Security-Policy (planned, not done, section 7).
