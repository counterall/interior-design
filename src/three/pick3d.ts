// 3D picking (phase 6): what a tap / press in the orbit view hits, from the raycast intersections of the perspective camera.
// Pure over three.js objects (no DOM), so the unit tests can run it on a small built scene.
import * as THREE from 'three';
import type { Item } from '../layout';
import type { V3 } from '../edit/geom';

/** userData flag: never picked (the selection frame) */
export const NO_PICK = 'noPick';

/** is the object shown: it and every parent visible (three's raycaster ignores `visible`) */
export function shown(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/** see-through: every material transparent with opacity under 0.5 (the faded walls, glass, sheer curtains): rays pass it */
export function seeThrough(m: THREE.Mesh): boolean {
  const mats = Array.isArray(m.material) ? m.material : [m.material];
  return mats.every(mt => mt.transparent && mt.opacity < 0.5);
}

/** the item group a mesh belongs to (the nearest parent with userData.item) */
export function itemOf(o: THREE.Object3D): THREE.Object3D | null {
  let g: THREE.Object3D | null = o;
  while (g && !g.userData.item) g = g.parent;
  return g;
}

export interface Pick3D {
  /** pickable item groups along the ray, nearest first (each once), up to the first opaque mesh that is not part of one */
  items: THREE.Object3D[];
  /** the nearest hit that blocks the ray (not see-through): its distance, point and pickable item id (null: a wall, a slab …) */
  block: { distance: number; point: V3; id: string | null } | null;
}

/**
 * Walk the raycast hits (nearest first): hidden meshes, the selection frame and see-through meshes are skipped; a mesh of a
 * pickable item adds that item (items stacked behind it can be cycled to); the first opaque mesh that is not part of a pickable
 * item (a wall, a floor slab) ends the list.
 */
export function pickHits(hits: THREE.Intersection[], pickable: (item: Item) => boolean): Pick3D {
  const items: THREE.Object3D[] = [];
  let block: Pick3D['block'] = null;
  for (const h of hits) {
    const m = h.object as THREE.Mesh;
    if (!m.isMesh || m.userData[NO_PICK] || !shown(m) || seeThrough(m)) continue;
    const g = itemOf(m), ok = !!g && pickable(g.userData.item);
    block ??= { distance: h.distance, point: [h.point.x, h.point.y, h.point.z], id: ok ? g!.userData.item.id : null };
    if (!ok) break;
    if (!items.includes(g!)) items.push(g!);
  }
  return { items, block };
}
