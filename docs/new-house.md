# Building a new house (项目)

A house is a folder `projects/<id>/` with three files (later also `schemes/<sid>.json`: other furniture layouts of the same
house, made in the app with 另存为新方案; see the README's Projects section). The agent builds it from a floor plan Kan sends; there is no
wall-drawing UI. The furniture is then placed in the app's 2D editor or in `furniture.json`.

```bash
npm run new-project -- helsinki-flat --name "赫尔辛基公寓" --floors 1 --size 7.2x9.5
npm run check                      # the placeholder passes as written
```

(The `--` after `new-project` passes the options to the tool; without it npm takes them as its own options; the tool notices and stops with an error.)

`new-project` refuses an id that is not kebab-case (`a-z`, `0-9`, `-`) or a folder that exists, before writing anything.
It writes `project.json`, a placeholder `house.json` (a floor slab per level, four shell walls with a door gap in the
`z = D` wall, views, a walk spot `entry` labelled 入户, empty `plan2d`) and an empty `furniture.json`, all through the
formatter (`src/format.ts`). Replace the placeholder from the plan as below. The README's [Data files](../README.md#data-files)
section lists every field and part type.

## Coordinates and units

- Metres. **x** runs across the plan from the left outer wall's inner face (`x = 0`) to the right one (`x = dims.W`);
  **z** runs from one end (`z = 0`, usually the main window wall) to the other (`z = dims.D`); **y** is up.
- In the 2D plan `z = 0` is at the top of the screen and `x = 0` on the left. Pick the axes so the plan reads the same
  way as Kan's drawing.
- Item `y` values are measured from the item's own floor: `0` on 1F, `dims.F2` (the 2F floor height) on 2F.
- House items (`house.json`) use absolute x / z; furniture has an origin `pos: [x, z]` with parts local to it.
- `rotY` is in degrees about +y. Walk spots use radians: `yaw: 0` looks towards −z, `π/2` towards −x, `−π/2` towards +x,
  `π` towards +z; `pitch` < 0 looks down; `eye` is the eye height (default 1.6 m, 1.1 for a seated view).

## Reading the floor plan

1. Take the inner (finished) wall faces as the box `0..W × 0..D`. Wall thicknesses go outside it (`x: [-0.12, 0]`).
2. Write down every opening along each wall as a chain of distances from a corner (window, door, pillar). These become the
   wall pieces and the `plan2d` dimension chains, so Kan can compare them with the drawing.
3. Measure rooms, shafts, built-ins and radiators the same way; anything that is estimated gets a `note` saying so.
4. Ceiling heights: `dims.CEIL1` (and `CEIL2`); the 2D editor's 离地 is clamped to them.

## The shell

- Outer walls are `wall` parts (like `box`, plus the outward normal `n`, e.g. `[0, 0, -1]` for the `z = 0` wall). They fade
  out when the camera is outside, so the room stays visible. Split a wall around each opening: full-height pieces beside it,
  a sill piece below a window, a lintel piece above (doors: a lintel at about 2.1 m).
- A window = the wall pieces around it + a thin `box` with `mat: "window"` (glass) and a few `dark` frame boxes.
- Inner walls and rooms are `box` parts with `mat: "wallIn"` (or `wall`); boxes in `wall` / `wallIn` / `window` materials
  that cross 1.2 m are drawn as walls / windows in the 2D plan automatically (`plan` overrides it).
- Give shell, rooms and other fixed items `"pick": false` so they cannot be clicked in the 2D plan.
- `collider` parts block the walker only (e.g. a kitchen counter drawn without a collider of its own).
- The walker is kept inside `0..W × 0..D` (`0..D1` on 1F when it is set) without colliders.

## Floors, holes and raised areas

- `levels`: `1` for a one-floor house (then no `dims.F2` / `CEIL2` / `D1`, no `views.f2`, no level-2 items, labels or walk
  spots, no `floors["2"]` and no stairs; `check.ts` rejects them) or `2` (the default; `dims.F2` required).
- Floor slabs are house items with a `box` under y = 0 (`y: [-0.1, 0]` on 1F, `[-0.15, 0]` on 2F).
- `dims.D1`: when 1F is shorter than 2F (the loft: 2F runs on over the entry), 1F ends at `z = D1`. The 2D plan then draws
  the other floor's outline dashed, and the editor flags furniture past `D1` on 1F.
- `floors["2"].holes`: where 2F has no floor (the stairwell): the walker falls through, the editor flags furniture over it.
  Leave the slab out there too.
- `floors["2"].raised`: raised areas on 2F with their height `h` (the loft's recess step); the walker steps up.

## Stairs

`stairs` (two-floor houses only): `kind: "steps"` with `steps: [{ poly: [[x, z], …], riser: n }]` (each tread's outline and
how many risers up it is), or `kind: "dogleg"` with `lower` / `winder` / `upper` runs; `risers` = the total count from 1F to
2F (each riser is `dims.F2 / risers` high). Put the balustrades (`glassPanel`, `slopedRail`, `rail`) in a house item with
`"group": "stair"`. The walk hint mentions the stairs only when there are some.

## The 2D plan (`plan2d`)

Per floor (`"1"`, `"2"`): `chains` (dimension chains: `axis`, `at`, `side`, `ticks` in metres; shown in mm), `doors`
(`hinge`, `closed`, `open` points: the leaf and its dashed swing), `notes` (`at`, `text`). Walls, windows and furniture
footprints come from the 3D model itself. Labels: an item's `label` (`text`, `sub`, `at` local to the item, `level` on
multi-floor items) is a 3D sprite and a text in the plan.

## Views and walk spots

- `views`: orbit cameras, `p` (position) and `t` (target). Required: `all` (the overview) and one per floor, `f1` (+ `f2`).
  `#all`, `#f1`, `#f2` open them; a one-floor house shows `#f2` as `#f1`.
- `walkSpots`: `x`, `z`, `level`, `yaw`, `pitch`, `eye?`, `label?`. Every spot with a `label` gets a 漫游起点 button, in
  file order (name spots with letters: JSON objects put number-like keys such as `"1"` first); spots without one work only
  via `#walk-<name>`. Name the entrance spot `entry`: 第一人称漫游 starts there
  (else at the first labelled spot). A spot must stand clear of colliders by the walker radius (0.18 m), unless it is a
  deliberate seated view.

## Materials

The catalog's materials (`catalog/materials.json`) are shared by every house. `house.json` `materials` overrides or adds
names for this house only (e.g. a different floor colour). New shared materials go in the catalog.

## Title, description, project file

- `house.json` `meta.title` is the page and panel title (default: the project name); `meta.description` is the panel's
  paragraph (what the model is based on, what is estimated).
- `project.json`: `id` (= the folder name), `name` (the project dropdown), `currency`, `budget?`, `hidden?` (examples:
  not in the dropdown, only via `?p=<id>`), `default?` (exactly one project; `new-project` sets it only for the first
  project in a repo).

## Checklist (→ PR)

1. `npm run check` — schema, cross-file and per-floor checks, the scene builds; read the warnings.
2. `npm run build`, then screenshots: `node tools/shot.mjs dist shots all f1 plan-f1 walk-entry --project <id>` (+ `f2`,
   `plan-f2` for two floors). Compare walls, openings and dimension chains with the floor plan.
3. `node tools/walktest.mjs dist --project <id>`: every leg `ok` (no `STUCK`, no `LEFT THE HOUSE`); walk the stairs by hand
   in the browser for a two-floor house.
4. Open `?p=<id>` in the browser: buttons, labels (off on load: turn them on with 标签), the 2D plan and the 清单.
5. PR with the screenshots. `npm run verify` must pass.

**A broken project blocks every deploy**: the site bundles all projects and the Pages workflow runs `check.ts` on all of
them, the hidden `demo-studio` example included. Keep every project passing `npm run check`.
