import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { SoftRenderer } from './soft.js';

// Coordinates (metres): x = across the flat (0 = left/kitchen wall, 3.4 = right/bathroom wall)
// z = depth (0 = big window end, 11.07 = entry door). y = up. 1F floor 0, 2F floor 2.8.
const W = 3.4, D = 11.07, F2 = 2.8, CEIL1 = 2.65, TOP = 5.05;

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

// ---------- materials ----------
const M = {};
const mat = (key, color, o = {}) => (M[key] = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...o }));
mat('wall', 0xf3f1ec);
mat('wallIn', 0xf6f4ef);
mat('tile', 0xd7d9db, { roughness: 0.25, metalness: 0.05 });
mat('oak', 0xc39a6b, { roughness: 0.6 });
mat('oakLight', 0xd8c3a0, { roughness: 0.6 });
mat('white', 0xf7f6f3, { roughness: 0.5 });
mat('greige', 0xe4ded3, { roughness: 0.5 });
mat('brass', 0xc9a14a, { roughness: 0.3, metalness: 0.85 });
mat('glass', 0xcfe6ee, { roughness: 0.05, transparent: true, opacity: 0.22, depthWrite: false });
mat('window', 0xbfe0f2, { roughness: 0.05, transparent: true, opacity: 0.3, depthWrite: false, emissive: 0x9cc8e6, emissiveIntensity: 0.25 });
mat('dark', 0x3a3a3c, { roughness: 0.5 });
mat('black', 0x1d1d1f, { roughness: 0.4 });
mat('steel', 0xb9bcbf, { roughness: 0.3, metalness: 0.7 });
mat('sofa', 0xb8b0a2, { roughness: 0.95 });
mat('rugGrey', 0x8b8c8a, { roughness: 1 });
mat('rugBeige', 0xd9cfbd, { roughness: 1 });
mat('birch', 0xdcbc8c, { roughness: 0.55 });
mat('beige', 0xe6dac4, { roughness: 0.95 });
mat('linen', 0xfbfaf7, { roughness: 0.95 });
mat('throw', 0xcbb79a, { roughness: 1 });
mat('curtain', 0xdccfb7, { roughness: 1, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
mat('sheer', 0xffffff, { roughness: 1, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
mat('blackout', 0x8d9094, { roughness: 1, side: THREE.DoubleSide });
mat('plant', 0x4f7a45, { roughness: 0.9 });
mat('pot', 0xe9e4dc, { roughness: 0.7 });
mat('art1', 0x9fb39a, { roughness: 0.9 });
mat('art2', 0xd7c7a8, { roughness: 0.9 });
mat('art3', 0xa7b7c4, { roughness: 0.9 });
mat('door', 0x4a4644, { roughness: 0.6 });
mat('ac', 0xcfd1d3, { roughness: 0.8 });
mat('bulb', 0xfff2d0, { emissive: 0xffd58a, emissiveIntensity: 1.2 });
mat('vinyl', 0x111111, { roughness: 0.3 });
mat('cushion', 0xcfc4b0, { roughness: 1 });

// ---------- groups ----------
const G = { f1: new THREE.Group(), f2: new THREE.Group(), stair: new THREE.Group(), roof: new THREE.Group(), labels1: new THREE.Group(), labels2: new THREE.Group() };
Object.values(G).forEach(g => scene.add(g));
G.roof.visible = false;

const colliders = { 1: [], 2: [] }; // rects {x1,x2,z1,z2}
const fadeWalls = []; // {mesh, n: Vector3, c: Vector3}

function box(group, x1, x2, y1, y2, z1, z2, m, opt = {}) {
  const geo = new THREE.BoxGeometry(Math.abs(x2 - x1), Math.abs(y2 - y1), Math.abs(z2 - z1));
  const mesh = new THREE.Mesh(geo, typeof m === 'string' ? M[m] : m);
  mesh.position.set((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
  mesh.castShadow = opt.cast !== false;
  mesh.receiveShadow = true;
  group.add(mesh);
  if (opt.collide) colliders[opt.collide].push({ x1: Math.min(x1, x2), x2: Math.max(x1, x2), z1: Math.min(z1, z2), z2: Math.max(z1, z2) });
  return mesh;
}
function cyl(group, x, z, y1, y2, r, m, seg = 20) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, y2 - y1, seg), M[m]);
  mesh.position.set(x, (y1 + y2) / 2, z);
  mesh.castShadow = true; mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}
// a wall piece that fades when the camera is on its outer side (normal = outward direction)
function wall(group, x1, x2, y1, y2, z1, z2, n, m = 'wall') {
  const mesh = box(group, x1, x2, y1, y2, z1, z2, M[m].clone());
  mesh.material.transparent = true;
  fadeWalls.push({ mesh, n: new THREE.Vector3(...n), c: mesh.position.clone() });
  return mesh;
}

// ---------- labels ----------
const labelSprites = [];
function label(level, text, x, y, z, sub) {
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
  sp.position.set(x, y, z);
  sp.renderOrder = 10;
  (level === 1 ? G.labels1 : G.labels2).add(sp);
  labelSprites.push(sp);
  return sp;
}

// =====================================================================
// SHELL
// =====================================================================
const T = 0.12; // exterior wall thickness (outside the 0..W / 0..D box)

// floors
box(G.f1, 0, W, -0.1, 0, 0, D, 'tile', { cast: false });
// 2F slab (ceiling of 1F) with the stairwell void x 1.5–3.4, z 3.6–7.6
const slab = (x1, x2, z1, z2) => { box(G.f2, x1, x2, CEIL1, F2 - 0.012, z1, z2, 'white', { cast: true }); box(G.f2, x1, x2, F2 - 0.012, F2, z1, z2, 'oak', { cast: false }); };
slab(0, W, 0, 3.6);
slab(0, 1.5, 3.6, 7.6);
slab(0, W, 7.6, D);
// roof (only in walk mode)
box(G.roof, 0, W, TOP, TOP + 0.1, 0, D, 'white', { cast: false });

// --- left wall (x<0) and right wall (x>W), split per floor
for (const [g, y1, y2] of [[G.f1, 0, F2], [G.f2, F2, TOP]]) {
  wall(g, -T, 0, y1, y2, 0, D, [-1, 0, 0]);
  wall(g, W, W + T, y1, y2, 0, D, [1, 0, 0]);
}
// --- window end (z<0): window x 0–2.4, AC room wall x 2.4–3.4
for (const [g, y1, y2] of [[G.f1, 0, F2], [G.f2, F2, TOP]]) {
  wall(g, 2.4, W, y1, y2, -T, 0, [0, 0, -1]);
  wall(g, 0, 2.4, y1, y1 + 0.08, -T, 0, [0, 0, -1]);
  wall(g, 0, 2.4, y2 - 0.25, y2, -T, 0, [0, 0, -1]);
  box(g, 0, 2.4, y1 + 0.08, y2 - 0.25, -0.06, -0.04, 'window', { cast: false });
  for (const x of [0.03, 1.2, 2.37]) box(g, x - 0.03, x + 0.03, y1 + 0.08, y2 - 0.25, -0.08, -0.02, 'dark');
}
// --- entry end (z>D): door x 1.0–2.0
wall(G.f1, 0, 1.0, 0, F2, D, D + T, [0, 0, 1]);
wall(G.f1, 2.0, W, 0, F2, D, D + T, [0, 0, 1]);
wall(G.f1, 1.0, 2.0, 2.1, F2, D, D + T, [0, 0, 1]);
box(G.f1, 1.02, 1.98, 0, 2.1, D - 0.01, D + 0.06, 'door');
wall(G.f2, 0, W, F2, TOP, D, D + T, [0, 0, 1]);

// --- AC plant room (both floors) x 2.4–3.4, z 0–1
for (const [g, y1, y2, lv] of [[G.f1, 0, CEIL1, 1], [G.f2, F2, TOP, 2]]) {
  box(g, 2.4, 2.5, y1, y2, 0, 1.0, 'wallIn', { collide: lv });
  box(g, 2.4, W, y1, y2, 0.9, 1.0, 'wallIn', { collide: lv });
}
label(1, '空调机房', 2.9, 2.2, 0.5).userData.always = true;

// =====================================================================
// 1F
// =====================================================================
// Kitchen strip on the left wall, z 6.6–11.07
box(G.f1, 0, 0.62, 0, 1.85, 6.6, 7.3, 'steel', { collide: 1 }); // fridge
box(G.f1, 0, 0.6, 0.1, 0.86, 7.3, 10.4, 'greige', { collide: 1 });
box(G.f1, 0, 0.62, 0.86, 0.9, 7.3, 10.4, 'white');
box(G.f1, 0.05, 0.55, 0.9, 0.91, 7.6, 8.2, 'black'); // hob
box(G.f1, 0.08, 0.5, 0.86, 0.905, 8.9, 9.5, 'steel'); // sink
cyl(G.f1, 0.12, 9.2, 0.9, 1.2, 0.012, 'black');
box(G.f1, 0, 0.35, 1.5, 2.3, 7.3, 10.4, 'greige'); // wall cabinets
box(G.f1, 0, 0.4, 0, 2.3, 10.4, D, 'greige', { collide: 1 }); // shoe cabinet
label(1, '一字型厨房', 0.3, 2.55, 8.8, '冰箱 · 灶台 · 水槽 · 鞋柜');

// Bathroom box x 1.9–3.4, z 7.6–10.3 (door on the x=1.9 face)
box(G.f1, 1.9, 2.0, 0, CEIL1, 7.6, 8.7, 'wallIn', { collide: 1 });
box(G.f1, 1.9, 2.0, 0, CEIL1, 9.5, 10.3, 'wallIn', { collide: 1 });
box(G.f1, 1.9, 2.0, 2.1, CEIL1, 8.7, 9.5, 'wallIn');
box(G.f1, 1.92, 1.98, 0, 2.1, 8.7, 9.5, 'glass');
box(G.f1, 1.9, W, 0, CEIL1, 7.6, 7.7, 'wallIn', { collide: 1 });
box(G.f1, 1.9, W, 0, CEIL1, 10.2, 10.3, 'wallIn', { collide: 1 });
colliders[1].push({ x1: 2.0, x2: W, z1: 7.7, z2: 10.2 });
box(G.f1, 2.9, 3.35, 0, 0.42, 9.6, 10.15, 'white'); // toilet
box(G.f1, 2.85, 3.35, 0.8, 0.9, 8.4, 8.9, 'white'); // basin
label(1, '卫生间', 2.65, 2.0, 9.0).userData.always = true;

// Utility shaft x 2.6–3.4, z 10.3–11.07, both floors
box(G.f1, 2.6, W, 0, CEIL1, 10.3, D, 'wallIn', { collide: 1 });
box(G.f2, 2.6, W, F2, TOP, 10.3, D, 'wallIn', { collide: 2 });
label(1, '水井', 3.0, 2.0, 10.7).userData.always = true;

// Entry: TJUSIG hooks + NISSEDAL mirror on the shaft face
box(G.f1, 2.58, 2.6, 0.5, 2.0, 10.4, 10.8, 'white');
box(G.f1, 2.57, 2.585, 0.55, 1.95, 10.43, 10.77, 'glass');
label(1, '入户', 1.5, 2.4, 10.9, 'TJUSIG 挂钩 + NISSEDAL 镜子');

// Dining: LISABO 140×78 at x 0.71–1.49, z 4.1–5.5, 4 chairs
box(G.f1, 0.71, 1.49, 0.71, 0.74, 3.9, 5.3, 'oakLight', { collide: 1 });
for (const [x, z] of [[0.75, 3.95], [1.45, 3.95], [0.75, 5.25], [1.45, 5.25]]) box(G.f1, x - 0.025, x + 0.025, 0, 0.71, z - 0.025, z + 0.025, 'oakLight');
function chair(g, cx, cz, facing) { // facing: +1 => back at smaller x
  box(g, cx - 0.21, cx + 0.21, 0.43, 0.46, cz - 0.21, cz + 0.21, 'oakLight');
  for (const dx of [-0.18, 0.18]) for (const dz of [-0.18, 0.18]) box(g, cx + dx - 0.015, cx + dx + 0.015, 0, 0.43, cz + dz - 0.015, cz + dz + 0.015, 'oakLight');
  const bx = cx - facing * 0.2;
  box(g, bx - 0.015, bx + 0.015, 0.46, 0.8, cz - 0.2, cz + 0.2, 'oakLight');
}
for (const z of [4.3, 4.9]) { chair(G.f1, 0.46, z, 1); chair(G.f1, 1.74, z, -1); }
label(1, 'LISABO 餐桌 + 椅子 ×4', 1.1, 1.2, 4.6, '140×78cm 白蜡木');
// MOSSLANDA ledges on the left wall above the dining table
for (const y of [1.5, 1.85]) { box(G.f1, 0, 0.12, y, y + 0.03, 4.0, 5.15, 'white'); }
for (const [z, y, m] of [[4.15, 1.53, 'art2'], [4.5, 1.53, 'vinyl'], [4.85, 1.53, 'art1'], [4.3, 1.88, 'art3'], [4.75, 1.88, 'vinyl']]) box(G.f1, 0.03, 0.05, y, y + 0.31, z - 0.155, z + 0.155, m);
label(1, 'MOSSLANDA 图片架 ×2', 0.35, 2.4, 4.6, '摆黑胶封套和照片');
// big plant
cyl(G.f1, 0.3, 6.25, 0, 0.35, 0.18, 'pot');
const leaves = new THREE.Mesh(new THREE.SphereGeometry(0.38, 14, 10), M.plant); leaves.scale.set(1, 1.6, 1); leaves.position.set(0.3, 0.95, 6.25); leaves.castShadow = true; G.f1.add(leaves);

// Living room (z 0–3.6)
// KALLAX ×2 77×77 with doors on the left wall
for (const z of [1.45, 2.22]) {
  box(G.f1, 0, 0.39, 0, 0.77, z, z + 0.77, 'white', { collide: 1 });
  box(G.f1, 0.39, 0.395, 0.03, 0.385, z + 0.02, z + 0.375, 'greige');
  box(G.f1, 0.39, 0.395, 0.395, 0.74, z + 0.02, z + 0.375, 'greige');
  box(G.f1, 0.39, 0.395, 0.03, 0.385, z + 0.395, z + 0.75, 'greige');
  box(G.f1, 0.39, 0.395, 0.395, 0.74, z + 0.395, z + 0.75, 'greige');
}
box(G.f1, 0.05, 0.37, 0.77, 0.86, 1.6, 2.05, 'oakLight'); // turntable
cyl(G.f1, 0.2, 1.8, 0.86, 0.875, 0.15, 'vinyl', 32);
box(G.f1, 0.04, 0.3, 0.77, 1.15, 2.5, 2.72, 'dark'); // speakers
box(G.f1, 0.04, 0.3, 0.77, 1.15, 2.75, 2.97, 'dark');
label(1, '音乐墙 · KALLAX 带门 ×2', 0.3, 1.55, 2.2, '唱机 + 音箱放顶上');
// rug, coffee table, floor cushions
box(G.f1, 0.75, 2.45, 0, 0.012, 1.3, 3.7, 'rugGrey', { cast: false });
box(G.f1, 1.5, 2.05, 0.4, 0.45, 2.05, 2.95, 'white', { collide: 1 });
box(G.f1, 1.5, 2.05, 0.08, 0.1, 2.05, 2.95, 'white');
for (const [x, z] of [[1.52, 2.05], [2.03, 2.05], [1.52, 2.95], [2.03, 2.95]]) box(G.f1, x - 0.025, x + 0.025, 0, 0.4, z - 0.025, z + 0.025, 'white');
cyl(G.f1, 1.78, 2.5, 0.45, 0.47, 0.07, 'pot');
for (const z of [2.15, 2.8]) { const c = cyl(G.f1, 1.12, z, 0.012, 0.12, 0.26, 'cushion', 24); }
label(1, 'LACK 茶几 + 坐垫', 1.75, 0.9, 2.5, 'STOENSE 地毯 170×240');
// KIVIK 3-seat sofa x 2.45–3.4, z 1.3–3.58, back to the right wall
box(G.f1, 2.45, 3.4, 0.12, 0.45, 1.3, 3.58, 'sofa', { collide: 1 });
box(G.f1, 3.12, 3.4, 0.45, 0.83, 1.3, 3.58, 'sofa');
box(G.f1, 2.45, 3.12, 0.45, 0.63, 1.3, 1.5, 'sofa');
box(G.f1, 2.45, 3.12, 0.45, 0.63, 3.38, 3.58, 'sofa');
for (const z of [1.5, 2.13, 2.76]) box(G.f1, 2.48, 3.1, 0.45, 0.55, z + 0.02, z + 0.6, 'sofa');
for (const z of [1.8, 3.1]) box(G.f1, 2.98, 3.1, 0.5, 0.88, z - 0.2, z + 0.2, 'beige');
label(1, 'KIVIK 三人沙发', 2.9, 1.2, 2.45, '228×95cm 米灰，套子可拆洗');
// floor lamps
cyl(G.f1, 2.65, 1.12, 0, 1.6, 0.012, 'dark'); cyl(G.f1, 2.65, 1.12, 0, 0.02, 0.12, 'dark');
const hk = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 0.22, 20, 1, true), M.dark); hk.position.set(2.65, 1.62, 1.12); G.f1.add(hk);
cyl(G.f1, 0.3, 3.35, 0, 1.7, 0.012, 'dark'); const tg = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.05, 0.12, 20, 1, true), M.white); tg.position.set(0.3, 1.75, 3.35); G.f1.add(tg);
// curtains on the 1F window
box(G.f1, 0, 2.4, CEIL1 - 0.03, CEIL1, 0.08, 0.12, 'white');
for (const x of [0.05, 2.0]) box(G.f1, x, x + 0.35, 0.02, CEIL1 - 0.03, 0.1, 0.16, 'blackout');
box(G.f1, 0.4, 2.0, 0.02, CEIL1 - 0.03, 0.17, 0.18, 'sheer', { cast: false });
label(1, '窗：LILL 纱帘 + MAJGULL 遮光帘', 1.2, 2.3, 0.3);

