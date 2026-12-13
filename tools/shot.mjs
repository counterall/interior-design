// Playwright (Firefox) screenshots of the built site with the software renderer (?soft):
//   node tools/shot.mjs <dist dir | site URL> <outdir> <views...> [--project <id>]   (default project: aoyuan-loft)
// A dist dir is served with vite preview in this same process (see preview.mjs). Views are URL hashes: all f1 f2 plan-f1 plan-f2-<item> walk-<spot> …
import { firefox } from 'playwright-core';
import fs from 'fs';
import { projectArg, withSite } from './preview.mjs';

const { args, query } = projectArg(process.argv.slice(2));
const [target, out, ...views] = args;
if (!target || !out || !views.length) { console.error('usage: node tools/shot.mjs <dist dir | url> <outdir> <views...> [--project <id>]'); process.exit(2); }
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
