// E2E for the READ_ONLY build (issue #43), Playwright Firefox with ?soft:
//   node tools/readonlytest.mjs [screenshot dir]
// Prints one line per check ("ok" / "FAIL") and exits 1 when any check fails.
// Builds its own sites: the working tree is copied to a temp dir with one extra scheme (projects/aoyuan-loft/schemes/ro-test.json:
// furniture.json without one item, so 清单 对比 has a difference), then built twice there: READ_ONLY=true (the site under test)
// and unset (the control, which proves the seeded localStorage below is applied by an editable build).
// Seeded before load: autosaved edits of main (an added KALLAX), a newer saved base of ro-test (coffee table moved), a pending
// scheme in the local index, and autosaved edits of a scheme the site does not have (ro-gone: the orphan 下载改动 box).
// Read-only must: show none of 编辑 / the edit toolbar / 保存 / ⚙ 设置 / 复制改动 / 下载改动 / the deploy banner / 方案操作 /
// the orphan box / the storage warning; ignore every seeded key (bundled version shown) and leave localStorage unchanged;
// never fetch version.json or anything on github.com; keep 3D / 2D / 漫游, 清单 (下载 CSV, 对比), #scheme switching and the
// project switcher (#project: the copy unhides demo-studio so two projects are listed; demo-studio is also checked read-only).
import { firefox } from 'playwright-core';
import { build } from 'vite';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { withSite } from './preview.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = 'aoyuan-loft', SID = 'ro-test', SNAME = '只读测试方案';
const [out] = process.argv.slice(2);
if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failed++; };

