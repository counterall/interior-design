// E2E for the 2D furniture editor (phases 2a – 2d), Playwright Firefox against the built site with ?soft:
// --project <id> (default aoyuan-loft) changes only the URL, storage keys and file paths: the checks use the loft's items.
//   node tools/edittest.mjs [dist dir | site URL] [screenshot dir]   (no site: builds the fixture site, preview.mjs siteArgs)
// Prints one line per check ("ok" / "FAIL") and exits 1 when any check fails.
// Mouse drag of the coffee table, synthetic touch drag (PointerEvent pointerType "touch": Playwright Firefox can only tap) of a
// floor lamp, pan on empty floor, walk-collider probe, undo, autosave across a reload, 全部丢弃; then keyboard nudge / undo /
// redo (ignored while an input has focus), nudge buttons + step toggle, ±90° and the angle input, 离左墙 / 离窗墙 inputs,
// red outline when dragged into the sofa, floor / walk buttons disabled mid-drag, Shift-drag, locked items, 复制改动 textarea
// fallback, 全部丢弃 cancelled, and edit off = the old tap toggle / pan. Phase 2b: 复制一件, 删除 (walk collider gone, undo),
// Delete key, 添加 from the prefab picker, 移到 2F / 1F (plan follows, red outline + note over the void / past the 1F end),
// drafts across a reload, 复制改动 list, 全部丢弃 + undo, v1 autosave migration, stale saved added items dropped with a note.
// Phase 2c: wall items (bars in the plan, tap on the wall strip, tap-to-cycle to mosslanda, slide along the wall and stop at the
// pillar, touch drag from the strip, 离地 input / ▲▼ + undo, a drag onto the 2F step lifts + rebuilds the mirror, the entry mirror
// stretch, 删除 of a wall item, 复制一件 along the wall, 添加 a frame on the nearest wall, reload).
// Phase 2d: 多选 (table + chairs: tap to toggle, topmost hit, drag + undo, nudge merge, ±90°, 离左墙, 删除 + undo, wall item
// / locked item refused with its note, one member left = single selection, Escape, 多选 off, Shift+click, floor switch, edit off;
// ⌘+click / Ctrl+click, touch drag of the group, union wall snap, Shift-drag, Shift+arrow, pan off the group, undo of a single
// step / 全部丢弃 forms no group, redo of a group step from 2F, red member outlines, Edits v2 entries, leaving 2D).
import { firefox } from 'playwright-core';
import fs from 'fs';
import { projectArg, siteArgs, withSite } from './preview.mjs';

