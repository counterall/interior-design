// Scripted first-person walks through the built site (smoke test of the walk physics and colliders, via window.__dbg).
//   node tools/walktest.mjs [dist dir | site URL] [--project <id>]   (no site: the fixture site, preview.mjs siteArgs; a dist dir is served with vite preview in this process)
// The default project (aoyuan-loft) runs its scripted legs; any other project runs a generic smoke walk from its start spot.
// Prints the log; read it: every leg should end with a step count (not STUCK) and every probe with "blocked ok" / "moved ok".
import { firefox } from 'playwright-core';
import { projectArg, siteArgs, withSite } from './preview.mjs';
const { args, project, query } = projectArg(process.argv.slice(2));
if (args.length > 1) { console.error('usage: node tools/walktest.mjs [dist dir | site URL] [--project <id>]'); process.exit(2); }
const { target, out } = await siteArgs(args, 'walktest'); // default: the fixture site (README "Tests and live data")
if (out) { console.error(`${out}: not a dist dir (no index.html) or URL; walktest takes no screenshot dir`); process.exit(2); }
await withSite(target, async site => {
const b = await firefox.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto(site + query + '#walk-' + (project === 'aoyuan-loft' ? 'entry' : '')); await p.reload();
await p.waitForFunction(() => window.__rendered, null, { timeout: 30000 });
const res = project !== 'aoyuan-loft' ? await p.evaluate(genericWalk) : await p.evaluate(() => {
  const { player, keys, stepWalk } = window.__dbg; const log = [];
  const reset = () => Object.assign(player, { x: 1.3, z: 8.8, h: 0, yaw: 0 });
  const go = (yaw, cond, max = 1500) => { player.yaw = yaw; keys.KeyW = true; let n = 0; while (!cond() && n++ < max) stepWalk(0.02); keys.KeyW = false; log.push([+player.x.toFixed(2), +player.z.toFixed(2), +player.h.toFixed(2), n > max ? 'STUCK' : n]); };
  const E = -Math.PI / 2, Wd = Math.PI / 2, N = 0, S = Math.PI; // +x, -x, -z(window), +z(entry)
  log.push('upstairs'); reset();
  go(N, () => player.z <= 5.9); go(E, () => player.x >= 2.9); go(S, () => player.z >= 6.7); go(Wd, () => player.x <= 1.0); go(N, () => player.z <= 4.5);
  log.push('living'); reset();
  go(N, () => player.z <= 3.5); log.push('under soffit'); reset(); player.x = 1.7; go(N, () => player.z <= 5.6);
  log.push('2F corridor past radiator'); Object.assign(player, { x: 0.4, z: 7.5, h: window.__dbg.layout.dims.F2, yaw: 0 });
  go(S, () => player.z >= 9.6); go(N, () => player.z <= 7.5);
  log.push('2F corridor past the pillar into the bedroom'); Object.assign(player, { x: 0.6, z: 7.0, h: window.__dbg.layout.dims.F2, yaw: 0 });
  go(N, () => player.z <= 3.4);
  log.push('pillar collider (walk -x at z 5.3; expect a stop at x ~0.38)'); Object.assign(player, { x: 0.8, z: 5.3, h: window.__dbg.layout.dims.F2 }); player.yaw = Wd; keys.KeyW = true; for (let i = 0; i < 200; i++) stepWalk(0.02); keys.KeyW = false;
  log.push([+player.x.toFixed(2), +player.z.toFixed(2), player.x > 0.3 ? 'blocked ok' : 'WALKED INTO PILLAR']);
  log.push('pillar collider, nook half (walk -x at z 5.72, which only the 45 cm pillar blocks; expect a stop at x ~0.38)'); Object.assign(player, { x: 0.8, z: 5.72, h: window.__dbg.layout.dims.F2 }); player.yaw = Wd; keys.KeyW = true; for (let i = 0; i < 200; i++) stepWalk(0.02); keys.KeyW = false;
  log.push([+player.x.toFixed(2), +player.z.toFixed(2), player.x > 0.3 ? 'blocked ok' : 'WALKED INTO PILLAR']);
  log.push('PAX collider (walk +z at x 0.35 onto the step, which only the v18 pax-1 at x 0.02 blocks; expect a stop at z ~10.31)'); Object.assign(player, { x: 0.35, z: 9.0, h: window.__dbg.layout.dims.F2 }); player.yaw = S; keys.KeyW = true; for (let i = 0; i < 300; i++) stepWalk(0.02); keys.KeyW = false;
  log.push([+player.x.toFixed(2), +player.z.toFixed(2), +player.h.toFixed(2), player.z > 9.6 && player.z < 10.4 ? 'blocked ok' : 'NOT AT PAX FRONT']);
  log.push('entry to the mirror spot (walk -x from the entry spot to x 0.85)'); reset(); go(Wd, () => player.x <= 0.85, 300);
  log.push('shoe cabinet collider (v19: 60 cm deep; walk -x at z 8.8 from the entry spot; expect a stop at x ~0.78, the old 40 cm cabinet stops at ~0.6)'); reset(); player.yaw = Wd; keys.KeyW = true; for (let i = 0; i < 300; i++) stepWalk(0.02); keys.KeyW = false;
  log.push([+player.x.toFixed(2), +player.z.toFixed(2), player.x > 0.7 && player.x < 0.9 ? 'blocked ok' : 'NOT AT SHOE CABINET FRONT']);
  log.push('IVAR collider (v20: walk +z from x 1.0, z 9.2 onto the step to z 10.0, then +x; expect a stop at x ~2.72 at h ~2.98 (full-width step); the old partition stops at ~2.42)'); Object.assign(player, { x: 1.0, z: 9.2, h: window.__dbg.layout.dims.F2 });
  go(S, () => player.z >= 10.0, 300); player.yaw = E; keys.KeyW = true; for (let i = 0; i < 300; i++) stepWalk(0.02); keys.KeyW = false;
  log.push([+player.x.toFixed(2), +player.z.toFixed(2), +player.h.toFixed(2), player.x > 2.65 && player.x < 2.75 && Math.abs(player.h - window.__dbg.layout.dims.F2 - 0.18) < 0.02 ? 'blocked ok' : 'NOT AT IVAR FRONT']);
  log.push('cleaning corner collider (v20: walk +z along the storage walkway at x 2.6 from z 9.7; expect a stop at z ~10.31 at h ~2.98, clear of pax-2\'s right door swing; the old build has no corner and walks to the back wall ~10.89)'); Object.assign(player, { x: 2.6, z: 9.7, h: window.__dbg.layout.dims.F2 });
  player.yaw = S; keys.KeyW = true; for (let i = 0; i < 300; i++) stepWalk(0.02); keys.KeyW = false;
  log.push([+player.x.toFixed(2), +player.z.toFixed(2), +player.h.toFixed(2), player.z > 10.25 && player.z < 10.35 && Math.abs(player.h - window.__dbg.layout.dims.F2 - 0.18) < 0.02 ? 'blocked ok' : 'NOT AT CLEANING CORNER FRONT']);
  log.push('kitchen pipe chase collider (v21: 60 cm deep; walk -x on 1F at z 5.45 from x 1.2; expect a stop at x ~0.78, the old 35 cm chase stops at ~0.53)'); Object.assign(player, { x: 1.2, z: 5.45, h: 0 }); player.yaw = Wd; keys.KeyW = true; for (let i = 0; i < 300; i++) stepWalk(0.02); keys.KeyW = false;
  log.push([+player.x.toFixed(2), +player.z.toFixed(2), player.x > 0.7 && player.x < 0.85 ? 'blocked ok' : 'NOT AT PIPE CHASE FRONT']);
  log.push('living-room radiator collider (v21: walk -x on 1F at z 0.65 from x 1.0; expect a stop at x ~0.3 in front of the 10 cm radiator, the old build has none and walks to the wall ~0.2)'); Object.assign(player, { x: 1.0, z: 0.65, h: 0 }); player.yaw = Wd; keys.KeyW = true; for (let i = 0; i < 200; i++) stepWalk(0.02); keys.KeyW = false;
  log.push([+player.x.toFixed(2), +player.z.toFixed(2), player.x > 0.25 && player.x < 0.35 ? 'blocked ok' : 'NOT AT RADIATOR FRONT']);
  { const sp = window.__dbg.layout.walkSpots.wardrobe; log.push('wardrobe spot (v21: start at the preset, step forward 0.3 s; expect it to move and stay on 2F)'); Object.assign(player, { x: sp.x, z: sp.z, h: window.__dbg.layout.dims.F2, yaw: sp.yaw });
    keys.KeyW = true; for (let i = 0; i < 15; i++) stepWalk(0.02); keys.KeyW = false; const d = Math.hypot(player.x - sp.x, player.z - sp.z);
    log.push([+player.x.toFixed(2), +player.z.toFixed(2), +player.h.toFixed(2), d > 0.1 && player.h >= window.__dbg.layout.dims.F2 - 0.01 ? 'moved ok' : 'WARDROBE SPOT BLOCKED']); }
  return log;
});
console.log(JSON.stringify(res));
await b.close();
});

