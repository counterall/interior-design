// Pixel-diff two screenshot folders (e.g. before/after a refactor): node tools/imgdiff.mjs <dirA> <dirB> <view...>
// Prints changed-pixel count (channel diff > 24), percentage and bounding box per view.
import { firefox } from 'playwright-core';
import fs from 'fs';
const [dirA, dirB, ...views] = process.argv.slice(2);
const b = await firefox.launch(); const p = await b.newPage();
for (const v of views) {
  const a = fs.readFileSync(`${dirA}/${v}.png`).toString('base64'), c = fs.readFileSync(`${dirB}/${v}.png`).toString('base64');
  const r = await p.evaluate(async ([a, c]) => {
    const load = s => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + s; });
    const [A, C] = await Promise.all([load(a), load(c)]);
    const g = img => { const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const x = cv.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height).data; };
    const da = g(A), dc = g(C); let n = 0, x1 = 1e9, y1 = 1e9, x2 = -1, y2 = -1;
    for (let i = 0; i < da.length; i += 4) { const d = Math.max(Math.abs(da[i]-dc[i]), Math.abs(da[i+1]-dc[i+1]), Math.abs(da[i+2]-dc[i+2])); if (d > 24) { n++; const px = (i/4) % A.width, py = Math.floor(i/4/A.width); x1 = Math.min(x1, px); x2 = Math.max(x2, px); y1 = Math.min(y1, py); y2 = Math.max(y2, py); } }
    return [n, (100*n/(A.width*A.height)).toFixed(3) + '%', n ? [x1, y1, x2, y2] : null];
  }, [a, c]);
  console.log(v, JSON.stringify(r));
}
await b.close();
