// One-off phase-1b migration: layout.json -> catalog/{ikea,prefabs,materials}.json + projects/aoyuan-loft/{project,house,furniture}.json,
// then the acceptance diff (old layout vs composed project: every mesh's world bbox, light, collider, 2D plan rect and label within 1e-6).
// Kept in the repo until Kan signs off the diff, so it can be re-run after a rebase:
//   git show 8d8780e:layout.json > $TMPDIR/layout.json         (the last main commit with layout.json; use the rebased base if main changed it)
//   node tools/migrate-1b.ts $TMPDIR/layout.json               (writes the files, prints the diff report; exit 1 on any difference)
//   node tools/migrate-1b.ts $TMPDIR/layout.json --table       (also prints the ikea -> buy mapping table as Markdown)
//   node tools/migrate-1b.ts $TMPDIR/layout.json --verify-only (diff only, writes nothing)
import fs from 'fs';
import path from 'path';
import * as THREE from 'three';
import { buildLayout } from '../src/three/builder.ts';
import { composeLayout, type Catalog, type ProjectFiles } from '../src/project.ts';
import { formatJson } from '../src/format.ts';
import type { Item, Layout, Part } from '../src/layout.ts';

const args = process.argv.slice(2);
const src = args.find(a => !a.startsWith('--')) || 'layout.json';
const root = path.resolve(import.meta.dirname, '..');
const old: Layout = JSON.parse(fs.readFileSync(src, 'utf8'));

// ---------- which items are the house (fixed, absolute coordinates, never draggable) ----------
const HOUSE = ['floor-1f', 'slab-2f', 'roof', 'shell-1f', 'shell-2f', 'ac-room-1f', 'ac-room-2f', 'kitchen', 'bathroom', 'shaft-1f', 'shaft-2f', 'ac-1f', 'ac-2f',
  'stair-extras', 'void-railing-2f', 'chandelier', 'bedroom-wall', 'bedroom-pier', 'radiator-1f', 'radiator-bedroom', 'radiator-2f', 'bedroom-beam',
  'corridor-pillar', 'corridor-beam-2f', 'storage-beam-2f', 'recess'];
// the old viewer.ts PICK_SKIP: every item it matches gets pick:false (incl. bedroom-wall-lamps through the ^bedroom-wall prefix)
const PICK_SKIP = /^(floor-1f|slab|shell|roof|ac-room|void-railing|stair-extras|chandelier|bedroom-wall|bathroom$|shaft|recess$|nook-wall)/;

