import { firefox } from 'playwright-core';
const file = 'file://' + process.argv[2];
const out = process.argv[3];
const views = process.argv.slice(4);
const b = await firefox.launch({ firefoxUserPrefs: {} });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const errs = []; p.on('console', m => { if (m.type() === 'error' || m.type()==='warning') errs.push(m.text()); }); p.on('pageerror', e => errs.push(String(e)));
for (const v of views) {
  await p.goto(file + '#' + v); await p.reload();
  try { await p.waitForFunction(() => window.__rendered, null, { timeout: 20000 }); } catch (e) { console.log('ERRS', errs.join('\n')); await p.screenshot({ path: `${out}/fail.png` }); process.exit(1); }
  await p.waitForTimeout(500); await p.evaluate(() => { const h = document.getElementById('hint'); if (h.textContent.includes('WebGL')) h.style.display = 'none'; });
  await p.screenshot({ path: `${out}/${v}.png` });
}
console.log(errs.slice(0, 10).join('\n') || 'no errors');
await b.close();