// =====================================================================
// STAIRS (dogleg, schematic, read from site photo 3236720): lower flight on the inner side
// (x 1.8–2.6) starts beside the bathroom (z 7.6) and rises toward the window; winder landing
// at z 5.4–6.04 (cupboard on its window face); upper flight along the right wall (x 2.6–3.4)
// rises back toward the entry and reaches 2F at z 7.6. Solid white underneath.
// =====================================================================
const R = F2 / 16; // riser 0.175
const TL = 0.26, TU = 1.56 / 7;
for (let i = 0; i < 6; i++) { // lower flight: risers 1–6
  const z2 = 7.6 - i * TL, z1 = z2 - TL, y = (i + 1) * R;
  box(G.stair, 1.8, 2.6, 0, y - 0.03, z1, z2, 'white');
  box(G.stair, 1.8, 2.6, y - 0.03, y, z1 - 0.02, z2, 'oak');
}
const ZL = 7.6 - 6 * TL; // 6.04
box(G.stair, 1.8, 2.6, 0, 7 * R - 0.03, 5.4, ZL, 'white'); box(G.stair, 1.8, 2.6, 7 * R - 0.03, 7 * R, 5.4, ZL, 'oak'); // winder (inner)
box(G.stair, 2.6, W, 0, 8 * R - 0.03, 5.4, ZL, 'white'); box(G.stair, 2.6, W, 8 * R - 0.03, 8 * R, 5.4, ZL, 'oak'); // winder (outer)
for (let i = 0; i < 7; i++) { // upper flight: risers 9–15, then 16 onto the 2F floor at z 7.6
  const z1 = ZL + i * TU, y = (9 + i) * R;
  box(G.stair, 2.6, W, 0, y - 0.03, z1, z1 + TU, 'white');
  box(G.stair, 2.6, W, y - 0.03, y, z1, z1 + TU + 0.02, 'oak');
}
box(G.stair, 1.9, 2.5, 0.08, 0.95, 5.39, 5.4, 'greige'); // cupboard door facing the window
box(G.stair, 2.7, 3.3, 0.08, 0.95, 5.39, 5.4, 'greige');
// glass balustrades with brass handrails
function glassPanel(group, x1, x2, z1, z2, yBase, h = 1.0) {
  box(group, x1, x2, yBase, yBase + h, z1, z2, 'glass', { cast: false });
  box(group, x1 - 0.025, x2 + 0.025, yBase + h, yBase + h + 0.05, z1 - 0.025, z2 + 0.025, 'brass');
}
function slopedRail(group, x, zLow, zHigh, yLow, yHigh) { // y rises with z if yHigh > yLow
  const run = zHigh - zLow, rise = yHigh - yLow, len = Math.hypot(run, rise), a = Math.atan2(rise, run);
  const g = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.9, len), M.glass);
  g.position.set(x, (yLow + yHigh) / 2 + 0.5, (zLow + zHigh) / 2); g.rotation.x = -a; group.add(g);
  const h = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, len), M.brass);
  h.position.set(x, (yLow + yHigh) / 2 + 0.97, (zLow + zHigh) / 2); h.rotation.x = -a; h.castShadow = true; group.add(h);
}
slopedRail(G.stair, 1.8, ZL, 7.6, 6 * R, 0.05);   // lower flight, open (room) side
glassPanel(G.stair, 1.8, 1.8, 5.4, ZL, 7 * R);     // winder, room side
glassPanel(G.stair, 1.8, 2.6, 5.4, 5.4, 7 * R);    // winder, window side
glassPanel(G.stair, 2.6, W, 5.4, 5.4, 8 * R);
slopedRail(G.stair, 2.6, ZL, 7.6, 8 * R, F2);      // upper flight, inner side
// 2F railings round the void (stair arrives at x 2.6–3.4, z 7.6)
glassPanel(G.f2, 1.5, 1.5, 3.62, 7.6, F2);
glassPanel(G.f2, 1.5, 2.6, 7.6, 7.6, F2);
label(1, '折跑楼梯', 2.2, 2.0, 6.6, '按照片推测，真实位置和步数待实测');

