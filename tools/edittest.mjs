// E2E for the 2D furniture editor (phase 2a), Playwright Firefox against the built site with ?soft:
//   node tools/edittest.mjs <dist dir | site URL> [screenshot dir]
// Prints one line per check ("ok" / "FAIL") and exits 1 when any check fails.
// Mouse drag of the coffee table, synthetic touch drag (PointerEvent pointerType "touch": Playwright Firefox can only tap) of a
// floor lamp, pan on empty floor, walk-collider probe, undo, autosave across a reload, 全部丢弃; then keyboard nudge / undo /
// redo (ignored while an input has focus), nudge buttons + step toggle, ±90° and the angle input, 离左墙 / 离窗墙 inputs,
// red outline when dragged into the sofa, floor / walk buttons disabled mid-drag, Shift-drag, locked items, 复制改动 textarea
// fallback, 全部丢弃 cancelled, and edit off = the old tap toggle / pan.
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
  let acceptDialogs = true; // confirm() answer (全部丢弃 asks first)
  p.on('dialog', d => acceptDialogs ? d.accept() : d.dismiss());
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

  // ================= toolbar, keyboard, rotate, distances, collisions, locked items, edit off, copy =================
  await load('plan-f1-coffee-table');
  await p.click('#edit');
  const snap = () => p.evaluate(() => { const s = window.__dbg.viewer.store.getSnapshot(); return { count: s.count, canUndo: s.canUndo, canRedo: s.canRedo }; });
  const selId = () => p.evaluate(() => window.__dbg.viewer.ui.sel?.id ?? null);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const r0 = await pose('coffee-table');
  check('fresh start: no unsaved change, no history', same(await snap(), { count: 0, canUndo: false, canRedo: false }));

  // ---- keyboard: arrow keys nudge 1 cm, Shift = 5 cm; rapid presses = one step; Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y ----
  await p.keyboard.press('ArrowRight');
  const k0 = await pose('coffee-table');
  check('ArrowRight nudges 1 cm in +x', near(k0.pos[0], r0.pos[0] + 0.01) && near(k0.pos[1], r0.pos[1]), JSON.stringify(k0));
  await p.keyboard.press('Shift+ArrowDown');
  const k1 = await pose('coffee-table');
  check('Shift+ArrowDown nudges 5 cm toward the entry (+z)', near(k1.pos[0], r0.pos[0] + 0.01) && near(k1.pos[1], r0.pos[1] + 0.05), JSON.stringify(k1));
  check('step toggle unchanged after Shift+arrow', (await p.evaluate(() => window.__dbg.viewer.ui.step)) === 0.01);
  await p.keyboard.press('Control+z');
  check('Ctrl+Z undoes the (merged) rapid nudges in one step', same(await pose('coffee-table'), r0) && !(await snap()).canUndo, JSON.stringify(await pose('coffee-table')));
  await p.keyboard.press('Control+Shift+Z');
  check('Ctrl+Shift+Z redoes', same(await pose('coffee-table'), k1));
  await p.keyboard.press('Control+z');
  await p.keyboard.press('Control+y');
  check('Ctrl+Y redoes', same(await pose('coffee-table'), k1));

  // ---- keys are ignored while an input has focus ----
  await p.focus('#dist-x');
  await p.keyboard.press('Control+z'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowUp');
  check('Ctrl+Z and arrow keys do nothing while an input has focus', same(await pose('coffee-table'), k1) && (await snap()).canUndo, JSON.stringify(await pose('coffee-table')));
  await p.keyboard.press('Escape');
  check('Escape in the input leaves the pose unchanged (no commit)', same(await pose('coffee-table'), k1));
  await p.keyboard.press('Control+z');
  check('Ctrl+Z works again after the input lost focus', same(await pose('coffee-table'), r0));

  // ---- nudge buttons + 1 cm / 5 cm step toggle ----
  await p.click('[data-nudge="r"]');
  check('▶ button nudges 1 cm', near((await pose('coffee-table')).pos[0], r0.pos[0] + 0.01));
  await p.click('#step');
  check('step toggle shows 5 cm', (await p.textContent('#step'))?.trim() === '5 cm' && (await p.evaluate(() => window.__dbg.viewer.ui.step)) === 0.05);
  await p.click('[data-nudge="u"]');
  const n2 = await pose('coffee-table');
  check('▲ button nudges 5 cm toward the window (−z)', near(n2.pos[0], r0.pos[0] + 0.01) && near(n2.pos[1], r0.pos[1] - 0.05), JSON.stringify(n2));
  await p.click('#step');
  await p.click('#revert');
  check('复原这件 puts the table back to the repo pose (undoable step)', same(await pose('coffee-table'), r0) && (await snap()).count === 0 && (await snap()).canUndo);

  // ---- rotate ±90° and the angle input: about the footprint centre ----
  const cA = await centre('coffee-table');
  await p.click('#rot-cw');
  const rotA = await pose('coffee-table'), cB = await centre('coffee-table');
  check('⟳90° rotates to −90°', rotA.rotY === -90, JSON.stringify(rotA));
  check('⟳90° keeps the footprint centre', Math.hypot(cB[0] - cA[0], cB[1] - cA[1]) < 0.002, JSON.stringify([cA, cB]));
  check('angle input follows the rotation', (await p.inputValue('#rot')) === '-90');
  await shot('edit-rotated-90');
  await p.click('#rot-ccw');
  check('⟲90° rotates back to 0°', (await pose('coffee-table')).rotY === 0);
  await p.fill('#rot', '45'); await p.press('#rot', 'Enter');
  const rot45 = await pose('coffee-table'), c45 = await centre('coffee-table');
  check('angle input 45 + Enter rotates to 45°', rot45.rotY === 45, JSON.stringify(rot45));
  check('45° keeps the footprint centre', Math.hypot(c45[0] - cA[0], c45[1] - cA[1]) < 0.002, JSON.stringify([cA, c45]));
  check('45° outline is a rotated polygon, not an axis-aligned box', await p.evaluate(() => { const q = window.__dbg.viewer.ui.sel.poly; return new Set(q.map(c => c[0].toFixed(3))).size === 4; }));
  await p.fill('#rot', '0'); await p.press('#rot', 'Enter');
  check('angle 0 restores the repo pose (no override left)', same(await pose('coffee-table'), r0) && (await snap()).count === 0);

  // ---- 离左墙 / 离窗墙 inputs (mm), commit on Enter / blur ----
  const x1a = await p.evaluate(() => window.__dbg.viewer.ui.sel.x1);
  check('离左墙 shows the footprint edge distance in mm', Number(await p.inputValue('#dist-x')) === Math.round(x1a * 1000), `${await p.inputValue('#dist-x')} vs ${x1a}`);
  const undoDepth = () => p.evaluate(() => window.__dbg.viewer.store['past'].length);
  const d0 = await undoDepth();
  await p.fill('#dist-x', '500'); await p.press('#dist-x', 'Enter');
  const sx = await p.evaluate(() => window.__dbg.viewer.ui.sel);
  check('离左墙 500 + Enter: footprint edge 500 mm from the x = 0 wall', Math.abs(sx.x1 - 0.5) < 0.0006 && (await p.inputValue('#dist-x')) === '500', JSON.stringify([sx.x1, await p.inputValue('#dist-x')]));
  check('离左墙 commit = one undo step, z unchanged', (await undoDepth()) === d0 + 1 && near((await pose('coffee-table')).pos[1], r0.pos[1]));
  await p.fill('#dist-z', String(Math.round(sx.z1 * 1000) + 100)); await p.locator('#dist-z').blur();
  check('离窗墙 commits on blur (+100 mm in z)', Math.abs((await pose('coffee-table')).pos[1] - r0.pos[1] - 0.1) < 0.0006 && (await undoDepth()) === d0 + 2, JSON.stringify(await pose('coffee-table')));
  await p.fill('#dist-x', 'abc'); await p.press('#dist-x', 'Enter');
  check('non-numeric distance is ignored (no step, value restored)', (await undoDepth()) === d0 + 2 && (await p.inputValue('#dist-x')) === '500');
  await p.click('#revert');

  // ---- drag into the sofa: red outline (data-sel="collides"), never blocks; floor/walk buttons disabled mid-drag ----
  const cs = await centre('coffee-table'), ss = await scr(cs[0], cs[1]);
  const bx = Math.round(ss.x), by = Math.round(ss.y), dxs = Math.round(1.1 * ss.ppm);
  await p.mouse.move(bx, by); await p.mouse.down();
  for (let i = 1; i <= 10; i++) await p.mouse.move(bx + Math.round(dxs * i / 10), by);
  check('mid-drag: viewer reports dragging', await p.evaluate(() => window.__dbg.viewer.ui.dragging));
  check('mid-drag: floor buttons, walk and spot buttons disabled', await p.evaluate(() => ['[data-mode="f1"]', '[data-mode="f2"]', '#walk', '[data-spot]', '#edit', '#undo'].every(s => document.querySelector(s)?.disabled === true)));
  const midC = await centre('coffee-table'), midPos = await p.evaluate(() => window.__dbg.itemGroups['coffee-table'].position.x);
  check('mid-drag: outline follows the dragged table', Math.abs(midC[0] - midPos) < 0.01, `outline centre x ${midC[0].toFixed(3)}, table x ${midPos.toFixed(3)}`);
  const midRed = await p.waitForFunction(() => document.querySelector('[data-sel]')?.getAttribute('data-sel') === 'collides', null, { timeout: 3000 }).then(() => true, () => false);
  check('mid-drag: outline already red', midRed, JSON.stringify(await p.evaluate(() => ({ collides: window.__dbg.viewer.ui.sel?.collides, attr: document.querySelector('[data-sel]')?.getAttribute('data-sel'), pos: window.__dbg.viewer.built.records['coffee-table'].item.pos }))));
  await shot('edit-collision-mid-drag');
  await p.mouse.up();
  const pc = await pose('coffee-table');
  check('drag into the sofa is not blocked', pc.pos[0] - r0.pos[0] > 0.9, JSON.stringify(pc));
  check('after the drag: selection collides, outline red, warning text', (await p.evaluate(() => window.__dbg.viewer.ui.sel?.collides)) === true
    && (await p.getAttribute('[data-sel]', 'data-sel')) === 'collides' && (await p.textContent('#editbar .warn'))?.includes('重叠'));
  check('after the drag: floor / walk buttons enabled again', await p.evaluate(() => ['[data-mode="f1"]', '[data-mode="f2"]', '#walk'].every(s => document.querySelector(s)?.disabled === false)));
  await shot('edit-collision-red-outline');
  await p.click('#undo');
  check('undo after the collision: outline back to normal', same(await pose('coffee-table'), r0) && (await p.getAttribute('[data-sel]', 'data-sel')) === 'ok');

  // ---- Shift-drag: no snapping (delta not on the 5 cm grid) ----
  {
    const c = await centre('coffee-table'), s = await scr(c[0], c[1]), x = Math.round(s.x), y = Math.round(s.y), dy = Math.round(0.235 * s.ppm);
    await p.keyboard.down('Shift');
    await p.mouse.move(x, y); await p.mouse.down();
    for (let i = 1; i <= 8; i++) await p.mouse.move(x, y + Math.round(dy * i / 8));
    await p.mouse.up();
    await p.keyboard.up('Shift');
    const q = await pose('coffee-table'), dz = q.pos[1] - r0.pos[1];
    check('Shift-drag moves without snapping', Math.abs(dz - 0.235) < 0.03 && Math.abs(dz / 0.05 - Math.round(dz / 0.05)) > 1e-3, `dz ${dz.toFixed(4)}`);
    await p.click('#undo');
  }

  // ---- press + release on the selected item without moving: no history step ----
  {
    const d = await undoDepth(), c = await centre('coffee-table'), s = await scr(c[0], c[1]);
    await p.mouse.move(s.x, s.y); await p.mouse.down(); await p.mouse.up();
    check('press + release without movement makes no undo step', (await undoDepth()) === d && same(await pose('coffee-table'), r0));
    await p.evaluate(() => window.__dbg.viewer.select2D('coffee-table'));
  }

  // ---- switching floor cancels a drag ----
  {
    const c = await centre('coffee-table'), s = await scr(c[0], c[1]), x = Math.round(s.x), y = Math.round(s.y);
    const d = await undoDepth();
    await p.mouse.move(x, y); await p.mouse.down();
    for (let i = 1; i <= 5; i++) await p.mouse.move(x, y + 15 * i);
    await p.evaluate(() => window.__dbg.viewer.setMode('f2'));
    await p.mouse.up();
    check('switching floor mid-drag cancels it (table back, no step)', same(await pose('coffee-table'), r0) && (await undoDepth()) === d && !(await p.evaluate(() => window.__dbg.viewer.ui.dragging)));
    await p.evaluate(() => window.__dbg.viewer.setMode('f1'));
  }

  // ---- locked items: selectable, not movable ----
  for (const id of ['sofa-art', 'entry']) {
    await p.evaluate(id => window.__dbg.viewer.select2D(id), id);
    const s = await p.evaluate(() => window.__dbg.viewer.ui.sel);
    check(`locked ${id}: selectable, movable = false`, s?.id === id && s.movable === false, JSON.stringify(s && { id: s.id, movable: s.movable }));
    check(`locked ${id}: no nudge / rotate / distance controls, "固定物件" note`, (await p.$$('[data-nudge], #rot-cw, #rot-ccw, #rot, #dist-x, #dist-z')).length === 0 && (await p.textContent('#editbar .sel'))?.includes('固定物件'));
    check(`locked ${id}: dashed outline`, (await p.getAttribute('[data-sel]', 'stroke-dasharray')) !== null);
    if (id === 'sofa-art') await shot('edit-locked-sofa-art');
    const before = await pose(id), d = await undoDepth();
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('Shift+ArrowUp');
    await p.evaluate(() => { const v = window.__dbg.viewer; v.nudge(1, 0); v.rotateBy(90); v.setRotation(45); v.setDistance('x', 100); });
    const c = s.poly ? [(Math.min(...s.poly.map(q => q[0])) + Math.max(...s.poly.map(q => q[0]))) / 2, (Math.min(...s.poly.map(q => q[1])) + Math.max(...s.poly.map(q => q[1]))) / 2] : [(s.x1 + s.x2) / 2, (s.z1 + s.z2) / 2];
    const sc = await scr(c[0], c[1]), x = Math.round(sc.x), y = Math.round(sc.y);
    await p.mouse.move(x, y); await p.mouse.down();
    for (let i = 1; i <= 5; i++) await p.mouse.move(x - 12 * i, y);
    const dragging = await p.evaluate(() => window.__dbg.viewer.ui.dragging);
    await p.mouse.up();
    check(`locked ${id}: keys, nudge/rotate/distance calls and a drag change nothing`, same(await pose(id), before) && (await undoDepth()) === d && !dragging
      && await p.evaluate(id => Math.abs(window.__dbg.itemGroups[id].position.x - window.__dbg.layout.items.find(i => i.id === id).pos[0]) < 1e-9, id));
  }

  // ---- 全部丢弃 cancelled in the confirm: nothing dropped ----
  await p.evaluate(() => window.__dbg.viewer.select2D('coffee-table'));
  await p.click('[data-nudge="d"]');
  acceptDialogs = false;
  await p.click('#discard-all');
  acceptDialogs = true;
  check('全部丢弃 cancelled in the confirm keeps the change', (await snap()).count === 1);

  // ---- 复制改动: clipboard, or the selectable textarea when there is none ----
  await p.click('#copy-changes');
  await p.waitForTimeout(300);
  const natural = await p.evaluate(() => ({ copied: document.querySelector('#copy-changes')?.textContent, box: !!document.querySelector('#copybox') }));
  check('复制改动 either copies (已复制) or opens the text box', natural.copied === '已复制' || natural.box, JSON.stringify(natural));
  if (natural.box) await p.click('#copybox button');
  await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
  await p.click('#copy-changes');
  await p.waitForSelector('#copybox textarea', { timeout: 5000 });
  const txt = await p.inputValue('#copybox textarea');
  check('without a clipboard 复制改动 opens a textarea with the change list and JSON', txt.includes('茶几（coffee-table）') && txt.includes('→') && txt.includes('"coffee-table"') && txt.includes('"base"'), txt.slice(0, 120));
  await shot('edit-copy-fallback');
  await p.click('#copybox button');
  check('the copy box closes', !(await p.$('#copybox')));
  await p.click('#discard-all');

  // ---- edit off: today's behaviour (tap toggles, drag pans, no toolbar controls) ----
  await p.click('#edit');
  check('edit off: no undo / nudge controls', (await p.$$('#undo, #redo, [data-nudge], #rot')).length === 0);
  await p.evaluate(() => window.__dbg.viewer.select2D(null));
  const ct2 = await scr(r0.pos[0], r0.pos[1]);
  await p.mouse.click(ct2.x, ct2.y);
  check('edit off: tap selects the coffee table', (await selId()) === 'coffee-table');
  check('edit off: selection drawn as the old rect (no data-sel outline)', (await p.$$('[data-sel]')).length === 0);
  {
    const t0 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray()), x = Math.round(ct2.x), y = Math.round(ct2.y);
    await p.mouse.move(x, y); await p.mouse.down(); for (let i = 1; i <= 5; i++) await p.mouse.move(x + 15 * i, y); await p.mouse.up();
    const t1 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray());
    check('edit off: dragging the selected table pans instead of moving it', same(await pose('coffee-table'), r0) && Math.hypot(t1[0] - t0[0], t1[2] - t0[2]) > 0.05, JSON.stringify([t0, t1]));
  }
  await p.keyboard.press('ArrowRight'); await p.keyboard.press('Control+z');
  check('edit off: arrow keys / Ctrl+Z do not edit', same(await pose('coffee-table'), r0));
  const ct3 = await scr(r0.pos[0], r0.pos[1]);
  await p.mouse.click(ct3.x, ct3.y);
  check('edit off: tap the selected item again deselects (old toggle)', (await selId()) === null);
  await p.evaluate(() => { window.__dbg.viewer.store.discardAll(); localStorage.clear(); });

  check('no page errors', !errs.length, errs.slice(0, 5).join(' | '));
  await b.close();
});
if (failed) { console.log(`${failed} check(s) failed`); process.exitCode = 1; } else console.log('all checks passed');
