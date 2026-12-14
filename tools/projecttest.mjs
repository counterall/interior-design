// E2E for 多项目 (phase 5), Playwright Firefox against the built site with ?soft:
//   node tools/projecttest.mjs [dist dir | site URL] [screenshot dir]   (no site: the fixture site, preview.mjs siteArgs; a dist dir is served with vite preview in this process)
// The hidden one-floor example (?p=demo-studio): no floor buttons, no 移到 2F, no ghost outline, #plan-f2 / #f2 / setMode(f2)
// fall back to 1F, an unknown #walk- spot starts at entry,
// walk buttons from house.json, autosave key / CSV / 下载改动 names use its id, the 清单 row link keeps ?p. Then: no ?p opens
// the default project (no dropdown: one listed project), an unknown ?p opens the default with a note.
// Prints ok / FAIL per check; exits 1 on any FAIL.
import { firefox } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { siteArgs, withSite } from './preview.mjs';

const { target, out, dataRoot } = await siteArgs(process.argv.slice(2), 'projecttest'); // default: the fixture site; dataRoot = the files it was built from
const json = rel => JSON.parse(fs.readFileSync(path.join(dataRoot, rel), 'utf8'));
const demo = { project: json('projects/demo-studio/project.json'), house: json('projects/demo-studio/house.json'), furniture: json('projects/demo-studio/furniture.json') };
const loft = { project: json('projects/aoyuan-loft/project.json'), house: json('projects/aoyuan-loft/house.json') };

if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failed++; };