// existing chandelier: round brass ceiling plate + spiral of ~25 white cylinder shades
{
  const cx = 2.45, cz = 4.5;
  cyl(G.stair, cx, cz, TOP - 0.04, TOP, 0.32, 'brass', 32);
  for (let k = 0; k < 25; k++) {
    const a = k * 0.78, r = 0.24, y = 4.75 - k * 0.092;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    cyl(G.stair, x, z, y + 0.07, TOP - 0.04, 0.003, 'brass', 4);
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.15, 14), M.bulb); s.position.set(x, y, z); G.stair.add(s);
  }
  const pl = new THREE.PointLight(0xffd9a0, 6, 7, 1.6); pl.position.set(cx, 3.2, cz); G.stair.add(pl);
  label(2, '原有黄铜吊灯', cx - 0.5, 3.6, cz);
}

// =====================================================================
// 2F
// =====================================================================
// Bedroom wall at z 3.6 with door (x 0.4–1.2) and arched glass window (x 1.6–3.0) onto the void
{
  const sh = new THREE.Shape();
  sh.moveTo(0, 0); sh.lineTo(W, 0); sh.lineTo(W, TOP - F2); sh.lineTo(0, TOP - F2); sh.lineTo(0, 0);
  const door = new THREE.Path(); door.moveTo(0.4, 0); door.lineTo(1.2, 0); door.lineTo(1.2, 2.05); door.lineTo(0.4, 2.05); door.lineTo(0.4, 0);
  const archX1 = 1.65, archX2 = 3.05, archY1 = 0.55, archYs = 1.5, rr = (archX2 - archX1) / 2;
  const arch = new THREE.Path(); arch.moveTo(archX1, archY1); arch.lineTo(archX2, archY1); arch.lineTo(archX2, archYs);
  arch.absarc(archX1 + rr, archYs, rr, 0, Math.PI, false); arch.lineTo(archX1, archY1);
  sh.holes.push(door, arch);
  const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: false });
  const m = M.wall.clone(); m.transparent = true;
  const mesh = new THREE.Mesh(geo, m); mesh.position.set(0, F2, 3.55); mesh.castShadow = true; mesh.receiveShadow = true; G.f2.add(mesh);
  fadeWalls.push({ mesh, n: new THREE.Vector3(0, 0, -1), c: new THREE.Vector3(1.7, 3.9, 3.6) });
  // glass + white grid
  const gshape = new THREE.Shape(); gshape.moveTo(archX1, archY1); gshape.lineTo(archX2, archY1); gshape.lineTo(archX2, archYs); gshape.absarc(archX1 + rr, archYs, rr, 0, Math.PI, false); gshape.lineTo(archX1, archY1);
  const gl = new THREE.Mesh(new THREE.ShapeGeometry(gshape), M.window); gl.position.set(0, F2, 3.6); G.f2.add(gl);
  for (let i = 1; i < 4; i++) box(G.f2, archX1 + i * (archX2 - archX1) / 4 - 0.015, archX1 + i * (archX2 - archX1) / 4 + 0.015, F2 + archY1, F2 + archYs + Math.sqrt(Math.max(0, rr * rr - ((i * (archX2 - archX1) / 4) - rr) ** 2)), 3.58, 3.62, 'white');
  for (const y of [0.9, 1.25]) box(G.f2, archX1, archX2, F2 + y - 0.015, F2 + y + 0.015, 3.58, 3.62, 'white');
  colliders[2].push({ x1: 0, x2: 0.4, z1: 3.53, z2: 3.67 }, { x1: 1.2, x2: W, z1: 3.53, z2: 3.67 });
  // door leaf (open)
  const leaf = box(G.f2, 0.4, 0.44, F2, F2 + 2.05, 3.65, 4.45, 'white');
}
label(2, '拱形玻璃窗', 2.35, F2 + 2.15, 3.75, '朝楼梯井，内侧加遮光帘');

