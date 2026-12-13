// Validate the catalog and every project without a browser, then build each project's scene in Node and print a summary.
// Fails (exit 1) on schema errors (zod, src/schema.ts), unknown products / prefabs / materials, duplicate item ids, or anything
// the builder rejects; warns about catalog entries nobody uses, unpriced products and a catalog currency other than the project's; prints
// each project's 清单 totals (要买 / 已有 / 未定价, src/shopping.ts). When every project is checked, exactly one must have
// "default": true (the one the site opens without ?p=) and it must not be hidden.
// Usage: node check.ts [--root <dir>] [projects/<id> ...] (default: every project; --root: a repo-like folder with catalog/ and
// projects/, default this repo; the new-project test uses it on a temp folder)
import fs from 'fs';
import path from 'path';
import * as THREE from 'three';
import type { z } from 'zod';
import { buildLayout } from './src/three/builder.ts';
import { composeLayout, type Catalog, type ProjectFiles } from './src/project.ts';
import { SCHEMAS, type FileKind } from './src/schema.ts';
import { crossCheck } from './src/validate.ts';
import { currencySymbol, datesText, money, shoppingList } from './src/shopping.ts';

const argv = process.argv.slice(2), ri = argv.indexOf('--root');
if (ri >= 0 && !argv[ri + 1]) { console.error('usage: node check.ts [--root <dir>] [projects/<id> ...]'); process.exit(2); }
const root = ri >= 0 ? path.resolve(argv[ri + 1]) : import.meta.dirname;
const only = argv.filter((a, i) => i !== ri && i !== ri + 1 || ri < 0);
const errors: string[] = [], warnings: string[] = [];

function load<K extends FileKind>(rel: string, kind: K): z.infer<(typeof SCHEMAS)[K]> | null {
  let raw: unknown;
  try { raw = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')); } catch (e) { errors.push(`${rel}: ${(e as Error).message}`); return null; }
  const r = SCHEMAS[kind].safeParse(raw);
  if (!r.success) { for (const i of r.error.issues.slice(0, 20)) errors.push(`${rel}: ${i.path.join('.') || '(root)'}: ${i.message}`); return null; }
  return r.data as z.infer<(typeof SCHEMAS)[K]>;
}

const catalog = {
  ikea: load('catalog/ikea.json', 'ikea'),
  prefabs: load('catalog/prefabs.json', 'prefabs'),
  materials: load('catalog/materials.json', 'materials'),
};
const dirs = only.length ? only
  : fs.readdirSync(path.join(root, 'projects')).filter(d => fs.statSync(path.join(root, 'projects', d)).isDirectory()).map(d => `projects/${d}`);
const used = { materials: new Set<string>(), products: new Set<string>(), prefabs: new Set<string>() };
const defaults: string[] = [];

for (const dir of dirs) {
  const proj = { project: load(`${dir}/project.json`, 'project'), house: load(`${dir}/house.json`, 'house'), furniture: load(`${dir}/furniture.json`, 'furniture') };
  if (!proj.project || !proj.house || !proj.furniture || !catalog.ikea || !catalog.prefabs || !catalog.materials) continue;
  if (proj.project.id !== path.basename(dir)) errors.push(`${dir}/project.json: id "${proj.project.id}" does not match the folder name`);
  if (proj.project.default) defaults.push(dir);
  if (proj.project.default && proj.project.hidden) errors.push(`${dir}/project.json: the default project cannot be hidden`);
  const n0 = errors.length;
  const u = crossCheck(proj as ProjectFiles, catalog as Catalog, dir, m => errors.push(m), m => warnings.push(m));
  for (const k of ['materials', 'products', 'prefabs'] as const) u[k].forEach(v => used[k].add(v));
  if (errors.length > n0) continue;
  try {
    const layout = composeLayout(proj as ProjectFiles, catalog as Catalog);
    const scene = new THREE.Scene();
    const r = buildLayout(layout, scene, { makeLabel: () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; } });
    let meshes = 0; scene.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes++; });
    console.log(`${dir}: ${proj.house.items.length} house + ${proj.furniture.items.length} furniture items, ${meshes} meshes, ${r.labelSprites.length} labels, colliders 1F ${r.colliders[1].length} / 2F ${r.colliders[2].length}`);
    const count = new Map<string, number>();
    for (const i of layout.items) for (const n of i.ikea || []) { const k = `${i.level === 2 ? '2F' : '1F'}  ${n}`; count.set(k, (count.get(k) || 0) + 1); }
    console.log('IKEA items:\n' + [...count].map(([k, n]) => `  ${k}${n > 1 ? `  ×${n}` : ''}`).join('\n'));
    const { totals: t } = shoppingList(proj.furniture.items, catalog as Catalog), sym = currencySymbol(proj.project.currency), budget = proj.project.budget;
    console.log(`清单: 要买 ${money(t.buy, sym)}${budget !== undefined ? ` / 预算 ${money(budget, sym)}${t.buy > budget ? '（超出预算）' : ''}` : ''} · 已有 ${money(t.owned, sym)} · 未定价 ${t.unpriced} 件${t.dates ? ' · ' + datesText(t.dates) : ''}`);
  } catch (e) { errors.push(`${dir}: ${(e as Error).message}`); }
}

if (!only.length && defaults.length !== 1) errors.push(`projects: exactly one project.json needs "default": true (the project the site opens), found ${defaults.length ? defaults.join(', ') : 'none'}`);
// unused catalog entries are only reported when every project was checked and loaded without errors
if (!only.length && !errors.length && catalog.ikea && catalog.prefabs && catalog.materials) {
  const unused = (kind: string, all: string[], u: Set<string>) => { const x = all.filter(n => !u.has(n)); if (x.length) warnings.push(`catalog/${kind}.json: unused: ${x.join(', ')}`); };
  unused('ikea', catalog.ikea.products.map(p => p.id), used.products);
  unused('prefabs', Object.keys(catalog.prefabs.prefabs), used.prefabs);
  unused('materials', Object.keys(catalog.materials.materials), used.materials);
}
for (const w of warnings) console.warn('warning:', w);
if (errors.length) { for (const e of errors) console.error('error:', e); process.exit(1); }