await withSite(target, async site => {
  const b = await firefox.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort()); // no third-party calls
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('dialog', d => d.accept());
  const load = async (query, hash = '') => {
    await p.goto(site + query + (hash ? '#' + hash : '')); await p.reload();
    await p.waitForFunction(() => window.__rendered && window.__dbg?.viewer, null, { timeout: 30000 });
  };
  const shot = async name => { if (out) await p.screenshot({ path: `${out}/${name}.png` }); };
  const texts = sel => p.$$eval(sel, els => els.map(e => e.textContent.trim()));

  // ---- the demo: one floor, its own title / description / walk buttons ----
  await load('?soft&p=demo-studio');
  await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });
  await load('?soft&p=demo-studio');
  check('demo: page title from house.json meta.title', (await p.title()) === demo.house.meta.title, await p.title());
  check('demo: panel title, no project dropdown (one listed project)', (await p.textContent('.panel h1 .titles > span'))?.trim() === demo.house.meta.title && !(await p.$('#project')));
  check('demo: description from house.json meta.description', (await p.textContent('.panel p'))?.trim() === demo.house.meta.description);
  check('demo: no floor buttons (两层 / 只看 1F / 只看 2F)', (await p.$$('[data-mode]')).length === 0);
  const spots = Object.entries(demo.house.walkSpots).filter(([, s]) => s.label);
  check('demo: walk buttons = the labelled spots, in file order', JSON.stringify(await texts('[data-spot]')) === JSON.stringify(spots.map(([, s]) => s.label)), (await texts('[data-spot]')).join(' / '));
  check('demo: labels off when the page opens (#54)', await p.evaluate(() => { const v = window.__dbg.viewer; return !v.ui.labels && !v.built.G.labels1.visible; }));
  await p.click('#labels');
  check('demo: 标签 turns the 1F labels on in the 3D overview', await p.evaluate(() => { const G = window.__dbg.viewer.built.G; return G.labels1.visible && G.labels1.children.length > 0; }));
  await shot('demo-3d');
  await p.click('#walk');
  check('demo: 第一人称漫游 starts at entry', await p.evaluate(() => window.__dbg.viewer.ui.walk && window.__dbg.viewer.ui.spot === 'entry'));
  // the soft renderer's WebGL hint replaces the walk hint: drop the soft flag for one snapshot to read the walk hint itself
  const walkHint = async () => { await p.evaluate(() => { const v = window.__dbg.viewer; v.soft = false; v.emit(); }); const t = await p.textContent('#hint'); await p.evaluate(() => { const v = window.__dbg.viewer; v.soft = true; v.emit(); }); return t; };
  const hint = await walkHint();
  check('demo: walk hint without the stairs sentence', hint.includes('前后') && !hint.includes('楼梯'), hint);
  await p.click('#walk');

  // ---- 2D: #plan-f2 falls back to 1F, no ghost outline ----
  await load('?soft&p=demo-studio', 'plan-f2');
  check('demo: #plan-f2 shows the 1F plan', await p.evaluate(() => { const v = window.__dbg.viewer; return v.ui.view === '2d' && v.ui.mode === 'f1' && v.lv2() === 1; }));
  check('demo: no ghost outline of another floor', !(await p.$('#plan2d [data-ghost]')) && !(await p.textContent('#plan2d')).includes('虚线'));
  await shot('demo-plan');
  // labels in the 2D plan (#54): the SVG draws no label text on load, all of this floor's labels after 标签, off again after a reload
  const planLabels = () => p.evaluate(() => {
    const v = window.__dbg.viewer, want = v.built.labelSprites.filter(sp => sp.userData.level === v.lv2() && sp.userData.text).map(sp => String(sp.userData.text));
    const drawn = new Set([...document.querySelectorAll('#plan2d text')].map(t => t.textContent));
    return { want, drawn: want.filter(t => drawn.has(t)) };
  });
  let pl = await planLabels();
  check('demo: 2D plan has labels to draw', pl.want.length > 0, String(pl.want.length));
  check('demo: 2D plan draws no label text on load (#54)', pl.drawn.length === 0, pl.drawn.join(' / '));
  await p.click('#labels');
  pl = await planLabels();
  check('demo: 标签 draws every 1F label in the 2D plan', pl.drawn.length === pl.want.length, `${pl.drawn.length}/${pl.want.length}`);
  await shot('demo-plan-labels');
  await load('?soft&p=demo-studio', 'f2');
  check('demo: labels off again after a reload (not remembered)', await p.evaluate(() => !window.__dbg.viewer.ui.labels));
  check('demo: #f2 shows the f1 view', await p.evaluate(() => window.__dbg.viewer.ui.mode === 'f1'));
  await p.evaluate(() => window.__dbg.viewer.setMode('f2'));
  check('demo: setMode(f2) stays on f1 (one floor)', await p.evaluate(() => window.__dbg.viewer.ui.mode === 'f1' && window.__dbg.viewer.built.G.f1.visible));
  const anyItem = demo.furniture.items[0].id;
  await load('?soft&p=demo-studio', `plan-f2-${anyItem}`);
  check(`demo: #plan-f2-${anyItem} opens the 1F plan with the item selected`, await p.evaluate(id => { const v = window.__dbg.viewer; return v.ui.view === '2d' && v.ui.mode === 'f1' && v.ui.sel?.id === id; }, anyItem));
  await load('?soft&p=demo-studio', 'walk-no-such-spot');
  check('demo: #walk-<unknown spot> starts at entry', await p.evaluate(() => window.__dbg.viewer.ui.walk && window.__dbg.viewer.ui.spot === 'entry'));

  // ---- editor: no 移到 2F, generic 添加 text, autosave under demo-studio ----
  const item = demo.furniture.items.find(i => !i.locked && !i.mount).id;
  await load('?soft&p=demo-studio', `plan-f1-${item}`);
  await p.click('#edit');
  check(`demo: ${item} selected in edit mode`, await p.evaluate(id => window.__dbg.viewer.ui.sel?.id === id, item) && !!(await p.$('#editbar .sel')));
  check('demo: no 移到 2F button', !(await p.$('#move-level')));
  await p.click('#add');
  check('demo: 添加 picker says 添加到视图中央 (no floor)', (await p.textContent('#add-picker .muted'))?.trim() === '添加到视图中央：', await p.textContent('#add-picker .muted'));
  await p.click('#add');
  await p.evaluate(() => window.__dbg.viewer.moveSelToLevel(2));
  check('demo: moveSelToLevel(2) does nothing', await p.evaluate(id => window.__dbg.viewer.store.pose(id).level === 1 && window.__dbg.viewer.store.getSnapshot().count === 0, item));
  await p.keyboard.press('Shift+ArrowRight');
  const keys = await p.evaluate(() => Object.keys(localStorage));
  check('demo: autosave key is interior-design:v2:demo-studio:edits (nothing under aoyuan-loft)', keys.includes('interior-design:v2:demo-studio:edits') && !keys.some(k => k.includes('aoyuan-loft')), keys.join(', '));
  await shot('demo-edit');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#download-changes')]);
  check('demo: 下载改动 file name starts with demo-studio-改动-', /^demo-studio-改动-\d{8}-\d{4}\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());

  // ---- 清单: no 按楼层 (按物件 instead), CSV name, a row opens the plan and keeps ?p ----
  await p.click('#edit'); // leave edit mode (the edit stays autosaved)
  await p.click('#shop');
  check('demo: 清单 has 按物件 instead of 按楼层', JSON.stringify(await texts('#shoplist [data-shop-mode]')) === JSON.stringify(['按商品', '按物件']));
  check('demo: 清单 rows without floor names', !(await p.textContent('#shoplist tbody')).match(/[12]F /), (await p.textContent('#shoplist tbody')).slice(0, 80));
  const [csv] = await Promise.all([p.waitForEvent('download'), p.click('#shop-csv')]);
  check('demo: CSV name demo-studio-清单.csv', csv.suggestedFilename() === 'demo-studio-清单.csv', csv.suggestedFilename());
  const csvText = fs.readFileSync(await csv.path(), 'utf8');
  check('demo: CSV header says 物件 (no 楼层)', csvText.split('\r\n')[0].includes('"物件"') && !csvText.includes('楼层'));
  await p.click('[data-shop-mode="floor"]');
  check('demo: 按物件 has no 1F / 2F header', !(await texts('#shoplist tr.floor')).some(t => /^[12]F/.test(t)));
  await shot('demo-list');
  const row = await p.$('#shoplist tr.pick');
  const rowId = (await row.getAttribute('data-row')).split('|')[0];
  await row.click();
  check('demo: tap a row: 1F plan with the item, URL keeps ?p=demo-studio', await p.evaluate(id => { const v = window.__dbg.viewer; return v.ui.view === '2d' && v.ui.sel?.id === id && new URLSearchParams(location.search).get('p') === 'demo-studio' && location.hash === `#plan-f1-${id}`; }, rowId), await p.evaluate(() => location.search + location.hash));
  await p.reload();
  await p.waitForFunction(() => window.__rendered && window.__dbg?.viewer, null, { timeout: 30000 });
  check('demo: after a reload the same project and the item are shown', await p.evaluate(id => window.__dbg.layout.meta.title.startsWith('示例') && window.__dbg.viewer.ui.sel?.id === id, rowId));
  await p.evaluate(() => { window.__dbg.viewer.discardAll(); localStorage.clear(); });

  // ---- the default project, an unknown id, ?p=soft-x ----
  await load('?soft');
  check('no ?p: the default project (aoyuan-loft)', (await p.title()) === loft.house.meta.title && !!(await p.$('[data-mode="f2"]')));
  check('no ?p: no project dropdown (demo-studio is hidden)', !(await p.$('#project')));
  await p.click('#walk');
  const loftHint = await walkHint();
  check('default: the walk hint mentions the stairs', loftHint.includes('楼梯可以走上去'), loftHint);
  await p.click('#walk');
  check('default: walk buttons from house.json labels', JSON.stringify(await texts('[data-spot]')) === JSON.stringify(Object.values(loft.house.walkSpots).filter(s => s.label).map(s => s.label)));
  await load('?soft&p=no-such-house');
  check('unknown ?p: the default project with a note naming the id', (await p.title()) === loft.house.meta.title && (await p.textContent('#editnotes'))?.includes('no-such-house'), await p.textContent('#editnotes'));
  await shot('unknown-project');
  // ?p=soft-x vs ?soft: unit-tested (tests/projects.test.ts, wantSoft); this Firefox has no WebGL and falls back to soft anyway

  check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  await b.close();
});
if (failed) { console.log(`${failed} FAILED`); process.exit(1); }
console.log('all ok');
