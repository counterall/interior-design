import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SoftRenderer } from './soft.js';
import { buildLayout } from './builder.js';
import layout from './layout.json';

// The whole flat (shell, rooms, stairs, furniture, labels, camera views, walk spots) is described in
// layout.json; builder.js turns it into three.js objects. This file is renderer, UI and walk mode only.

let renderer, SOFT = false;
try {
  if (location.search.includes('soft')) throw new Error('soft');
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch (e) { renderer = new SoftRenderer(); SOFT = true; }
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe9edf1);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.05, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 1;
controls.maxDistance = 40;

// ---------- lights ----------
scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b0a4, 1.6));
const sun = new THREE.DirectionalLight(0xfff4e0, 1.6);
sun.position.set(-4, 12, -8);
sun.target.position.set(1.7, 0, 5.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 });
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

// ---------- labels (canvas text -> sprite) ----------
function makeLabel(text, sub) {
  const c = document.createElement('canvas');
  const s = 2;
  const ctx = c.getContext('2d');
  const f1 = `600 ${26 * s}px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC","WenQuanYi Zen Hei",sans-serif`;
  const f2 = `400 ${19 * s}px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC","WenQuanYi Zen Hei",sans-serif`;
  ctx.font = f1; let w = ctx.measureText(text).width;
  if (sub) { ctx.font = f2; w = Math.max(w, ctx.measureText(sub).width); }
  const pad = 14 * s, h = (sub ? 72 : 46) * s;
  c.width = w + pad * 2; c.height = h;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  const r = 12 * s;
  ctx.beginPath(); (ctx.roundRect ? ctx.roundRect(0, 0, c.width, c.height, r) : ctx.rect(0, 0, c.width, c.height)); ctx.fill();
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
// Colour landscape presets (muted Nordic colours, one warm sun accent each).
// sky: top → horizon; sun: [x, y] as fractions of the picture, r (fraction of the width), colour, glow;
// hills: back → front, [colour, base (fraction of the height), height, peak sharpness (1 soft … 3 sharp), peak count];
// water: [top colour, bottom colour] below the horizon line (`horizon`); trees: "pine" | "birch" in the foreground
const LANDSCAPES = {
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
const hashStr = s => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
const rng = seed => () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function drawLandscape(x, W2, H2, p) {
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

function makePoster(p) {
  const [mw, mh] = p.size, k = Math.min(640, 420 / Math.max(mw, mh)); // px per metre, ≤ 420 px on the long side
  const c = document.createElement('canvas'); c.width = Math.round(mw * k); c.height = Math.round(mh * k);
  const x = c.getContext('2d'), W2 = c.width, H2 = c.height, u = W2 / 100; // u = 1 % of the width
  const FONT = '"Helvetica Neue","Arial Narrow",Arial,"Noto Sans CJK SC",sans-serif';
  const fitLines = (lines, maxW, size, weight = 800) => { // largest font size (≤ size) at which every line fits maxW
    for (; size > 6; size *= 0.94) { x.font = `${weight} ${size}px ${FONT}`; if (lines.every(l => x.measureText(l).width <= maxW)) break; }
    return size;
  };
  const words = (p.title || '').toUpperCase().split(/\s+/).filter(Boolean);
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
    const tl = (p.title || '').split('|');
    const sz = fitLines(tl, W2 - 16 * u, 15 * u);
    x.font = `800 ${sz}px ${FONT}`; tl.forEach((l, i) => x.fillText(l, 8 * u, 8 * u + sz * (i + 0.85)));
    if (p.sub) { x.font = `600 ${fitLines([p.sub], W2 - 16 * u, 8 * u, 600)}px ${FONT}`; x.fillText(p.sub, 8 * u, H2 - 8 * u); }
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}

// ---------- scene from layout.json ----------
const { G, colliders, fadeWalls, labelSprites, itemGroups, heightAt, plan, bounds: { W, D, D1 }, F2 } = buildLayout(layout, scene, { makeLabel, makePoster });
document.title = layout.meta?.title || document.title;

// =====================================================================
// interaction
// =====================================================================
const ui = { mode: 'all', walk: false, labels: true, spot: null, view: '3d', sel: null };
const TOUCH = matchMedia('(pointer:coarse)').matches;
function applyVisibility() {
  if (ui.view === '2d' && !ui.walk) return apply2D();
  restore3D();
  const show1 = ui.mode !== 'f2' || ui.walk, show2 = ui.mode !== 'f1' || ui.walk;
  G.f1.visible = show1; G.labels1.visible = show1 && ui.labels && (ui.mode !== 'all' || ui.walk);
  G.f2.visible = show2; G.labels2.visible = show2 && ui.labels;
  G.roof.visible = ui.walk;
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', !ui.walk && b.dataset.mode === ui.mode));
  document.querySelectorAll('[data-spot]').forEach(b => b.classList.toggle('on', ui.walk && b.dataset.spot === ui.spot));
  document.getElementById('walk').classList.toggle('on', ui.walk);
  document.getElementById('walkpad').style.display = ui.walk ? 'grid' : 'none';
  document.getElementById('hint').textContent = SOFT ? '未检测到 WebGL：请在浏览器设置里开启硬件加速后刷新' : ui.walk
    ? (TOUCH ? '单指拖动看四周 · 右下方向键前后走、转身 · 楼梯可以走上去' : 'W/S 或 ↑↓ 前后 · A/D 侧移 · ←→ 转身 · 按住鼠标拖动看四周 · 楼梯可以走上去 · Esc 退出')
    : (TOUCH ? '单指旋转 · 双指缩放/平移' : '拖动旋转 · 滚轮缩放 · 右键拖动平移');
  if (SOFT) renderer.render(scene, camera);
}
const views = layout.views;
function flyTo(v) {
  const t = new THREE.Vector3(...v.t), off = new THREE.Vector3(...v.p).sub(t);
  if (camera.aspect < 1) off.multiplyScalar(Math.min(2.2, 1 / camera.aspect));
  camera.position.copy(t).add(off); controls.target.copy(t); controls.update();
}
document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { exitWalk(); ui.mode = b.dataset.mode; if (ui.view === '2d') { ui.sel = null; fit2D(); } applyVisibility(); if (ui.view === '3d') flyTo(views[ui.mode]); }));
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
document.getElementById('labels').addEventListener('click', e => { ui.labels = !ui.labels; e.currentTarget.classList.toggle('on', ui.labels); applyVisibility(); });
document.querySelectorAll('button').forEach(b => b.addEventListener('click', () => b.blur()));
document.getElementById('fold').addEventListener('click', () => document.querySelector('.panel').classList.toggle('folded'));
if (innerWidth < 600) document.querySelector('.panel').classList.add('folded');
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
if (SOFT) controls.addEventListener('change', () => renderer.render(scene, camera));

// ---- 2D plan mode: top-down orthographic view of one floor + SVG overlay (walls, stairs, dimensions, item sizes) ----
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
ortho.up.set(0, 0, -1); // window end (z = 0) at the top of the screen, kitchen wall (x = 0) on the left, like the plan
const controls2 = new OrbitControls(ortho, renderer.domElement);
Object.assign(controls2, { enableRotate: false, screenSpacePanning: true, enabled: false, minZoom: 0.6, maxZoom: 10, zoomToCursor: true });
controls2.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
controls2.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
const activeCam = () => (ui.view === '2d' && !ui.walk ? ortho : camera);
const svg = document.getElementById('plan2d');
const lv2 = () => (ui.mode === 'f2' ? 2 : 1);
const PLAN = layout.plan2d || {};
// meshes hidden in 2D because they hang above the plan cut (wall cabinets, ACs, chandelier, curtain rails …)
const highMeshes = [];
{
  const bb = new THREE.Box3();
  scene.updateMatrixWorld(true);
  for (const gk of ['f1', 'f2', 'stair']) G[gk].traverse(o => {
    if (!o.isMesh) return;
    bb.setFromObject(o);
    highMeshes.push({ o, minY: bb.min.y, vis: o.visible });
  });
}
function restore3D() { for (const h of highMeshes) h.o.visible = h.vis; svg.style.display = 'none'; controls2.enabled = false; controls.enabled = !ui.walk; scene.background.set(0xe9edf1); }
function apply2D() {
  const lv = lv2(), base = lv === 2 ? F2 : 0;
  G.f1.visible = lv === 1; G.f2.visible = lv === 2; G.stair.visible = true; G.roof.visible = false;
  G.labels1.visible = false; G.labels2.visible = false; // 2D draws the label texts in the SVG overlay
  for (const h of highMeshes) h.o.visible = h.vis && h.minY <= base + 1.4;
  controls.enabled = false; controls2.enabled = true; svg.style.display = 'block';
  scene.background.set(0xf4f5f7);
  document.querySelectorAll('[data-mode]').forEach(b => { b.classList.toggle('on', b.dataset.mode === (lv === 2 ? 'f2' : 'f1')); b.style.display = b.dataset.mode === 'all' ? 'none' : ''; });
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === '2d'));
  document.getElementById('walk').classList.remove('on');
  document.getElementById('walkpad').style.display = 'none';
  document.getElementById('hint').textContent = TOUCH ? '单指拖动平移 · 双指缩放 · 点家具看尺寸（单位 mm）' : '拖动平移 · 滚轮缩放 · 点家具看尺寸和离墙距离（单位 mm）';
  draw2D();
  if (SOFT) renderer.render(scene, ortho);
}
function fit2D(keep) {
  const lv = lv2(), Dl = Math.max(D, D1) + 0.6, base = lv === 2 ? F2 : 0, m = 1.5; // both floors at the same scale; +0.6 m for the scale bar / hint
  const a = innerWidth / innerHeight;
  const panelW = innerWidth < 600 ? 0 : 350; // keep the plan clear of the UI panel on wide screens
  const usableA = (innerWidth - panelW) / innerHeight;
  const halfH = Math.max((Dl + 2 * m) / 2, (W + 2 * m) / 2 / usableA);
  Object.assign(ortho, { top: halfH, bottom: -halfH, left: -halfH * a, right: halfH * a });
  if (!keep) {
    const shift = panelW / innerHeight * halfH; // centre the plan in the area right of the panel
    ortho.zoom = 1; ortho.position.set(W / 2 - shift, base + 30, Dl / 2); controls2.target.set(W / 2 - shift, base, Dl / 2);
  }
  ortho.updateProjectionMatrix(); controls2.update();
}
function setView(v) {
  if (v === '2d' && ui.walk) exitWalk();
  ui.view = v; ui.sel = null;
  if (v === '2d') { if (ui.mode === 'all') ui.mode = 'f1'; fit2D(); }
  else { document.querySelectorAll('[data-mode]').forEach(b => (b.style.display = '')); document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === '3d')); }
  applyVisibility();
  if (v === '3d') flyTo(views[ui.mode]);
}
controls2.addEventListener('change', () => { if (ui.view === '2d') { draw2D(); if (SOFT) renderer.render(scene, ortho); } });