// ---------- catalog/ikea.json and the hand-written old string -> buy mapping ----------
type P = { id: string; name: string; size?: string; note?: string };
const PRODUCTS: P[] = [
  { id: 'tjusig-hook', name: 'TJUSIG 挂钩' },
  { id: 'nissedal-mirror-black-40x150', name: 'NISSEDAL 镜子 黑色', size: '40×150' },
  { id: 'nissedal-mirror-40x150', name: 'NISSEDAL 镜子', size: '40×150', note: '衣帽区穿衣镜，颜色未定（入户那面是黑色）' },
  { id: 'lisabo-table-88x78', name: 'LISABO 桌', size: '88×78' },
  { id: 'lisabo-chair', name: 'LISABO 椅' },
  { id: 'frosvi-folding-chair', name: 'FRÖSVI 折叠椅' },
  { id: 'bjorksta-frame-140x100-black', name: 'BJÖRKSTA 框 黑色', size: '140×100' },
  { id: 'mosslanda-ledge-115', name: 'MOSSLANDA 图片架', size: '115cm' },
  { id: 'kallax-77x77', name: 'KALLAX 搁架', size: '77×77' },
  { id: 'kallax-door-insert', name: 'KALLAX 门', size: '33×33' },
  { id: 'stoense-rug-170x240', name: 'STOENSE 地毯', size: '170×240' },
  { id: 'lack-coffee-table', name: 'LACK 茶几' },
  { id: 'kivik-3-seat-sofa', name: 'KIVIK 3 人沙发', size: '228×95' },
  { id: 'lill-net-curtain', name: 'LILL 纱帘' },
  { id: 'majgull-blackout-curtain', name: 'MAJGULL 遮光帘' },
  { id: 'malm-bed-180x200', name: 'MALM 床', size: '180×200' },
  { id: 'hattasen-bedside-table', name: 'HATTÅSEN 床头桌' },
  { id: 'nymane-wall-lamp', name: 'NYMÅNE 壁灯' },
  { id: 'silverhojden-gold-61x91', name: 'SILVERHÖJDEN 框 金色', size: '61×91' },
  { id: 'silverhojden-gold-50x70', name: 'SILVERHÖJDEN 框 金色', size: '50×70' },
  { id: 'silverhojden-gold-30x40', name: 'SILVERHÖJDEN 框 金色', size: '30×40' },
  { id: 'lokaltag-rug-80x150', name: 'LOKALTÅG 地毯', size: '80×150' },
  { id: 'poang-armchair', name: 'POÄNG 扶手椅 桦木/Knisa 浅米色' },
  { id: 'ullerslev-sheepskin', name: 'ULLERSLEV 羊皮垫 浅棕' },
  { id: 'kustfly-cushion', name: 'KUSTFLY 靠垫' },
  { id: 'sandbrodd-throw', name: 'SANDBRODD 盖毯 橙红' },
  { id: 'gladom-tray-table', name: 'GLADOM 托盘桌', size: 'Ø45' },
  { id: 'rodflik-work-lamp', name: 'RÖDFLIK 工作灯 浅米色' },
  { id: 'lack-wall-shelf-110x26', name: 'LACK 墙搁板 白橡木纹', size: '110×26' },
  { id: 'fado-table-lamp', name: 'FADO 台灯' },
  { id: 'fejka-snake-plant', name: 'FEJKA 仿真虎尾兰', size: '9cm' },
  { id: 'pax-wardrobe-100x58x201', name: 'PAX 衣柜', size: '100×58×201' },
  { id: 'ivar-83-42', name: 'IVAR 搁架组合', size: '83+42×179×50' },
  { id: 'samla-box-39x28x28', name: 'SAMLA 收纳箱', size: '39×28×28' },
  { id: 'kuggis-box-26x35x15', name: 'KUGGIS 收纳盒', size: '26×35×15' },
  { id: 'motion-led', name: '感应 LED', note: '不一定是 IKEA 款：带感应、用电池的橱柜灯' },
  { id: 'skadis-pegboard-76x56', name: 'SKÅDIS 洞洞板', size: '76×56' },
];
type B = { product: string; qty?: number; note?: string };
const BUY: Record<string, B[]> = {
  'TJUSIG 挂钩': [{ product: 'tjusig-hook' }],
  'NISSEDAL 镜子 黑色 40×150': [{ product: 'nissedal-mirror-black-40x150' }],
  'NISSEDAL 镜子 40×150': [{ product: 'nissedal-mirror-40x150' }],
  'LISABO 88×78': [{ product: 'lisabo-table-88x78' }],
  'FRÖSVI 折叠椅 ×2（收在梯下柜）': [{ product: 'frosvi-folding-chair', qty: 2, note: '收在梯下柜' }],
  'LISABO 椅': [{ product: 'lisabo-chair' }],
  'BJÖRKSTA 框 140×100 黑色': [{ product: 'bjorksta-frame-140x100-black' }],
  'MOSSLANDA 115cm ×2': [{ product: 'mosslanda-ledge-115', qty: 2 }],
  'KALLAX 77×77 + 门 ×4': [{ product: 'kallax-77x77' }, { product: 'kallax-door-insert', qty: 4 }],
  'STOENSE 170×240': [{ product: 'stoense-rug-170x240' }],
  'LACK 茶几': [{ product: 'lack-coffee-table' }],
  'KIVIK 3 人沙发 228×95': [{ product: 'kivik-3-seat-sofa' }],
  'LILL 纱帘': [{ product: 'lill-net-curtain' }],
  'MAJGULL 遮光帘': [{ product: 'majgull-blackout-curtain' }],
  'MALM 180×200': [{ product: 'malm-bed-180x200' }],
  'HATTÅSEN': [{ product: 'hattasen-bedside-table' }],
  'NYMÅNE 壁灯 ×2': [{ product: 'nymane-wall-lamp', qty: 2 }],
  'SILVERHÖJDEN 金色 61×91': [{ product: 'silverhojden-gold-61x91' }],
  'SILVERHÖJDEN 金色 50×70': [{ product: 'silverhojden-gold-50x70' }],
  'LOKALTÅG 80×150': [{ product: 'lokaltag-rug-80x150' }],
  'POÄNG 桦木/Knisa 浅米色': [{ product: 'poang-armchair' }],
  'ULLERSLEV 羊皮垫 浅棕': [{ product: 'ullerslev-sheepskin' }],
  'KUSTFLY 靠垫': [{ product: 'kustfly-cushion' }],
  'SANDBRODD 盖毯 橙红': [{ product: 'sandbrodd-throw' }],
  'GLADOM 托盘桌 Ø45': [{ product: 'gladom-tray-table' }],
  'RÖDFLIK 工作灯 浅米色': [{ product: 'rodflik-work-lamp' }],
  'LACK 墙搁板 110×26 白橡木纹 ×2': [{ product: 'lack-wall-shelf-110x26', qty: 2 }],
  'FADO 台灯': [{ product: 'fado-table-lamp' }],
  'FEJKA 仿真虎尾兰 9cm': [{ product: 'fejka-snake-plant' }],
  'SILVERHÖJDEN 金色 30×40 ×2': [{ product: 'silverhojden-gold-30x40', qty: 2 }],
  'PAX 100×58×201': [{ product: 'pax-wardrobe-100x58x201' }],
  'IVAR 83+42×179×50（侧板 ×3）': [{ product: 'ivar-83-42', note: '侧板 ×3' }],
  'SAMLA 收纳箱 39×28×28 ×4': [{ product: 'samla-box-39x28x28', qty: 4 }],
  'KUGGIS 收纳盒 26×35×15 ×8': [{ product: 'kuggis-box-26x35x15', qty: 8 }],
  '感应 LED（带感应电池款）': [{ product: 'motion-led', note: '带感应电池款' }],
  'SKÅDIS 洞洞板 76×56': [{ product: 'skadis-pegboard-76x56' }],
};

