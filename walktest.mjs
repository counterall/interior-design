import { firefox } from 'playwright-core';
const b = await firefox.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto('file://' + process.argv[2] + '#walk-entry'); await p.reload();
await p.waitForFunction(() => window.__rendered, null, { timeout: 30000 });
const res = await p.evaluate(() => {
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
  return log;
});
console.log(JSON.stringify(res));
await b.close();
