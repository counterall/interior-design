// E2E for 保存到 GitHub + 下载改动 (phase 4a), Playwright Firefox against the built site with ?soft:
// --project <id> (default aoyuan-loft) changes only the URL, storage keys and file paths: the checks use the loft's items.
//   node tools/savetest.mjs <dist dir | site URL> [screenshot dir]
// Prints one line per check ("ok" / "FAIL") and exits 1 when any check fails.
// api.github.com and the site's version.json are mocked with page routes (an in-memory repo built from the JSON files on disk), so
// no token or network is needed. Covers: 保存 without a token opens ⚙ 保存设置; a bad token (401) and a good one; 忘记 token; 下载改动
// (file name + content = the Edits v2 JSON); an error message (403 on the PUT); a save (PUT body: path, sha, branch, message,
// UTF-8 content); the reload that follows (saved positions, 0 unsaved edits, saved base in localStorage); 网站更新中… -> 已上线 ✓
// when version.json flips; a conflict (dialog lists the item, 下载冲突的改动 = only that entry, 只保存其余 commits the rest); a network
// error; 仓库里已经有这些改动了 (no PUT, edits kept); saved base rules at load with a seeded localStorage (newer: used + the 10-min
// failure banner with the Actions link; > 24 h: bundled file + note; failing crossCheck: bundled file + note; older: dropped).
import { firefox } from 'playwright-core';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { projectArg, withSite } from './preview.mjs';
import { formatJson } from '../src/format.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// the checks use the default project's furniture (aoyuan-loft); --project only changes the URL, paths and storage keys
const { args, project, query } = projectArg(process.argv.slice(2));
const FILES = ['catalog/ikea.json', 'catalog/prefabs.json', 'catalog/materials.json', ...['project', 'house', 'furniture'].map(k => `projects/${project}/${k}.json`)];
const FUR = `projects/${project}/furniture.json`;
const GOOD = 'github_pat_good', BAD = 'github_pat_bad';
const b64 = s => Buffer.from(s, 'utf8').toString('base64');

const [target = 'dist', out] = args;
if (out) fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); if (!ok) failed++; };

// ---- the fake repo ----
const repo = new Map(FILES.map((f, i) => [f, { text: fs.readFileSync(path.join(root, f), 'utf8'), sha: 'blob' + i }]));
const puts = [];
let commits = 0, failNextPut = 0, delayPut = 0, lastCommit = null, live = false, abortNext = false;
const bundled = JSON.parse(repo.get(FUR).text); // what dist/ was built with
const setFurniture = fn => { const f = JSON.parse(repo.get(FUR).text); fn(f); repo.set(FUR, { text: formatJson(f), sha: 'blob-other' + Date.now() }); };

