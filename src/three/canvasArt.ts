// Canvas-drawn pictures for the 3D scene: label sprites and poster textures (browser only: they need a 2D canvas).
import * as THREE from 'three';
import type { Part } from '../layout';

// ---------- labels (canvas text -> sprite) ----------
export function makeLabel(text: string, sub?: string): THREE.Sprite {
  const c = document.createElement('canvas');
  const s = 2;
  const ctx = c.getContext('2d')!;
  const f1 = `600 ${26 * s}px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC","WenQuanYi Zen Hei",sans-serif`;
  const f2 = `400 ${19 * s}px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC","WenQuanYi Zen Hei",sans-serif`;
  ctx.font = f1; let w = ctx.measureText(text).width;
  if (sub) { ctx.font = f2; w = Math.max(w, ctx.measureText(sub).width); }
  const pad = 14 * s, h = (sub ? 72 : 46) * s;
  c.width = w + pad * 2; c.height = h;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  const r = 12 * s;
  ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(0, 0, c.width, c.height, r); else ctx.rect(0, 0, c.width, c.height); ctx.fill();
  ctx.fillStyle = '#26282b'; ctx.font = f1; ctx.textBaseline = 'middle';
  ctx.fillText(text, pad, sub ? 24 * s : h / 2);
  if (sub) { ctx.fillStyle = '#6b6f75'; ctx.font = f2; ctx.fillText(sub, pad, 53 * s); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const k = 0.0052 / s;
  sp.scale.set(c.width * k, c.height * k, 1); sp.userData.base = sp.scale.clone();
  sp.renderOrder = 10;
  return sp;
}

// ---------- posters (canvas -> texture): drawn shapes only, no photos or real album art ----------
// style "landscape": colour landscape (sky gradient, sun/moon, layered hills, optional water + trees), see LANDSCAPES below;
//   `scene` picks the preset, `seed` (optional) varies the ridge shapes. Deterministic: same scene + seed = same picture
// style "bluenote": cream paper, navy block with the name in big bold capitals, rust accent bar, black strip with `sub`
// style "bw": black-and-white portrait print: grey photo block with a light silhouette, name below
// style "lp": square record sleeve in `bg` / `fg` colours with the album `title` and the artist (`sub`)

/** [colour, base (fraction of the height), height, peak sharpness (1 soft … 3 sharp), peak count] */
type Hill = [string, number, number, number, number];
export interface Landscape {
  sky: [string, string];
  /** [x, y] as fractions of the picture, r (fraction of the width), colour */
  sun: [number, number, number, string];
  horizon: number;
  hills: Hill[];
  water?: [string, string];
  islandsOnly?: boolean;
  stars?: boolean;
  trees?: 'pine' | 'birch';
  ground?: string;
}
// Colour landscape presets (muted Nordic colours, one warm sun accent each).
// sky: top → horizon; hills: back → front; water: [top colour, bottom colour] below the horizon line (`horizon`); trees: "pine" | "birch" in the foreground
export const LANDSCAPES: Record<string, Landscape> = {
  ridge: { sky: ['#9fb6c4', '#f0d9bd'], sun: [0.74, 0.3, 0.07, '#c4552d'], horizon: 0.9,
    hills: [['#b8c3c7', 0.62, 0.42, 2.6, 5], ['#8c9da3', 0.74, 0.46, 2.8, 4], ['#5d7076', 0.86, 0.4, 2.4, 5], ['#34444a', 0.98, 0.22, 1.6, 6]] },
  sea: { sky: ['#a9c2cf', '#f3dcc3'], sun: [0.3, 0.5, 0.05, '#e08a4e'], horizon: 0.6, water: ['#8fa9b3', '#4f6b78'],
    hills: [['#7d8f95', 0.6, 0.07, 1.2, 3], ['#55686f', 0.6, 0.12, 1.4, 2]], islandsOnly: true },
  'fells-dawn': { sky: ['#8e8fb4', '#f2b38a'], sun: [0.5, 0.56, 0.1, '#f6c886'], horizon: 0.9,
    hills: [['#a88f9c', 0.62, 0.14, 1.2, 3], ['#7c6a80', 0.74, 0.16, 1.3, 3], ['#4c4660', 0.9, 0.14, 1.2, 4]] },
  'fells-day': { sky: ['#6f9fc2', '#d8e8ee'], sun: [0.72, 0.18, 0.08, '#f7e3a1'], horizon: 0.82, water: ['#7fa3b3', '#4d7484'],
    hills: [['#9fb7a8', 0.58, 0.16, 1.2, 3], ['#6e9277', 0.7, 0.18, 1.3, 3], ['#3f6650', 0.84, 0.16, 1.2, 4]] },
  'fells-dusk': { sky: ['#3f4f7a', '#e9925a'], sun: [0.36, 0.58, 0.11, '#c4552d'], horizon: 0.9,
    hills: [['#8a5a63', 0.64, 0.14, 1.2, 3], ['#5c3f52', 0.76, 0.16, 1.3, 3], ['#2f2a3d', 0.9, 0.14, 1.2, 4]] },
  'fells-night': { sky: ['#101a33', '#3d5378'], sun: [0.68, 0.2, 0.07, '#f1ead8'], horizon: 0.82, water: ['#2a3a58', '#121b2e'], stars: true,
    hills: [['#2c3b59', 0.58, 0.16, 1.2, 3], ['#1f2b44', 0.7, 0.18, 1.3, 3], ['#121a2c', 0.84, 0.16, 1.2, 4]] },
  pine: { sky: ['#a8bdb8', '#efe3c9'], sun: [0.3, 0.3, 0.1, '#e7a55e'], horizon: 0.95, trees: 'pine',
    hills: [['#8fa596', 0.6, 0.14, 1.2, 3], ['#5f7c69', 0.75, 0.12, 1.3, 3]] },
  birch: { sky: ['#c7d3cf', '#f4e8cf'], sun: [0.7, 0.26, 0.09, '#d9804a'], horizon: 0.95, trees: 'birch',
    hills: [['#b4c2a2', 0.62, 0.12, 1.2, 3], ['#8aa27a', 0.78, 0.1, 1.2, 3]], ground: '#a7b37f' },
};
/** FNV-1a string hash (32 bit) */
export const hashStr = (s: string) => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
/** seeded PRNG (mulberry32): same seed → same sequence in [0, 1); posters never use Math.random */
export const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function drawLandscape(x: CanvasRenderingContext2D, W2: number, H2: number, p: Part) {
  const L = LANDSCAPES[p.scene];
  if (!L) throw new Error(`landscape poster: unknown scene "${p.scene}" (one of ${Object.keys(LANDSCAPES).join(' ')})`);
  const R = rng(hashStr(`${p.scene}:${p.seed ?? 0}`)), hz = L.horizon * H2;
  const sky = x.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, L.sky[0]); sky.addColorStop(1, L.sky[1]);
  x.fillStyle = sky; x.fillRect(0, 0, W2, H2);
  if (L.stars) { x.fillStyle = '#f1ead8'; for (let i = 0; i < 40; i++) { x.globalAlpha = 0.3 + R() * 0.6; x.fillRect(R() * W2, R() * hz * 0.7, 1.5, 1.5); } x.globalAlpha = 1; }
  const [sx, sy, sr, sc] = L.sun, r = sr * W2;
  x.fillStyle = sc; x.globalAlpha = 0.22; x.beginPath(); x.arc(sx * W2, sy * H2, r * 1.9, 0, Math.PI * 2); x.fill();
  x.globalAlpha = 1; x.beginPath(); x.arc(sx * W2, sy * H2, r, 0, Math.PI * 2); x.fill();
  if (L.water) {
    const wg = x.createLinearGradient(0, hz, 0, H2);
    wg.addColorStop(0, L.water[0]); wg.addColorStop(1, L.water[1]);
    x.fillStyle = wg; x.fillRect(0, hz, W2, H2 - hz);
    x.fillStyle = sc; x.globalAlpha = 0.5; // sun reflection: shrinking strokes under the sun
    for (let i = 0; i < 7; i++) { const y = hz + (i + 0.6) * (H2 - hz) / 9, hw = r * (1.1 - i * 0.12); x.fillRect(sx * W2 - hw, y, hw * 2, Math.max(1.5, H2 * 0.006)); }
    x.globalAlpha = 1;
  }
  // ridge = max over a few peaks of h·(1 − |dx|/w)^sharp, plus small ripples
  for (const [col, base, height, sharp, n] of L.hills) {
    const peaks = Array.from({ length: n }, () => ({ c: R() * 1.2 - 0.1, w: 0.18 + R() * 0.3, h: 0.45 + R() * 0.55 }));
    const ph = R() * 10, by = Math.min(base, L.water ? L.horizon : 1) * H2;
    x.fillStyle = col; x.beginPath(); x.moveTo(0, L.water ? by : H2);
    for (let i = 0; i <= 120; i++) {
      const t = i / 120;
      let v = L.islandsOnly ? 0 : 0.12;
      for (const k of peaks) v = Math.max(v, k.h * Math.max(0, 1 - Math.abs(t - k.c) / k.w) ** sharp);
      v += 0.03 * Math.sin(t * 37 + ph) * (v > 0.01 ? 1 : 0);
      x.lineTo(t * W2, by - Math.max(0, v) * height * H2);
    }
    x.lineTo(W2, L.water ? by : H2); x.closePath(); x.fill();
  }
  if (L.ground) { x.fillStyle = L.ground; x.fillRect(0, hz, W2, H2 - hz); }
  if (L.trees === 'pine') {
    x.fillStyle = '#2f4a3c';
    for (let i = 0; i < 9; i++) {
      const tx = (i + 0.2 + R() * 0.6) / 9 * W2, th = H2 * (0.22 + R() * 0.2), tw = th * 0.32, ty = H2;
      x.beginPath(); x.moveTo(tx, ty - th);
      for (let k = 1; k <= 4; k++) { x.lineTo(tx + tw * k / 4, ty - th + th * k / 4.4); x.lineTo(tx + tw * k / 8, ty - th + th * k / 4.4); }
      for (let k = 4; k >= 1; k--) { x.lineTo(tx - tw * k / 8, ty - th + th * k / 4.4); x.lineTo(tx - tw * k / 4, ty - th + th * k / 4.4); }
      x.closePath(); x.fill(); x.fillRect(tx - tw * 0.05, ty - th * 0.1, tw * 0.1, th * 0.1);
    }
  } else if (L.trees === 'birch') {
    for (let i = 0; i < 6; i++) {
      const tx = (i + 0.2 + R() * 0.6) / 6 * W2, tw = W2 * (0.025 + R() * 0.02), top = H2 * (0.05 + R() * 0.25);
      x.fillStyle = '#d9a74e'; x.globalAlpha = 0.85; // autumn crown
      x.beginPath(); x.ellipse(tx, top + H2 * 0.1, tw * 4, H2 * 0.13, 0, 0, Math.PI * 2); x.fill(); x.globalAlpha = 1;
      x.fillStyle = '#f4f1ea'; x.fillRect(tx - tw / 2, top + H2 * 0.08, tw, H2);
      x.fillStyle = '#2b2b2b';
      for (let y = top + H2 * 0.12; y < H2; y += H2 * (0.05 + R() * 0.05)) x.fillRect(tx - tw / 2 + R() * tw * 0.4, y, tw * (0.3 + R() * 0.4), Math.max(1.5, H2 * 0.008));
    }
  }
}