const pv = new THREE.Vector3();
function P(x, z) { pv.set(x, lv2() === 2 ? F2 : 0, z).project(ortho); return [(pv.x + 1) / 2 * innerWidth, (1 - pv.y) / 2 * innerHeight]; }
const mm = v => Math.round(v * 1000);
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// dimension line between two plan points, labelled with its length in mm; side (+1/-1) = which side the text sits on
function dim(out, [x1, z1], [x2, z2], { side = -1, color = '#2f6fb3', text } = {}) {
  const [a, b] = P(x1, z1), [c, d] = P(x2, z2);
  const dx = c - a, dy = d - b, L = Math.hypot(dx, dy);
  if (L < 1) return;
  const nx = -dy / L * side, ny = dx / L * side;
  out.push(`<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" stroke="${color}" stroke-width="1"/>`);
  for (const [px, py] of [[a, b], [c, d]]) out.push(`<line x1="${px - 4}" y1="${py + 4}" x2="${px + 4}" y2="${py - 4}" stroke="${color}" stroke-width="1.4"/>`);
  if (L < 18) return;
  const ang = Math.atan2(dy, dx) * 180 / Math.PI, rot = ang > 90 || ang <= -90 ? ang + 180 : ang;
  const fs = Math.max(9, Math.min(13, L / 3.2)), tx = (a + c) / 2 + nx * 8, ty = (b + d) / 2 + ny * 8;
  out.push(`<text x="${tx}" y="${ty}" fill="${color}" font-size="${fs}" text-anchor="middle" dominant-baseline="middle" transform="rotate(${rot} ${tx} ${ty})">${text ?? mm(Math.hypot(x2 - x1, z2 - z1))}</text>`);
}
function rect(out, r, attrs) {
  const [a, b] = P(r.x1, r.z1), [c, d] = P(r.x2, r.z2);
  out.push(`<rect x="${Math.min(a, c)}" y="${Math.min(b, d)}" width="${Math.abs(c - a)}" height="${Math.abs(d - b)}" ${attrs}/>`);
}
function draw2D() {
  if (ui.view !== '2d' || ui.walk) return;
  const lv = lv2(), out = [], Dl = lv === 2 ? D : D1;
  svg.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
  for (const r of plan[lv]) rect(out, r, r.kind === 'window' ? 'fill="#9fd0ec" stroke="#4d93bf" stroke-width="1"' : r.kind === 'door' ? 'fill="#d9e6ea" stroke="#6f9aa6" stroke-width="1"' : 'fill="#3b3f45"');
  // stairs: every tread outline (dashed on 2F, where the flights are below the floor)
  const st = layout.stairs;
  if (st?.steps) for (const s of st.steps) {
    const pts = s.poly.map(([x, z]) => P(x, z).join(',')).join(' ');
    out.push(`<polygon points="${pts}" fill="none" stroke="#8a6d3b" stroke-width="1" ${lv === 2 ? 'stroke-dasharray="4 3"' : ''}/>`);
  }
  // dimension chains and notes from layout.plan2d
  for (const c of PLAN[lv]?.chains || []) {
    const t = c.ticks;
    for (let i = 0; i + 1 < t.length; i++) {
      const p1 = c.axis === 'z' ? [c.at, t[i]] : [t[i], c.at], p2 = c.axis === 'z' ? [c.at, t[i + 1]] : [t[i + 1], c.at];
      dim(out, p1, p2, { side: c.side ?? -1, color: c.color });
    }
  }
  // door swings
  for (const d of PLAN[lv]?.doors || []) {
    const [hx, hy] = P(...d.hinge), [cx, cy] = P(...d.closed), [ox, oy] = P(...d.open), R = Math.hypot(cx - hx, cy - hy);
    const sweep = ((cx - hx) * (oy - hy) - (cy - hy) * (ox - hx)) > 0 ? 1 : 0;
    out.push(`<line x1="${hx}" y1="${hy}" x2="${ox}" y2="${oy}" stroke="#555" stroke-width="1.5"/><path d="M${cx} ${cy} A${R} ${R} 0 0 ${sweep} ${ox} ${oy}" fill="none" stroke="#888" stroke-width="1" stroke-dasharray="3 3"/>`);
  }
  // ghost of the other floor's outline: 2F runs 1.8 m further than 1F
  {
    const other = lv === 1 ? D : D1, [a, b] = P(0, 0), [c, d] = P(W, other), [e, f] = P(W / 2, D + 0.4);
    out.push(`<rect x="${Math.min(a, c)}" y="${Math.min(b, d)}" width="${Math.abs(c - a)}" height="${Math.abs(d - b)}" fill="none" stroke="#d0453a" stroke-width="1.2" stroke-dasharray="6 4"/>`);
    out.push(`<text x="${e}" y="${f}" fill="#d0453a" font-size="11" text-anchor="middle" dominant-baseline="middle">${lv === 1 ? '虚线 = 2F 外轮廓：比 1F 长 1800（衣帽区 + 储藏区）' : '虚线 = 1F 到此为止（入户门墙）'}</text>`);
  }
  // 1 m scale bar
  { const [a, b] = P(W + 0.15, -1.0), [c] = P(W + 1.15, -1.0); out.push(`<line x1="${a}" y1="${b}" x2="${c}" y2="${b}" stroke="#1f2d3d" stroke-width="3"/><text x="${(a + c) / 2}" y="${b + 12}" fill="#1f2d3d" font-size="10" text-anchor="middle">1 m</text>`); }
  dim(out, [-1.0, 0], [-1.0, Dl], { side: -1, color: '#1f2d3d' });
  dim(out, [0, -1.0], [W, -1.0], { side: -1, color: '#1f2d3d' });
  for (const n of PLAN[lv]?.notes || []) { const [a, b] = P(n.at[0], n.at[1]); out.push(`<text x="${a}" y="${b}" fill="${n.color || '#555'}" font-size="11" text-anchor="middle" dominant-baseline="middle">${esc(n.text)}</text>`); }
  if (ui.labels) for (const sp of labelSprites) if (sp.userData.level === lv && sp.userData.text) { const [a, b] = P(sp.position.x, sp.position.z); out.push(`<text x="${a}" y="${b}" fill="#26282b" font-size="11" text-anchor="middle" dominant-baseline="middle" stroke="rgba(255,255,255,.85)" stroke-width="3" paint-order="stroke">${esc(sp.userData.text)}</text>`); }
  // selected item: footprint, size, distances to the side walls
  if (ui.sel) {
    const s = ui.sel, zc = (s.z1 + s.z2) / 2, xc = (s.x1 + s.x2) / 2;
    rect(out, s, 'fill="rgba(255,170,0,.18)" stroke="#e08a00" stroke-width="2"');
    dim(out, [s.x1, s.z1], [s.x2, s.z1], { side: -1, color: '#c26b00' });
    dim(out, [s.x2, s.z1], [s.x2, s.z2], { side: -1, color: '#c26b00' });
    if (s.x1 > 0.02) dim(out, [0, zc], [s.x1, zc], { side: -1, color: '#7a4fb3' });
    if (W - s.x2 > 0.02) dim(out, [s.x2, zc], [W, zc], { side: -1, color: '#7a4fb3' });
    // rough text width: CJK/fullwidth ≈ 1 em, others ≈ 0.6 em; long ikea lists get squeezed to fit the card
    const textW = (t, fs) => [...t].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? fs : fs * 0.6), 0);
    const [a, b] = P(xc, s.z2), w = Math.min(300, innerWidth - 20), ax = Math.max(w / 2 + 10, Math.min(innerWidth - w / 2 - 10, a));
    // long ikea lists: wrap onto two lines at a " · " join, then squeeze any line that is still too wide
    let lines = s.sub ? [s.sub] : [];
    if (s.sub && textW(s.sub, 11) > w - 16) {
      const parts = s.sub.split(' · '), wide = k => Math.max(textW(parts.slice(0, k).join(' · '), 11), textW(parts.slice(k).join(' · '), 11));
      let k = 1; for (let c = 2; c < parts.length; c++) if (wide(c) < wide(k)) k = c;
      lines = [parts.slice(0, k).join(' · '), parts.slice(k).join(' · ')].filter(Boolean);
    }
    const sub = lines.map((t, n) => `<text x="0" y="${32 + n * 15}" fill="#d8d8d8" font-size="11" text-anchor="middle"${textW(t, 11) > w - 16 ? ` textLength="${w - 16}" lengthAdjust="spacingAndGlyphs"` : ''}>${esc(t)}</text>`).join('');
    out.push(`<g transform="translate(${ax} ${b + 12})"><rect x="${-w / 2}" y="0" width="${w}" height="${24 + lines.length * 15 + (lines.length ? 1 : 0)}" rx="6" fill="rgba(38,40,43,.9)"/><text x="0" y="16" fill="#fff" font-size="12" text-anchor="middle">${esc(s.name)} · ${mm(s.x2 - s.x1)} × ${mm(s.z2 - s.z1)} mm</text>${sub}</g>`);
  }
  svg.innerHTML = out.join('');
}
// pick furniture in 2D: a tap/click without dragging
const ray = new THREE.Raycaster();
const PICK_SKIP = /^(floor-1f|slab|shell|roof|ac-room|void-railing|stair-extras|chandelier|bedroom-wall|bathroom$|shaft|recess$|nook-wall)/;
function itemAt(clientX, clientY) {
  ray.setFromCamera(new THREE.Vector2(clientX / innerWidth * 2 - 1, -(clientY / innerHeight) * 2 + 1), ortho);
  for (const h of ray.intersectObjects([lv2() === 2 ? G.f2 : G.f1], true)) {
    if (!h.object.visible) continue;
    let o = h.object; while (o && !o.userData.item) o = o.parent;
    if (o && !PICK_SKIP.test(o.userData.item.id)) return o;
  }
  return null;
}
function select2D(id) {
  const g = typeof id === 'string' ? itemGroups[id] : id;
  if (!g) { ui.sel = null; draw2D(); return; }
  const it = g.userData.item, bb = new THREE.Box3();
  g.traverse(o => { if (o.isMesh && o.visible) bb.expandByObject(o); });
  ui.sel = { id: it.id, name: it.name || it.id, sub: (it.ikea || []).join(' · '), x1: Math.max(0, bb.min.x), x2: Math.min(W, bb.max.x), z1: bb.min.z, z2: bb.max.z };
  draw2D();
}
let down2 = null;
const pointers2 = new Set();
renderer.domElement.addEventListener('pointerdown', e => { pointers2.add(e.pointerId); if (ui.view === '2d') down2 = e.isPrimary && pointers2.size === 1 ? { x: e.clientX, y: e.clientY } : null; });
addEventListener('pointerup', e => pointers2.delete(e.pointerId)); addEventListener('pointercancel', e => pointers2.delete(e.pointerId));
renderer.domElement.addEventListener('pointerup', e => {
  if (ui.view !== '2d' || !down2 || Math.hypot(e.clientX - down2.x, e.clientY - down2.y) > 6) return;
  const g = itemAt(e.clientX, e.clientY);
  if (g && ui.sel?.id === g.userData.item.id) { ui.sel = null; draw2D(); } else select2D(g);
  if (SOFT) renderer.render(scene, ortho);
});

