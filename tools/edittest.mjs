// E2E for the 2D furniture editor (phase 2a), Playwright Firefox against the built site with ?soft:
//   node tools/edittest.mjs <dist dir | site URL> [screenshot dir]
// Prints one line per check ("ok" / "FAIL") and exits 1 when any check fails.
// Mouse drag of the coffee table, synthetic touch drag (PointerEvent pointerType "touch": Playwright Firefox can only tap) of a
// floor lamp, pan on empty floor, walk-collider probe, undo, autosave across a reload, 全部丢弃.
import { firefox } from 'playwright-core';
import fs from 'fs';
import { withSite } from './preview.mjs';

const [target = 'dist', out] = process.argv.slice(2);
if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failed++; };

await withSite(target, async site => {
  const b = await firefox.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('dialog', d => d.accept());
  const load = async hash => {
    await p.goto(site + '?soft#' + hash); await p.reload();
    await p.waitForFunction(() => window.__rendered, null, { timeout: 30000 });
  };
  const shot = async name => { if (out) await p.screenshot({ path: `${out}/${name}.png` }); };
  const pose = id => p.evaluate(id => window.__dbg.viewer.store.pose(id), id);
  /** screen point of a plan point and px per metre */
  const scr = (x, z) => p.evaluate(([x, z]) => { const v = window.__dbg.viewer, [a, b] = v.P(x, z), [c] = v.P(x + 1, z); return { x: a, y: b, ppm: Math.abs(c - a) }; }, [x, z]);
  const centre = id => p.evaluate(id => { const s = window.__dbg.viewer.ui.sel; if (!s || s.id !== id) return null; const xs = s.poly.map(q => q[0]), zs = s.poly.map(q => q[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2]; }, id);

  await load('plan-f1');
  await p.evaluate(() => localStorage.clear());
  await load('plan-f1-coffee-table');
  check('URL preset selects the coffee table', (await p.evaluate(() => window.__dbg.viewer.ui.sel?.id)) === 'coffee-table');
  await p.click('#edit');
  check('edit mode on', await p.evaluate(() => window.__dbg.viewer.ui.edit));
  await shot('edit-before');

  // ---- mouse drag: ~23.5 cm toward the entry (+z) -> 25 cm (5 cm steps). Whole px: at this zoom 1 px ≈ 1.8 cm ----
  const p0 = await pose('coffee-table'), c0 = await centre('coffee-table'), s0 = await scr(c0[0], c0[1]);
  const x0 = Math.round(s0.x), y0 = Math.round(s0.y), dy = Math.round(0.235 * s0.ppm);
  await p.mouse.move(x0, y0); await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(x0, y0 + Math.round(dy * i / 8));
  await p.mouse.up();
  const p1 = await pose('coffee-table');
  check('mouse drag moves the coffee table 25 cm in z (snapped)', Math.abs(p1.pos[1] - p0.pos[1] - 0.25) < 1e-6 && p1.pos[0] === p0.pos[0], JSON.stringify([p0.pos, p1.pos]));
  check('one undo step, one unsaved change', await p.evaluate(() => { const s = window.__dbg.viewer.store.getSnapshot(); return s.canUndo && s.count === 1; }));
  check('badge shows the unsaved change', (await p.textContent('#edit-count'))?.includes('1 处未保存改动'));
  await shot('edit-after-drag');

  // ---- walk probe: the table's walk collider is at the new place ----
  const probe = await p.evaluate(z1 => {
    const { player, keys, stepWalk } = window.__dbg;
    Object.assign(player, { x: 1.775, z: 3.8, h: 0, yaw: 0 }); keys.KeyW = true; for (let i = 0; i < 200; i++) stepWalk(0.02); keys.KeyW = false;
    return { z: player.z, z1 };
  }, p1.pos[1]);
  // collider z range local [-0.45, 0.45]: new front edge at pos z + 0.45, walker radius 0.18
  check('walk probe stops at the moved table, not the old place', Math.abs(probe.z - (p1.pos[1] + 0.45 + 0.18)) < 0.05, `stopped at z ${probe.z.toFixed(3)}`);

  // ---- edit-mode taps: empty floor deselects; a tap on an item selects it ----
  const ef = await scr(1.2, 6.6);
  await p.mouse.click(ef.x, ef.y);
  check('tap on empty floor deselects', (await p.evaluate(() => window.__dbg.viewer.ui.sel)) === null);
  const ct = await scr(p1.pos[0], p1.pos[1]);
  await p.mouse.click(ct.x, ct.y);
  check('tap selects the coffee table', (await p.evaluate(() => window.__dbg.viewer.ui.sel?.id)) === 'coffee-table');
  await p.mouse.click(ct.x, ct.y);
  check('tapping it again cycles to the item under it (the rug)', (await p.evaluate(() => window.__dbg.viewer.ui.sel?.id)) === 'living-rug');
  // the floor lamp shows only its 12 mm pole in the plan (the shade hangs above the 1.4 m cut): select it via the viewer
  const lamp0 = await pose('floor-lamp-music'), sl = await scr(lamp0.pos[0], lamp0.pos[1]);
  await p.evaluate(() => window.__dbg.viewer.select2D('floor-lamp-music'));

  // ---- touch drag (synthetic pointer events) 30 cm to the right ----
  await p.evaluate(({ x, y, dx }) => {
    const el = document.querySelector('#app canvas');
    const ev = (type, cx) => new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: cx, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
    el.dispatchEvent(ev('pointerdown', x));
    for (let i = 1; i <= 6; i++) el.dispatchEvent(ev('pointermove', x + dx * i / 6));
    el.dispatchEvent(ev('pointerup', x + dx));
  }, { x: sl.x, y: sl.y, dx: 0.3 * sl.ppm });
  const lamp1 = await pose('floor-lamp-music');
  check('touch drag moves the floor lamp 30 cm in x', Math.abs(lamp1.pos[0] - lamp0.pos[0] - 0.3) < 1e-6 && lamp1.pos[1] === lamp0.pos[1], JSON.stringify([lamp0.pos, lamp1.pos]));

  // ---- pan on empty floor still pans (and moves nothing) ----
  const t0 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray());
  const e0 = await scr(-1.6, 6);
  await p.mouse.move(e0.x, e0.y); await p.mouse.down(); for (let i = 1; i <= 5; i++) await p.mouse.move(e0.x + 12 * i, e0.y + 8 * i); await p.mouse.up();
  const t1 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray());
  check('drag on empty floor pans the plan', Math.hypot(t1[0] - t0[0], t1[2] - t0[2]) > 0.1, JSON.stringify([t0, t1]));
  check('panning moved no furniture', (await p.evaluate(() => window.__dbg.viewer.store.getSnapshot().count)) === 2);

  // ---- undo ----
  await p.click('#undo');
  check('undo puts the lamp back', JSON.stringify(await pose('floor-lamp-music')) === JSON.stringify(lamp0));
  check('undo reselects the lamp', (await p.evaluate(() => window.__dbg.viewer.ui.sel?.id)) === 'floor-lamp-music');

  // ---- autosave across a reload ----
  await load('plan-f1');
  const p2 = await pose('coffee-table');
  check('reload keeps the coffee-table draft', JSON.stringify(p2) === JSON.stringify(p1), JSON.stringify(p2));
  check('the moved table is drawn at the draft place after reload', await p.evaluate(z => Math.abs(window.__dbg.itemGroups['coffee-table'].position.z - z) < 1e-6, p1.pos[1]));
  check('badge after reload (edit off)', (await p.textContent('#edit-count'))?.includes('1 处未保存改动'));

  // ---- 全部丢弃 (confirm accepted) ----
  await p.click('#edit'); await p.click('#discard-all');
  check('全部丢弃 restores the repo pose', JSON.stringify(await pose('coffee-table')) === JSON.stringify(p0));
  check('全部丢弃 clears the autosave', (await p.evaluate(() => localStorage.length)) === 0);
  check('全部丢弃 is undoable', await p.evaluate(() => window.__dbg.viewer.store.getSnapshot().canUndo));
  await p.evaluate(() => { window.__dbg.viewer.store.discardAll(); localStorage.clear(); });

  check('no page errors', !errs.length, errs.slice(0, 5).join(' | '));
  await b.close();
});
if (failed) { console.log(`${failed} check(s) failed`); process.exitCode = 1; } else console.log('all checks passed');
