// Validate layout.json without a browser: builds the scene in Node and prints a summary.
// Fails (exit 1) on unknown materials, part types, prefabs or groups. Usage: node check.ts [layout.json]
import fs from 'fs';
import * as THREE from 'three';
import { buildLayout } from './src/three/builder.ts';
import type { Layout } from './src/layout.ts';

const file = process.argv[2] || 'layout.json';
const layout: Layout = JSON.parse(fs.readFileSync(file, 'utf8'));
const scene = new THREE.Scene();
try {
  const r = buildLayout(layout, scene, { makeLabel: () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; } });
  let meshes = 0; scene.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes++; });
  const ids = layout.items.map(i => i.id), dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) throw new Error('duplicate item ids: ' + [...new Set(dup)].join(', '));
  console.log(`${file}: ${layout.items.length} items, ${meshes} meshes, ${r.labelSprites.length} labels, colliders 1F ${r.colliders[1].length} / 2F ${r.colliders[2].length}`);
  const count = new Map<string, number>();
  for (const i of layout.items) for (const n of i.ikea || []) { const k = `${i.level === 2 ? '2F' : '1F'}  ${n}`; count.set(k, (count.get(k) || 0) + 1); }
  console.log('IKEA items:\n' + [...count].map(([k, n]) => `  ${k}${n > 1 ? `  ×${n}` : ''}`).join('\n'));
} catch (e) { console.error('layout error:', (e as Error).message); process.exit(1); }