// Bedroom: MALM 180×200, headboard on the right wall
box(G.f2, 1.3, W, F2, F2 + 0.3, 1.2, 3.16, 'oakLight', { collide: 2 });
box(G.f2, 3.3, W, F2, F2 + 1.0, 1.2, 3.16, 'oakLight');
box(G.f2, 1.35, 3.3, F2 + 0.3, F2 + 0.5, 1.25, 3.11, 'linen');
box(G.f2, 1.32, 2.7, F2 + 0.5, F2 + 0.56, 1.22, 3.14, 'linen');
box(G.f2, 1.32, 1.9, F2 + 0.3, F2 + 0.57, 1.22, 3.14, 'throw');
for (const z of [1.45, 2.6]) box(G.f2, 2.85, 3.25, F2 + 0.5, F2 + 0.66, z - 0.33, z + 0.33, 'linen');
box(G.f2, 2.95, W, F2, F2 + 0.6, 3.17, 3.53, 'white', { collide: 2 }); // HATTÅSEN
for (const z of [1.12, 3.35]) { box(G.f2, 3.3, W, F2 + 1.15, F2 + 1.3, z - 0.06, z + 0.06, 'white'); const b = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), M.bulb); b.position.set(3.25, F2 + 1.15, z); G.f2.add(b); }
label(2, 'MALM 180 床', 2.3, F2 + 1.1, 2.2, '床头靠右墙 · HATTÅSEN 床头桌 · NYMÅNE 壁灯');
// bedroom window curtains
box(G.f2, 0, 2.4, TOP - 0.03, TOP, 0.08, 0.12, 'white');
for (const x of [0.05, 1.95]) box(G.f2, x, x + 0.4, F2 + 0.02, TOP - 0.03, 0.1, 0.17, 'blackout');
label(2, '卧室', 0.7, F2 + 1.6, 1.5, 'MAJGULL 遮光帘');