// ---------- helpers ----------
const r6 = (v: number) => { const r = Math.round(v * 1e6) / 1e6; return Object.is(r, -0) ? 0 : r; };
const r3 = (v: number) => { const r = Math.round(v * 1e3) / 1e3; return Object.is(r, -0) ? 0 : r; };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const makeLabel = () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; };

/** shift a pos-less item's part by (-dx, -dz); y untouched. Whitelisted part types only. */
function shiftPart(p: Part, dx: number, dz: number, id: string): Part {
  const q = clone(p), R = (r: number[], d: number) => r.map(v => r6(v - d));
  switch (q.t) {
    case 'box': case 'collider': q.x = R(q.x, dx); q.z = R(q.z, dz); break;
    case 'cyl': q.at = [r6(q.at[0] - dx), r6(q.at[1] - dz)]; break;
    case 'sphere': case 'poster': case 'light': q.at = [r6(q.at[0] - dx), q.at[1], r6(q.at[2] - dz)]; break;
    case 'rod': q.x = r6(q.x - dx); q.from = [q.from[0], r6(q.from[1] - dz)]; q.to = [q.to[0], r6(q.to[1] - dz)]; break;
    case 'rbox': q.c = [r6(q.c[0] - dx), q.c[1], r6(q.c[2] - dz)]; break;
    default: throw new Error(`item ${id}: part type "${q.t}" is not in the migration whitelist`);
  }
  return q;
}

/** world x/z bbox centre of every item's meshes (old absolute coordinates) */
function centres(layout: Layout): Record<string, [number, number]> {
  const scene = new THREE.Scene(), r = buildLayout(layout, scene, { makeLabel });
  scene.updateMatrixWorld(true);
  const out: Record<string, [number, number]> = {};
  for (const [id, g] of Object.entries(r.itemGroups)) {
    const bb = new THREE.Box3(); g.traverse(o => { if ((o as THREE.Mesh).isMesh) bb.expandByObject(o); });
    if (!bb.isEmpty()) out[id] = [(bb.min.x + bb.max.x) / 2, (bb.min.z + bb.max.z) / 2];
  }
  return out;
}