// ---- first-person walk ----
const presets = Object.fromEntries(Object.entries(layout.walkSpots).map(([k, s]) => [k, { x: s.x, z: s.z, h: s.level === 2 ? F2 : 0, yaw: s.yaw, pitch: s.pitch, ...(s.eye ? { eye: s.eye } : {}) }]));
const player = { ...presets.entry };
// labels: overview = all, always on top; walk = current floor, occluded, shrink when close
function updateLabels() {
  const lv = player.h > 2.0 ? 2 : 1;
  if (ui.walk) { G.labels1.visible = ui.labels && lv === 1; G.labels2.visible = ui.labels && lv === 2; }
  for (const sp of labelSprites) {
    sp.material.depthTest = ui.walk && !sp.userData.always;
    const d = camera.position.distanceTo(sp.position);
    const f = ui.walk ? Math.min(1, Math.max(0.3, d / 4.5)) : 1;
    sp.scale.copy(sp.userData.base).multiplyScalar(f);
    sp.material.opacity = ui.walk && d < 1.3 ? 0 : 1;
  }
}
function blocked(x, z, h) {
  const r = 0.18, lv = h > 2.0 ? 2 : 1;
  if (x < r || x > W - r || z < r || z > (lv === 1 ? D1 : D) - r) return true;
  return colliders[lv].some(c => (c.maxH == null || h < c.maxH) && x > c.x1 - r && x < c.x2 + r && z > c.z1 - r && z < c.z2 + r);
}
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'Escape') exitWalk(); });
addEventListener('keyup', e => { keys[e.code] = false; });
function enterWalk(p) {
  if (ui.view === '2d') setView('3d');
  Object.assign(player, { eye: 1.6 }, presets[p] || presets.entry); ui.spot = presets[p] ? p : 'entry';
  ui.walk = true; controls.enabled = false; camera.fov = 70; camera.updateProjectionMatrix(); applyVisibility();
}
function exitWalk() {
  if (!ui.walk) return;
  ui.walk = false; controls.enabled = true; camera.fov = 45; camera.updateProjectionMatrix(); applyVisibility(); flyTo(views[ui.mode]);
}
document.getElementById('walk').addEventListener('click', () => (ui.walk ? exitWalk() : enterWalk('entry')));
document.querySelectorAll('[data-spot]').forEach(b => b.addEventListener('click', () => enterWalk(b.dataset.spot)));
let drag = null;
renderer.domElement.addEventListener('pointerdown', e => { if (ui.walk) drag = { x: e.clientX, y: e.clientY }; });
addEventListener('pointerup', () => (drag = null));
addEventListener('pointermove', e => {
  if (!ui.walk || !drag) return;
  player.yaw -= (e.clientX - drag.x) * 0.004; player.pitch = Math.max(-1.2, Math.min(1.2, player.pitch - (e.clientY - drag.y) * 0.004));
  drag = { x: e.clientX, y: e.clientY };
});
const pad = {};
document.querySelectorAll('[data-pad]').forEach(b => {
  const k = b.dataset.pad;
  b.addEventListener('pointerdown', e => { pad[k] = true; e.preventDefault(); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => (pad[k] = false)));
});