// Corridor gold frame wall: 4× SILVERHÖJDEN 50×70 on the left wall
[[4.6, 'art1'], [5.25, 'art2'], [5.9, 'art3'], [6.55, 'art2']].forEach(([z, m]) => {
  box(G.f2, 0, 0.03, F2 + 1.05, F2 + 1.75, z, z + 0.5, 'brass');
  box(G.f2, 0.031, 0.034, F2 + 1.1, F2 + 1.7, z + 0.05, z + 0.45, m);
});
label(2, '走廊画框墙', 0.45, F2 + 2.05, 5.85, 'SILVERHÖJDEN 金色 50×70 ×4');

// Reading nook x 2.2–3.4, z 7.6–9.47
box(G.f2, 2.25, 3.05, F2, F2 + 0.012, 7.95, 9.45, 'rugBeige', { cast: false }); // LOKALTÅG
// BILLY 80×30×202 + OXBERG glass doors on the right wall
// (moved next to the chair: the upper stair flight arrives along the right wall at z 7.6)
const BZ = 8.64;
box(G.f2, 3.1, W, F2, F2 + 2.02, BZ, BZ + 0.8, 'white', { collide: 2 });
box(G.f2, 3.08, 3.1, F2 + 0.05, F2 + 1.95, BZ + 0.03, BZ + 0.4, 'glass');
box(G.f2, 3.08, 3.1, F2 + 0.05, F2 + 1.95, BZ + 0.4, BZ + 0.77, 'glass');
for (let i = 0; i < 5; i++) { const y = F2 + 0.35 + i * 0.36; box(G.f2, 3.12, 3.38, y, y + 0.22, BZ + 0.05, BZ + 0.75, i % 2 ? 'art2' : 'art3'); }
// POÄNG facing the void (toward -z)
{
  const g = new THREE.Group(); g.position.set(2.64, F2, 9.0); G.f2.add(g);
  const local = (x1, x2, y1, y2, z1, z2, m) => box(g, x1, x2, y1, y2, z1, z2, m);
  const rod = (x, y1, z1, y2, z2, m = 'birch', t = 0.035) => { const len = Math.hypot(y2 - y1, z2 - z1); const r = new THREE.Mesh(new THREE.BoxGeometry(0.025, t, len), M[m]); r.position.set(x, (y1 + y2) / 2, (z1 + z2) / 2); r.rotation.x = -Math.atan2(y2 - y1, z2 - z1); r.castShadow = true; g.add(r); };
  for (const x of [-0.32, 0.32]) {
    rod(x, 0.02, -0.40, 0.02, 0.38);   // floor runner
    rod(x, 0.02, -0.40, 0.52, -0.36);  // front upright
    rod(x, 0.55, -0.38, 0.55, 0.12);   // armrest
    rod(x, 0.55, 0.12, 0.02, 0.38);    // back sweep down to the runner
  }
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.09, 0.52), M.beige); seat.position.set(0, 0.4, -0.1); seat.rotation.x = 0.15; seat.castShadow = true; g.add(seat);
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.72, 0.09), M.beige); back.position.set(0, 0.73, 0.3); back.rotation.x = 0.38; back.castShadow = true; g.add(back);
  const cush = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.1), M.cushion); cush.position.set(0, 0.66, 0.2); cush.rotation.x = 0.38; g.add(cush);
  const th = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.45, 0.45), M.throw); th.position.set(0.345, 0.34, -0.05); g.add(th);
  colliders[2].push({ x1: 2.3, x2: 2.98, z1: 8.6, z2: 9.43 });
}
// NYMÅNE + 2 small gold frames on the right wall beside the bookcase
box(G.f2, 3.3, W, F2 + 1.5, F2 + 1.62, 8.4, 8.52, 'white');
{ const b = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), M.bulb); b.position.set(3.24, F2 + 1.5, 8.46); G.f2.add(b); const p = new THREE.PointLight(0xffc98a, 1.2, 3, 2); p.position.set(3.0, F2 + 1.4, 8.8); G.f2.add(p); }
for (const z of [7.75, 8.07]) { box(G.f2, 3.37, W, F2 + 1.25, F2 + 1.65, z, z + 0.3, 'brass'); box(G.f2, 3.365, 3.37, F2 + 1.29, F2 + 1.61, z + 0.04, z + 0.26, 'art1'); }
label(2, '读书角 · POÄNG', 2.6, F2 + 1.35, 9.05, '面向楼梯井 · LOKALTÅG 地毯 · NYMÅNE 壁灯');
label(2, 'BILLY + OXBERG 玻璃门', 2.85, F2 + 2.3, BZ + 0.4, '80×30×202cm · 楼梯到顶后放椅子旁');

