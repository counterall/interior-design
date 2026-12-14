// E2E for the 清单 (phase 3), Playwright Firefox against the built site with ?soft:
// --project <id> (default aoyuan-loft) changes only the URL, storage keys and file paths: the checks use the loft's items.
//   node tools/listtest.mjs [dist dir | site URL] [screenshot dir]   (no site: builds the fixture site, preview.mjs siteArgs)
// Prints one line per check ("ok" / "FAIL") and exits 1 when any check fails.
// The expected totals are computed from the JSON files with src/shopping.ts (never hard-coded), so later price fixes don't break it.
// Opens 清单 in 3D, checks the total, rows and budget bar, 按楼层 + tapping a row (selects the item in the 2D plan), deletes an
// item in the 2D editor (total drops by its price, 「含未保存的改动」, undo brings it back), the CSV download (BOM, CRLF,
// header, totals), print media (canvas + panel hidden, list shown), a phone viewport and the phone-only panel fold on view taps (#54).
import { firefox } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { projectArg, siteArgs, withSite } from './preview.mjs';
import { shoppingList, money, toCsv, CSV_HEADER } from '../src/shopping.ts';

// the checks use the default project's furniture (aoyuan-loft); --project only changes the URL and the files the totals come from
const { args, project: projectId, query } = projectArg(process.argv.slice(2));
const { target, out, dataRoot } = await siteArgs(args, 'listtest'); // default: the fixture site; dataRoot = the files it was built from
const json = rel => JSON.parse(fs.readFileSync(path.join(dataRoot, rel), 'utf8'));
const ikea = json('catalog/ikea.json'), furniture = json(`projects/${projectId}/furniture.json`), project = json(`projects/${projectId}/project.json`);
const expected = shoppingList(furniture.items, { ikea });
const price = id => ikea.products.find(p => p.id === id)?.price;

if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failed++; };

