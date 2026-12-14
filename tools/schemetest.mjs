// E2E for 多方案 (several furniture layouts per house), Playwright Firefox against the built site with ?soft:
//   node tools/schemetest.mjs [dist dir | site URL] [screenshot dir]   (no site: builds the fixture site, preview.mjs siteArgs)
// Prints one line per check ("ok" / "FAIL") and exits 1 when any check fails.
// api.github.com and version.json are mocked with page routes (an in-memory repo built from the JSON files on disk; since issue
// #46 every action commits to the branch editor/<project> and its PR, which is never merged, so created / deleted schemes stay
// pending / tombstoned on this device; the in-memory files are the editor branch's, main is the files on disk). Covers: the dropdown without a token
// (actions disabled with a hint); 另存为新方案 (PUT without sha, $schema + name, the new scheme opens from its saved base before
// the deploy with the hash kept, the source's edits cleared); the created file passes check.ts; ?s switching keeps the hash and
// autosaved edits stay per scheme; 清单 对比; 改名 (dropdown shows the new name before the deploy); 下载改动 carries the scheme id;
// 删除 (unsaved edits counted in the confirm, DELETE with the sha, keys removed, hidden, back to main); create after delete gets a
// new sid with no stale edits; ?s=<deleted> with leftover edits on this device -> note + 下载改动 / 丢弃; 复制改动 on a scheme names
// it; 保存 on a scheme with a 409 (another device changed the file) -> retried with the new sha, both changes kept; no token on a
// scheme (删除 disabled too); ?s=<unknown> -> main + note; a pending scheme whose saved base is gone -> main + note.
import { firefox } from 'playwright-core';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { siteArgs, withSite } from './preview.mjs';
import { formatJson } from '../src/format.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = 'aoyuan-loft';
const FILES = ['catalog/ikea.json', 'catalog/prefabs.json', 'catalog/materials.json', ...['project', 'house', 'furniture'].map(k => `projects/${P}/${k}.json`)];
const FUR = `projects/${P}/furniture.json`;
const GOOD = 'github_pat_good';
const b64 = s => Buffer.from(s, 'utf8').toString('base64');

const { target, out, dataRoot } = await siteArgs(process.argv.slice(2), 'schemetest'); // default: the fixture site; dataRoot = the files it was built from
if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failed++; };

// ---- the fake repo: the editor branch's files (it starts as a copy of main), its ref and PRs ----
const BRANCH = `editor/${P}`;
const repo = new Map(FILES.map((f, i) => [f, { text: fs.readFileSync(path.join(dataRoot, f), 'utf8'), sha: 'blob' + i }]));
const reqs = [], prs = [];
let branchExists = false, branchOwn = 0;
let commits = 0;
/** one-shot hook on the next PUT (path -> a status to answer with instead, or nothing to go on) */
let onPut = null;