// Recess: raised step z 9.47–11.07, low beam, PAX + curtain, inner storage
const STEP = 0.18;
box(G.f2, 0, 2.6, F2, F2 + STEP, 9.47, D, 'oak');
box(G.f2, 2.6, W, TOP - 0.45, TOP, 9.47, 9.77, 'white'); // beam (storage side only)
for (const x of [0.6, 1.6]) {
  box(G.f2, x, x + 1.0, F2 + STEP, F2 + STEP + 2.01, 10.49, D, 'white', { collide: 2 });
  box(G.f2, x + 0.499, x + 0.501, F2 + STEP + 0.05, F2 + STEP + 1.95, 10.47, 10.49, 'greige');
}
box(G.f2, 0.6, 2.6, TOP - 0.47, TOP - 0.45, 10.38, 10.42, 'white');
box(G.f2, 0.6, 1.35, F2 + STEP + 0.02, TOP - 0.47, 10.39, 10.41, 'curtain');
box(G.f2, 0.02, 0.04, F2 + STEP + 0.3, F2 + STEP + 1.8, 9.85, 10.5, 'glass'); // NISSEDAL mirror on the left wall
label(2, '衣帽区 · PAX ×2', 1.6, F2 + 2.45, 10.7, '台阶凹位 · 布帘防尘 · 净高待实测');
// inner storage x 2.6–3.4 (partition with a low opening under the beam)
box(G.f2, 2.6, 2.7, F2, TOP, 9.47, 9.6, 'wallIn', { collide: 2 });
box(G.f2, 2.6, 2.7, F2 + 1.4, TOP, 9.6, 10.3, 'wallIn');
box(G.f2, 2.6, 2.7, F2, TOP, 10.3, 10.31, 'wallIn');
box(G.f2, 2.7, W, F2, F2 + 0.01, 9.47, 10.3, 'oak', { cast: false });
colliders[2].push({ x1: 2.6, x2: W, z1: 9.47, z2: 10.3 });
for (const y of [0.0, 0.6, 1.2]) box(G.f2, 2.9, W, F2 + y + 0.02, F2 + y + 0.4, 9.7, 10.25, 'sheer');
label(2, '储藏室', 2.95, F2 + 1.75, 9.9, 'IVAR + SAMLA 收纳箱（梁下，需弯腰进）').userData.always = true;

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
const views = {
  all: { p: [9.5, 10.5, 14.5], t: [1.7, 1.6, 5.5] },
  f1: { p: [8.5, 9.0, 12.5], t: [1.7, 0.4, 5.5] },
  f2: { p: [8.5, 11.5, 12.5], t: [1.7, 3.2, 5.5] },
};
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
const player = { x: 1.3, z: 10.4, h: 0, yaw: 0, pitch: -0.05 };
const presets = {
  entry: { x: 1.3, z: 10.4, h: 0, yaw: 0, pitch: -0.05 },
  living: { x: 1.2, z: 6.0, h: 0, yaw: 0.12, pitch: -0.1 },
  nook: { x: 0.55, z: 7.85, h: F2, yaw: -2.05, pitch: -0.2 },
  seat: { x: 2.64, z: 9.05, h: F2, yaw: 0.15, pitch: -0.05, eye: 1.1 },
  bedroom: { x: 0.8, z: 3.2, h: F2, yaw: -0.45, pitch: -0.15 },
  corridor: { x: 0.8, z: 9.2, h: F2, yaw: 0.05, pitch: -0.08 },
};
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
function heightAt(x, z, cur) {
  // stair is solid underneath, so 1F walkers are stopped by the height difference
  if (x >= 1.8 && x < 2.6 && z >= ZL && z <= 7.6) return Math.max(0, (7.6 - z) / (7.6 - ZL) * 6 * R); // lower flight
  if (x >= 1.8 && x < 2.6 && z >= 5.4 && z < ZL) return 7 * R; // winder inner
  if (x >= 2.6 && x <= W && z >= 5.4 && z < ZL) return 8 * R;  // winder outer
  if (x >= 2.6 && x <= W && z >= ZL && z <= 7.6) return 8 * R + (z - ZL) / (7.6 - ZL) * 8 * R; // upper flight
  if (cur > 2.0) {
    if (x > 1.5 && z > 3.6 && z < 7.6) return 0; // void
    if (z >= 9.47 && x < 2.6) return F2 + STEP;
    return F2;
  }
  return 0;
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
window.__dbg = { player, keys, stepWalk, render: () => { updateWalls(); updateLabels(); renderer.render(scene, camera); } };
frame();