// ---------- migrate ----------
function migrate(): { files: Record<string, unknown>; catalog: Catalog; proj: ProjectFiles } {
  const missing = HOUSE.filter(id => !old.items.some(i => i.id === id));
  if (missing.length) throw new Error('house items not in layout: ' + missing.join(', '));
  const unknownStrings = [...new Set(old.items.flatMap(i => i.ikea || []))].filter(s => !BUY[s]);
  if (unknownStrings.length) throw new Error('IKEA strings without a mapping: ' + unknownStrings.join(' | '));
  const ids = new Set(PRODUCTS.map(p => p.id));
  for (const lines of Object.values(BUY)) for (const b of lines) if (!ids.has(b.product)) throw new Error('mapping to unknown product ' + b.product);

  // split the NISSEDAL mirror out of recess (recess stays in the house)
  const items: Item[] = [];
  for (const it0 of old.items) {
    const it = clone(it0);
    if (it.id === 'recess') {
      const k = it.parts!.findIndex(p => p.mat === 'mirror');
      if (k < 0 || !/NISSEDAL/.test(String(it.parts![k].note))) throw new Error('recess: mirror part not found');
      const [mirror] = it.parts!.splice(k, 1);
      const mirrorIkea = it.ikea; delete it.ikea;
      items.push(it);
      items.push({ id: 'recess-mirror', name: '衣帽区穿衣镜', ikea: mirrorIkea, level: 2,
        note: 'phase 1b: split out of recess (the step stays in the house). v20: NISSEDAL 40×150 on the left wall by the step (z 9.5–9.9), clear of pax-1’s left door swing (z 9.99–10.49)', parts: [mirror] });
      continue;
    }
    items.push(it);
  }
  const ctr = centres({ ...old, items });

  const order = ['id', 'name', 'level', 'group', 'pos', 'elev', 'rotY', 'prefab', 'vars', 'buy', 'pick', 'locked', 'note', 'label', 'parts'];
  const tidy = (o: Record<string, unknown>) => {
    const extra = Object.keys(o).filter(k => !order.includes(k));
    if (extra.length) throw new Error(`item ${o.id}: unexpected fields ${extra.join(', ')}`);
    return Object.fromEntries(order.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
  };
  const houseItems: Record<string, unknown>[] = [], furnItems: Record<string, unknown>[] = [];
  for (const it of items) {
    const o: Record<string, unknown> = { ...it };
    if (it.ikea) { o.buy = it.ikea.flatMap(s => BUY[s].map(b => ({ ...b }))); delete o.ikea; }
    if (PICK_SKIP.test(it.id)) o.pick = false;
    if (HOUSE.includes(it.id)) { houseItems.push(tidy(o)); continue; }
    if (it.group) throw new Error(`furniture ${it.id} has a group`);
    o.level = it.level || 1;
    if (!it.pos) {
      if (it.rotY || it.elev) throw new Error(`item ${it.id}: rotY/elev without pos`);
      const c = ctr[it.id]; if (!c) throw new Error(`item ${it.id}: no meshes to centre on`);
      const [dx, dz] = [r3(c[0]), r3(c[1])];
      o.pos = [dx, dz];
      o.parts = (it.parts || []).map(p => shiftPart(p, dx, dz, it.id));
      if (it.label) {
        const sh = (l: { at: number[] }) => ({ ...l, at: [r6(l.at[0] - dx), l.at[1], r6(l.at[2] - dz)] });
        o.label = Array.isArray(it.label) ? it.label.map(sh) : sh(it.label);
      }
    }
    if (o.parts && !(o.parts as Part[]).length) delete o.parts;
    furnItems.push(tidy(o));
  }

  const { meta, dims, floors, stairs, views, plan2d, walkSpots } = old;
  const sv = { schemaVersion: 1 };
  const ref = (depth: number, kind: string) => ({ $schema: '../'.repeat(depth) + `schema/${kind}.schema.json` });
  const files: Record<string, unknown> = {
    'catalog/ikea.json': { ...ref(1, 'ikea'), ...sv, products: PRODUCTS },
    'catalog/prefabs.json': { ...ref(1, 'prefabs'), ...sv, prefabs: old.prefabs },
    'catalog/materials.json': { ...ref(1, 'materials'), ...sv, materials: old.materials },
    'projects/aoyuan-loft/project.json': { ...ref(2, 'project'), ...sv, id: 'aoyuan-loft', name: 'Kan 的西安 Loft', currency: 'CNY' },
    'projects/aoyuan-loft/house.json': { ...ref(2, 'house'), ...sv, meta, dims, floors, stairs, views, plan2d, walkSpots, items: houseItems },
    'projects/aoyuan-loft/furniture.json': { ...ref(2, 'furniture'), ...sv, items: furnItems },
  };
  const f = files as Record<string, never>;
  return {
    files,
    catalog: { ikea: f['catalog/ikea.json'], prefabs: f['catalog/prefabs.json'], materials: f['catalog/materials.json'] },
    proj: { project: f['projects/aoyuan-loft/project.json'], house: f['projects/aoyuan-loft/house.json'], furniture: f['projects/aoyuan-loft/furniture.json'] },
  };
}

// ---------- acceptance diff ----------
type Snap = { meshes: Map<string, number[]>; lights: Map<string, number[]>; colliders: string[][]; plan: string[][]; labels: string[] };
function snapshot(layout: Layout, rename: (key: string) => string = k => k): Snap {
  const scene = new THREE.Scene(), r = buildLayout(layout, scene, { makeLabel });
  scene.updateMatrixWorld(true);
  const meshes = new Map<string, number[]>(), lights = new Map<string, number[]>();
  for (const [id, g] of Object.entries(r.itemGroups)) {
    let m = 0, l = 0;
    g.traverse(o => {
      if ((o as THREE.Mesh).isMesh) { const bb = new THREE.Box3().setFromObject(o); meshes.set(rename(`${id}#${m++}`), [...bb.min.toArray(), ...bb.max.toArray()]); }
      else if ((o as THREE.Light).isLight) lights.set(rename(`${id}#L${l++}`), o.getWorldPosition(new THREE.Vector3()).toArray());
    });
  }
  const fx = (v: number) => r6(v).toFixed(6);
  const colliders = [1, 2].map(lv => r.colliders[lv].map(c => [c.x1, c.x2, c.z1, c.z2].map(fx).join(',') + ',' + c.maxH).sort());
  const plan = [1, 2].map(lv => r.plan[lv].map(p => [rename(`${p.item}#0`).split('#')[0], p.kind, ...[p.x1, p.x2, p.z1, p.z2].map(fx)].join(',')).sort());
  const labels = r.labelSprites.map(s => [s.userData.text, s.userData.level, ...s.position.toArray().map(fx)].join(',')).sort();
  return { meshes, lights, colliders, plan, labels };
}

function verify(proj: ProjectFiles, catalog: Catalog): string[] {
  const problems: string[] = [];
  // recess mesh #2 (the mirror, the last of recess's three parts in the old file) is recess-mirror #0 in the new layout;
  // recess's labels/plan rects stay with recess. Re-check this index if recess's parts change before a re-run
  const a = snapshot(old, k => (k === 'recess#2' ? 'recess-mirror#0' : k));
  const b = snapshot(composeLayout(proj, catalog));
  for (const [kind, A, Bm] of [['mesh', a.meshes, b.meshes], ['light', a.lights, b.lights]] as const) {
    if (A.size !== Bm.size) problems.push(`${kind} count ${A.size} -> ${Bm.size}`);
    for (const [k, v] of A) {
      const w = Bm.get(k);
      if (!w) { problems.push(`${kind} ${k} missing`); continue; }
      const d = Math.max(...v.map((x, i) => Math.abs(x - w[i])));
      if (d > 1e-6) problems.push(`${kind} ${k} moved by ${d}`);
    }
  }
  for (const key of ['colliders', 'plan'] as const) for (const lv of [0, 1]) if (JSON.stringify(a[key][lv]) !== JSON.stringify(b[key][lv])) problems.push(`${key} ${lv + 1}F differ`);
  if (JSON.stringify(a.labels) !== JSON.stringify(b.labels)) problems.push('labels differ');
  console.log(`acceptance diff: ${a.meshes.size} meshes, ${a.lights.size} lights, colliders ${a.colliders[0].length}/${a.colliders[1].length}, plan rects ${a.plan[0].length}/${a.plan[1].length}, ${a.labels.length} labels compared`);
  return problems;
}

const { files, catalog, proj } = migrate();
if (!args.includes('--verify-only')) {
  for (const [rel, v] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, formatJson(v));
  }
  console.log('wrote ' + Object.keys(files).join(', '));
}
if (args.includes('--table')) {
  const byId = new Map(PRODUCTS.map(p => [p.id, p]));
  console.log('\n| old `ikea` string | items | buy lines (product id ×qty · note) | new display text |\n|---|---|---|---|');
  for (const [s, lines] of Object.entries(BUY)) {
    const its = old.items.filter(i => i.ikea?.includes(s)).map(i => (i.id === 'recess' ? 'recess-mirror' : i.id)).join(', ');
    const shown = lines.map(b => { const p = byId.get(b.product)!; return p.name + (p.size ? ' ' + p.size : '') + ((b.qty ?? 1) > 1 ? ' ×' + b.qty : '') + (b.note ? '（' + b.note + '）' : ''); });
    console.log(`| ${s} | ${its} | ${lines.map(b => `\`${b.product}\`${b.qty ? ' ×' + b.qty : ''}${b.note ? ' · ' + b.note : ''}`).join(' + ')} | ${shown.join(' · ')} |`);
  }
}
const problems = verify(proj, catalog);
console.log(problems.length ? 'DIFFERENCES:\n  ' + problems.slice(0, 40).join('\n  ') : 'no differences (every value within 1e-6)');
if (problems.length) process.exitCode = 1;
