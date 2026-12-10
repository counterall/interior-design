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

// ---------- scene from layout.json ----------
const { G, colliders, fadeWalls, labelSprites, itemGroups, heightAt, bounds: { W, D }, F2 } = buildLayout(layout, scene, { makeLabel });
document.title = layout.meta?.title || document.title;

// =====================================================================
// interaction
// =====================================================================
const ui = { mode: 'all', walk: false, labels: true, spot: null };
const TOUCH = matchMedia('(pointer:coarse)').matches;
function applyVisibility() {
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
document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { exitWalk(); ui.mode = b.dataset.mode; applyVisibility(); flyTo(views[ui.mode]); }));
document.getElementById('labels').addEventListener('click', e => { ui.labels = !ui.labels; e.currentTarget.classList.toggle('on', ui.labels); applyVisibility(); });
document.querySelectorAll('button').forEach(b => b.addEventListener('click', () => b.blur()));
document.getElementById('fold').addEventListener('click', () => document.querySelector('.panel').classList.toggle('folded'));
if (innerWidth < 600) document.querySelector('.panel').classList.add('folded');
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
if (SOFT) controls.addEventListener('change', () => renderer.render(scene, camera));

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
  if (x < r || x > W - r || z < r || z > D - r) return true;
  return colliders[lv].some(c => x > c.x1 - r && x < c.x2 + r && z > c.z1 - r && z < c.z2 + r);
}
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'Escape') exitWalk(); });
addEventListener('keyup', e => { keys[e.code] = false; });
function enterWalk(p) {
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
    const out = !ui.walk && tmp.copy(camera.position).sub(w.c).dot(w.n) > 0;
    w.mesh.material.opacity = out ? 0.08 : 1;
    w.mesh.material.depthWrite = !out;
    w.mesh.castShadow = !out;
  }
}

addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const clock = new THREE.Clock();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  if (ui.walk) stepWalk(dt); else controls.update();
  updateWalls(); updateLabels();
  renderer.render(scene, camera);
  if (SOFT) { window.__rendered = true; return; }
  requestAnimationFrame(frame);
}
// URL hash shortcuts for screenshots: #f1, #f2, #walk-nook …
const hsh = location.hash.slice(1);
if (hsh.startsWith('walk-')) { applyVisibility(); enterWalk(hsh.slice(5)); }
else { ui.mode = views[hsh] ? hsh : 'all'; applyVisibility(); flyTo(views[ui.mode]); }
window.__ready = true;
window.__dbg = { layout, itemGroups, player, keys, stepWalk, render: () => { updateWalls(); updateLabels(); renderer.render(scene, camera); } };
frame();
