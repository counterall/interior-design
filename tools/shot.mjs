// Playwright (Firefox) screenshots of the built site with the software renderer (?soft):
//   node tools/shot.mjs <dist dir | site URL> <outdir> <views...> [--project <id>] [--scheme <sid>]   (default project: aoyuan-loft, scheme: main)
// A dist dir is served with vite preview in this same process (see preview.mjs). Views are URL hashes: all f1 f2 plan-f1 plan-f2-<item> walk-<spot> …
import { firefox } from 'playwright-core';
import fs from 'fs';
import { projectArg, withSite } from './preview.mjs';
import { isSid, MAIN } from '../src/schemes.ts';

const usage = 'usage: node tools/shot.mjs <dist dir | url> <outdir> <views...> [--project <id>] [--scheme <sid>]';
const { args: rest, query: pquery } = projectArg(process.argv.slice(2));
// --scheme <sid>: open that scheme (?s=<sid>, src/schemes.ts) instead of main; --scheme main = no &s=
const si = rest.indexOf('--scheme');
const sid = si >= 0 ? rest[si + 1] : undefined;
if (si >= 0 && (!sid || !(isSid(sid) || sid === MAIN))) { console.error('--scheme needs a scheme id, e.g. --scheme s-mxn3pz40'); process.exit(2); }
const args = si >= 0 ? rest.filter((_, j) => j !== si && j !== si + 1) : rest;
const query = sid && sid !== MAIN ? `${pquery}&s=${sid}` : pquery;
const [target, out, ...views] = args;
if (!target || !out || !views.length) { console.error(usage); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
await withSite(target, async site => {
  const b = await firefox.launch({ firefoxUserPrefs: {} });
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = []; p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); }); p.on('pageerror', e => errs.push(String(e)));
  let failed = false;
  for (const v of views) {
    await p.goto(site + query + '#' + v); await p.reload();
    try { await p.waitForFunction(() => window.__rendered, null, { timeout: 20000 }); } catch { console.log('ERRS', errs.join('\n')); await p.screenshot({ path: `${out}/fail.png` }); failed = true; break; }
    await p.waitForTimeout(500); await p.evaluate(() => { const h = document.getElementById('hint'); if (h.textContent.includes('WebGL')) h.style.display = 'none'; });
    await p.screenshot({ path: `${out}/${v}.png` });
  }
  console.log(errs.slice(0, 10).join('\n') || 'no errors');
  await b.close();
  if (failed) process.exitCode = 1;
});