await withSite(target, async site => {
  const b = await firefox.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('dialog', d => d.accept());
  const load = async hash => {
    await p.goto(site + query + '#' + hash); await p.reload();
    await p.waitForFunction(() => window.__rendered, null, { timeout: 30000 });
  };
  const shot = async name => { if (out) await p.screenshot({ path: `${out}/${name}.png` }); };
  const text = sel => p.textContent(sel).then(t => t?.trim() ?? null);

  await load('all');
  await p.evaluate(() => localStorage.clear());
  await load('all');

  // ---- open in 3D: totals from the JSON files ----
  await p.click('#shop');
  check('清单 opens in 3D', await p.isVisible('#shoplist'));
  check('要买合计 = the JSON files\' total', (await text('#shop-total')) === money(expected.totals.buy), `${await text('#shop-total')} vs ${money(expected.totals.buy)}`);
  check('已有 total', (await text('#shop-owned')) === money(expected.totals.owned));
  const unp = await p.$('#shop-unpriced');
  check('未定价 count', expected.totals.unpriced ? (await unp?.textContent())?.includes(`未定价 ${expected.totals.unpriced} 件`) : !unp, await unp?.textContent());
  check('one row per product (按商品)', (await p.$$('#shoplist tbody tr')).length === expected.byProduct.length);
  const budgetTxt = await text('#shop-budget');
  check('budget bar: 要买 / 预算', budgetTxt?.includes(`预算 ${money(project.budget)}`), budgetTxt);
  check('budget bar red only when over budget', (await p.$eval('#shop-budget', e => e.classList.contains('over'))) === expected.totals.buy > project.budget);
  check('no 含未保存的改动 note without edits', !(await p.$('#shoplist .sedits')));
  if (expected.totals.dates) check('价格截至 date shown', (await text('#shoplist .sfoot')).includes('价格截至'));
  await shot('list-3d');

  // ---- CSV download ----
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#shop-csv')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  const lines = csv.slice(1).split('\r\n');
  check('CSV: file name', dl.suggestedFilename() === `${project.id}-清单.csv`, dl.suggestedFilename());
  check('CSV: BOM + CRLF + header', csv.startsWith('﻿') && lines[0] === CSV_HEADER.map(h => `"${h}"`).join(',') && !/[^\r]\n/.test(csv));
  check('CSV: one line per row + totals', lines.length === expected.byProduct.length + 4, String(lines.length));
  check('CSV: 要买合计 line', lines.includes(`"要买合计","","","","${expected.totals.buy}","","",""`), lines[lines.length - 3]);

  // ---- print media: only the list ----
  await p.emulateMedia({ media: 'print' });
  const vis = sel => p.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; }, sel);
  check('print: canvas and panel hidden, list shown', !(await vis('#app')) && !(await vis('.panel')) && (await vis('#shoplist')) && !(await p.isVisible('#shop-csv')));
  await shot('list-print');
  await p.emulateMedia({ media: 'screen' });
  check('screen again: canvas back', await vis('#app'));

  // ---- 按楼层 + tap a row -> 2D plan with the item selected ----
  await p.click('[data-shop-mode="floor"]');
  const floorRows = await p.$$('#shoplist tr.pick');
  check('按楼层: one row per buy line', floorRows.length === expected.byFloor.reduce((n, f) => n + f.rows.length, 0));
  check('按楼层: 1F and 2F headers', (await p.$$eval('#shoplist tr.floor', r => r.map(x => x.textContent.slice(0, 2)))).join() === expected.byFloor.map(f => `${f.level}F`).join());
  await shot('list-floor');
  await p.click('#shoplist tr[data-row^="poang|"]');
  check('tap a row: list closes, 2D plan on 2F with the item selected', await p.evaluate(() => { const v = window.__dbg.viewer; return v.ui.view === '2d' && v.ui.mode === 'f2' && v.ui.sel?.id === 'poang' && !document.querySelector('#shoplist') && location.hash === '#plan-f2-poang'; }));

  // ---- delete in the editor: total drops by its price, undo brings it back ----
  await load('plan-f1-dining-chair-1');
  await p.click('#edit');
  const chair = price('lisabo-chair');
  if (!chair) check('lisabo-chair has a price (the delete checks need one)', false);
  await p.click('#delete');
  check('the chair is deleted', await p.evaluate(() => !window.__dbg.viewer.store.has('dining-chair-1')));
  await p.click('#shop');
  check('total drops by the chair\'s price', (await text('#shop-total')) === money(expected.totals.buy - chair), `${await text('#shop-total')} vs ${money(expected.totals.buy - chair)}`);
  check('含未保存的改动 note', (await text('#shoplist .sedits'))?.startsWith('含未保存的改动'));
  await shot('list-edited');
  await p.click('#shop-close');
  await p.click('#undo');
  await p.click('#shop');
  check('undo: the total is back', (await text('#shop-total')) === money(expected.totals.buy));
  check('undo: no unsaved note', !(await p.$('#shoplist .sedits')));
  // live update while open: delete with the list open (Delete key acts on the selection)
  await p.evaluate(() => { window.__dbg.viewer.selectItem('dining-chair-1'); window.__dbg.viewer.deleteSel(); });
  await p.waitForFunction(t => document.querySelector('#shop-total')?.textContent !== t, money(expected.totals.buy), { timeout: 3000 });
  check('updates live while open', (await text('#shop-total')) === money(expected.totals.buy - chair));
  // keys don't reach the plan while the list is open; Esc closes it
  await p.keyboard.press('Control+z');
  check('Ctrl+Z ignored while the list is open', await p.evaluate(() => !window.__dbg.viewer.store.has('dining-chair-1')));
  await p.keyboard.press('Escape');
  check('Esc closes the list', !(await p.$('#shoplist')));
  await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

  // ---- CSV content: every cell equals toCsv() of the expected rows (by product, then 按楼层) ----
  await load('all');
  await p.click('#shop');
  const csvOf = async () => { const [d] = await Promise.all([p.waitForEvent('download'), p.click('#shop-csv')]); return fs.readFileSync(await d.path(), 'utf8'); };
  const csvP = await csvOf();
  check('CSV (按商品): every cell as computed from the JSON files', csvP === toCsv(expected.byProduct, expected.totals),
    csvP.split('\r\n').find((l, i) => l !== toCsv(expected.byProduct, expected.totals).split('\r\n')[i]));
  await p.click('[data-shop-mode="floor"]');
  const floorRowsExp = expected.byFloor.flatMap(f => f.rows), csvF = await csvOf();
  check('CSV (按楼层): one line per buy line, as computed', csvF === toCsv(floorRowsExp, expected.totals),
    csvF.split('\r\n').find((l, i) => l !== toCsv(floorRowsExp, expected.totals).split('\r\n')[i]));
  // 打印 calls window.print()
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await p.click('#shop-print');
  check('打印 calls window.print()', (await p.evaluate(() => window.__printed)) === 1);
  await p.keyboard.press('Escape');

  // ---- 2D plan (no edit mode): the list opens over the plan ----
  await load('plan-f1');
  await p.click('#shop');
  check('清单 opens in 2D', (await p.isVisible('#shoplist')) && (await p.evaluate(() => window.__dbg.viewer.ui.view === '2d')));
  check('2D: the list is on top of the plan', await p.evaluate(() => {
    const r = document.querySelector('#shoplist').getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
    return !!e?.closest('#shoplist');
  }));
  check('2D: same total as in 3D', (await text('#shop-total')) === money(expected.totals.buy));
  await shot('list-2d');
  await p.click('#shop-close');

  // ---- an old localStorage draft (Edits v2) whose added KALLAX has the old buy lines, plus an added owned chair ----
  const repoItem = id => JSON.parse(JSON.stringify(furniture.items.find(i => i.id === id)));
  const oldKallax = { ...repoItem('kallax-1'), id: 'kallax-3', name: '音乐墙柜 2', pos: [0.5, 3], buy: [{ product: 'kallax-77x77' }, { product: 'kallax-door-insert', qty: 4 }] };
  const ownedChair = { ...repoItem('dining-chair-1'), id: 'dining-chair-9', name: '旧餐椅', pos: [3.2, 3], buy: [{ product: 'lisabo-chair', status: 'owned' }] };
  const seed = async added => {
    await p.evaluate(([k, v]) => localStorage.setItem(k, v), [`interior-design:v2:${project.id}:edits`,
      JSON.stringify({ version: 2, moves: {}, deleted: {}, added: Object.fromEntries(added.map(a => [a.item.id, a])) })]);
    await load('all');
  };
  await seed([{ item: oldKallax, from: 'kallax-1' }, { item: ownedChair, from: 'dining-chair-1' }]);
  const seededExp = shoppingList([...furniture.items, { ...oldKallax, buy: [{ product: 'kallax-77x77-doors' }] }, ownedChair], { ikea });
  check('old KALLAX draft: loads without a note', !(await p.$('#editnotes')) && !errs.length, (await p.textContent('#editnotes').catch(() => '')) || errs[0]);
  check('old KALLAX draft: the added item is in the scene, migrated', await p.evaluate(() => JSON.stringify(window.__dbg.viewer.store.item('kallax-3')?.buy) === '[{"product":"kallax-77x77-doors"}]'));
  await p.click('#shop');
  const kRow = await p.$('#shoplist tr[data-row="kallax-77x77-doors|buy"] td:nth-child(2)');
  check('old KALLAX draft: the list counts 3 KALLAX 77×77 with doors', (await kRow?.textContent()) === '3', await kRow?.textContent());
  check('old KALLAX draft: 要买合计 includes the migrated KALLAX', (await text('#shop-total')) === money(seededExp.totals.buy), `${await text('#shop-total')} vs ${money(seededExp.totals.buy)}`);
  const ownedRow = '#shoplist tr[data-row="lisabo-chair|owned"]';
  check('owned: a separate greyed 已有 row', await p.$eval(ownedRow, e => e.classList.contains('owned') && getComputedStyle(e.querySelector('td')).color === 'rgb(154, 158, 165)' && e.querySelector('.tag')?.textContent === '已有').catch(() => false));
  check('owned: 已有 total = the chair\'s price', (await text('#shop-owned')) === money(seededExp.totals.owned) && seededExp.totals.owned === chair, await text('#shop-owned'));
  check('owned: the unsaved note counts the 2 added items', (await text('#shoplist .sedits')) === '含未保存的改动（2 处）', await text('#shoplist .sedits'));
  await p.$eval(ownedRow, e => e.scrollIntoView({ block: 'center' }));
  await shot('list-owned-kallax-draft');
  await p.click('#shop-close');

  // ---- over budget: an added item buying enough chairs to pass the budget turns the bar red ----
  const many = Math.ceil((project.budget - expected.totals.buy) / chair) + 5;
  const bulk = { ...repoItem('dining-chair-1'), id: 'dining-chair-10', name: '一堆椅子', pos: [3.2, 3.5], buy: [{ product: 'lisabo-chair', qty: many }] };
  await seed([{ item: bulk, from: 'dining-chair-1' }]);
  await p.click('#shop');
  const overExp = shoppingList([...furniture.items, bulk], { ikea }).totals.buy;
  const over = await p.$eval('#shop-budget', e => ({ cls: e.classList.contains('over'), bar: getComputedStyle(e.querySelector('.bar div')).backgroundColor, w: e.querySelector('.bar div').style.width, txt: e.textContent }));
  check('over budget: red bar, full width, 超出 amount', over.cls && over.bar === 'rgb(212, 42, 42)' && over.w === '100%' && over.txt.includes(`超出 ${money(overExp - project.budget)}`), JSON.stringify(over));
  await shot('list-over-budget');
  await p.click('#shop-close');
  await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

  // ---- phone viewport: full-screen list, opens from the folded panel ----
  await p.setViewportSize({ width: 390, height: 844 });
  await load('all');
  await p.click('#shop');
  const box = await p.$eval('#shoplist', e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
  check('phone: the list fills the screen', box[0] === 0 && box[1] === 0 && box[2] === 390 && Math.abs(box[3] - 844) < 2, box.join());
  check('phone: CSV / print buttons visible', (await p.isVisible('#shop-csv')) && (await p.isVisible('#shop-print')));
  await shot('list-phone');

  // ---- phone: a tap on the view folds the open panel; a tap inside the panel does not (#54) ----
  await p.click('#shop-close');
  const folded = () => p.$eval('.panel', e => e.classList.contains('folded'));
  // a point whose topmost element is inside #app (the canvas), clear of the panel, hint and size card
  const viewPoint = () => p.evaluate(() => {
    for (let y = innerHeight - 120; y > 40; y -= 20) for (let x = innerWidth - 10; x > 10; x -= 20) {
      const el = document.elementFromPoint(x, y);
      if (el && el.closest('#app')) return [x, y];
    }
    return null;
  });
  check('phone: the panel starts folded', await folded());
  await p.click('#fold');
  check('phone: 展开 opens the panel', !(await folded()));
  await p.click('.panel', { position: { x: 4, y: 4 } });
  check('phone: a tap inside the panel keeps it open', !(await folded()));
  await p.click('#shop');
  await p.click('#shoplist', { position: { x: 20, y: 300 } });
  await p.click('#shop-close');
  check('phone: taps in 清单 keep the panel open', !(await folded()));
  let pt = await viewPoint();
  check('phone: found a point on the 3D view', !!pt, String(pt));
  if (pt) { await p.mouse.click(pt[0], pt[1]); check('phone: a tap on the 3D view folds the panel', await folded()); }
  await shot('panel-phone-folded');
  if (await folded()) await p.click('#fold');
  await p.evaluate(() => window.__dbg.viewer.setView('2d'));
  check('phone: the panel is open again before the 2D tap', !(await folded()));
  pt = await viewPoint();
  if (pt) { await p.mouse.click(pt[0], pt[1]); check('phone: a tap on the 2D plan folds the panel', await folded()); } else check('phone: found a point on the 2D plan', false);
  // the folding tap is not swallowed: a tap on a 1F item in the 2D plan folds the panel AND selects the item
  await p.click('#fold');
  await p.evaluate(() => window.__dbg.viewer.selectItem(null));
  check('phone: nothing selected before the item tap', await p.evaluate(() => !window.__dbg.viewer.ui.sel));
  // the open panel covers the phone plan from side to side: pan the plan so the dining table sits between the panel and the hint
  const itemPt = await p.evaluate(() => {
    const v = window.__dbg.viewer, rec = v.built.records['dining-table'];
    if (!rec) return null;
    const [cx, cz] = rec.item.pos, [, y0] = v.P(cx, cz), [, y1] = v.P(cx, cz + 1), k = y1 - y0;
    const top = document.querySelector('.panel').getBoundingClientRect().bottom, bottom = document.querySelector('#hint').getBoundingClientRect().top;
    const dz = ((top + bottom) / 2 - y0) / k;
    v.ortho.position.z -= dz; v.controls2.target.z -= dz; v.controls2.update(); v.ortho.updateMatrixWorld();
    const [x, y] = v.P(cx, cz), el = document.elementFromPoint(x, y);
    return el?.closest('#app') ? { id: rec.item.id, x, y } : { miss: el?.id || el?.tagName, x, y, top, bottom };
  });
  check('phone: the dining table is on the 2D plan clear of the panel', !!itemPt?.id, JSON.stringify(itemPt));
  if (itemPt?.id) {
    await p.mouse.click(itemPt.x, itemPt.y);
    const selId = await p.evaluate(() => window.__dbg.viewer.ui.sel?.id ?? null);
    check('phone: the same tap folds the panel and selects the item (event not swallowed)', (await folded()) && selId === itemPt.id, `folded=${await folded()} sel=${selId} (aimed at ${itemPt.id})`);
    await shot('panel-phone-2d-tap-selects');
  }
  await p.evaluate(() => window.__dbg.viewer.setView('3d'));
  // taps on the edit toolbar and the walk pad keep the panel open
  if (await folded()) await p.click('#fold');
  await p.click('#edit');
  check('phone: the edit toolbar is shown', await p.isVisible('#editbar'));
  await p.click('#editbar', { position: { x: 4, y: 4 } });
  check('phone: a tap on the edit toolbar keeps the panel open', !(await folded()));
  await p.click('#edit');
  if (await folded()) await p.click('#fold');
  await p.evaluate(() => window.__dbg.viewer.enterWalk(window.__dbg.viewer.startSpot));
  check('phone: the walk pad is shown', await p.isVisible('#walkpad'));
  await p.click('#walkpad > *');
  check('phone: a tap on the walk pad keeps the panel open', !(await folded()));
  await p.evaluate(() => window.__dbg.viewer.exitWalk());

  // ---- wide screen: a click on the view keeps the panel open ----
  await p.setViewportSize({ width: 1280, height: 800 });
  await load('all');
  check('wide: the panel starts open', !(await folded()));
  await p.mouse.click(900, 400);
  check('wide: a click on the 3D view keeps the panel open', !(await folded()));

  check('no page / console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
});

if (failed) { console.log(`${failed} check(s) failed`); process.exitCode = 1; } else console.log('all checks passed');