/** any house (runs in the page): from the start spot, walk each way until something stops the walker or 6 s pass; every leg
 *  must move and stay inside the house (0..W, 0..D) on its floor. Prints the legs and "ok" / "STUCK" / "LEFT THE HOUSE" */
function genericWalk() {
  const { player, keys, stepWalk, viewer } = window.__dbg, { W, D } = viewer.built.bounds, log = [];
  const start = { ...player }, h0 = player.h;
  for (const [name, yaw] of [['-z', 0], ['+x', -Math.PI / 2], ['+z', Math.PI], ['-x', Math.PI / 2]]) {
    Object.assign(player, start, { yaw }); keys.KeyW = true;
    let n = 0; for (; n < 300; n++) { const x = player.x, z = player.z; stepWalk(0.02); if (Math.hypot(player.x - x, player.z - z) < 1e-4) break; }
    keys.KeyW = false;
    const moved = Math.hypot(player.x - start.x, player.z - start.z), inside = player.x > 0 && player.x < W && player.z > 0 && player.z < D && Math.abs(player.h - h0) < 0.5;
    log.push([name, +player.x.toFixed(2), +player.z.toFixed(2), +player.h.toFixed(2), !inside ? 'LEFT THE HOUSE' : moved > 0.2 ? 'ok' : 'STUCK']);
  }
  return log;
}
