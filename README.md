# loft3d

Interactive 3D model of a two-floor loft (1F + 2F) with furniture at real IKEA sizes.
The whole flat is described in **`layout.json`**. The app is **Vite + TypeScript + React + react-three-fiber (three.js)** and builds to a normal static site in `dist/` (published on GitHub Pages).

## Use

```bash
npm install
npm run dev            # Vite dev server
npm run check          # validate layout.json, print the IKEA item list (node check.ts)
npm run typecheck      # tsc --noEmit
npm test               # vitest unit tests (builder transforms, walk physics, 2D plan SVG)
npm run build          # check + vite build -> dist/ (base path /interior-design/)
npm run verify         # typecheck + check + test + build
```

Needs Node ≥ 22.18 (`check.ts` runs TypeScript directly in Node). `dist/` must be served over http (`npm run preview`, or GitHub Pages); it no longer opens from disk.

Controls: **3D / 2D plan toggle** (2D = top-down plan of one floor with walls, stair treads, door swings, dimension chains in mm, the other floor's outline dashed; tap an item for its size and distance to the side walls), orbit/zoom, 1F / 2F / both-floors toggle, first-person walk (WASD/arrows + mouse; touch on phone). URL hash presets: `#all`, `#f1`, `#f2`, `#plan-f1`, `#plan-f2`, `#plan-f2-<itemId>` (2D with that item selected), `#walk-<spot>` for every key in `walkSpots` (`#walk-entry`, `#walk-nook`, …). `?soft` forces the software renderer (it is also used automatically when WebGL is not available).

To move furniture: change the item's `pos` / `rotY` (or part coordinates) in `layout.json`, then `npm run build`.

### Browser checks (Playwright, Firefox)

`tools/shot.mjs` and `tools/walktest.mjs` take a **dist directory or a site URL**. Given a directory they start `vite preview` in the same process, so the server and the browser run in one command (needed in sandboxes where each command has its own network):

```bash
npm run build
node tools/shot.mjs dist shots all f1 f2 plan-f1 plan-f2 walk-nook   # screenshots with ?soft into shots/
node tools/walktest.mjs dist                                          # scripted walks; read the log: no STUCK, every probe "blocked ok"
node tools/imgdiff.mjs <dirA> <dirB> <views...>                       # pixel-diff two screenshot folders
```

`npm run screenshots` and `npm run walktest` do the build first. They use `playwright-core` with Firefox (`npx playwright-core install firefox` if it is not cached).

## Files

| File | What |
|---|---|
| `layout.json` | **The data**: dimensions, materials, stairs, prefabs, items (shell, rooms, furniture, labels), camera views, walk spots |
| `index.html` | Page shell and CSS; loads `src/main.tsx` |
| `src/main.tsx` | Entry: loads `layout.json`, creates the `Viewer`, mounts the React app |
| `src/layout.ts` | TypeScript types for `layout.json` |
| `src/viewer.ts` | The viewer (imperative, outside React state): scene, lights, cameras, orbit and 2D plan controls, walk mode, URL presets, 2D picking (`PICK_SKIP`), test hooks `window.__dbg` / `__rendered` / `__ready` |
| `src/ui/App.tsx` | React UI: panel buttons, walk pad, hint line, and the react-three-fiber `<Canvas>` that hosts the renderer (WebGL, or `SoftRenderer` through the `gl` factory with `frameloop="never"`) |
| `src/ui/Plan2D.tsx` | 2D plan overlay as React SVG elements (all layout texts escaped by React) |
| `src/three/builder.ts` | Builds three.js objects, colliders, fading walls, labels and the walking floor-height function from the layout |
| `src/three/canvasArt.ts` | Label sprites and poster pictures drawn on canvases (`makeLabel`, `makePoster`, `LANDSCAPES`, seeded PRNG) |
| `src/three/walk.ts` | First-person walk physics (`blocked`, `stepPlayer`), pure functions |
| `src/three/soft.ts` | Software z-buffer renderer used when WebGL is unavailable or with `?soft` (flat shading; canvas textures such as posters are sampled with perspective-correct UVs) |
| `check.ts` | Validates the layout in Node (unknown materials, part types, prefabs, duplicate ids) |
| `tests/` | vitest unit tests |
| `tools/shot.mjs`, `tools/walktest.mjs`, `tools/imgdiff.mjs`, `tools/preview.mjs` | Browser screenshots, walk smoke test, pixel diff, in-process `vite preview` helper |

## layout.json

Coordinates are metres: **x** = across the flat (0 = left/kitchen wall, `dims.W` = right wall), **z** = depth (0 = big window, `dims.D` = entry door), **y** = up. Many dimensions are estimated from the floor plan and photos; not for construction.

```jsonc
{
  "dims": { "W": 3.4, "D": 11.07, "D1": 9.27, "F2": 2.8, "CEIL1": 2.65, "TOP": 5.05 },   // D = 2F depth, D1 = 1F depth
  "materials": { "oak": { "color": "#c39a6b", "roughness": 0.6 }, ... },   // MeshStandardMaterial options; "side": "double"
  "floors": { "2": { "holes": [{x,z}], "raised": [{x,z,h}] } },          // walkable 2F floor: void + raised step
  "stairs": { "kind": "dogleg", "risers": 16, "lower": {...}, "winder": {...}, "upper": {...} },
  "prefabs": { "lisabo-chair": { "parts": [...] } },                       // reusable part lists
  "items": [ {
    "id": "billy", "name": "书柜", "ikea": ["BILLY 80×30×202"],
    "level": 2,                 // 1 or 2: part y values are measured from that floor
    "group": "stair",           // optional: f1 | f2 | stair | roof (default f1/f2 by level)
    "pos": [3.1, 8.64],         // optional: item origin (x, z); parts are local to it
    "elev": 2.2,                // optional: origin height above the floor (wall-mounted things)
    "rotY": 180,                // optional: degrees about the vertical axis
    "prefab": "pax-100",        // optional: parts from prefabs ("vars" fills "$name" materials)
    "label": { "text": "...", "sub": "...", "at": [x, y, z], "always": true, "level": 2 },
    "parts": [ ... ]
  } ],
  "views": { "all": { "p": [...], "t": [...] } },          // orbit camera position + target
  "plan2d": { "1": { "chains": [{ "axis": "z", "at": 3.85, "side": 1, "ticks": [0, 1.0, 5.5] }], "doors": [{ "hinge", "closed", "open" }] } },  // 2D mode
  "walkSpots": { "entry": { "x", "z", "level", "yaw", "pitch", "eye"? } }
}
```

Part types (`"t"`):

| t | Fields |
|---|---|
| `box` | `x`, `y`, `z` ranges `[from, to]`, `mat`, `collide`?, `cast`?, `plan`? (`wall` / `window` / `door` / `none` in the 2D plan; `wall`/`wallIn`/`window` materials are drawn automatically when they cross 1.2 m) |
| `seams` | thin floor joints merged into one mesh: `x`, `z`, `y`?, `w`?, `grid` [dx, dz] + `origin`? (tiles) or `planks` { `w`, `len` } (boards along z) |
| `wall` | like `box`, plus outward normal `n`; fades when the camera is outside |
| `rbox` | centre `c`, `size`, `rotX` (radians) |
| `cyl` | `at` [x, z], `y` range, `r` (or `[top, bottom]`), `seg`?, `open`? |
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

`.github/workflows/pages.yml` runs `tsc --noEmit`, `npm run check` and the unit tests, builds the site (`dist/`) and deploys it to GitHub Pages on every push to `main` (or run it by hand from the Actions tab).
One-time setup on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**. The site is then at `https://<user>.github.io/interior-design/`: `base` in `vite.config.ts` is that sub-path, so change it if the repo is renamed or forked under another name.
