import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { pickable } from '../src/viewer';
import { buildLayout } from '../src/three/builder';
import { composeLayout } from '../src/project';
import { files, catalog, layout } from '../src/currentProject';

const makeLabel = () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** world-space box of every mesh in an item group (float32 geometry: compare to ~1e-6), plus the material colours used */
function itemBox(g: THREE.Object3D) {
  const bb = new THREE.Box3(), colors = new Set<string>();
  g.updateWorldMatrix(true, true);
  g.traverse(o => { const m = o as THREE.Mesh; if (!m.isMesh) return; bb.expandByObject(m); colors.add((m.material as THREE.MeshStandardMaterial).color.getHexString()); });
  return { bb, colors };
}

describe('2D picking (pick flag)', () => {
  it('pickable(): only an explicit pick:false blocks', () => {
    expect(pickable({})).toBe(true);
    expect(pickable({ pick: true })).toBe(true);
    expect(pickable({ pick: false })).toBe(false);
  });
  it('the shell, rooms and fixed parts are not pickable; furniture and the new recess-mirror are', () => {
    const byId = new Map(layout.items.map(i => [i.id, i]));
    for (const id of ['floor-1f', 'slab-2f', 'roof', 'shell-1f', 'shell-2f', 'ac-room-1f', 'ac-room-2f', 'bathroom', 'shaft-1f', 'shaft-2f',
      'stair-extras', 'void-railing-2f', 'chandelier', 'bedroom-wall', 'recess', 'bedroom-wall-lamps']) expect(pickable(byId.get(id)!), id).toBe(false);
    for (const id of ['recess-mirror', 'kallax-1', 'kallax-2', 'dining-table', 'sofa', 'bed', 'pax-1', 'pax-2', 'storage', 'entry', 'kitchen', 'corridor-pillar'])
      expect(pickable(byId.get(id)!), id).toBe(true);
    for (const it of files.furniture.items) if (it.id !== 'bedroom-wall-lamps') expect(pickable(it), it.id).toBe(true);
  });
});

describe('recess-mirror (split out of recess in 1b)', () => {
  const built = buildLayout(layout, new THREE.Scene(), { makeLabel });
  const F2 = layout.dims.F2;
  it('sits where the old recess mirror part was (x from 0.02, z 9.5–9.9, y 0.3–1.8 above the 2F floor), as a black-framed mirror like the entry one', () => {
    const { bb, colors } = itemBox(built.itemGroups['recess-mirror']);
    const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);
    close(bb.min.x, 0.02); close(bb.max.x, 0.05);
    close(bb.min.z, 9.5); close(bb.max.z, 9.9);
    close(bb.min.y, F2 + 0.3); close(bb.max.y, F2 + 1.8);
    expect([...colors].sort()).toEqual([layout.materials.black.color, layout.materials.mirror.color].map(c => new THREE.Color(c).getHexString()).sort());
    expect(built.itemGroups['recess-mirror'].parent).toBe(built.G.f2);
  });
  it('the recess keeps only the step (no mirror mesh, no NISSEDAL line)', () => {
    const { bb, colors } = itemBox(built.itemGroups.recess);
    expect(colors.has(new THREE.Color(layout.materials.mirror.color).getHexString())).toBe(false);
    expect(bb.min.x).toBeCloseTo(0, 6); expect(bb.max.x).toBeCloseTo(3.4, 6);
    expect(layout.items.find(i => i.id === 'recess')?.ikea).toBeUndefined();
    expect(layout.items.find(i => i.id === 'recess-mirror')?.ikea).toEqual(['NISSEDAL 镜子 黑色 40×150']);
  });
});

describe('composeLayout output', () => {
  it('every item with buy lines gets one ikea string per line; items without buy get none', () => {
    for (const it of layout.items) {
      if (it.buy?.length) expect(it.ikea, it.id).toHaveLength(it.buy.length);
      else expect(it.ikea, it.id).toBeUndefined();
    }
  });
  it('does not mutate the project files or the catalog, and is repeatable', () => {
    const before = clone({ files, catalog });
    const again = composeLayout(files, catalog);
    expect(clone({ files, catalog })).toEqual(before);
    for (const it of [...files.house.items, ...files.furniture.items]) expect(it, it.id).not.toHaveProperty('ikea');
    expect(clone(again)).toEqual(clone(layout));
  });
});