function stepWalk(dt) {
  const fwd = (keys.KeyW || keys.ArrowUp || pad.f ? 1 : 0) - (keys.KeyS || keys.ArrowDown || pad.b ? 1 : 0);
  const side = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  const turn = (keys.ArrowLeft || pad.l ? 1 : 0) - (keys.ArrowRight || pad.r ? 1 : 0);
  player.yaw += turn * dt * 1.6;
  const sp = 1.4 * dt;
  // yaw 0 looks toward -z (toward the window)
  const dx = (-Math.sin(player.yaw) * fwd + Math.cos(player.yaw) * side) * sp;
  const dz = (-Math.cos(player.yaw) * fwd - Math.sin(player.yaw) * side) * sp;
  for (const [mx, mz] of [[dx, dz], [dx, 0], [0, dz]]) {
    if (!mx && !mz) continue;
    const nx = player.x + mx, nz = player.z + mz, nh = heightAt(nx, nz, player.h);
    const stuck = blocked(player.x, player.z, player.h);
    if (Math.abs(nh - player.h) <= 0.4 && (stuck || !blocked(nx, nz, nh))) { player.x = nx; player.z = nz; player.h = nh; player.eye = 1.6; break; }
  }
  camera.position.set(player.x, player.h + (player.eye || 1.6), player.z);
  const dir = new THREE.Vector3(-Math.sin(player.yaw) * Math.cos(player.pitch), Math.sin(player.pitch), -Math.cos(player.yaw) * Math.cos(player.pitch));
  camera.lookAt(camera.position.clone().add(dir));
}