// the checks use the default project's furniture (aoyuan-loft); --project only changes the URL and the storage keys
const { args, project, query } = projectArg(process.argv.slice(2));
const { target, out } = await siteArgs(args, 'edittest'); // default: the fixture site (README "Tests and live data")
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
    await p.goto(site + query + '#' + hash); await p.reload();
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
  await p.evaluate(() => window.__dbg.viewer.selectItem('floor-lamp-music'));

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
  await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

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
    await p.evaluate(() => window.__dbg.viewer.selectItem('coffee-table'));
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

  // ---- locked items: selectable, not movable (curtains; nook-frames leans on a shelf) ----
  for (const id of ['curtains-1f', 'nook-frames']) {
    await p.evaluate(id => window.__dbg.viewer.selectItem(id), id);
    const s = await p.evaluate(() => window.__dbg.viewer.ui.sel);
    check(`locked ${id}: selectable, movable = false`, s?.id === id && s.movable === false, JSON.stringify(s && { id: s.id, movable: s.movable }));
    check(`locked ${id}: no nudge / rotate / distance controls, "固定物件" note`, (await p.$$('[data-nudge], #rot-cw, #rot-ccw, #rot, #dist-x, #dist-z')).length === 0 && (await p.textContent('#editbar .sel'))?.includes('固定物件'));
    check(`locked ${id}: dashed outline`, (await p.getAttribute('[data-sel]', 'stroke-dasharray')) !== null);
    if (id === 'curtains-1f') await shot('edit-locked-curtains');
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
  await p.evaluate(() => window.__dbg.viewer.selectItem('coffee-table'));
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
  await p.evaluate(() => window.__dbg.viewer.selectItem(null));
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
  await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

  // ================= phase 2b: 复制一件, 删除, 添加, 移到 2F / 1F, reload, v1 migration =================
  await p.evaluate(() => localStorage.clear());
  await load('plan-f1-dining-chair-1');
  await p.click('#edit');
  const has = id => p.evaluate(id => !!window.__dbg.viewer.built.records[id] && !!window.__dbg.itemGroups[id] && window.__dbg.layout.items.some(i => i.id === id), id);
  const gone = id => p.evaluate(id => !window.__dbg.viewer.built.records[id] && !window.__dbg.itemGroups[id] && !window.__dbg.layout.items.some(i => i.id === id), id);
  const ncol = lv => p.evaluate(lv => window.__dbg.viewer.built.colliders[lv].length, lv);
  const item = id => p.evaluate(id => window.__dbg.viewer.store.item(id), id);
  const lvOf = id => p.evaluate(id => window.__dbg.viewer.built.records[id]?.level, id);
  const mode = () => p.evaluate(() => window.__dbg.viewer.ui.mode);

  // ---- 复制一件 ----
  const ch1 = await pose('dining-chair-1');
  await p.click('#duplicate');
  const ch3 = await pose('dining-chair-3').catch(() => null);
  check('复制一件: dining-chair-3 is built and selected', (await selId()) === 'dining-chair-3' && await has('dining-chair-3'));
  check('复制一件: 30 cm away in +x, same rotation and floor', !!ch3 && near(ch3.pos[0], ch1.pos[0] + 0.3) && near(ch3.pos[1], ch1.pos[1]) && ch3.rotY === ch1.rotY && ch3.level === 1, JSON.stringify([ch1, ch3]));
  const it3 = await item('dining-chair-3');
  check('复制一件: name + " 2", prefab and buy copied, no label', it3?.name === '餐椅 2' && it3.prefab === 'lisabo-chair' && it3.buy?.[0]?.product === 'lisabo-chair' && !('label' in it3), JSON.stringify(it3));
  check('复制一件: the size card lists its IKEA product', (await p.evaluate(() => window.__dbg.viewer.ui.sel?.sub))?.includes('LISABO'));
  check('复制一件: badge counts one change', (await p.textContent('#edit-count'))?.includes('1 处未保存改动'));
  await shot('edit-duplicate');
  await p.click('#undo');
  check('undo of 复制一件 removes the copy and its selection', await gone('dining-chair-3') && (await selId()) === null);
  await p.click('#redo');
  check('redo brings the copy back, selected', await has('dining-chair-3') && (await selId()) === 'dining-chair-3');

  // ---- 删除 (coffee table: its walk collider goes too) ----
  await p.evaluate(() => window.__dbg.viewer.selectItem('coffee-table'));
  const c1 = await ncol(1), ctPose = await pose('coffee-table');
  await p.click('#delete');
  check('删除: the coffee table leaves the scene, nothing selected, no confirm', await gone('coffee-table') && (await selId()) === null);
  check('删除: its walk collider is gone', (await ncol(1)) < c1, `${c1} -> ${await ncol(1)}`);
  const walkTo = () => p.evaluate(() => {
    const { player, keys, stepWalk } = window.__dbg;
    Object.assign(player, { x: 1.775, z: 3.8, h: 0, yaw: 0 }); keys.KeyW = true; for (let i = 0; i < 200; i++) stepWalk(0.02); keys.KeyW = false;
    return player.z;
  });
  const zFree = await walkTo();
  check('删除: a walker passes where the table stood', zFree < ctPose.pos[1] - 0.45, `stopped at z ${zFree.toFixed(3)}`);
  await shot('edit-deleted');
  await p.click('#undo');
  check('undo of 删除 rebuilds the table, selected, collider back', await has('coffee-table') && (await selId()) === 'coffee-table' && (await ncol(1)) === c1);
  const zBack = await walkTo();
  check('after undo the walker stops at the table again', Math.abs(zBack - (ctPose.pos[1] + 0.45 + 0.18)) < 0.05, `stopped at z ${zBack.toFixed(3)}`);
  // Delete key = 删除, Ctrl+Z brings it back
  await p.evaluate(() => window.__dbg.viewer.selectItem('dining-chair-3'));
  await p.keyboard.press('Delete');
  check('Delete key deletes the selected item', await gone('dining-chair-3'));
  await p.keyboard.press('Control+z');
  check('Ctrl+Z brings it back', await has('dining-chair-3'));
  // a deleted repo item that stays deleted (for the reload check below)
  await p.evaluate(() => window.__dbg.viewer.selectItem('floor-lamp-sofa'));
  await p.click('#delete');

  // ---- 添加 (KALLAX from the picker): centred in the view, on the shown floor ----
  await p.click('#add');
  const pk = await p.$$eval('[data-prefab]', b => b.map(x => x.getAttribute('data-prefab')));
  check('添加 opens the prefab picker (3 floor-standing prefabs + the SILVERHÖJDEN frame)', same(pk, ['lisabo-chair', 'kallax-2x2-doors', 'pax-100', 'silverhojden-50x70']), JSON.stringify(pk));
  await p.click('[data-prefab="kallax-2x2-doors"]');
  // the middle of the visible plan: right of the 350 px panel, above the edit toolbar
  const kx = await p.evaluate(() => { const v = window.__dbg.viewer, s = v.ui.sel, t = v.planPoint((350 + innerWidth) / 2, (innerHeight - v.inset) / 2); const xs = s.poly.map(q => q[0]), zs = s.poly.map(q => q[1]); return { id: s.id, sub: s.sub, c: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2], t, x: [Math.min(...xs), Math.max(...xs)] }; });
  check('添加: kallax-3 built, selected, footprint centred in the visible plan', kx.id === 'kallax-3' && await has('kallax-3') && Math.hypot(kx.c[0] - kx.t[0], kx.c[1] - kx.t[1]) < 0.011 && kx.t[0] > 0.6, JSON.stringify(kx));
  check('添加: on 1F, with the prefab\'s shopping list', (await lvOf('kallax-3')) === 1 && kx.sub === 'KALLAX 搁架 带门 77×77', kx.sub);
  check('添加: the picker closes', !(await p.$('#add-picker')));
  await shot('edit-added-kallax');

  // ---- 移到 2F over the stairwell void: view follows, red outline + note; then back ----
  await p.fill('#dist-x', '2000'); await p.press('#dist-x', 'Enter');
  await p.fill('#dist-z', '5000'); await p.press('#dist-z', 'Enter');
  check('移到 2F button on a 1F item', (await p.textContent('#move-level'))?.trim() === '移到 2F');
  const kp = await pose('kallax-3');
  const view = () => p.evaluate(() => { const v = window.__dbg.viewer; return [v.controls2.target.x, v.controls2.target.z, v.ortho.zoom]; });
  await p.evaluate(() => { const v = window.__dbg.viewer; v.ortho.zoom = 1.3; v.ortho.updateProjectionMatrix(); v.controls2.target.x += 0.2; v.ortho.position.x += 0.2; v.controls2.update(); }); // pan + zoom: 移到 2F keeps them
  const v0 = await view();
  await p.click('#move-level');
  const kp2 = await pose('kallax-3');
  check('移到 2F: pan and zoom kept', (await view()).every((n, i) => Math.abs(n - v0[i]) < 1e-6) && v0[2] > 1.01, JSON.stringify([v0, await view()]));
  check('移到 2F: same x, z on level 2; the plan switches to 2F; still selected', kp2.level === 2 && near(kp2.pos[0], kp.pos[0]) && near(kp2.pos[1], kp.pos[1]) && (await lvOf('kallax-3')) === 2 && (await mode()) === 'f2' && (await selId()) === 'kallax-3');
  check('移到 2F over the void: red outline (offfloor) and a note', (await p.getAttribute('[data-sel]', 'data-sel')) === 'offfloor' && (await p.textContent('#floor-warn'))?.includes('楼梯井') && !!(await p.$('#floorwarn')));
  await shot('edit-moved-2f-void');
  await p.fill('#dist-x', '200'); await p.press('#dist-x', 'Enter');
  check('moved off the void on 2F: no floor note', (await p.getAttribute('[data-sel]', 'data-sel')) !== 'offfloor' && !(await p.$('#floor-warn')));
  check('移到 1F button on a 2F item', (await p.textContent('#move-level'))?.trim() === '移到 1F');
  await p.click('#undo'); await p.click('#undo');
  check('undo of 移到 2F: back on 1F, the plan follows', (await lvOf('kallax-3')) === 1 && (await mode()) === 'f1' && (await pose('kallax-3')).level === 1);
  await p.click('#redo');
  check('redo of 移到 2F: on 2F again', (await lvOf('kallax-3')) === 2 && (await mode()) === 'f2');
  // 1F past the entry wall (D1): the copy of the chair taken to z 9.1
  await p.evaluate(() => window.__dbg.viewer.setMode('f1'));
  await p.evaluate(() => window.__dbg.viewer.selectItem('dining-chair-3'));
  await p.fill('#dist-z', '9100'); await p.press('#dist-z', 'Enter');
  check('1F past the entry wall: red outline and the 超出 1F note', (await p.getAttribute('[data-sel]', 'data-sel')) === 'offfloor' && (await p.textContent('#floor-warn'))?.includes('超出 1F'));
  await p.click('#undo');

  // ---- the drafts survive a reload ----
  const before = await p.evaluate(() => ({ count: window.__dbg.viewer.store.getSnapshot().count, k: window.__dbg.viewer.store.pose('kallax-3'), c: window.__dbg.viewer.store.pose('dining-chair-3') }));
  await load('plan-f1');
  const after = await p.evaluate(() => ({ count: window.__dbg.viewer.store.getSnapshot().count, k: window.__dbg.viewer.store.pose('kallax-3'), c: window.__dbg.viewer.store.pose('dining-chair-3') }));
  check('reload keeps added / moved / deleted drafts', same(before, after) && await has('kallax-3') && await has('dining-chair-3') && await gone('floor-lamp-sofa') && (await lvOf('kallax-3')) === 2, JSON.stringify([before, after]));
  check('autosave uses the v2 key', await p.evaluate(() => { const v = localStorage.getItem(`interior-design:v2:${new URLSearchParams(location.search).get('p')}:edits`); return !!v && JSON.parse(v).version === 2 && !localStorage.getItem(`interior-design:v1:${new URLSearchParams(location.search).get('p')}:overrides`); }));

  // ---- 复制改动 lists every kind of change ----
  await p.click('#edit');
  await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
  await p.click('#copy-changes');
  await p.waitForSelector('#copybox textarea', { timeout: 5000 });
  const t2 = await p.inputValue('#copybox textarea');
  check('复制改动: added (with source / prefab), deleted, Edits v2 JSON', t2.includes('新增 餐椅 2（dining-chair-3，复制自 餐椅（dining-chair-1））') && t2.includes('添加自 kallax-2x2-doors') && t2.includes('删除 沙发旁落地灯（floor-lamp-sofa）') && t2.includes('"version": 2'), t2.slice(0, 300));
  await p.click('#copybox button');

  // ---- 全部丢弃 restores everything; undo brings it all back ----
  await p.click('#discard-all');
  check('全部丢弃: added items gone, deleted item back', await gone('kallax-3') && await gone('dining-chair-3') && await has('floor-lamp-sofa') && (await snap()).count === 0);
  await p.click('#undo');
  check('undo of 全部丢弃: all drafts back', await has('kallax-3') && await has('dining-chair-3') && await gone('floor-lamp-sofa') && (await lvOf('kallax-3')) === 2);
  await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

  // ---- a phase-2a (v1) autosave is migrated on load ----
  await p.evaluate(base => localStorage.setItem(`interior-design:v1:${new URLSearchParams(location.search).get('p')}:overrides`, JSON.stringify({ 'coffee-table': { base: { pos: base.pos, rotY: base.rotY }, value: { pos: [base.pos[0], base.pos[1] + 0.2], rotY: base.rotY } } })), ctPose);
  await load('plan-f1');
  const mig = await pose('coffee-table');
  check('v1 autosave migrated: the move is kept', near(mig.pos[1], ctPose.pos[1] + 0.2) && mig.level === 1, JSON.stringify(mig));
  check('v1 key removed, v2 key written', await p.evaluate(() => !localStorage.getItem(`interior-design:v1:${new URLSearchParams(location.search).get('p')}:overrides`) && JSON.parse(localStorage.getItem(`interior-design:v2:${new URLSearchParams(location.search).get('p')}:edits`)).moves['coffee-table'] !== undefined));
  await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

  // ---- a stale saved added item (unknown material / prefab) is dropped with a note on load; the page still renders ----
  {
    const key = `interior-design:v2:${project}:edits`;
    const base = { pos: ctPose.pos, rotY: ctPose.rotY, level: 1, elev: 0 };
    await p.evaluate(([key, base]) => localStorage.setItem(key, JSON.stringify({
      version: 2,
      moves: { 'coffee-table': { base, value: { ...base, pos: [base.pos[0], base.pos[1] + 0.2] } } },
      added: {
        'stale-box': { item: { id: 'stale-box', name: '旧盒子', level: 1, pos: [1.2, 6.0], rotY: 0, parts: [{ t: 'box', x: [-0.2, 0.2], y: [0, 0.4], z: [-0.2, 0.2], mat: 'no-such-material' }] } },
        'stale-prefab': { item: { id: 'stale-prefab', name: '旧预制件', level: 1, pos: [1.2, 6.5], rotY: 0, prefab: 'no-such-prefab' }, from: 'prefab:no-such-prefab' },
        'dining-chair-9': { item: { id: 'dining-chair-9', name: '餐椅 9', level: 1, pos: [1.2, 7.0], rotY: 0, prefab: 'lisabo-chair', buy: [{ product: 'lisabo-chair' }] }, from: 'prefab:lisabo-chair' },
      },
      deleted: {},
    })), [key, base]);
    const e0 = errs.length;
    const rendered = await load('plan-f1').then(() => p.evaluate(() => !!window.__rendered && !!document.querySelector('#app canvas')), e => String(e).split('\n')[0]);
    check('stale added items: the page still renders', rendered === true, rendered === true ? '' : `${rendered} | ${errs.slice(e0, e0 + 3).join(' | ')}`);
    if (rendered !== true) { await b.close(); return; }
    const notesTxt = (await p.textContent('#editnotes').catch(() => null)) ?? '';
    check('stale added items: #editnotes names both dropped items', notesTxt.includes('旧盒子') && notesTxt.includes('no-such-material') && notesTxt.includes('旧预制件') && notesTxt.includes('无法显示'), notesTxt.slice(0, 300));
    check('stale added items: not in the scene or the store', await gone('stale-box') && await gone('stale-prefab') && !(await p.evaluate(() => window.__dbg.viewer.store.item('stale-box') || window.__dbg.viewer.store.item('stale-prefab'))));
    const mv = await pose('coffee-table');
    check('stale added items: the valid move survives', near(mv.pos[1], ctPose.pos[1] + 0.2) && near(mv.pos[0], ctPose.pos[0]) && await p.evaluate(z => Math.abs(window.__dbg.itemGroups['coffee-table'].position.z - z) < 1e-6, ctPose.pos[1] + 0.2), JSON.stringify(mv));
    check('stale added items: a valid added item next to them survives', await has('dining-chair-9') && (await p.evaluate(() => window.__dbg.viewer.store.getSnapshot().count)) === 2);
    check('stale added items: the cleaned autosave no longer holds them', await p.evaluate(key => { const e = JSON.parse(localStorage.getItem(key)); return !e.added['stale-box'] && !e.added['stale-prefab'] && !!e.added['dining-chair-9'] && !!e.moves['coffee-table']; }, key));
    await shot('edit-stale-added-dropped');
    await load('plan-f1');
    check('stale added items: the note is not repeated on the next reload', !(await p.$('#editnotes')) || !((await p.textContent('#editnotes')) ?? '').includes('旧盒子'));
    check('stale added items: no page errors from the load', errs.length === e0, errs.slice(e0, e0 + 5).join(' | '));
    await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });
  }

  // ================= phase 2c: wall items =================
  {
    await p.evaluate(() => localStorage.clear());
    await load('plan-f1');
    await p.click('#edit');
    const sel = () => p.evaluate(() => window.__dbg.viewer.ui.sel);
    const bars = () => p.$$eval('[data-wall]', b => b.map(x => x.getAttribute('data-wall')).sort());
    check('2c: 1F wall items drawn as bars in edit mode', same(await bars(), ['entry-mirror', 'mosslanda', 'sofa-art']), JSON.stringify(await bars()));
    check('2c: mosslanda is hidden in the plan (above the 1.4 m cut)', await p.evaluate(() => { let vis = false; window.__dbg.itemGroups.mosslanda.traverse(o => { if (o.isMesh && o.visible) vis = true; }); return !vis; }));
    // a tap on the wall strip (inside the wall, left of the face) picks mosslanda
    const ms = await scr(-0.07, 2.2);
    await p.mouse.click(ms.x, ms.y);
    let s = await sel();
    check('2c: tap on the wall strip selects mosslanda (hidden, above the cut)', s?.id === 'mosslanda' && s.movable === true, JSON.stringify(s && { id: s.id }));
    check('2c: mosslanda selection: bounds from the footprint, 离地 1500 mm, slides along z', near(s.x1, 0) && near(s.x2, 0.12) && Math.round(s.height * 1000) === 1500 && s.wall?.slide === 'z', JSON.stringify(s));
    check('2c: wall item toolbar: ▲▼ only, no rotation / floor / 离左墙, 离窗墙 + 离地', await p.evaluate(() => {
      const d = k => document.querySelector(`[data-nudge="${k}"]`)?.disabled;
      return d('l') && d('r') && !d('u') && !d('d') && !document.querySelector('#rot, #rot-cw, #rot-ccw, #move-level, #dist-x') && !!document.querySelector('#dist-z') && !!document.querySelector('#elev') && document.querySelector('#sel-height')?.textContent.includes('1500');
    }));
    // inside the room: the shelf under the ledges first, a tap again on the same spot cycles to mosslanda
    await p.evaluate(() => window.__dbg.viewer.selectItem(null));
    const inr = await scr(0.08, 2.2), seen = [];
    for (let i = 0; i < 4; i++) { await p.mouse.click(inr.x, inr.y); seen.push((await sel())?.id); if (seen.at(-1) === 'mosslanda') break; }
    check('2c: over the shelf: another item first, tapping again cycles to mosslanda', seen[0] !== 'mosslanda' && seen.at(-1) === 'mosslanda', JSON.stringify(seen));
    await shot('wall-mosslanda-selected');
    // keys across the wall change nothing; along it they move
    const m0 = await pose('mosslanda'), d0 = await undoDepth();
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowLeft');
    check('2c: ◀ ▶ keys (across the wall) do not move a wall item', same(await pose('mosslanda'), m0) && (await undoDepth()) === d0);
    await p.keyboard.press('Shift+ArrowDown');
    const m1 = await pose('mosslanda');
    check('2c: ▼ key slides it 5 cm along the wall, x unchanged', near(m1.pos[1], m0.pos[1] + 0.05) && m1.pos[0] === m0.pos[0], JSON.stringify([m0, m1]));
    await p.keyboard.press('Control+z');
    // entry mirror (x 1.9, facing −x): 离窗墙 past either end clamps to the free stretch z 7.9–9.27, x stays; entry stays locked
    {
      await p.evaluate(() => window.__dbg.viewer.selectItem('entry-mirror'));
      const em0 = await pose('entry-mirror'), ue = await undoDepth();
      await p.fill('#dist-z', '99999'); await p.press('#dist-z', 'Enter');
      const sHi = await sel(), emHi = await pose('entry-mirror');
      await p.fill('#dist-z', '0'); await p.press('#dist-z', 'Enter');
      const sLo = await sel(), emLo = await pose('entry-mirror');
      check('2c: entry-mirror 离窗墙 clamps to its stretch (z2 9.27 / z1 7.9), x unchanged', Math.abs(sHi.z2 - 9.27) < 1e-4 && Math.abs(sLo.z1 - 7.9) < 1e-4 && emHi.pos[0] === em0.pos[0] && emLo.pos[0] === em0.pos[0] && sHi.collides === false && sLo.collides === false, JSON.stringify([em0, emHi.pos, sHi.z2, emLo.pos, sLo.z1]));
      await p.click('#undo'); await p.click('#undo');
      check('2c: entry-mirror undo: back at its repo pose', same(await pose('entry-mirror'), em0) && (await undoDepth()) === ue);
      const ent = await p.evaluate(() => { const it = window.__dbg.layout.items.find(i => i.id === 'entry'); return it && { locked: it.locked, label: !!it.label, mount: it.mount }; });
      check('2c: entry keeps the label, stays locked, no mount', ent?.locked === true && ent.label && !ent.mount, JSON.stringify(ent));
      await p.evaluate(() => window.__dbg.viewer.selectItem(null));
    }

    // ---- 2F: frame-2 slides toward the corridor pillar and stops at z 5.15 ----
    await p.evaluate(() => window.__dbg.viewer.setMode('f2'));
    check('2c: 2F bars: the four frames, bedroom-art, recess-mirror', same(await bars(), ['bedroom-art', 'frame-1', 'frame-2', 'frame-3', 'frame-4', 'recess-mirror'].sort()), JSON.stringify(await bars()));
    const f0 = await pose('frame-2'), fs0 = await scr(-0.06, f0.pos[1] + 0.25);
    await p.mouse.click(fs0.x, fs0.y);
    check('2c: tap on the frame-2 strip selects it', (await selId()) === 'frame-2');
    const fx = Math.round(fs0.x), fy = Math.round(fs0.y), fdy = Math.round(1.0 * fs0.ppm);
    await p.mouse.move(fx, fy); await p.mouse.down();
    for (let i = 1; i <= 10; i++) await p.mouse.move(fx + 3 * i, fy + Math.round(fdy * i / 10)); // also 30 px across the wall
    await p.mouse.up();
    const f1 = await pose('frame-2');
    s = await sel();
    check('2c: drag toward the pillar stops at z 5.15, stays on the wall line (x 0), one step', near(s.z2, 5.15) && f1.pos[0] === 0 && near(f1.pos[1], 4.65) && (await undoDepth()) === 1, JSON.stringify([f1, s.z2]));
    check('2c: frame-2 at the pillar does not collide', s.collides === false);
    await shot('wall-frame2-at-pillar');
    // touch drag that starts on the strip drags (not pans) frame-3, 20 cm toward the entry
    await p.evaluate(() => window.__dbg.viewer.selectItem('frame-3'));
    const g0 = await pose('frame-3'), gs = await scr(-0.08, g0.pos[1] + 0.25), t0 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray());
    await p.evaluate(({ x, y, dy }) => {
      const el = document.querySelector('#app canvas');
      const ev = (type, cy) => new PointerEvent(type, { pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: x, clientY: cy, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
      el.dispatchEvent(ev('pointerdown', y));
      for (let i = 1; i <= 6; i++) el.dispatchEvent(ev('pointermove', y + dy * i / 6));
      el.dispatchEvent(ev('pointerup', y + dy));
    }, { x: gs.x, y: gs.y, dy: 0.2 * gs.ppm });
    const g1 = await pose('frame-3'), t1 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray());
    check('2c: touch drag from the wall strip slides frame-3 20 cm (no pan)', near(g1.pos[1], g0.pos[1] + 0.2) && g1.pos[0] === 0 && same(t0, t1), JSON.stringify([g0, g1]));

    // ---- 离地: input, ▲▼ (merged into one step), undo, the item is rebuilt at its height ----
    await p.evaluate(() => window.__dbg.viewer.selectItem('frame-2'));
    const gy = id => p.evaluate(id => window.__dbg.itemGroups[id].position.y, id);
    const ud = await undoDepth();
    await p.fill('#elev', '1200'); await p.press('#elev', 'Enter');
    s = await sel();
    check('2c: 离地 1200: elev 0.15, the frame is rebuilt 15 cm higher', Math.round(s.height * 1000) === 1200 && near((await pose('frame-2')).elev, 0.15) && near(await gy('frame-2'), 2.95) && (await undoDepth()) === ud + 1, JSON.stringify({ h: s.height, y: await gy('frame-2') }));
    await p.click('#elev-up'); await p.click('#elev-up');
    check('2c: ▲ ▲ (1 cm steps) = one undo step', Math.round((await sel()).height * 1000) === 1220 && (await undoDepth()) === ud + 2);
    await p.fill('#elev', '9000'); await p.press('#elev', 'Enter');
    s = await sel();
    check('2c: 离地 clamped to the 2F ceiling (top 2250 mm)', Math.round(s.top * 1000) === 2250, JSON.stringify(s.top));
    await p.click('#undo'); await p.click('#undo');
    check('2c: undo the height changes: back to 1200 mm', Math.round((await sel()).height * 1000) === 1200 && near(await gy('frame-2'), 2.95));
    await shot('wall-frame2-height');
    // recess mirror on the 18 cm step: 离地 from the step
    await p.evaluate(() => window.__dbg.viewer.selectItem('recess-mirror'));
    check('2c: recess-mirror 离地 is measured from the step (120 mm)', Math.round((await sel()).height * 1000) === 120);
    await p.fill('#elev', '0'); await p.press('#elev', 'Enter');
    check('2c: recess-mirror 离地 0 = elev −0.12 (on the step, not the slab)', near((await pose('recess-mirror')).elev, -0.12));
    const udf = await undoDepth();
    await p.click('#elev-down');
    check('2c: 离地 ▼ at 0 stays on the floor (the step), no undo step', near((await pose('recess-mirror')).elev, -0.12) && Math.abs((await sel()).height) < 1e-6 && (await undoDepth()) === udf);
    await p.click('#undo');
    // drag off the step and back onto it: the slide lifts the mirror onto the step, rebuilds it there and keeps it selected
    {
      const rm = () => p.evaluate(() => { const v = window.__dbg.viewer, s = v.ui.sel; return { pose: v.store.pose('recess-mirror'), sel: s?.id ?? null, h: s?.height, z1: s?.z1, y: window.__dbg.itemGroups['recess-mirror']?.position.y }; });
      await p.evaluate(() => window.__dbg.viewer.selectItem('recess-mirror'));
      const ur0 = await undoDepth();
      await p.fill('#dist-z', '8800'); await p.press('#dist-z', 'Enter'); // z 8.8–9.2: off the step (z ≥ 9.47)
      await p.fill('#elev', '0'); await p.press('#elev', 'Enter');
      const a = await rm();
      check('2c: recess-mirror off the step with 离地 0: elev −0.3, rebuilt on the slab', near(a.pose.pos[1], 9) && near(a.pose.elev, -0.3) && near(a.y, 2.5) && Math.abs(a.h) < 1e-6, JSON.stringify(a));
      const rs = await scr(-0.06, 9.0), rx = Math.round(rs.x), ry = Math.round(rs.y), rdy = Math.round(0.7 * rs.ppm);
      await p.mouse.move(rx, ry); await p.mouse.down();
      for (let i = 1; i <= 10; i++) await p.mouse.move(rx, ry + Math.round(rdy * i / 10));
      await p.mouse.up();
      const c = await rm();
      check('2c: drag onto the step lifts recess-mirror (elev −0.12, group y 2.8 − 0.12), one step, still selected', near(c.pose.pos[1], 9.7) && c.pose.pos[0] === 0.03 && near(c.pose.elev, -0.12) && Math.abs(c.y - (2.8 - 0.12)) < 1e-6 && c.sel === 'recess-mirror' && Math.abs(c.h) < 1e-6 && (await undoDepth()) === ur0 + 3, JSON.stringify(c));
      await shot('wall-recess-mirror-on-step');
      await p.click('#undo');
      const d = await rm();
      check('2c: undo the drag: back off the step at elev −0.3, rebuilt at y 2.5', near(d.pose.pos[1], 9) && near(d.pose.elev, -0.3) && near(d.y, 2.5), JSON.stringify(d));
      await p.click('#undo'); await p.click('#undo');
      const e = await rm();
      check('2c: undo all: recess-mirror back at its repo pose (z 9.7, elev 0, y 2.8)', near(e.pose.pos[1], 9.7) && !e.pose.elev && near(e.y, 2.8) && (await undoDepth()) === ur0, JSON.stringify(e));
    }
    // ---- delete a wall item, undo brings it back ----
    {
      await p.evaluate(() => window.__dbg.viewer.selectItem('frame-1'));
      await p.click('#delete');
      const gone = !(await p.evaluate(() => !!window.__dbg.itemGroups['frame-1'])) && !(await bars()).includes('frame-1');
      await p.click('#undo');
      check('2c: 删除 frame-1 removes it (no bar); undo brings it back', gone && await has('frame-1') && (await bars()).includes('frame-1'));
    }

    // ---- 复制一件 along the wall ----
    await p.evaluate(() => window.__dbg.viewer.selectItem('frame-4'));
    const h0 = await pose('frame-4');
    await p.click('#duplicate');
    const dup = await p.evaluate(() => window.__dbg.viewer.ui.sel?.id), h1 = dup && await pose(dup), di = dup && await item(dup);
    check('2c: 复制一件 frame-4: frame-5 next to it on the wall (+60 cm), same height, mount + parts copied', dup === 'frame-5' && h1.pos[0] === 0 && near(h1.pos[1], h0.pos[1] + 0.6) && h1.elev === h0.elev && di.mount === '+x' && di.parts?.[0]?.t === 'poster' && !('label' in di), JSON.stringify([h0, h1]));

    // ---- 添加 a SILVERHÖJDEN frame on the wall nearest the view centre ----
    await p.click('#add'); await p.click('[data-prefab="silverhojden-50x70"]');
    const add = await p.evaluate(() => { const v = window.__dbg.viewer, s = v.ui.sel; return s && { id: s.id, sub: s.sub, item: v.store.item(s.id), wall: s.wall, h: s.height }; });
    const onWall = add && await p.evaluate(id => { const v = window.__dbg.viewer, r = v.built.records[id], s = v.ui.sel; const w = r && { x1: s.x1, x2: s.x2, z1: s.z1, z2: s.z2 }; return w; }, add.id);
    check('2c: 添加 frame: built, selected, a wall item with its picture and the shopping line', add?.id === 'frame-6' && add.item.mount === '+x' && add.item.prefab === 'silverhojden-50x70' && add.item.parts?.[0]?.scene === 'fells-dawn' && add.sub.includes('SILVERHÖJDEN') && !!add.wall && Math.round(add.h * 1000) === 1050, JSON.stringify(add));
    check('2c: 添加 frame: rotY a multiple of 90°, on 2F', add && Math.abs(add.item.rotY % 90) < 1e-9 && add.item.level === 2, JSON.stringify(onWall));
    await shot('wall-added-frame');

    // ---- reload keeps the slides, heights, copies and adds ----
    const before = await p.evaluate(() => ['frame-2', 'frame-3', 'frame-5', 'frame-6'].map(id => window.__dbg.viewer.store.pose(id)));
    await load('plan-f2');
    const after = await p.evaluate(() => ['frame-2', 'frame-3', 'frame-5', 'frame-6'].map(id => window.__dbg.viewer.store.pose(id)));
    check('2c: reload keeps the wall-item drafts (pos and elev)', same(before, after) && near(await gy('frame-2'), 2.95) && await has('frame-6'), JSON.stringify([before, after]));
    await p.click('#edit');
    await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
    await p.click('#copy-changes');
    await p.waitForSelector('#copybox textarea', { timeout: 5000 });
    const t3 = await p.inputValue('#copybox textarea');
    check('2c: 复制改动 shows the height change (elev)', t3.includes('（frame-2）') && t3.includes('elev 150 mm'), t3.slice(0, 400));
    await p.click('#copybox button');
    await p.evaluate(() => window.__dbg.viewer.selectItem('frame-2'));
    await shot('wall-after-reload');
    await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });
  }

  // ================= phase 2d: 多选 (move furniture as a group) =================
  {
    await p.evaluate(() => localStorage.clear());
    await load('plan-f1');
    await p.click('#edit');
    const ui = () => p.evaluate(() => { const v = window.__dbg.viewer; return { multi: v.ui.multi, sel: v.ui.sel?.id ?? null, group: v.ui.group && [...v.ui.group.ids].sort(), note: v.ui.note }; });
    const IDS = ['dining-chair-1', 'dining-chair-2', 'dining-table'];
    const poses = () => p.evaluate(ids => ids.map(id => window.__dbg.viewer.store.pose(id)), IDS);
    const tapAt = async id => { const q = await pose(id), s = await scr(q.pos[0], q.pos[1]); await p.mouse.click(Math.round(s.x), Math.round(s.y)); };
    const start = await poses();
    check('2d: 多选 toggle shown in edit mode, off', (await p.textContent('#multi'))?.trim() === '多选' && !(await ui()).multi);
    await p.click('#multi');
    await tapAt('dining-table'); await tapAt('dining-chair-1');
    let u = await ui();
    check('2d: 多选 on, table + chair 1 tapped -> a group of 2', u.multi && same(u.group, ['dining-chair-1', 'dining-table']), JSON.stringify(u));
    // chair 2 stands within DRAG_SLOP of the table's outline: the tap toggles chair 2 in, it does not drag the group
    const u0 = await undoDepth();
    await tapAt('dining-chair-2');
    u = await ui();
    check('2d: a tap on a non-member next to a member toggles it in (no drag)', same(u.group, IDS) && (await undoDepth()) === u0, JSON.stringify(u));
    check('2d: 多选 3 on the toggle; member outlines + dashed union + 「已选 3 件」 card; single-item controls hidden', await p.evaluate(() =>
      document.querySelector('#multi').textContent.includes('多选 3') && document.querySelectorAll('[data-member]').length === 3 && !!document.querySelector('[data-group="3"]')
      && document.querySelector('#group-card')?.textContent.includes('已选 3 件') && !!document.querySelector('#group-row')
      && !document.querySelector('#rot, #elev, #duplicate, #move-level, #revert') && !!document.querySelector('#rot-cw') && !!document.querySelector('#dist-x') && !!document.querySelector('#delete')));
    await shot('multi-group');
    // a tap on empty floor does nothing
    const ef = await scr(1.2, 7.2);
    await p.mouse.click(ef.x, ef.y);
    check('2d: tap on empty floor keeps the group', same((await ui()).group, IDS));

    // ---- drag the table: the whole group moves 25 cm toward the window, one undo step; undo restores all, group reselected ----
    {
      const t = await pose('dining-table'), s = await scr(t.pos[0], t.pos[1]), x0 = Math.round(s.x), y0 = Math.round(s.y), dy = Math.round(0.235 * s.ppm);
      const d0 = await undoDepth();
      await p.mouse.move(x0, y0); await p.mouse.down();
      for (let i = 1; i <= 8; i++) await p.mouse.move(x0, y0 - Math.round(dy * i / 8));
      await p.mouse.up();
      const moved = await poses();
      check('2d: drag moves every member by −25 cm in z (rigid), one undo step', moved.every((q, i) => near(q.pos[1], start[i].pos[1] - 0.25) && near(q.pos[0], start[i].pos[0]) && q.rotY === start[i].rotY) && (await undoDepth()) === d0 + 1, JSON.stringify(moved));
      check('2d: group still selected after the drag', same((await ui()).group, IDS));
      await shot('multi-dragged');
      await p.click('#undo');
      check('2d: undo puts all three back and selects the group again', same(await poses(), start) && same((await ui()).group, IDS));
    }
    // ---- nudge buttons + arrow keys: rapid presses merge; ◀◀ then →→ leaves no step ----
    {
      const d0 = await undoDepth();
      await p.click('[data-nudge="l"]'); await p.click('[data-nudge="l"]');
      const l2 = await poses();
      check('2d: ◀ ◀ moves every member 2 cm left, one step', l2.every((q, i) => near(q.pos[0], start[i].pos[0] - 0.02)) && (await undoDepth()) === d0 + 1, JSON.stringify(l2.map(q => q.pos)));
      await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
      check('2d: → → brings them back and leaves no step', same(await poses(), start) && (await undoDepth()) === d0);
    }
    // ---- ±90°: about the union centre; −90 undoes it ----
    {
      const g0 = await p.evaluate(() => { const g = window.__dbg.viewer.ui.group; return { cx: (g.x1 + g.x2) / 2, cz: (g.z1 + g.z2) / 2, w: g.x2 - g.x1, d: g.z2 - g.z1 }; });
      await p.click('#rot-ccw');
      const r = await poses(), g1 = await p.evaluate(() => { const g = window.__dbg.viewer.ui.group; return { cx: (g.x1 + g.x2) / 2, cz: (g.z1 + g.z2) / 2, w: g.x2 - g.x1, d: g.z2 - g.z1 }; });
      const ok = r.every((q, i) => q.rotY === ((start[i].rotY + 90 + 540) % 360) - 180 || q.rotY === start[i].rotY + 90) && Math.abs(g1.cx - g0.cx) < 2e-3 && Math.abs(g1.cz - g0.cz) < 2e-3 && Math.abs(g1.w - g0.d) < 2e-3 && Math.abs(g1.d - g0.w) < 2e-3;
      check('2d: ⟲90° turns the group as one piece about its union centre', ok, JSON.stringify({ r: r.map(q => [q.pos, q.rotY]), g0, g1 }));
      await shot('multi-rotated');
      await p.click('#rot-cw');
      const back = await poses();
      check('2d: ⟳90° turns it back', back.every((q, i) => Math.abs(q.pos[0] - start[i].pos[0]) < 1e-3 && Math.abs(q.pos[1] - start[i].pos[1]) < 1e-3 && q.rotY === start[i].rotY), JSON.stringify(back));
      await p.click('#undo'); await p.click('#undo');
      check('2d: two undos after the turns: back at the start, group selected', same(await poses(), start) && same((await ui()).group, IDS));
    }
    // ---- 离左墙 on the union bbox ----
    {
      const x1 = await p.evaluate(() => window.__dbg.viewer.ui.group.x1);
      await p.fill('#dist-x', String(Math.round(x1 * 1000) - 100)); await p.press('#dist-x', 'Enter');
      const q = await poses();
      check('2d: 离左墙 −100 mm moves every member 10 cm left (union x1)', q.every((v, i) => Math.abs(v.pos[0] - (start[i].pos[0] - 0.1)) < 2e-3) && Math.abs((await p.evaluate(() => window.__dbg.viewer.ui.group.x1)) - (x1 - 0.1)) < 2e-3, JSON.stringify(q.map(v => v.pos)));
      await p.click('#undo');
    }
    // ---- 删除 all members; undo brings them back as the group ----
    {
      await p.click('#delete');
      const gone = !(await has('dining-table')) && !(await has('dining-chair-1')) && !(await has('dining-chair-2'));
      check('2d: 删除 deletes every member; the group is gone', gone && (await ui()).group === null, JSON.stringify(await ui()));
      await p.click('#undo');
      check('2d: undo of the group delete brings all three back, group selected', (await has('dining-table')) && (await has('dining-chair-2')) && same((await ui()).group, IDS) && same(await poses(), start));
    }
    // ---- a wall item is refused with its note ----
    {
      const ms = await scr(-0.07, 2.2);
      await p.mouse.click(ms.x, ms.y);
      u = await ui();
      check('2d: tapping a wall item (mosslanda) shows 「挂墙物件不能多选」 and leaves the group', u.note === '挂墙物件不能多选' && same(u.group, IDS) && (await p.textContent('#multi-note'))?.includes('挂墙物件不能多选'), JSON.stringify(u));
    }
    // ---- a locked item (the 1F curtains) is refused with its note ----
    {
      const pt = await p.evaluate(() => {
        const v = window.__dbg.viewer;
        for (let z = 0; z <= 0.6; z += 0.02) for (let x = 0.2; x <= 3.2; x += 0.05) { const [sx, sy] = v.P(x, z); if (v.itemAt(sx, sy)?.userData.item.id === 'curtains-1f') return [Math.round(sx), Math.round(sy)]; }
        return null;
      });
      if (pt) await p.mouse.click(pt[0], pt[1]);
      u = await ui();
      check('2d: tapping a locked item (curtains-1f) shows 「固定物件不能多选」 and leaves the group', !!pt && u.note === '固定物件不能多选' && same(u.group, IDS), JSON.stringify({ pt, u }));
    }
    // ---- a tap on a member removes it; one left -> single selection ----
    await tapAt('dining-chair-2'); await tapAt('dining-chair-1');
    u = await ui();
    check('2d: tapping members out: one left -> single selection (多选 stays on)', u.group === null && u.sel === 'dining-table' && u.multi && !!(await p.$('#rot')), JSON.stringify(u));
    // ---- Escape clears the group ----
    await tapAt('dining-chair-1');
    check('2d: group again', same((await ui()).group, ['dining-chair-1', 'dining-table']));
    await p.keyboard.press('Escape');
    u = await ui();
    check('2d: Escape clears the group and the selection', u.group === null && u.sel === null && u.multi, JSON.stringify(u));
    // ---- 多选 off -> back to single selection; Shift+click turns it on and toggles ----
    await tapAt('dining-table'); await tapAt('dining-chair-1');
    await p.click('#multi');
    u = await ui();
    check('2d: 多选 off -> single selection of the last tapped item', !u.multi && u.group === null && u.sel === 'dining-chair-1', JSON.stringify(u));
    await tapAt('dining-table');
    { const q = await pose('dining-chair-2'), s = await scr(q.pos[0], q.pos[1]); await p.keyboard.down('Shift'); await p.mouse.click(Math.round(s.x), Math.round(s.y)); await p.keyboard.up('Shift'); }
    u = await ui();
    check('2d: Shift+click turns 多选 on and adds the item to the selection', u.multi && same(u.group, ['dining-chair-2', 'dining-table']), JSON.stringify(u));
    // ---- a floor switch clears the group ----
    await p.click('[data-mode="f2"]');
    u = await ui();
    check('2d: switching floor clears the group', u.group === null && u.sel === null, JSON.stringify(u));
    await p.click('[data-mode="f1"]');
    // ---- leaving edit mode turns 多选 off ----
    await tapAt('dining-table'); await tapAt('dining-chair-1');
    await p.click('#edit');
    u = await ui();
    check('2d: edit off clears the group and turns 多选 off', !u.multi && u.group === null, JSON.stringify(u));
    check('2d: no edits left behind', (await p.evaluate(() => window.__dbg.viewer.store.getSnapshot().count)) === 0);
    await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });
  }

  // ================= phase 2d (more): touch drag, union wall snap, Shift-drag, keys, undo / redo selection, 3D, ⌘ / Ctrl =================
  {
    await p.evaluate(() => localStorage.clear());
    await load('plan-f1');
    await p.click('#edit');
    const ui = () => p.evaluate(() => { const v = window.__dbg.viewer; return { multi: v.ui.multi, sel: v.ui.sel?.id ?? null, group: v.ui.group && [...v.ui.group.ids].sort(), mode: v.ui.mode, view: v.ui.view }; });
    const IDS = ['dining-chair-1', 'dining-chair-2', 'dining-table'];
    const poses = () => p.evaluate(ids => ids.map(id => window.__dbg.viewer.store.pose(id)), IDS);
    const tapAt = async (id, mods = []) => { const q = await pose(id), s = await scr(q.pos[0], q.pos[1]); for (const m of mods) await p.keyboard.down(m); await p.mouse.click(Math.round(s.x), Math.round(s.y)); for (const m of mods) await p.keyboard.up(m); };
    const grp = () => p.evaluate(() => { const g = window.__dbg.viewer.ui.group; return g && { x1: g.x1, x2: g.x2, z1: g.z1, z2: g.z2 }; });
    /** screenshot clipped around the group (or the given plan rect), for evidence */
    const clipShot = async (name, r) => {
      if (!out) return;
      r ??= await grp();
      // zoom the plan in on the rect for the picture, then put the view back
      const saved = await p.evaluate(([cx, cz]) => {
        const v = window.__dbg.viewer, c2 = v.controls2, s = { t: c2.target.toArray(), o: v.ortho.position.toArray(), z: v.ortho.zoom };
        const dx = cx - c2.target.x, dz = cz - c2.target.z;
        c2.target.x += dx; c2.target.z += dz; v.ortho.position.x += dx; v.ortho.position.z += dz; v.ortho.zoom = s.z * 2.5; v.ortho.updateProjectionMatrix(); c2.update();
        return s;
      }, [(r.x1 + r.x2) / 2, (r.z1 + r.z2) / 2]);
      await p.waitForTimeout(100);
      const a = await scr(r.x1, r.z1), c = await scr(r.x2, r.z2), m = 90;
      const x = Math.max(0, Math.min(a.x, c.x) - m), y = Math.max(0, Math.min(a.y, c.y) - m);
      await p.screenshot({ path: `${out}/${name}.png`, clip: { x, y, width: Math.min(1280 - x, Math.abs(c.x - a.x) + 2 * m), height: Math.min(800 - y, Math.abs(c.y - a.y) + 2 * m + 40) } });
      await p.evaluate(s => { const v = window.__dbg.viewer, c2 = v.controls2; c2.target.fromArray(s.t); v.ortho.position.fromArray(s.o); v.ortho.zoom = s.z; v.ortho.updateProjectionMatrix(); c2.update(); }, saved);
    };
    const start = await poses();
    const dz = (q, i) => q.pos[1] - start[i].pos[1], dxOf = (q, i) => q.pos[0] - start[i].pos[0];

    // ---- a single-item step first (coffee table), so undo of a single step can be checked with a group active ----
    await p.evaluate(() => window.__dbg.viewer.selectItem('coffee-table'));
    const ct0 = await pose('coffee-table');
    await p.click('[data-nudge="r"]');
    await p.evaluate(() => window.__dbg.viewer.selectItem(null));

    // ---- Shift+click on empty floor does not turn 多选 on; Ctrl+click does not either (macOS context menu) ----
    { const e = await scr(1.2, 7.2); await p.keyboard.down('Shift'); await p.mouse.click(e.x, e.y); await p.keyboard.up('Shift'); }
    check('2d+: Shift+click on empty floor leaves 多选 off', !(await ui()).multi);
    await tapAt('dining-table', ['Control']);
    let u = await ui();
    check('2d+: Ctrl+click does not turn 多选 on', !u.multi && u.group === null, JSON.stringify(u));
    await p.evaluate(() => window.__dbg.viewer.selectItem(null));
    // ---- ⌘ / Meta+click turns 多选 on and toggles ----
    await tapAt('dining-table', ['Meta']); await tapAt('dining-chair-1', ['Meta']);
    u = await ui();
    check('2d+: Meta+click turns 多选 on and builds the group', u.multi && same(u.group, ['dining-chair-1', 'dining-table']), JSON.stringify(u));
    await tapAt('dining-chair-2');
    check('2d+: group of three', same((await ui()).group, IDS));
    await clipShot('issue-31-group-outline-closeup');

    // ---- undo of a single-item step while a group is active: no group formed, that item selected ----
    await p.click('#undo');
    u = await ui();
    check('2d+: undo of a single-item step with a group active selects that item alone (no group)', same(await pose('coffee-table'), ct0) && u.group === null && u.sel === 'coffee-table', JSON.stringify(u));
    await p.click('#redo');
    check('2d+: redo of a single-item step: still no group', (await ui()).group === null && (await ui()).sel === 'coffee-table');
    await p.keyboard.press('Escape');
    await tapAt('dining-table'); await tapAt('dining-chair-1'); await tapAt('dining-chair-2');
    check('2d+: group of three again', same((await ui()).group, IDS));

    // ---- synthetic touch drag of the group from the table: every member moves 20 cm toward the entry; no pan ----
    {
      const t = await pose('dining-table'), s = await scr(t.pos[0], t.pos[1]), t0 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray()), d0 = await undoDepth();
      await p.evaluate(({ x, y, dy }) => {
        const el = document.querySelector('#app canvas');
        const ev = (type, cy) => new PointerEvent(type, { pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: x, clientY: cy, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
        el.dispatchEvent(ev('pointerdown', y));
        for (let i = 1; i <= 6; i++) el.dispatchEvent(ev('pointermove', y + dy * i / 6));
        el.dispatchEvent(ev('pointerup', y + dy));
      }, { x: s.x, y: s.y, dy: 0.2 * s.ppm });
      const q = await poses(), t1 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray());
      check('2d+: touch drag of the group moves all three +20 cm in z (rigid), one step, no pan', q.every((v, i) => near(dz(v, i), 0.2) && near(dxOf(v, i), 0)) && (await undoDepth()) === d0 + 1 && same(t0, t1) && same((await ui()).group, IDS), JSON.stringify(q.map(v => v.pos)));
      await clipShot('issue-31-touch-drag-group');
      // ---- Edits v2: one moves entry per member ----
      check('2d+: autosave (Edits v2) has one moves entry per member', await p.evaluate(ids => { const e = JSON.parse(localStorage.getItem(`interior-design:v2:${new URLSearchParams(location.search).get('p')}:edits`)); return e.version === 2 && ids.every(id => e.moves[id]?.base && e.moves[id]?.value) && Object.keys(e.added).length === 0; }, IDS));
      // ---- redo of a group step after the group was cleared and the floor switched: group back, plan on 1F ----
      await p.click('#undo');
      check('2d+: undo of the touch drag: all back, group selected', same(await poses(), start) && same((await ui()).group, IDS));
      await p.click('[data-mode="f2"]');
      check('2d+: floor switch cleared the group', (await ui()).group === null);
      await p.click('#redo');
      u = await ui();
      check('2d+: redo of a group step on 2F: plan back on 1F, the group selected again, poses redone', u.mode === 'f1' && same(u.group, IDS) && u.multi && (await poses()).every((v, i) => near(dz(v, i), 0.2)), JSON.stringify(u));
      await p.click('#undo');
    }

    // ---- a drag that starts on empty floor with 多选 on pans the plan (no box select) ----
    {
      const e = await scr(1.2, 7.4), t0 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray()), d0 = await undoDepth();
      await p.mouse.move(e.x, e.y); await p.mouse.down(); for (let i = 1; i <= 5; i++) await p.mouse.move(e.x + 12 * i, e.y + 8 * i); await p.mouse.up();
      const t1 = await p.evaluate(() => window.__dbg.viewer.controls2.target.toArray());
      check('2d+: drag on empty floor with a group pans; group and poses unchanged', Math.hypot(t1[0] - t0[0], t1[2] - t0[2]) > 0.1 && same((await ui()).group, IDS) && same(await poses(), start) && (await undoDepth()) === d0, JSON.stringify([t0, t1]));
      await p.evaluate(() => window.__dbg.viewer.fit2D());
    }

    // ---- Shift+arrow nudges the group 5 cm ----
    {
      const d0 = await undoDepth();
      await p.keyboard.press('Shift+ArrowUp');
      check('2d+: Shift+↑ moves every member 5 cm toward the window, one step', (await poses()).every((v, i) => near(dz(v, i), -0.05) && near(dxOf(v, i), 0)) && (await undoDepth()) === d0 + 1);
      await p.keyboard.press('Control+z');
      check('2d+: Ctrl+Z undoes it, group still selected', same(await poses(), start) && same((await ui()).group, IDS));
    }

    // ---- Shift-drag of the group: free (not on the 5 cm grid) ----
    {
      const t = await pose('dining-table'), s = await scr(t.pos[0], t.pos[1]), x = Math.round(s.x), y = Math.round(s.y), dy = Math.round(0.235 * s.ppm);
      await p.keyboard.down('Shift');
      await p.mouse.move(x, y); await p.mouse.down();
      for (let i = 1; i <= 8; i++) await p.mouse.move(x, y + Math.round(dy * i / 8));
      await p.mouse.up();
      await p.keyboard.up('Shift');
      const q = await poses(), d = dz(q[2], 2);
      check('2d+: Shift-drag moves the group without snapping (same delta for all)', Math.abs(d - 0.235) < 0.03 && Math.abs(d / 0.05 - Math.round(d / 0.05)) > 1e-3 && q.every((v, i) => Math.abs(dz(v, i) - d) < 1e-6), `dz ${d.toFixed(4)}`);
      check('2d+: Shift-drag kept the group (no toggle)', same((await ui()).group, IDS));
      await p.click('#undo');
    }

    // ---- group drag toward the right wall: the union (chair 2 sticks out past the table) snaps flush, not the table ----
    {
      const g0 = await grp();
      const face = await p.evaluate(g => Math.min(...window.__dbg.viewer.built.plan[1].filter(r => r.kind === 'wall' && r.x1 >= g.x2 - 1e-6 && Math.min(r.z2, g.z2) - Math.max(r.z1, g.z1) > 1e-6).map(r => r.x1)), g0);
      const d0 = await undoDepth();
      // first 离左墙 −300 mm so there is room for a real drag toward the wall
      await p.fill('#dist-x', String(Math.round(g0.x1 * 1000) - 300)); await p.press('#dist-x', 'Enter');
      const g1 = await grp(), mid = await poses(), t = mid[2], s = await scr(t.pos[0], t.pos[1]);
      const x = Math.round(s.x), y = Math.round(s.y), dx = Math.round((face - g1.x2 - 0.04) * s.ppm);
      await p.mouse.move(x, y); await p.mouse.down();
      for (let i = 1; i <= 8; i++) await p.mouse.move(x + Math.round(dx * i / 8), y);
      await p.mouse.up();
      const g2 = await grp(), q = await poses(), ddx = q.map((v, i) => v.pos[0] - mid[i].pos[0]);
      const tableX2 = await p.evaluate(() => { const v = window.__dbg.viewer, g = v.ui.group.members.find(m => m.id === 'dining-table'); return Math.max(...g.poly.map(c => c[0])); });
      check('2d+: group drag toward the right wall: the union snaps flush to the wall face', Number.isFinite(face) && Math.abs(g2.x2 - face) < 1e-3, JSON.stringify({ face, g1, g2 }));
      check('2d+: wall-snapped group drag is rigid and one step (after the 离左墙 step)', ddx.every(d => Math.abs(d - ddx[0]) < 1e-6) && ddx[0] > 0.2 && (await undoDepth()) === d0 + 2, JSON.stringify(ddx));
      check('2d+: the table alone stops short of the wall (chair 2 is the one flush)', tableX2 < face - 0.05, `table x2 ${tableX2.toFixed(3)}, face ${face}`);
      await clipShot('issue-31-group-wall-snap', { x1: g2.x1, x2: face + 0.1, z1: g2.z1, z2: g2.z2 });
      await p.click('#undo'); await p.click('#undo');
      check('2d+: two undos: back at the start', same(await poses(), start));
    }

    // ---- ⟲90° once more, zoomed in for the evidence picture ----
    {
      await p.click('#rot-ccw');
      check('2d+: ⟲90° (evidence): table now at 90°', (await pose('dining-table')).rotY === 90 && same((await ui()).group, IDS));
      await clipShot('issue-31-group-rotated-ccw90');
      await p.click('#undo');
      check('2d+: undo of ⟲90°: back at the start', same(await poses(), start));
    }
    // ---- 离左墙 0: members overlap the house wall -> red member outlines (collisions never block) ----
    {
      await p.fill('#dist-x', '0'); await p.press('#dist-x', 'Enter');
      const st = await p.$$eval('[data-member]', e => e.map(x => x.getAttribute('data-state')));
      const g = await grp();
      check('2d+: group into the left wall: not blocked, at least one member outline red (collides)', Math.abs(g.x1) < 1e-3 && st.includes('collides'), JSON.stringify({ st, g }));
      check('2d+: the edit bar warns about it', (await p.textContent('#group-row'))?.includes('有家具重叠或超出楼板'));
      await clipShot('issue-31-group-collides-red');
      await p.click('#undo');
      check('2d+: undo: members not red any more (members never collide with each other)', (await p.$$eval('[data-member]', e => e.map(x => x.getAttribute('data-state')))).every(s => s === 'ok'));
    }

    // ---- undo of 全部丢弃 (many ids) does not form a group ----
    {
      await p.click('[data-nudge="d"]'); // group step
      await p.keyboard.press('Escape');
      await p.evaluate(() => window.__dbg.viewer.selectItem('coffee-table'));
      await p.click('#discard-all');
      await p.click('#undo');
      u = await ui();
      check('2d+: undo of 全部丢弃 brings every edit back but forms no group', u.group === null && (await p.evaluate(() => window.__dbg.viewer.store.getSnapshot().count)) === 4, JSON.stringify(u));
      await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });
      await p.evaluate(() => window.__dbg.viewer.selectItem(null));
    }

    // ---- leaving 2D (3D button) clears the group and turns 多选 off ----
    {
      if (!(await ui()).multi) await p.click('#multi');
      await tapAt('dining-table'); await tapAt('dining-chair-1');
      check('2d+: group before leaving 2D', same((await ui()).group, ['dining-chair-1', 'dining-table']));
      await p.click('[data-view="3d"]');
      u = await ui();
      check('2d+: leaving 2D clears the group and 多选', u.view === '3d' && u.group === null && !u.multi, JSON.stringify(u));
      await p.click('[data-view="2d"]');
      u = await ui();
      check('2d+: back in 2D: no group, 多选 off', u.group === null && !u.multi && !(await p.$('#group-row')), JSON.stringify(u));
    }
    await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });
  }

  // ======== phase 6: 3D 拖动 — select and drag furniture in the 3D orbit view ========
  {
    await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });
    await load('f1');
    // page helpers (gone after a reload): an item's box of visible meshes, world -> screen px, a screen point where the 3D pick's
    // nearest blocking hit is the item (scan over its projected box, nearest the centre first)
    const helpers = (pg = p) => pg.evaluate(() => {
      const v = window.__dbg.viewer;
      const box = id => {
        const g = v.built.itemGroups[id]; let B = null;
        g.traverse(o => { if (!B && o.isMesh) { o.geometry.computeBoundingBox(); B = o.geometry.boundingBox.constructor; } });
        const bb = new B(); g.traverse(o => { if (o.isMesh && o.visible) bb.expandByObject(o); }); return bb;
      };
      const scr = (x, y, z) => { const q = v.camera.position.clone().set(x, y, z).project(v.camera); return [(q.x + 1) / 2 * innerWidth, (1 - q.y) / 2 * innerHeight]; };
      const rect = id => {
        const bb = box(id), xs = [], ys = [];
        for (let i = 0; i < 8; i++) { const [a, b] = scr(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z); xs.push(a); ys.push(b); }
        return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      };
      const findTap = id => {
        const [x1, x2, y1, y2] = rect(id), cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, pts = [];
        for (let x = Math.ceil(x1); x <= x2; x += 3) for (let y = Math.ceil(y1); y <= y2; y += 3) pts.push([x, y]);
        pts.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
        return pts.find(([x, y]) => (innerWidth < 600 || x > 380) && x < innerWidth - 20 && y > 20 && y < innerHeight - 140 && v.pick3D(x, y).block?.id === id) ?? null;
      };
      window.__t3 = { box, scr, rect, findTap };
    });
    await helpers();
    const ui3 = () => p.evaluate(() => { const v = window.__dbg.viewer; v.renderNow(v.activeCam()); return { view: v.ui.view, mode: v.ui.mode, sel: v.ui.sel?.id ?? null, movable: !!v.ui.sel?.movable, edit: v.ui.edit, dragging: v.ui.dragging, frame: v.frame3.group.visible, bad: v.frame3.bad }; });
    const cam = () => p.evaluate(() => window.__dbg.viewer.camera.position.toArray());
    const sameV = (a, b, eps = 1e-6) => a.every((x, i) => Math.abs(x - b[i]) < eps);
    const count = () => p.evaluate(() => window.__dbg.viewer.store.getSnapshot().count);
    const frameWait = () => p.evaluate(() => new Promise(r => requestAnimationFrame(() => r())));
    const tap3 = async id => { const t = await p.evaluate(id => window.__t3.findTap(id), id); if (!t) return false; await p.mouse.click(t[0], t[1]); return true; };
    /** press on the item and move the grabbed point by the world delta (whole px), release unless release: false */
    const drag3 = async (id, delta, { release = true, steps = 8 } = {}) => {
      const s = await p.evaluate(([id, d]) => {
        const v = window.__dbg.viewer, t = window.__t3.findTap(id); if (!t) return null;
        const h = v.pick3D(t[0], t[1]).block.point, e = window.__t3.scr(h[0] + d[0], h[1] + d[1], h[2] + d[2]);
        return { x: t[0], y: t[1], tx: Math.round(e[0]), ty: Math.round(e[1]) };
      }, [id, delta]);
      if (!s) return null;
      await p.mouse.move(s.x, s.y); await p.mouse.down();
      for (let i = 1; i <= steps; i++) await p.mouse.move(Math.round(s.x + (s.tx - s.x) * i / steps), Math.round(s.y + (s.ty - s.y) * i / steps));
      if (release) await p.mouse.up();
      return s;
    };

    // ---- outside edit mode: a tap shows the frame and the size card ----
    check('3d: 编辑 is shown in the 3D view', !!(await p.$('#edit')));
    check('3d: tap on the sofa (edit off) selects it with its frame', await tap3('sofa') && (await ui3()).sel === 'sofa' && (await ui3()).frame);
    const card = await p.textContent('#selcard');
    check('3d: size card with name, size and 离左墙 / 离窗墙', card?.includes('KIVIK') && card.includes('离左墙') && card.includes('离窗墙'), card);
    await p.click('#edit');
    let u = await ui3();
    check('3d: edit mode on, selection kept, 添加 / 多选 hidden', u.edit && u.sel === 'sofa' && !(await p.$('#add')) && !(await p.$('#multi')), JSON.stringify(u));
    check('3d: the hint has the 3D edit wording', (await p.textContent('#hint'))?.includes('离地'));
    await shot('issue-39-3d-select');

    // ---- the 3D pick: through a faded wall; an opaque house mesh blocks ----
    {
      const r = await p.evaluate(() => {
        const v = window.__dbg.viewer, t = window.__t3.findTap('sofa'), G = v.built.G;
        v.ray.setFromCamera(v.ndc(t[0], t[1]), v.camera);
        const raw = v.ray.intersectObjects([G.f1, G.f2, G.stair], true).filter(h => h.object.visible);
        return { first: raw[0] && { tr: raw[0].object.material.transparent, op: raw[0].object.material.opacity }, top: v.pick3D(t[0], t[1]).items[0]?.userData.item.id };
      });
      check('3d: picking through a faded wall (first raw hit see-through, the sofa picked)', r.first?.tr && r.first.op < 0.5 && r.top === 'sofa', JSON.stringify(r));
      const b = await p.evaluate(() => {
        const v = window.__dbg.viewer, [x1, x2, y1, y2] = window.__t3.rect('dining-table'), G = v.built.G;
        for (let x = Math.ceil(x1); x <= x2; x += 2) for (let y = Math.ceil(y1); y <= y2; y += 2) {
          v.ray.setFromCamera(v.ndc(x, y), v.camera);
          const raw = v.ray.intersectObjects([G.f1, G.f2, G.stair], true).filter(h => h.object.visible && !(h.object.material.transparent && h.object.material.opacity < 0.5));
          const i = raw.findIndex(h => { let g = h.object; while (g && !g.userData.item) g = g.parent; return g?.userData.item.id === 'dining-table'; });
          if (i > 0) { let g = raw[0].object; while (g && !g.userData.item) g = g.parent; if (g?.userData.item.pick === false) return { at: [x, y], blocker: g.userData.item.id, items: v.pick3D(x, y).items.map(o => o.userData.item.id) }; }
        }
        return null;
      });
      check('3d: an opaque non-pickable mesh in front blocks the pick', !!b && !b.items.includes('dining-table'), JSON.stringify(b));
    }

    // ---- drag the sofa 50 cm toward the window: store pose, one undo step, camera still ----
    {
      const s0 = await pose('sofa'), c0 = await cam();
      await drag3('sofa', [0, 0, -0.5]);
      const s1 = await pose('sofa');
      check('3d: mouse drag moves the sofa 50 cm in z (5 cm steps)', Math.abs(s1.pos[1] - s0.pos[1] + 0.5) < 1e-6 && Math.abs(s1.pos[0] - s0.pos[0]) < 1e-6, JSON.stringify([s0.pos, s1.pos]));
      check('3d: the camera did not orbit during the drag', sameV(c0, await cam()), JSON.stringify([c0, await cam()]));
      check('3d: one undo step', (await count()) === 1 && (await ui3()).sel === 'sofa');
      await shot('issue-39-3d-after-drag');
      await p.click('#undo');
      check('3d: undo puts it back', sameV((await pose('sofa')).pos, s0.pos));
    }

    // ---- Escape cancels; pointercancel cancels ----
    {
      const s0 = await pose('sofa'), g0 = await p.evaluate(() => window.__dbg.itemGroups.sofa.position.z);
      await drag3('sofa', [0, 0, -0.4], { release: false }); await frameWait();
      const mid = await p.evaluate(() => window.__dbg.itemGroups.sofa.position.z);
      await p.keyboard.press('Escape');
      u = await ui3();
      const g1 = await p.evaluate(() => window.__dbg.itemGroups.sofa.position.z);
      await p.mouse.up();
      check('3d: Escape cancels the drag (moved live, back at the start, nothing stored)', Math.abs(mid - g0 + 0.4) < 1e-6 && Math.abs(g1 - g0) < 1e-9 && !u.dragging && sameV((await pose('sofa')).pos, s0.pos) && (await count()) === 0, JSON.stringify({ g0, mid, g1 }));
      const t = await p.evaluate(() => window.__t3.findTap('sofa'));
      await p.evaluate(([x, y]) => {
        const el = document.querySelector('#app canvas');
        const ev = (type, cy) => new PointerEvent(type, { pointerId: 13, pointerType: 'touch', isPrimary: true, clientX: x, clientY: cy, bubbles: true, cancelable: true, button: 0, buttons: 1 });
        el.dispatchEvent(ev('pointerdown', y));
        for (let i = 1; i <= 5; i++) el.dispatchEvent(ev('pointermove', y + i * 8));
        el.dispatchEvent(ev('pointercancel', y + 40));
      }, t);
      check('3d: pointercancel cancels a touch drag', sameV((await pose('sofa')).pos, s0.pos) && Math.abs((await p.evaluate(() => window.__dbg.itemGroups.sofa.position.z)) - g0) < 1e-9 && !(await ui3()).dragging && (await count()) === 0);
    }

    // ---- a drag on empty space orbits ----
    {
      const s0 = await pose('sofa'), c0 = await cam();
      await p.mouse.move(1180, 640); await p.mouse.down();
      for (let i = 1; i <= 6; i++) await p.mouse.move(1180 - i * 15, 640);
      await p.mouse.up();
      for (let i = 0; i < 5; i++) await frameWait();
      check('3d: a drag on empty space orbits (camera moved, sofa not, still selected)', !sameV(c0, await cam(), 1e-3) && sameV((await pose('sofa')).pos, s0.pos) && (await ui3()).sel === 'sofa');
      await load('f1'); await helpers(); await p.click('#edit'); // back to the f1 camera
    }

    // ---- keyboard and toolbar in 3D ----
    {
      await tap3('sofa');
      const s0 = await pose('sofa');
      await p.keyboard.press('ArrowUp');
      check('3d: arrow key nudges in world axes (↑ = −z 1 cm)', Math.abs((await pose('sofa')).pos[1] - s0.pos[1] + 0.01) < 1e-6);
      await p.keyboard.press('Control+z');
      check('3d: Ctrl+Z undoes it', sameV((await pose('sofa')).pos, s0.pos));
      await p.click('#rot-ccw');
      check('3d: ⟲90° rotates', Math.abs(Math.abs((await pose('sofa')).rotY - s0.rotY) - 90) < 1e-6 || Math.abs(Math.abs((await pose('sofa')).rotY - s0.rotY) - 270) < 1e-6);
      await p.click('#undo');
      await p.click('#duplicate');
      u = await ui3();
      check('3d: 复制一件 selects the copy', u.sel !== 'sofa' && u.sel?.startsWith('sofa') && (await count()) === 1, JSON.stringify(u));
      await p.click('#undo');
      await p.evaluate(() => window.__dbg.viewer.selectItem('sofa'));
      await p.keyboard.press('Delete');
      check('3d: Delete removes the sofa', !(await p.evaluate(() => !!window.__dbg.itemGroups.sofa)) && (await ui3()).sel === null);
      await p.click('#undo');
      check('3d: undo brings it back', await p.evaluate(() => !!window.__dbg.itemGroups.sofa) && (await count()) === 0);
    }

    // ---- red frame: the coffee table into the left wall (离左墙 0) ----
    {
      await p.evaluate(() => window.__dbg.viewer.selectItem('coffee-table'));
      await p.fill('#dist-x', '0'); await p.press('#dist-x', 'Enter');
      u = await ui3();
      check('3d: the frame turns red when the item collides', u.frame && u.bad && (await p.textContent('#selcard'))?.includes('重叠'), JSON.stringify(u));
      await shot('issue-39-3d-red');
      await p.click('#undo');
      check('3d: orange again after undo', !(await ui3()).bad);
    }

    // ---- a locked item selects read-only ----
    {
      const lockedId = await p.evaluate(() => {
        const v = window.__dbg.viewer;
        return Object.values(v.built.records).map(r => r.item).filter(it => it.pick !== false && !(it.source === 'furniture' && !it.locked) && v.built.records[it.id].level === 1)
          .map(it => it.id).find(id => window.__t3.findTap(id));
      });
      await tap3(lockedId);
      u = await ui3();
      check(`3d: a locked item (${lockedId}) selects read-only`, u.sel === lockedId && !u.movable && (await p.textContent('#editbar'))?.includes('固定物件，不能移动'), JSON.stringify(u));
    }

    // ---- selection kept 3D <-> 2D, same 离左墙 ----
    {
      await tap3('sofa');
      const d3 = await p.inputValue('#dist-x');
      await p.click('[data-view="2d"]');
      u = await ui3();
      check('3d: 3D -> 2D keeps the selection, same 离左墙, no 3D frame', u.view === '2d' && u.sel === 'sofa' && (await p.inputValue('#dist-x')) === d3 && !u.frame, JSON.stringify({ u, d3 }));
      await p.click('[data-view="3d"]');
      u = await ui3();
      check('3d: 2D -> 3D keeps it too', u.view === '3d' && u.sel === 'sofa' && u.frame, JSON.stringify(u));
    }

    // ---- 移到 2F: in 两层 (the item's floor decides), and on a hidden floor the shown floor follows ----
    {
      await p.click('[data-mode="all"]');
      await p.evaluate(() => window.__dbg.viewer.selectItem('sofa'));
      check('3d: 两层: the button says 移到 2F for a 1F item', (await p.textContent('#move-level')) === '移到 2F');
      await p.click('#move-level');
      u = await ui3();
      check('3d: 两层: 移到 2F moves it, both floors still shown', (await pose('sofa')).level === 2 && u.mode === 'all' && (await p.textContent('#move-level')) === '移到 1F', JSON.stringify(u));
      await p.click('#undo');
      check('3d: undo: back on 1F', (await pose('sofa')).level === 1);
      await p.click('[data-mode="f1"]');
      await p.evaluate(() => window.__dbg.viewer.selectItem('sofa'));
      const c0 = await cam();
      await p.click('#move-level');
      u = await ui3();
      check('3d: 只看 1F: 移到 2F shows 2F, camera stays', (await pose('sofa')).level === 2 && u.mode === 'f2' && u.sel === 'sofa' && sameV(c0, await cam()), JSON.stringify(u));
      await p.click('#undo');
      u = await ui3();
      check('3d: undo of an item on a hidden floor switches back to 1F, camera stays', (await pose('sofa')).level === 1 && u.mode === 'f1' && u.sel === 'sofa' && sameV(c0, await cam()), JSON.stringify(u));
    }

    // ---- a wall picture dragged up ~20 cm: elev changes, the group follows live ----
    {
      await p.click('[data-mode="f2"]');
      await load('f2'); await helpers(); await p.click('#edit');
      const wid = 'frame-1';
      check('3d: tap selects the wall picture', await tap3(wid) && (await ui3()).sel === wid);
      const e0 = await pose(wid), y0 = await p.evaluate(id => { const r = window.__dbg.viewer.built.records[id]; return { y: r.g.position.y, base: r.base }; }, wid);
      await drag3(wid, [0, 0.2, 0], { release: false }); await frameWait();
      const mid = await p.evaluate(id => window.__dbg.itemGroups[id].position.y, wid);
      await p.mouse.up();
      const e1 = await pose(wid), y1 = await p.evaluate(id => { const r = window.__dbg.viewer.built.records[id]; return { y: r.g.position.y, base: r.base }; }, wid);
      check('3d: wall item: the group rises during the drag', Math.abs(mid - y0.y - 0.2) < 1e-6, JSON.stringify({ y0, mid }));
      check('3d: wall item: elev +20 cm, still on its wall', Math.abs((e1.elev ?? 0) - (e0.elev ?? 0) - 0.2) < 1e-6 && Math.abs(e1.pos[0] - e0.pos[0]) < 1e-6, JSON.stringify([e0, e1]));
      check('3d: wall item: rebuilt at the new height', Math.abs(y1.base - y0.base - 0.2) < 1e-6 && Math.abs(y1.y - y1.base) < 1e-9, JSON.stringify({ y0, y1 }));
      await shot('issue-39-3d-wall-up');
      await p.click('#undo');
      check('3d: wall item: undo restores the height', Math.abs(((await pose(wid)).elev ?? 0) - (e0.elev ?? 0)) < 1e-6);
    }

    // ---- 两层: a drag with the camera ~17 m away (the reach guard scales with the distance) ----
    await load('all'); await helpers(); await p.click('#edit');
    {
      const dist = await p.evaluate(() => { const v = window.__dbg.viewer; return v.camera.position.distanceTo(v.built.itemGroups.sofa.position); });
      await tap3('sofa');
      const s0 = await pose('sofa');
      await drag3('sofa', [0, 0, -0.5]);
      const s1 = await pose('sofa');
      check(`3d: 两层: drag works with the camera ${dist.toFixed(1)} m away`, dist > 15 && Math.abs(s1.pos[1] - s0.pos[1] + 0.5) < 1e-6, JSON.stringify([s0.pos, s1.pos]));
      await p.click('#undo');
    }
    // ---- a second finger commits the drag with its last move ----
    {
      const s0 = await pose('sofa');
      const t = await p.evaluate(() => {
        const v = window.__dbg.viewer, t = window.__t3.findTap('sofa'), h = v.pick3D(t[0], t[1]).block.point, e = window.__t3.scr(h[0], h[1], h[2] - 0.3);
        return { x: t[0], y: t[1], tx: e[0], ty: e[1] };
      });
      await p.evaluate(({ x, y, tx, ty }) => {
        const el = document.querySelector('#app canvas');
        const ev = (type, id, cx, cy, primary) => new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: primary, clientX: cx, clientY: cy, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
        el.dispatchEvent(ev('pointerdown', 21, x, y, true));
        for (let i = 1; i <= 4; i++) el.dispatchEvent(ev('pointermove', 21, x + (tx - x) * i / 4, y + (ty - y) * i / 4, true));
        el.dispatchEvent(ev('pointerdown', 22, x + 120, y, false)); // no animation frame in between: the last move is still pending
      }, t);
      const s1 = await pose('sofa'), u1 = await ui3();
      await p.evaluate(() => { const el = document.querySelector('#app canvas'); for (const id of [22, 21]) el.dispatchEvent(new PointerEvent('pointerup', { pointerId: id, pointerType: 'touch', bubbles: true, cancelable: true })); });
      check('3d: a second finger commits the drag, with its last move', Math.abs(s1.pos[1] - s0.pos[1] + 0.3) < 1e-6 && !u1.dragging && (await count()) === 1, JSON.stringify([s0.pos, s1.pos, u1]));
      await p.click('#undo');
    }
    // ---- 3D 两层 -> 2D with a 2F item selected opens the 2F plan ----
    {
      await tap3('bed');
      await p.click('[data-view="2d"]');
      u = await ui3();
      check('3d: 两层 -> 2D with a 2F item: the 2F plan, item still selected', u.view === '2d' && u.mode === 'f2' && u.sel === 'bed', JSON.stringify(u));
    }
    // ---- a 多选 step undone in 3D selects one member (多选 stays off in 3D) ----
    {
      await p.click('[data-mode="f1"]');
      await p.evaluate(() => { const v = window.__dbg.viewer; v.setMulti(true); v.gids = ['dining-table', 'dining-chair-1']; v.applyGroup(); v.nudge(1, 0); });
      check('3d: (2D group nudged)', (await p.evaluate(() => window.__dbg.viewer.ui.group?.ids.length)) === 2);
      await p.click('[data-view="3d"]');
      await p.click('#undo');
      u = await p.evaluate(() => { const v = window.__dbg.viewer; return { multi: v.ui.multi, group: v.ui.group, sel: v.ui.sel?.id ?? null }; });
      check('3d: undo of a group step in 3D: one member selected, no group', !u.multi && !u.group && ['dining-table', 'dining-chair-1'].includes(u.sel), JSON.stringify(u));
      await p.keyboard.press('Delete');
      const left = await p.evaluate(() => ['dining-table', 'dining-chair-1'].filter(id => window.__dbg.itemGroups[id]));
      check('3d: Delete then removes only that item', left.length === 1 && !left.includes(u.sel), JSON.stringify(left));
      await p.click('#undo');
      check('3d: undo brings it back (no unsaved change left)', (await count()) === 0 && await p.evaluate(() => !!window.__dbg.itemGroups['dining-table'] && !!window.__dbg.itemGroups['dining-chair-1']));
    }
    await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

    // ======== phase 6 (audit): tap cycling, empty tap, Shift-drag, ray guard, soft redraw, hint / card place, walk, 2D Escape ========
    await load('f1'); await helpers(); await p.click('#edit');
    /** select the item by a tap from no selection (a tap on the selection itself would cycle to the item behind it) */
    const tapFresh = async id => { await p.evaluate(() => window.__dbg.viewer.selectItem(null)); return tap3(id); };
    // a screen point (in the free area: right of the panel, above the toolbar) by a predicate on its 3D pick
    const findPt = kind => p.evaluate(kind => {
      const v = window.__dbg.viewer;
      for (let y = 40; y < innerHeight - 160; y += 6) for (let x = 400; x < innerWidth - 30; x += 6) {
        const r = v.pick3D(x, y);
        if (kind === 'stack' ? r.items.length >= 2 && r.block?.id === r.items[0].userData.item.id : !r.items.length) return { x, y, ids: r.items.map(o => o.userData.item.id) };
      }
      return null;
    }, kind);
    // ---- edit mode: tapping the selection again cycles to the item behind it; tapping empty space deselects ----
    {
      await p.evaluate(() => window.__dbg.viewer.selectItem(null));
      const st = await findPt('stack');
      if (!st) check('3d: (a point with two stacked items)', false);
      else {
        await p.mouse.click(st.x, st.y);
        const a = (await ui3()).sel;
        await p.mouse.click(st.x, st.y);
        const b = (await ui3()).sel;
        check('3d: tap again on the selection cycles to the next stacked item', a === st.ids[0] && b === st.ids[1] && (await count()) === 0, JSON.stringify({ ids: st.ids, a, b }));
        for (let i = 2; i < st.ids.length; i++) await p.mouse.click(st.x, st.y);
        await p.mouse.click(st.x, st.y);
        check('3d: … and wraps around to the first', (await ui3()).sel === st.ids[0], JSON.stringify({ ids: st.ids, sel: (await ui3()).sel }));
      }
      const em = await findPt('empty');
      if (!em) check('3d: (an empty point)', false);
      else {
        await tapFresh('sofa');
        await p.mouse.click(em.x, em.y);
        u = await ui3();
        check('3d: edit mode: a tap on empty space deselects (no frame, no size card)', u.sel === null && !u.frame && !(await p.$('#selcard')), JSON.stringify(u));
      }
    }
    // ---- right / middle mouse release is never a tap (it pans / does nothing): 3D, edit off and on ----
    {
      await p.click('#edit'); // off
      await p.evaluate(() => window.__dbg.viewer.selectItem(null));
      const t = await p.evaluate(() => window.__t3.findTap('sofa'));
      for (const button of ['right', 'middle']) await p.mouse.click(t[0], t[1], { button });
      check('3d: edit off: right / middle click on the sofa does not select it', (await ui3()).sel === null);
      await p.click('#edit'); // on
      for (const button of ['right', 'middle']) await p.mouse.click(t[0], t[1], { button });
      check('3d: edit on: right / middle click on the sofa does not select it', (await ui3()).sel === null);
      await tapFresh('sofa');
      const s0 = await pose('sofa'), c0 = await cam();
      const s = await p.evaluate(() => window.__t3.findTap('sofa'));
      await p.mouse.move(s[0], s[1]); await p.mouse.down({ button: 'right' });
      for (let i = 1; i <= 5; i++) await p.mouse.move(s[0], s[1] - i * 10);
      await p.mouse.up({ button: 'right' });
      check('3d: a right-button drag on the selected sofa does not move it', sameV((await pose('sofa')).pos, s0.pos) && (await count()) === 0 && !(await ui3()).dragging, JSON.stringify(c0));
      await load('f1'); await helpers(); await p.click('#edit'); // camera back (the right drag may have panned)
    }
    // ---- Shift-drag in 3D: free (not on the 5 cm grid) ----
    {
      await tapFresh('sofa');
      const s0 = await pose('sofa');
      await p.keyboard.down('Shift');
      await drag3('sofa', [0, 0, -0.235]);
      await p.keyboard.up('Shift');
      const dz = (await pose('sofa')).pos[1] - s0.pos[1];
      check('3d: Shift-drag moves the sofa without snapping', Math.abs(dz + 0.235) < 0.04 && Math.abs(dz / 0.05 - Math.round(dz / 0.05)) > 1e-3 && (await count()) === 1, `dz ${dz.toFixed(4)}`);
      await p.click('#undo');
      check('3d: (Shift-drag undone)', sameV((await pose('sofa')).pos, s0.pos) && (await count()) === 0);
    }
    // ---- ray guard: during a drag, a pointer where the ray misses the grab plane (behind / grazing / too far) keeps the last pose ----
    {
      // a low camera (eye height, 5 m from the sofa on its +x side): the top of the screen looks above the horizon
      await p.evaluate(() => {
        const v = window.__dbg.viewer, c = window.__t3.box('sofa').getCenter(v.camera.position.clone());
        v.controls.target.copy(c); v.camera.position.set(c.x + 5, c.y + 1.6, c.z);
        v.camera.lookAt(c); v.camera.updateMatrixWorld(); window.__dbg.render(); // render: the walls fade for this camera
      });
      await tapFresh('sofa');
      const s0 = await pose('sofa');
      check('3d: (low camera: the sofa is selected)', (await ui3()).sel === 'sofa');
      await drag3('sofa', [0, 0, -0.3], { release: false }); await frameWait();
      const g1 = await p.evaluate(() => window.__dbg.itemGroups.sofa.position.toArray());
      // a screen point whose ray meets the grab plane at under 8°, behind the camera or farther than max(15 m, 2.5 × grab distance)
      const far = await p.evaluate(() => {
        const v = window.__dbg.viewer, g = v.drag2?.grab; if (!g) return null;
        const o = v.camera.position, gd = Math.hypot(g.p[0] - o.x, g.p[1] - o.y, g.p[2] - o.z), reach = Math.max(15, 2.5 * gd);
        for (let y = 2; y < innerHeight - 160; y += 4) for (let x = 400; x < innerWidth - 30; x += 40) {
          v.ray.setFromCamera(v.ndc(x, y), v.camera);
          const d = v.ray.ray.direction, dn = d.y, t = (g.p[1] - o.y) / dn;
          if (Math.abs(dn) < Math.sin(8 * Math.PI / 180) || !(t > 0) || t > reach) return { x, y };
        }
        return null;
      });
      const moved = g1[2] < (await p.evaluate(() => window.__dbg.viewer.store.pose('sofa').pos[1])) - 0.2; // live drag happened
      if (!far) check('3d: ray guard: a guarded screen point exists in the low view', false);
      else {
        await p.mouse.move(far.x, far.y); await frameWait();
        const g2 = await p.evaluate(() => window.__dbg.itemGroups.sofa.position.toArray());
        check('3d: ray guard: pointer above the horizon keeps the last pose (no jump)', moved && sameV(g1, g2) && g2.every(Number.isFinite), JSON.stringify({ far, moved, g1, g2 }));
      }
      await p.keyboard.press('Escape'); await p.mouse.up();
      check('3d: (guard drag cancelled)', sameV((await pose('sofa')).pos, s0.pos) && (await count()) === 0);
      await load('f1'); await helpers(); await p.click('#edit'); // the f1 camera again
    }
    // ---- soft mode redraws after a toolbar action and a drag move in 3D (frameloop "never": only on demand) ----
    {
      await tapFresh('sofa');
      await p.evaluate(() => {
        const r = window.__dbg.viewer.renderer; window.__rc = 0;
        if (!r.__wrapped) { const f = r.render.bind(r); r.render = (...a) => { window.__rc++; return f(...a); }; r.__wrapped = true; }
      });
      const fx0 = await p.evaluate(() => window.__dbg.viewer.frame3.group.children[0].position.x);
      await p.click('[data-nudge="r"]');
      const r1 = await p.evaluate(() => ({ rc: window.__rc, fx: window.__dbg.viewer.frame3.group.children[0].position.x, step: window.__dbg.viewer.ui.step }));
      check('3d: soft: a toolbar nudge redraws (and the frame follows the item)', r1.rc > 0 && Math.abs(r1.fx - fx0 - r1.step) < 1e-6, JSON.stringify({ fx0, ...r1 }));
      await p.click('#undo');
      await p.evaluate(() => { window.__rc = 0; });
      await drag3('sofa', [0, 0, -0.2], { release: false }); await frameWait();
      const rc = await p.evaluate(() => window.__rc);
      await p.keyboard.press('Escape'); await p.mouse.up();
      check('3d: soft: drag moves redraw', rc > 0, `renders ${rc}`);
    }
    // ---- the hint sits above the edit toolbar in 3D; the size card above the hint ----
    {
      await tapFresh('sofa');
      const r = await p.evaluate(() => {
        const R = s => document.querySelector(s)?.getBoundingClientRect();
        const h = R('#hint'), b = R('#editbar'), c = R('#selcard');
        return h && b && c && { id: document.querySelector('#selcard').dataset.id, hint: [h.top, h.bottom], bar: b.top, card: c.bottom };
      });
      check('3d: edit mode: the hint sits above the edit toolbar, the size card above the hint', !!r && r.id === 'sofa' && r.hint[1] <= r.bar + 1 && r.card <= r.hint[0] + 1, JSON.stringify(r));
    }
    // ---- walk mode: no frame, no size card, no edit toolbar; arrow keys walk, not nudge ----
    {
      await tapFresh('sofa');
      const s0 = await pose('sofa');
      await p.click('#walk');
      u = await ui3();
      check('3d: walk: the sofa stays selected but no 3D frame, no size card, no edit toolbar', !!(await p.evaluate(() => window.__dbg.viewer.ui.walk)) && u.sel === 'sofa' && !u.frame && !(await p.$('#selcard')) && !(await p.$('#editbar')), JSON.stringify(u));
      await p.keyboard.press('ArrowLeft');
      check('3d: walk: arrow keys do not nudge the selection', sameV((await pose('sofa')).pos, s0.pos) && (await count()) === 0);
      await p.keyboard.press('Escape');
      check('3d: (walk left)', !(await p.evaluate(() => window.__dbg.viewer.ui.walk)));
    }
    // ---- 2D: Escape cancels a drag; right / middle click is never a tap ----
    {
      await load('plan-f1-coffee-table'); await p.click('#edit');
      const k0 = await pose('coffee-table'), c = await centre('coffee-table'), s = await scr(c[0], c[1]);
      const x0 = Math.round(s.x), y0 = Math.round(s.y), dy = Math.round(0.3 * s.ppm);
      const gz0 = await p.evaluate(() => window.__dbg.itemGroups['coffee-table'].position.z);
      await p.mouse.move(x0, y0); await p.mouse.down();
      for (let i = 1; i <= 6; i++) await p.mouse.move(x0, y0 + Math.round(dy * i / 6));
      await frameWait();
      const mid = await p.evaluate(() => window.__dbg.itemGroups['coffee-table'].position.z);
      await p.keyboard.press('Escape');
      const g1 = await p.evaluate(() => ({ z: window.__dbg.itemGroups['coffee-table'].position.z, dragging: window.__dbg.viewer.ui.dragging }));
      await p.mouse.up();
      const sel = await p.evaluate(() => window.__dbg.viewer.ui.sel?.id ?? null);
      check('2d: Escape cancels a drag (moved live, back at the start, nothing stored, still selected)', mid - gz0 > 0.2 && Math.abs(g1.z - gz0) < 1e-9 && !g1.dragging && same(await pose('coffee-table'), k0) && (await count()) === 0 && sel === 'coffee-table', JSON.stringify({ gz0, mid, g1, sel }));
      await p.click('#edit'); // off
      await p.evaluate(() => window.__dbg.viewer.selectItem(null));
      for (const button of ['right', 'middle']) await p.mouse.click(x0, y0, { button });
      check('2d: edit off: right / middle click on an item does not select it', (await p.evaluate(() => window.__dbg.viewer.ui.sel)) === null);
      await p.mouse.click(x0, y0);
      check('2d: (left click still selects it)', (await p.evaluate(() => window.__dbg.viewer.ui.sel?.id)) === 'coffee-table');
    }
    await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

    // ---- phone held upright (390 × 844): the camera is ~29 m away; a touch drag still moves the sofa ----
    {
      const ph = await b.newPage({ viewport: { width: 390, height: 844 } });
      ph.on('pageerror', e => errs.push(String(e)));
      await ph.goto(site + query + '#f1'); await ph.waitForFunction(() => window.__rendered, null, { timeout: 30000 });
      await helpers(ph);
      const r = await ph.evaluate(async () => {
        const v = window.__dbg.viewer; v.setEdit(true); v.selectItem('sofa');
        const t = window.__t3.findTap('sofa'); if (!t) return null;
        const h = v.pick3D(t[0], t[1]).block.point, e = window.__t3.scr(h[0], h[1], h[2] - 0.3), p0 = v.store.pose('sofa');
        const el = document.querySelector('#app canvas');
        const ev = (type, cx, cy) => new PointerEvent(type, { pointerId: 31, pointerType: 'touch', isPrimary: true, clientX: cx, clientY: cy, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1 });
        el.dispatchEvent(ev('pointerdown', t[0], t[1]));
        for (let i = 1; i <= 6; i++) { el.dispatchEvent(ev('pointermove', t[0] + (e[0] - t[0]) * i / 6, t[1] + (e[1] - t[1]) * i / 6)); await new Promise(r => requestAnimationFrame(() => r())); }
        el.dispatchEvent(ev('pointerup', e[0], e[1]));
        const p1 = v.store.pose('sofa'), dist = v.camera.position.distanceTo(v.built.itemGroups.sofa.position);
        v.discardAll(); localStorage.clear();
        return { p0: p0.pos, p1: p1.pos, dist };
      });
      check('3d: phone: touch drag moves the sofa 30 cm with the camera far away', !!r && r.dist > 20 && Math.abs(r.p1[1] - r.p0[1] + 0.3) < 1e-6, JSON.stringify(r));
      if (out) await ph.screenshot({ path: `${out}/issue-39-3d-phone.png` });
      await ph.close();
    }
    await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });
  }

  check('no page errors',!errs.length, errs.slice(0, 5).join(' | '));
  await b.close();
});
if (failed) { console.log(`${failed} check(s) failed`); process.exitCode = 1; } else console.log('all checks passed');