// ---- the temp copy with an extra scheme, built read-only and editable ----
const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'readonlytest-'));
const SKIP = new Set(['node_modules', '.git', 'shots']);
fs.cpSync(root, tmp, { recursive: true, filter: src => { const rel = path.relative(root, src); const top = rel.split(path.sep)[0]; return !SKIP.has(top) && !top.startsWith('dist'); } });
fs.symlinkSync(path.join(root, 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
const furniture = JSON.parse(fs.readFileSync(path.join(root, 'projects', P, 'furniture.json'), 'utf8'));
const dropped = furniture.items.find(i => !i.locked && i.buy?.length && i.id !== 'coffee-table');
const scheme = { ...furniture, $schema: '../../../schema/furniture.schema.json', name: SNAME, items: furniture.items.filter(i => i !== dropped) };
fs.mkdirSync(path.join(tmp, 'projects', P, 'schemes'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'projects', P, 'schemes', SID + '.json'), JSON.stringify(scheme, null, 2) + '\n');
const ct = scheme.items.find(i => i.id === 'coffee-table');
// the hidden example is listed in the copy, so the project switcher (#project, ≥2 listed projects) shows
const demoProject = path.join(tmp, 'projects', 'demo-studio', 'project.json');
const demoJson = JSON.parse(fs.readFileSync(demoProject, 'utf8'));
delete demoJson.hidden;
fs.writeFileSync(demoProject, JSON.stringify(demoJson, null, 2) + '\n');

const site = async (readOnly, outDir) => {
  const prev = process.env.READ_ONLY;
  if (readOnly) process.env.READ_ONLY = ' TRUE '; else delete process.env.READ_ONLY; // also exercises the trim / any-case parsing
  try { await build({ root: tmp, configFile: path.join(tmp, 'vite.config.ts'), logLevel: 'warn', build: { outDir, emptyOutDir: true } }); }
  finally { if (prev === undefined) delete process.env.READ_ONLY; else process.env.READ_ONLY = prev; }
  return JSON.parse(fs.readFileSync(path.join(outDir, 'version.json'), 'utf8'));
};
const roDir = path.join(tmp, 'dist-ro'), edDir = path.join(tmp, 'dist-ed');
const roVer = await site(true, roDir), edVer = await site(false, edDir);
check('version.json: readOnly true on the READ_ONLY build', roVer.readOnly === true, JSON.stringify(roVer));
check('version.json: readOnly false on the default build', edVer.readOnly === false, JSON.stringify(edVer));

// ---- the seeds ----
const future = new Date(Date.now() + 3600e3).toISOString();
const kallax = { ...JSON.parse(JSON.stringify(furniture.items.find(i => i.id === 'kallax-1'))), id: 'kallax-ro', name: '只读测试柜', pos: [0.5, 3] };
const movedScheme = JSON.parse(JSON.stringify(scheme));
movedScheme.items.find(i => i.id === 'coffee-table').pos[0] = ct.pos[0] + 0.25;
const SEED = {
  [`interior-design:v2:${P}:edits`]: JSON.stringify({ version: 2, moves: {}, deleted: {}, added: { [kallax.id]: { item: kallax, from: 'kallax-1' } } }),
  [`interior-design:v2:${P}~${SID}:saved`]: JSON.stringify({ furniture: movedScheme, commitSha: 'seeded', committerDate: future, savedAt: Date.now() }),
  [`interior-design:v2:${P}:schemes`]: JSON.stringify({ pending: { 'ro-pending': { name: '本机新方案', commitSha: 'seeded2', committerDate: future, savedAt: Date.now() } }, deleted: {} }),
  [`interior-design:v2:${P}~ro-gone:edits`]: JSON.stringify({ version: 2, moves: {}, deleted: {}, added: { 'kallax-gone': { item: { ...kallax, id: 'kallax-gone' }, from: 'kallax-1' } } }),
  'interior-design:github-token': 'github_pat_seeded',
};

async function run(dir, readOnly) {
  const tag = readOnly ? 'read-only' : 'editable';
  await withSite(dir, async url => {
    const b = await firefox.launch();
    const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    const thirdParty = [];
    await ctx.route(u => !u.href.startsWith(url.replace(/\/interior-design\/$/, '')), route => { thirdParty.push(route.request().url()); return route.abort(); }); // no third-party calls
    const versionReqs = [];
    await ctx.route('**/version.json*', route => { versionReqs.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sha: 'bundle', date: '2000-01-01T00:00:00Z' }) }); });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    const ready = () => p.waitForFunction(() => window.__rendered && window.__dbg?.viewer, null, { timeout: 30000 });
    const open = async q => { await p.goto(url + '?soft&p=' + P + q); await ready(); };
    const shot = async name => { if (out) await p.screenshot({ path: `${out}/${tag}-${name}.png` }); };
    const dump = () => p.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    const has = sel => p.$(sel).then(Boolean);
    const pose = id => p.evaluate(id => window.__dbg.viewer.store.pose(id), id);
    const count = () => p.evaluate(() => window.__dbg.viewer.store.getSnapshot().count);
    const schemeOpts = () => p.$$eval('#scheme option', os => os.map(o => o.value));

    await open('');
    await p.evaluate(seed => { localStorage.clear(); for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v); }, SEED);
    const before = await dump();
    await p.reload(); await ready();
    await shot('main');

    if (readOnly) {
      // #save and #deploy-status would be absent here anyway (edit mode / a tracked save); "version.json never fetched" below covers DeployStatus
      for (const [sel, what] of [['#edit', '编辑'], ['#editbar', 'edit toolbar'], ['#save', '保存'], ['#save-settings', '⚙ 设置'], ['#copy-changes', '复制改动'], ['#deploy-status', 'deploy banner'], ['#orphan-edits', 'orphan box']])
        check(`${tag}: no ${what} (${sel})`, !(await has(sel)));
      check(`${tag}: autosaved edits of main ignored`, (await count()) === 0 && !(await p.evaluate(() => !!window.__dbg.viewer.store.item('kallax-ro'))));
      check(`${tag}: no notes / storage warning`, !(await has('#editnotes')), await p.textContent('#editnotes').catch(() => ''));
      const opts = await schemeOpts();
      check(`${tag}: #scheme lists main + ${SID} only (no 方案操作, no pending scheme)`, JSON.stringify(opts) === JSON.stringify(['main', SID]), JSON.stringify(opts));
      check(`${tag}: no optgroup in #scheme`, !(await has('#scheme optgroup')));
      await p.evaluate(() => window.__dbg.viewer.setEdit(true));
      check(`${tag}: viewer.setEdit(true) is a no-op`, !(await p.evaluate(() => window.__dbg.viewer.getSnapshot().edit)));
    } else {
      check(`${tag} (control): 编辑 shown`, await has('#edit'));
      check(`${tag} (control): autosaved edits of main applied`, (await count()) === 1 && await p.evaluate(() => !!window.__dbg.viewer.store.item('kallax-ro')));
      const opts = await schemeOpts();
      check(`${tag} (control): #scheme has the pending scheme and 方案操作`, opts.includes('ro-pending') && opts.includes('create'), JSON.stringify(opts));
    }

    // views
    await p.click('[data-view="2d"]');
    check(`${tag}: 2D plan`, await p.evaluate(() => window.__dbg.viewer.getSnapshot().view === '2d'));
    await shot('plan');
    if (readOnly) {
      await p.click('[data-view="3d"]');
      await p.click('#walk');
      check(`${tag}: 漫游`, await p.evaluate(() => window.__dbg.viewer.getSnapshot().walk));
      await p.keyboard.press('Escape');
      await p.click('[data-view="3d"]');
    }

    // 清单: 下载 CSV and 对比
    await p.click('#shop');
    const dl = p.waitForEvent('download', { timeout: 10000 }).catch(() => null);
    await p.click('#shop-csv');
    const file = await dl;
    check(`${tag}: 清单 下载 CSV`, !!file && /\.csv$/.test(file.suggestedFilename()), file?.suggestedFilename());
    const cmpOpts = await p.$$eval('#shop-compare option', os => os.map(o => o.value));
    check(`${tag}: 清单 对比 offers ${SID}`, cmpOpts.includes(SID), JSON.stringify(cmpOpts));
    if (cmpOpts.includes(SID)) {
      await p.selectOption('#shop-compare', SID);
      check(`${tag}: 对比 shows a difference (${dropped.id} only in main)`, Number(await p.getAttribute('#shop-compare-diff', 'data-diff')) !== 0);
    }
    await shot('list');
    await p.click('#shop-close');

    // switching schemes with #scheme
    await Promise.all([p.waitForURL(u => new URL(u).searchParams.get('s') === SID, { timeout: 15000 }), p.selectOption('#scheme', SID)]);
    await ready();
    const ctPose = await pose('coffee-table');
    check(`${tag}: #scheme switched to ${SID}`, (await p.$eval('#scheme', s => s.value)) === SID && await p.evaluate(n => document.body.textContent.includes(n), SNAME));
    if (readOnly) check(`${tag}: ${SID} shows the bundled version (newer saved base ignored)`, Math.abs(ctPose.pos[0] - ct.pos[0]) < 1e-6, JSON.stringify(ctPose.pos));
    else check(`${tag} (control): ${SID} opens from the newer saved base`, Math.abs(ctPose.pos[0] - ct.pos[0] - 0.25) < 1e-6, JSON.stringify(ctPose.pos));
    await shot('scheme');

    // a scheme the site does not have, with autosaved edits on this device
    await open('&s=ro-gone');
    if (readOnly) check(`${tag}: ?s=ro-gone has no orphan 下载改动 box`, !(await has('#orphan-edits')) && !(await has('#orphan-download')));
    else check(`${tag} (control): ?s=ro-gone shows the orphan box`, await has('#orphan-edits'));
    await shot('orphan');

    // the project switcher (shown: the copy lists demo-studio too) and the other project
    await open('');
    const projOpts = await p.$$eval('#project option', os => os.map(o => o.value)).catch(() => []);
    check(`${tag}: #project lists ${P} + demo-studio`, JSON.stringify(projOpts) === JSON.stringify([P, 'demo-studio']), JSON.stringify(projOpts));
    if (projOpts.includes('demo-studio')) {
      await Promise.all([p.waitForURL(u => new URL(u).searchParams.get('p') === 'demo-studio', { timeout: 15000 }), p.selectOption('#project', 'demo-studio')]);
      await ready();
      check(`${tag}: #project switched to demo-studio`, (await p.$eval('#project', s => s.value)) === 'demo-studio' && !new URL(p.url()).searchParams.has('s'), p.url());
      if (readOnly) {
        for (const [sel, what] of [['#edit', '编辑'], ['#editbar', 'edit toolbar'], ['#save', '保存'], ['#save-settings', '⚙ 设置'], ['#copy-changes', '复制改动'], ['#deploy-status', 'deploy banner'], ['#orphan-edits', 'orphan box'], ['#editnotes', 'notes / storage warning'], ['#scheme optgroup', '方案操作']])
          check(`${tag}: demo-studio has no ${what} (${sel})`, !(await has(sel)));
        check(`${tag}: demo-studio keeps #scheme`, await has('#scheme'));
      } else check(`${tag} (control): demo-studio shows 编辑`, await has('#edit'));
      await shot('project-demo');
    }

    if (readOnly) {
      const after = await dump();
      check(`${tag}: localStorage unchanged`, JSON.stringify(after) === JSON.stringify(before), JSON.stringify(Object.keys(after)));
      check(`${tag}: version.json never fetched`, versionReqs.length === 0, versionReqs.join(' '));
      const gh = thirdParty.filter(u => /^https?:\/\/([^/]+\.)?github(usercontent)?\.com\//.test(u));
      check(`${tag}: no requests to api.github.com / github.com (a token is seeded)`, gh.length === 0, gh.join(' '));
    }
    check(`${tag}: no page / console errors`, !errs.length, errs.slice(0, 3).join(' | '));
    await b.close();
  });
}

try {
  await run(roDir, true);
  await run(edDir, false);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