// fade walls between the camera and the interior
const tmp = new THREE.Vector3();
function updateWalls() {
  for (const w of fadeWalls) {
    const out = !ui.walk && ui.view === '3d' && tmp.copy(camera.position).sub(w.c).dot(w.n) > 0;
    w.mesh.material.opacity = out ? 0.08 : 1;
    w.mesh.material.depthWrite = !out;
    w.mesh.castShadow = !out;
  }
}

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); if (ui.view === '2d') { fit2D(true); draw2D(); } });

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (ui.walk) stepWalk(dt); else if (ui.view === '2d') controls2.update(); else controls.update();
  updateWalls(); updateLabels();
  renderer.render(scene, activeCam());
  if (SOFT) { window.__rendered = true; return; }
  requestAnimationFrame(frame);
}
// URL hash shortcuts for screenshots: #f1, #f2, #walk-nook …
const hsh = location.hash.slice(1);
if (hsh.startsWith('walk-')) { applyVisibility(); enterWalk(hsh.slice(5)); }
else if (hsh.startsWith('plan-')) { const [, f, ...rest] = hsh.split('-'), sel = rest.join('-'); ui.mode = f === 'f2' ? 'f2' : 'f1'; setView('2d'); if (sel) select2D(sel); }
else { ui.mode = views[hsh] ? hsh : 'all'; applyVisibility(); flyTo(views[ui.mode]); }
window.__ready = true;
window.__dbg = { layout, itemGroups, player, keys, stepWalk, render: () => { updateWalls(); updateLabels(); renderer.render(scene, activeCam()); } };
frame();
