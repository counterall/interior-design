# loft3d

Interactive 3D model of a two-floor loft (1F + 2F) with furniture at real IKEA sizes, built with three.js.
The build outputs **one self-contained HTML file** (three.js bundled inline) that opens straight from disk.

## Use

```bash
npm install
npm run build          # -> dist/loft-3d.html
```

Open `dist/loft-3d.html` in a browser. Controls: orbit/zoom, 1F / 2F / both-floors toggle, first-person walk (WASD/arrows + mouse; touch on phone). URL hash presets: `#all`, `#f1`, `#f2`, `#walk-entry`, `#walk-living`, `#walk-corridor`, `#walk-nook`, `#walk-seat`, `#walk-bedroom`.

## Files

| File | What |
|---|---|
| `main.js` | Scene: walls, windows, stairs, railings, furniture, lights, camera/controls, UI |
| `soft.js` | Software z-buffer fallback renderer used when WebGL is unavailable (flat shading) |
| `template.html` | Page shell + UI panel; `/*BUNDLE*/` is replaced with the bundled JS |
| `build.mjs` | esbuild bundle → single HTML (`node build.mjs [out.html]`) |
| `shot.mjs` | Playwright (Firefox) screenshots: `node shot.mjs <abs html> <outdir> <views...>` |
| `walktest.mjs` | Scripted first-person walk up the stairs (smoke test) |

Coordinates are metres: x = width (0–3.4), z = depth, y = height. Many dimensions are estimated from the floor plan and photos; not for construction.