export function makePoster(p: Part): THREE.Texture {
  const [mw, mh] = p.size as [number, number], k = Math.min(640, 420 / Math.max(mw, mh)); // px per metre, ≤ 420 px on the long side
  const c = document.createElement('canvas'); c.width = Math.round(mw * k); c.height = Math.round(mh * k);
  const x = c.getContext('2d')!, W2 = c.width, H2 = c.height, u = W2 / 100; // u = 1 % of the width
  const FONT = '"Helvetica Neue","Arial Narrow",Arial,"Noto Sans CJK SC",sans-serif';
  const fitLines = (lines: string[], maxW: number, size: number, weight = 800) => { // largest font size (≤ size) at which every line fits maxW
    for (; size > 6; size *= 0.94) { x.font = `${weight} ${size}px ${FONT}`; if (lines.every(l => x.measureText(l).width <= maxW)) break; }
    return size;
  };
  const words: string[] = (p.title || '').toUpperCase().split(/\s+/).filter(Boolean);
  x.textBaseline = 'alphabetic';
  if (p.style === 'bluenote') {
    x.fillStyle = p.bg || '#f1ead8'; x.fillRect(0, 0, W2, H2);
    const top = 6 * u, bh = H2 * 0.6;
    x.fillStyle = '#1f2f4f'; x.fillRect(6 * u, top, W2 - 12 * u, bh);
    x.fillStyle = '#c4552d'; x.fillRect(6 * u, top, 7 * u, bh);
    const sz = fitLines(words, W2 - 30 * u, bh / Math.max(2, words.length) * 0.9);
    x.fillStyle = '#f1ead8'; x.font = `800 ${sz}px ${FONT}`;
    words.forEach((wd, i) => x.fillText(wd, 19 * u, top + bh - 6 * u - (words.length - 1 - i) * sz * 0.98));
    x.fillStyle = '#151515'; x.fillRect(6 * u, top + bh + 4 * u, W2 - 12 * u, 11 * u);
    if (p.sub) { x.fillStyle = '#f1ead8'; x.font = `600 ${fitLines([p.sub], W2 - 20 * u, 6 * u, 600)}px ${FONT}`; x.fillText(p.sub, 10 * u, top + bh + 11.6 * u); }
    x.fillStyle = '#c4552d'; x.beginPath(); x.arc(W2 - 14 * u, H2 - 14 * u, 6 * u, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#151515'; x.font = `700 ${5 * u}px ${FONT}`; x.fillText('JAZZ', 6 * u, H2 - 10 * u);
  } else if (p.style === 'bw') {
    x.fillStyle = p.bg || '#ebe8e2'; x.fillRect(0, 0, W2, H2);
    const ph = H2 * 0.72, m = 7 * u, g = x.createLinearGradient(0, m, W2, m + ph);
    g.addColorStop(0, '#5a5a5a'); g.addColorStop(1, '#1e1e1e');
    x.fillStyle = g; x.fillRect(m, m, W2 - 2 * m, ph);
    x.fillStyle = '#9a9a9a'; // silhouette: head + shoulders
    x.beginPath(); x.ellipse(W2 / 2, m + ph * 0.42, 15 * u, 19 * u, 0, 0, Math.PI * 2); x.fill();
    x.beginPath(); x.ellipse(W2 / 2, m + ph * 1.02, 36 * u, 30 * u, 0, Math.PI, 0); x.fill();
    const name = (p.title || '').toUpperCase();
    x.fillStyle = '#151515'; x.font = `800 ${fitLines([name], W2 - 2 * m, 11 * u)}px ${FONT}`; x.fillText(name, m, m + ph + 13 * u);
    if (p.sub) { x.fillStyle = '#555'; x.font = `500 ${fitLines([p.sub], W2 - 2 * m, 5.5 * u, 500)}px ${FONT}`; x.fillText(p.sub, m, m + ph + 21 * u); }
  } else if (p.style === 'landscape') {
    drawLandscape(x, W2, H2, p);
  } else { // lp
    x.fillStyle = p.bg || '#1d1d1f'; x.fillRect(0, 0, W2, H2);
    x.strokeStyle = p.fg || '#f1ead8'; x.globalAlpha = 0.35; x.lineWidth = 1.2 * u;
    for (let r = 12; r <= 36; r += 8) { x.beginPath(); x.arc(W2 * 0.62, H2 * 0.62, r * u, 0, Math.PI * 2); x.stroke(); }
    x.globalAlpha = 1; x.fillStyle = p.fg || '#f1ead8';
    const tl: string[] = (p.title || '').split('|');
    const sz = fitLines(tl, W2 - 16 * u, 15 * u);
    x.font = `800 ${sz}px ${FONT}`; tl.forEach((l, i) => x.fillText(l, 8 * u, 8 * u + sz * (i + 0.85)));
    if (p.sub) { x.font = `600 ${fitLines([p.sub], W2 - 16 * u, 8 * u, 600)}px ${FONT}`; x.fillText(p.sub, 8 * u, H2 - 8 * u); }
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}