await withSite(target, async site => {
  const b = await firefox.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await ctx.route('https://api.github.com/**', async route => {
    const req = route.request(), u = new URL(req.url()), auth = req.headers()['authorization'];
    const json = (status, v, headers = {}) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', ...headers }, body: JSON.stringify(v) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, PUT' } });
    if (abortNext) { abortNext = false; return route.abort('internetdisconnected'); }
    if (auth !== `Bearer ${GOOD}`) return json(401, { message: 'Bad credentials' });
    if (u.pathname === '/repos/counterall/interior-design') return json(200, { full_name: 'counterall/interior-design' });
    const m = u.pathname.match(/^\/repos\/counterall\/interior-design\/contents\/(.+)$/);
    const p = m && decodeURIComponent(m[1]), f = p && repo.get(p);
    if (!f) return json(404, { message: 'Not Found' });
    if (req.method() === 'GET') return json(200, { type: 'file', encoding: 'base64', content: b64(f.text).replace(/(.{60})/g, '$1\n'), sha: f.sha });
    const body = JSON.parse(req.postData());
    puts.push({ path: p, body });
    if (delayPut) { const ms = delayPut; delayPut = 0; await new Promise(r => setTimeout(r, ms)); }
    if (failNextPut) { const s = failNextPut; failNextPut = 0; return json(s, { message: 'Resource not accessible by personal access token' }); }
    if (body.sha !== f.sha) return json(409, { message: 'sha mismatch' });
    commits++;
    lastCommit = { sha: 'c0ffee' + commits, date: new Date(Date.now() + 3600e3 * commits).toISOString().replace(/\.\d+Z$/, 'Z') }; // newer than the bundle
    repo.set(p, { text: Buffer.from(body.content, 'base64').toString('utf8'), sha: 'blob-new' + commits });
    return json(200, { content: {}, commit: { sha: lastCommit.sha, committer: { date: lastCommit.date } } });
  });
  await ctx.route('**/version.json*', route => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify(live && lastCommit ? lastCommit : { sha: 'bundle', date: '2000-01-01T00:00:00Z' }) }));
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('dialog', d => d.accept());
  const ready = () => p.waitForFunction(() => window.__rendered && window.__dbg?.viewer, null, { timeout: 30000 });
  const load = async hash => { await p.goto(site + query + '#' + hash); await p.reload(); await ready(); };
  const shot = async name => { if (out) await p.screenshot({ path: `${out}/${name}.png` }); };
  const text = async sel => (await p.textContent(sel))?.trim() ?? null;
  const pose = id => p.evaluate(id => window.__dbg.viewer.store.pose(id), id);
  const count = () => p.evaluate(() => window.__dbg.viewer.store.getSnapshot().count);
  const nudge = async (id, k, n = 1) => { await p.evaluate(id => window.__dbg.viewer.selectItem(id), id); for (let i = 0; i < n; i++) await p.click(`[data-nudge="${k}"]`); };
  const repoItem = id => JSON.parse(repo.get(FUR).text).items.find(i => i.id === id);
  const near = (a, b) => Math.abs(a - b) < 1e-6;

  await load('plan-f1');
  await p.evaluate(() => localStorage.clear());
  await load('plan-f1');
  await p.click('#edit');
  check('no 保存 / 下载改动 without edits, ⚙ in edit mode', !(await p.$('#save')) && !(await p.$('#download-changes')) && !!(await p.$('#save-settings')));
  const t0 = await pose('coffee-table');
  await nudge('coffee-table', 'r', 3); // 3 cm right
  const t1 = await pose('coffee-table');
  check('one unsaved edit, 保存 + 下载改动 shown', (await count()) === 1 && !!(await p.$('#save')) && !!(await p.$('#download-changes')));

  // ---- 保存 without a token -> settings ----
  await p.click('#save');
  check('保存 without a token opens 保存设置', await p.isVisible('#save-settings-box'));
  check('… and says a token is needed', (await text('#token-status'))?.includes('先设置 GitHub token'));
  check('no request without a token', puts.length === 0);
  await p.fill('#token-input', BAD); await p.click('#token-save');
  await p.waitForFunction(() => !document.querySelector('#token-save')?.disabled);
  check('bad token: 401 message', (await text('#token-status'))?.includes('token 无效'), await text('#token-status'));
  check('bad token is not stored', (await p.evaluate(() => localStorage.getItem('interior-design:github-token'))) === null);
  await p.fill('#token-input', GOOD); await p.click('#token-save');
  await p.waitForFunction(() => document.querySelector('#token-status')?.textContent.includes('✓'));
  check('good token verified and stored', (await p.evaluate(() => localStorage.getItem('interior-design:github-token'))) === GOOD);
  await shot('save-settings');
  await p.click('#token-forget');
  check('忘记 token removes it', (await p.evaluate(() => localStorage.getItem('interior-design:github-token'))) === null && (await text('#token-state'))?.includes('还没有'));
  await p.fill('#token-input', GOOD); await p.click('#token-save');
  await p.waitForFunction(() => document.querySelector('#token-status')?.textContent.includes('✓'));
  await p.click('#settings-close');

  // ---- 下载改动 ----
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#download-changes')]);
  const file = fs.readFileSync(await dl.path(), 'utf8');
  const edits = await p.evaluate(() => JSON.parse(JSON.stringify({ version: 2, scheme: 'main', ...window.__dbg.viewer.store.edits })));
  check('download: file name', new RegExp(`^${project}-改动-\\d{8}-\\d{4}\\.json$`).test(dl.suggestedFilename()), dl.suggestedFilename());
  check('download: content = the Edits v2 JSON (scheme main)', file === formatJson(edits), file.slice(0, 80));

  // ---- an error: 403 on the PUT ----
  failNextPut = 403; delayPut = 1500;
  await p.click('#save');
  await p.waitForSelector('#save-busy');
  await p.keyboard.press('ArrowRight').catch(() => {});
  await p.mouse.click(640, 400).catch(() => {});
  check('while saving: the page is covered, keys and taps change nothing', (await p.isVisible('#save-busy')) && (await count()) === 1 && near((await pose('coffee-table')).pos[0], t1.pos[0]));
  await shot('save-busy');
  await p.waitForSelector('#save-msg');
  check('403: 没有保存 + 没有写权限', (await text('#save-msg')) === '没有保存' && (await text('#savebox'))?.includes('没有写权限'), await text('#savebox'));
  check('403: edits kept', (await count()) === 1 && commits === 0);
  await shot('save-error');
  await p.click('#savebox-close');

  // ---- save -> reload ----
  const nPuts = puts.length;
  await Promise.all([p.waitForEvent('load'), p.click('#save')]);
  await ready();
  const put = puts[nPuts];
  check('one commit', commits === 1 && puts.length === nPuts + 1);
  check('PUT: furniture.json on main with the read sha', put?.path === FUR && put.body.branch === 'main' && put.body.sha === 'blob5', JSON.stringify({ path: put?.path, branch: put?.body.branch, sha: put?.body.sha }));
  check('PUT: commit message', /^编辑器保存（方案「[^」]+」）：1 处改动\n\n移动 /.test(put?.body.message ?? '') && put.body.message.includes('（coffee-table）'), put?.body.message.split('\n')[2]);
  const saved = JSON.parse(repo.get(FUR).text), ct = saved.items.find(i => i.id === 'coffee-table');
  check('PUT: content has the move (UTF-8 names intact)', near(ct.pos[0], t1.pos[0]) && ct.name === repoItem('coffee-table').name && repo.get(FUR).text === formatJson(saved));
  check('reload: the table is at the saved place', near((await pose('coffee-table')).pos[0], t1.pos[0]) && near(await p.evaluate(() => window.__dbg.itemGroups['coffee-table'].position.x), t1.pos[0]));
  check('reload: 0 unsaved edits', (await count()) === 0 && (await p.evaluate(() => localStorage.getItem(`interior-design:v2:${new URLSearchParams(location.search).get('p')}:edits`))) === null);
  check('reload: saved base stored', (await p.evaluate(() => JSON.parse(localStorage.getItem(`interior-design:v2:${new URLSearchParams(location.search).get('p')}:saved`) || 'null')?.commitSha)) === lastCommit.sha);
  await p.waitForSelector('#deploy-status');
  check('deploy banner: 网站更新中…', (await text('#deploy-status span')) === '已保存 · 网站更新中…', await text('#deploy-status span'));
  await shot('deploy-pending');
  live = true;
  await p.waitForFunction(() => document.querySelector('#deploy-status span')?.textContent === '已上线 ✓', null, { timeout: 25000 }).catch(() => {});
  check('deploy banner flips to 已上线 ✓ (version.json)', (await text('#deploy-status span')) === '已上线 ✓');
  await shot('deploy-live');
  check('t0 → t1 was a real move', !near(t0.pos[0], t1.pos[0]));

  // ---- conflict: someone moved the sofa in the repo since our edit ----
  live = false;
  await p.click('#edit');
  const l0 = await pose('floor-lamp-music');
  await nudge('floor-lamp-music', 'd', 2);
  await nudge('sofa', 'l', 2);
  check('two unsaved edits', (await count()) === 2);
  setFurniture(f => { f.items.find(i => i.id === 'sofa').pos[0] += 0.3; });
  const theirSofa = repoItem('sofa').pos[0];
  const nPuts2 = puts.length;
  await p.click('#save');
  await p.waitForSelector('#conflict-list');
  const sofaName = repoItem('sofa').name;
  check('conflict dialog lists the sofa by name', (await text('#conflict-list'))?.includes(sofaName) && (await p.$$('#conflict-list li')).length === 1, await text('#conflict-list'));
  check('no PUT before the choice', puts.length === nPuts2);
  await shot('save-conflict');
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#conflict-download')]);
  const cf = JSON.parse(fs.readFileSync(await dl2.path(), 'utf8'));
  check('下载冲突的改动 = only the sofa move', cf.version === 2 && Object.keys(cf.moves).join() === 'sofa' && !Object.keys(cf.added).length && !Object.keys(cf.deleted).length);
  await Promise.all([p.waitForEvent('load'), p.click('#conflict-save-rest')]);
  await ready();
  check('只保存其余: one more commit', commits === 2);
  check('只保存其余: message has the lamp only', /^编辑器保存（方案「[^」]+」）：1 处改动/.test(puts.at(-1).body.message) && puts.at(-1).body.message.includes('floor-lamp-music') && !puts.at(-1).body.message.includes('（sofa）'));
  check('repo: lamp moved, sofa = their move', near(repoItem('floor-lamp-music').pos[1], l0.pos[1] + 0.02) && near(repoItem('sofa').pos[0], theirSofa));
  check('reload: lamp at the saved place, sofa = the repo\'s, 0 edits', near((await pose('floor-lamp-music')).pos[1], l0.pos[1] + 0.02) && near((await pose('sofa')).pos[0], theirSofa) && (await count()) === 0);

  // ---- phone viewport: the buttons fit ----
  await p.setViewportSize({ width: 390, height: 844 });
  await p.click('#edit').catch(() => {});
  await p.evaluate(() => window.__dbg.viewer.setEdit(true));
  await nudge('coffee-table', 'r');
  const box = await p.$eval('#save', e => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height, right: r.right }; });
  check('phone: 保存 is ≥ 44 px and on screen', box.h >= 44 && box.w >= 44 && box.right <= 390, JSON.stringify(box));
  await shot('phone-editbar');
  await p.setViewportSize({ width: 1280, height: 800 });

  // ---- network error (the GET to api.github.com fails) -> message, edits kept ----
  check('one unsaved edit before the network error', (await count()) === 1);
  const nPuts3 = puts.length;
  abortNext = true;
  await p.click('#save');
  await p.waitForSelector('#save-msg');
  check('network error: 没有保存 + 网络错误', (await text('#save-msg')) === '没有保存' && (await text('#savebox'))?.includes('网络错误'), await text('#savebox'));
  check('network error: edits kept, no PUT', (await count()) === 1 && puts.length === nPuts3);
  await shot('save-network-error');
  await p.click('#savebox-close');

  // ---- the repo already has the edit (someone saved the same move) -> 仓库里已经有这些改动了, edits kept, no PUT ----
  const want = await pose('coffee-table');
  setFurniture(f => { const it = f.items.find(i => i.id === 'coffee-table'); it.pos = [want.pos[0], want.pos[1]]; });
  const nCommits = commits;
  await p.click('#save');
  await p.waitForSelector('#save-msg');
  check('repo already has it: message', (await text('#save-msg')) === '仓库里已经有这些改动了', await text('#savebox'));
  check('repo already has it: no PUT, edits kept, no reload', commits === nCommits && puts.length === nPuts3 && (await count()) === 1);
  await shot('save-nothing-to-commit');
  await p.click('#savebox-close');

  // ---- saved base rules at page load (seeded localStorage, then reload) ----
  const bundledCt = bundled.items.find(i => i.id === 'coffee-table');
  const savedWith = (fn, o) => { const f = JSON.parse(JSON.stringify(bundled)); fn(f); return { furniture: f, commitSha: 'seeded', committerDate: new Date(Date.now() + 3600e3).toISOString(), savedAt: Date.now(), ...o }; };
  const moveCt = f => { f.items.find(i => i.id === 'coffee-table').pos[0] = bundledCt.pos[0] + 0.25; };
  const seed = async saved => {
    await p.evaluate(([s, tok]) => { localStorage.clear(); localStorage.setItem('interior-design:github-token', tok); localStorage.setItem(`interior-design:v2:${new URLSearchParams(location.search).get('p')}:saved`, JSON.stringify(s)); }, [saved, GOOD]);
    await p.reload(); await ready();
  };
  const savedKeyVal = () => p.evaluate(() => localStorage.getItem(`interior-design:v2:${new URLSearchParams(location.search).get('p')}:saved`));
  const notesText = async () => (await p.$('#editnotes')) ? await text('#editnotes') : '';
  live = false;

  // saved base newer than the bundle, deploy still not live 10 min after the save -> used, failure banner with the Actions link
  await seed(savedWith(moveCt, { savedAt: Date.now() - 11 * 60e3 }));
  check('saved base (newer than the bundle) is used at load', near((await pose('coffee-table')).pos[0], bundledCt.pos[0] + 0.25) && (await count()) === 0 && (await savedKeyVal()) !== null);
  await p.waitForSelector('#deploy-status.failed', { timeout: 10000 }).catch(() => {});
  check('deploy banner: 10 min without the commit -> 网站还没更新，可能部署失败', (await text('#deploy-status span')) === '网站还没更新，可能部署失败', await text('#deploy-status'));
  check('deploy banner: failed links to the repo\'s Actions page', (await p.getAttribute('#deploy-status a', 'href')) === 'https://github.com/counterall/interior-design/actions');
  await shot('deploy-failed');

  // older than 24 h -> dropped with a note, bundled furniture, no banner
  await seed(savedWith(moveCt, { savedAt: Date.now() - 25 * 3600e3 }));
  check('24 h: bundled furniture.json used', near((await pose('coffee-table')).pos[0], bundledCt.pos[0]));
  check('24 h: note says the site did not update but the change is in the repo', /24 小时.*已经在 GitHub 仓库里/.test(await notesText()), await notesText());
  check('24 h: saved base dropped, no deploy banner', (await savedKeyVal()) === null && !(await p.$('#deploy-status')));
  await shot('saved-base-expired');

  // saved base fails crossCheck against the bundled catalog -> bundled file with a note, the page still renders
  await seed(savedWith(f => { moveCt(f); f.items.find(i => i.buy?.length).buy[0].product = 'no-such-product'; }));
  check('crossCheck fail: page renders with the bundled furniture.json', near((await pose('coffee-table')).pos[0], bundledCt.pos[0]) && (await p.evaluate(() => Object.keys(window.__dbg.itemGroups).length)) > 10);
  check('crossCheck fail: note names the error', /对不上.*no-such-product/.test(await notesText()), await notesText());
  check('crossCheck fail: saved base dropped, no deploy banner', (await savedKeyVal()) === null && !(await p.$('#deploy-status')));
  await shot('saved-base-crosscheck-fallback');

  // the bundle already has the saved commit (version.json sha = bundle sha) -> dropped silently
  await seed(savedWith(moveCt, { committerDate: '2000-01-01T00:00:00Z' }));
  check('older than the bundle: dropped silently, bundled file', (await savedKeyVal()) === null && near((await pose('coffee-table')).pos[0], bundledCt.pos[0]) && !(await notesText()));

  // Firefox logs the aborted request of the network-error check as a CORS error
  const real = errs.filter(e => !/WebGL|webgl/.test(e) && !/CORS request did not succeed/.test(e));
  check('no page / console errors', !real.length, real.slice(0, 3).join(' | '));
  await b.close();
});
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
