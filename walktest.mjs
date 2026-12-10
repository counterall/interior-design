import { firefox } from 'playwright-core';
const b = await firefox.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto('file://' + process.argv[2] + '#walk-entry'); await p.reload();
await p.waitForFunction(() => window.__rendered, null, { timeout: 30000 });
const res = await p.evaluate(() => {
  const { player, keys, stepWalk } = window.__dbg; const log = [];
  const reset = () => Object.assign(player, { x: 1.3, z: 10.4, h: 0, yaw: 0 });
  const go = (yaw, cond, max = 1500) => { player.yaw = yaw; keys.KeyW = true; let n = 0; while (!cond() && n++ < max) stepWalk(0.02); keys.KeyW = false; log.push([+player.x.toFixed(2), +player.z.toFixed(2), +player.h.toFixed(2), n > max ? 'STUCK' : n]); };
  const E = -Math.PI / 2, Wd = Math.PI / 2, N = 0, S = Math.PI; // +x, -x, -z(window), +z(entry)
  log.push('upstairs'); reset();
  go(N, () => player.z <= 6.3); go(E, () => player.x >= 2.9); go(S, () => player.z >= 7.2); go(Wd, () => player.x <= 1.0); go(N, () => player.z <= 4.5);
  log.push('living'); reset();
  go(N, () => player.z <= 3.5); log.push('under soffit'); reset(); player.x = 1.7; go(N, () => player.z <= 6.0);
  return log;
});
console.log(JSON.stringify(res));
await b.close();