await withSite(target, async site => {
  const b = await firefox.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await ctx.route('https://api.github.com/**', async route => {
    const req = route.request(), u = new URL(req.url());
    const json = (status, v) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(v) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, PUT, DELETE, POST, PATCH' } });
    if (req.headers()['authorization'] !== `Bearer ${GOOD}`) return json(401, { message: 'Bad credentials' });
    if (u.pathname === '/repos/counterall/interior-design') return json(200, {});
    const r = u.pathname.replace('/repos/counterall/interior-design', ''), method = req.method();
    const prJson = x => ({ number: x.number, html_url: `https://github.com/counterall/interior-design/pull/${x.number}`, state: 'open', merged_at: null, mergeable_state: 'clean', head: { sha: 'b' + commits } });
    if (r === '/git/ref/heads/main') return json(200, { object: { sha: 'main0' } });
    if (r === `/git/ref/heads/${BRANCH}`) return branchExists ? json(200, { object: { sha: 'b' + commits } }) : json(404, { message: 'Not Found' });
    if (r === '/git/refs' && method === 'POST') { branchExists = true; return json(201, {}); }
    if (r.startsWith('/compare/')) return json(200, { ahead_by: branchOwn, behind_by: 0 });
    if (r === '/pulls' && method === 'GET') return json(200, prs.map(prJson));
    if (r === '/pulls' && method === 'POST') {
      const body = JSON.parse(req.postData());
      if (body.head !== BRANCH) return json(422, { message: 'Validation Failed' }); // the permission check
      prs.push({ number: prs.length + 1, body }); return json(201, prJson(prs.at(-1)));
    }
    if (/^\/pulls\/\d+$/.test(r)) return json(200, prJson({ number: Number(r.split('/')[2]) }));
    const m = u.pathname.match(/^\/repos\/counterall\/interior-design\/contents\/(.+)$/);
    const p = m && decodeURIComponent(m[1]), f = p && repo.get(p);
    const body = req.postData() ? JSON.parse(req.postData()) : undefined;
    reqs.push({ method: req.method(), path: p, body, ref: u.searchParams.get('ref') });
    const commit = () => (branchOwn++, { commit: { sha: 'c0ffee' + ++commits, committer: { date: new Date(Date.now() + 3600e3).toISOString().replace(/\.\d+Z$/, 'Z') } } });
    if (req.method() === 'GET') {
      if (f) return json(200, { type: 'file', encoding: 'base64', content: b64(f.text), sha: f.sha });
      const kids = [...repo.keys()].filter(k => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'));
      if (kids.length) return json(200, kids.map(k => ({ type: 'file', name: k.slice(p.length + 1), path: k })));
      return json(404, { message: 'Not Found' });
    }
    if (req.method() === 'DELETE') {
      if (!f) return json(404, { message: 'Not Found' });
      if (body.sha !== f.sha) return json(409, { message: 'sha mismatch' });
      repo.delete(p); return json(200, commit());
    }
    if (onPut) { const h = onPut; onPut = null; const s = h(p); if (s) return json(s, { message: 'sha mismatch' }); }
    if (!body.sha) { if (f) return json(422, { message: 'sha wasn\'t supplied' }); } else if (!f || body.sha !== f.sha) return json(409, { message: 'sha mismatch' });
    const c = commit();
    repo.set(p, { text: Buffer.from(body.content, 'base64').toString('utf8'), sha: 'blob-new' + commits });
    return json(200, { content: {}, ...c });
  });
  await ctx.route('**/version.json*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sha: 'bundle', date: '2000-01-01T00:00:00Z' }) }));
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  const ready = () => p.waitForFunction(() => window.__rendered && window.__dbg?.viewer, null, { timeout: 30000 });
  const open = async (q, hash) => { await p.goto(site + '?soft&p=' + P + q + '#' + hash); await p.reload(); await ready(); };
  const shot = async name => { if (out) await p.screenshot({ path: `${out}/${name}.png` }); };
  const text = async sel => (await p.textContent(sel))?.trim() ?? null;
  const count = () => p.evaluate(() => window.__dbg.viewer.store.getSnapshot().count);
  const pose = id => p.evaluate(id => window.__dbg.viewer.store.pose(id), id);
  const nudge = async (id, k, n = 1) => { await p.evaluate(id => window.__dbg.viewer.selectItem(id), id); for (let i = 0; i < n; i++) await p.click(`[data-nudge="${k}"]`); };
  const options = () => p.$$eval('#scheme option', os => os.map(o => ({ v: o.value, t: o.textContent, d: o.disabled })));
  const sidOf = () => p.evaluate(() => new URLSearchParams(location.search).get('s'));
  const choose = async v => { await p.selectOption('#scheme', v); };
  const go = async v => { await Promise.all([p.waitForEvent('load'), choose(v)]); await ready(); };
  const store = () => p.evaluate(() => Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const editOn = async () => { if (!(await p.evaluate(() => window.__dbg.viewer.getSnapshot().edit))) await p.click('#edit'); };

  await open('', 'plan-f1');
  await p.evaluate(() => localStorage.clear());
  await open('', 'plan-f1');

  // ---- no token: switch only, actions disabled with a hint ----
  const o0 = await options();
  check('dropdown: 主方案 selected, the only scheme', (await p.inputValue('#scheme')) === 'main' && o0[0].t === '主方案' && o0.filter(o => !['create', 'rename', 'delete'].includes(o.v)).length === 1, JSON.stringify(o0));
  check('no token: 另存为 / 改名 disabled, no 删除 for main', o0.find(o => o.v === 'create')?.d && o0.find(o => o.v === 'rename')?.d && !o0.some(o => o.v === 'delete'));
  check('no token: the hint names the token', (await p.getAttribute('#scheme optgroup', 'label'))?.includes('需要 GitHub token'));
  await shot('scheme-no-token');

  // ---- 另存为新方案 from main with one unsaved edit ----
  await p.evaluate(tok => localStorage.setItem('interior-design:github-token', tok), GOOD);
  await p.click('#edit');
  const s0 = await pose('sofa');
  await nudge('sofa', 'r', 5); // 5 cm right
  const s1 = await pose('sofa');
  await p.focus('#scheme'); // re-reads the token
  check('with a token: actions enabled', (await options()).filter(o => ['create', 'rename'].includes(o.v)).every(o => !o.d));
  await choose('create');
  await p.waitForSelector('#scheme-name');
  check('另存为: the dialog counts the unsaved edits', (await text('#schemebox'))?.includes('1 处未保存改动'), await text('#schemebox'));
  await p.fill('#scheme-name', '主方案');
  await p.click('#scheme-ok');
  check('另存为: a name already used is refused', (await text('#scheme-name-error'))?.includes('已经有'));
  await shot('scheme-create-dialog');
  await p.fill('#scheme-name', '沙发靠窗');
  await Promise.all([p.waitForEvent('load'), p.click('#scheme-ok')]);
  await ready();
  const put = reqs.find(r => r.method === 'PUT');
  const sidA = await sidOf();
  check('另存为: one PUT without sha to schemes/<sid>.json', !!put && !put.body.sha && put.path === `projects/${P}/schemes/${sidA}.json` && /^s-[a-z0-9]+$/.test(sidA || ''), JSON.stringify({ path: put?.path, sha: put?.body?.sha, sidA }));
  check(`另存为: on ${BRANCH} (reads too), and a PR opened with the commit message as its body`, put.body.branch === BRANCH && reqs.filter(q => q.method === 'GET' && q.ref).every(q => q.ref === BRANCH) && prs.length === 1 && prs[0].body.body === put.body.message && prs[0].body.base === 'main');
  const fileA = JSON.parse(repo.get(put.path).text);
  check('另存为: name, $schema rewritten, the edit included', fileA.name === '沙发靠窗' && fileA.$schema === '../../../schema/scheme.schema.json' && near(fileA.items.find(i => i.id === 'sofa').pos[0], s1.pos[0]));
  check('另存为: main\'s furniture.json untouched', repo.get(FUR).text === fs.readFileSync(path.join(dataRoot, FUR), 'utf8'));
  check('the new scheme opens before the deploy (hash kept)', (await p.evaluate(() => location.hash)) === '#plan-f1' && (await p.inputValue('#scheme')) === sidA && near((await pose('sofa')).pos[0], s1.pos[0]) && (await count()) === 0);
  check('… listed as pending', (await options()).find(o => o.v === sidA)?.t === '沙发靠窗（PR 待合并）');
  check('… banner: 已提交到 PR #1', (await text('#deploy-status span')) === '已提交到 PR #1 · 合并后生效', await text('#deploy-status span'));
  const ls = await store();
  check('… pending in the index + saved base under <pid>~<sid>', !!JSON.parse(ls[`interior-design:v2:${P}:schemes`]).pending[sidA] && !!ls[`interior-design:v2:${P}~${sidA}:saved`]);
  check('… the source\'s unsaved edits are cleared', ls[`interior-design:v2:${P}:edits`] === undefined);
  await shot('scheme-created');

  // ---- the created file passes check.ts ----
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'schemetest-'));
  fs.cpSync(path.join(dataRoot, 'catalog'), path.join(tmp, 'catalog'), { recursive: true });
  fs.cpSync(path.join(dataRoot, 'projects', P), path.join(tmp, 'projects', P), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'projects', P, 'schemes'), { recursive: true });
  fs.writeFileSync(path.join(tmp, put.path), repo.get(put.path).text);
  const ck = spawnSync(process.execPath, ['check.ts', '--root', tmp], { cwd: root, encoding: 'utf8' });
  check('the created file passes npm run check', ck.status === 0 && ck.stdout.includes('方案「沙发靠窗」'), (ck.stderr || '').slice(0, 200));
  fs.rmSync(tmp, { recursive: true, force: true });

  // ---- autosave per scheme; ?s switching keeps the hash ----
  await p.evaluate(() => { location.hash = 'plan-f2'; });
  await editOn();
  const bed0 = await pose('bed');
  await nudge('bed', 'l', 2);
  const bedA = await pose('bed');
  check('an edit on the new scheme', (await count()) === 1);
  await go('main');
  check('switch to main: no ?s, hash kept', (await sidOf()) === null && (await p.evaluate(() => location.hash)) === '#plan-f2');
  check('main: its own state (sofa and bed at the repo place, 0 edits)', (await count()) === 0 && near((await pose('sofa')).pos[0], s0.pos[0]) && near((await pose('bed')).pos[0], bed0.pos[0]));
  await editOn();
  await nudge('bed', 'r', 1);
  check('an edit on main', (await count()) === 1);
  await go(sidA);
  check('back to the scheme: its edit, not main\'s', (await count()) === 1 && near((await pose('bed')).pos[0], bedA.pos[0]) && near((await pose('sofa')).pos[0], s1.pos[0]) && (await p.evaluate(() => location.hash)) === '#plan-f2');
  const ls2 = await store();
  check('edits stored per scheme', !!ls2[`interior-design:v2:${P}:edits`] && !!ls2[`interior-design:v2:${P}~${sidA}:edits`]);

  // ---- 清单 对比 (the scheme drops one of the 2 bedside tables: one HATTASEN less) ----
  await editOn();
  await p.evaluate(() => { const v = window.__dbg.viewer; v.selectItem('bedside'); v.deleteSel(); });
  await p.click('#shop');
  check('清单: 对比 lists the other scheme', (await p.$$eval('#shop-compare option', os => os.map(o => o.textContent))).includes('主方案（仓库版本）'));
  await p.selectOption('#shop-compare', 'main');
  const totalA = await text('#shop-total'), totalMain = await text('#shop-compare-total'), diff = await text('#shop-compare-diff');
  const money = t => Number(t.replace(/[^\d.-]/g, ''));
  const rows = await p.$$eval('#shop-compare-rows li', ls => ls.map(l => l.getAttribute('data-cmp') + ' ' + l.textContent));
  check('对比: the other\'s 要买合计, a negative difference = the two totals', money(totalMain) > money(totalA) && (await text('#shop-compare-result')).includes('当前方案少') && Math.abs(money(totalMain) - money(diff) - money(totalA)) < 0.01, JSON.stringify({ totalA, totalMain, diff }));
  check('对比: the product whose quantity differs', rows.length === 1 && rows[0].startsWith('hattasen-bedside-table|buy') && rows[0].includes('当前 1') && rows[0].includes(' 2'), rows.join('; '));
  await shot('scheme-compare');
  await p.click('#shop-close');

  // ---- 下载改动 names the scheme ----
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#download-changes')]);
  const dj = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  check('下载改动: file name and "scheme"', dl.suggestedFilename().startsWith(`${P}-${sidA}-改动-`) && dj.scheme === sidA, dl.suggestedFilename());

  // ---- 改名 ----
  const shaRename = repo.get(put.path).sha;
  await editOn();
  await choose('rename');
  await p.waitForSelector('#scheme-name');
  check('改名: prefilled with the name', (await p.inputValue('#scheme-name')) === '沙发靠窗');
  await p.fill('#scheme-name', '沙发靠窗 B');
  await Promise.all([p.waitForEvent('load'), p.click('#scheme-ok')]);
  await ready();
  const rput = reqs.filter(r => r.method === 'PUT').at(-1);
  check('改名: PUT with the sha', rput.path === put.path && rput.body.sha === shaRename && JSON.parse(repo.get(put.path).text).name === '沙发靠窗 B');
  check('改名: the dropdown shows it before the deploy; the edits are kept', (await options()).find(o => o.v === sidA)?.t === '沙发靠窗 B（PR 待合并）' && (await count()) === 2);

  // ---- 删除 ----
  await choose('delete');
  await p.waitForSelector('#scheme-delete-ok');
  check('删除: the confirm counts the unsaved edits', (await text('#scheme-delete-edits'))?.includes('2 处未保存改动'));
  await shot('scheme-delete');
  const shaBefore = repo.get(put.path).sha;
  await Promise.all([p.waitForEvent('load'), p.click('#scheme-delete-ok')]);
  await ready();
  const del = reqs.find(r => r.method === 'DELETE');
  check('删除: DELETE with the sha, on the editor branch, same PR', del?.path === put.path && del.body.sha === shaBefore && del.body.branch === BRANCH && !repo.has(put.path) && prs.length === 1);
  const ls3 = await store();
  check('删除: back on main, scheme hidden', (await sidOf()) === null && !(await options()).some(o => o.v === sidA));
  check('删除: its keys are gone, tombstone stored', !ls3[`interior-design:v2:${P}~${sidA}:edits`] && !ls3[`interior-design:v2:${P}~${sidA}:saved`] && !!JSON.parse(ls3[`interior-design:v2:${P}:schemes`]).deleted[sidA]);
  check('删除: main keeps its own edit', (await count()) === 1);

  // ---- create again: a new sid, no stale edits ----
  await p.evaluate(() => window.__dbg.viewer.discardAll());
  await choose('create');
  await p.fill('#scheme-name', '沙发靠窗');
  await Promise.all([p.waitForEvent('load'), p.click('#scheme-ok')]);
  await ready();
  const sidB = await sidOf();
  check('create after delete: a new sid', !!sidB && sidB !== sidA, `${sidA} -> ${sidB}`);
  check('… no stale edits', (await count()) === 0);

  // ---- ?s=<deleted> with leftover edits on this device ----
  await p.evaluate(([k, e]) => localStorage.setItem(k, e), [`interior-design:v2:${P}~${sidA}:edits`, JSON.stringify(dj)]);
  await open(`&s=${sidA}`, 'plan-f1');
  check('?s=<deleted>: main opens with a note', (await sidOf()) === sidA && (await p.inputValue('#scheme')) === 'main' && (await text('#editnotes'))?.includes('方案「沙发靠窗 B」已删除'));
  check('… and offers its edits', (await text('#orphan-edits'))?.includes('2 处未保存改动'));
  await shot('scheme-orphan');
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#orphan-download')]);
  check('… 下载改动 gives them with the scheme id', JSON.parse(fs.readFileSync(await dl2.path(), 'utf8')).scheme === sidA);
  await p.click('#orphan-discard');
  check('… 丢弃 removes them', (await p.evaluate(k => localStorage.getItem(k), `interior-design:v2:${P}~${sidA}:edits`)) === null);

  // ---- 复制改动 on a scheme names it (text head + the JSON's "scheme") ----
  const pathB = `projects/${P}/schemes/${sidB}.json`;
  await open(`&s=${sidB}`, 'plan-f1');
  await editOn();
  const t0 = await pose('coffee-table');
  await nudge('coffee-table', 'r', 1);
  const t1 = await pose('coffee-table');
  await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
  await p.click('#copy-changes');
  await p.waitForSelector('#copybox textarea', { timeout: 5000 });
  const ct = await p.inputValue('#copybox textarea');
  let ctJson = null;
  try { ctJson = JSON.parse(ct.slice(ct.indexOf('\n{') + 1)); } catch { /* checked below */ }
  check('复制改动 on a scheme: the head names it, the JSON carries its id', ct.split('\n')[0].includes('（方案「沙发靠窗」）') && ctJson?.scheme === sidB && !!ctJson?.moves?.['coffee-table'], ct.slice(0, 120));
  await shot('scheme-copy-changes');
  await p.click('#copybox button');

  // ---- 保存 on a scheme while another device changed its file: 409 -> read again, PUT with the new sha ----
  const shaB0 = repo.get(pathB).sha, nPut = reqs.filter(r => r.method === 'PUT').length;
  let bedTheirs = null;
  onPut = fp => {
    // another device moves the bed in the same scheme file just before our PUT lands
    const f = JSON.parse(repo.get(fp).text), bed = f.items.find(i => i.id === 'bed');
    bed.pos = [bed.pos[0] + 0.1, bed.pos[1]]; bedTheirs = bed.pos[0];
    repo.set(fp, { text: formatJson(f), sha: 'blob-other-device' });
    return 409;
  };
  await Promise.all([p.waitForEvent('load'), p.click('#save')]);
  await ready();
  const sputs = reqs.filter(r => r.method === 'PUT').slice(nPut), fileB = JSON.parse(repo.get(pathB).text);
  check('保存 on a scheme, 409 once: retried, the second PUT uses the new sha', sputs.length === 2 && sputs.every(r => r.path === pathB) && sputs[0].body.sha === shaB0 && sputs[1].body.sha === 'blob-other-device', JSON.stringify(sputs.map(r => [r.path, r.body.sha])));
  check('… commit message names the scheme', /^编辑器保存（方案「沙发靠窗」）：1 处改动\n\n移动 /.test(sputs[1]?.body.message ?? ''), sputs[1]?.body.message.split('\n')[0]);
  check('… the file has our move and theirs, name and $schema kept; main untouched',
    near(fileB.items.find(i => i.id === 'coffee-table').pos[0], t1.pos[0]) && near(fileB.items.find(i => i.id === 'bed').pos[0], bedTheirs) && fileB.name === '沙发靠窗'
    && fileB.$schema === '../../../schema/scheme.schema.json' && repo.get(FUR).text === fs.readFileSync(path.join(dataRoot, FUR), 'utf8'));
  const ls4 = await store();
  check('… reload: still the scheme, 0 edits, the saved place; saved base under <pid>~<sid>, its edits key gone',
    (await sidOf()) === sidB && (await count()) === 0 && near((await pose('coffee-table')).pos[0], t1.pos[0]) && !near(t0.pos[0], t1.pos[0])
    && near((await pose('bed')).pos[0], bedTheirs) && !!ls4[`interior-design:v2:${P}~${sidB}:saved`] && !ls4[`interior-design:v2:${P}~${sidB}:edits`]);

  // ---- no token on a scheme: every action disabled (删除 shown but disabled) ----
  await p.evaluate(() => localStorage.removeItem('interior-design:github-token'));
  await p.focus('#scheme');
  const o1 = await options();
  check('no token on a scheme: 另存为 / 改名 / 删除 disabled, hint shown', ['create', 'rename', 'delete'].every(v => o1.find(o => o.v === v)?.d) && (await p.getAttribute('#scheme optgroup', 'label'))?.includes('需要 GitHub token'), JSON.stringify(o1));
  await shot('scheme-no-token-on-scheme');
  await p.evaluate(tok => localStorage.setItem('interior-design:github-token', tok), GOOD);

  // ---- ?s=<unknown>: main + note, nothing offered ----
  await open('&s=s-nope', 'plan-f1');
  check('?s=<unknown>: main opens with a note, no edits offered', (await p.inputValue('#scheme')) === 'main' && (await text('#editnotes'))?.includes('没有找到方案「s-nope」') && !(await p.$('#orphan-edits')), await text('#editnotes'));

  // ---- a pending scheme whose saved base is gone (cleared / expired): main + note, still listed ----
  await p.evaluate(k => localStorage.removeItem(k), `interior-design:v2:${P}~${sidB}:saved`);
  await open(`&s=${sidB}`, 'plan-f1');
  check('pending scheme without its saved base: main opens with a note', (await p.inputValue('#scheme')) === 'main' && (await count()) === 0 && (await text('#editnotes'))?.includes('方案「沙发靠窗」还没有出现在网站上，已打开主方案'), await text('#editnotes'));
  check('… still listed as pending', (await options()).find(o => o.v === sidB)?.t === '沙发靠窗（PR 待合并）');
  await shot('scheme-pending-no-base');

  check('no page errors', !errs.filter(e => !/WebGL|webgl/.test(e)).length, errs.join(' | ').slice(0, 300));
  await b.close();
});
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
