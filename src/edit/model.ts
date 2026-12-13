// Editor model: the furniture-specific geometry on top of the builder's item records (src/three/builder.ts) and the pure
// helpers in geom.ts. No DOM: used by the viewer and the unit tests.
import type { Built, ItemRecord } from '../three/builder.ts';
import type { Item } from '../layout.ts';
import { corners, isFlat, isRightAngle, obbOf, obbOverlap, obbRect, rectObb, roundPos, snapDelta, unionBox, wallSnap, type Obb, type Pose, type Rect, type XZ } from './geom.ts';

/** can the editor move this item? Only furniture that is not locked (house items and wall-hung things stay put) */
export const movable = (item: Item) => item.source === 'furniture' && !item.locked;

/** an item's pose as the builder placed it (pos + rotY in degrees) */
export const poseOf = (item: Item): Pose => ({ pos: [item.pos?.[0] ?? 0, item.pos?.[1] ?? 0], rotY: item.rotY ?? 0 });

/** the item's footprint: union of its mesh boxes as an oriented box, its plan polygon and its local centre [x, z] */
export function footprint(rec: ItemRecord, pose: Pose): { obb: Obb; poly: XZ[]; rect: Rect; centre: XZ } {
  const u = unionBox(rec.boxes), obb = obbOf(u, pose, rec.base);
  return { obb, poly: corners(obb), rect: obbRect(obb), centre: [(u.min[0] + u.max[0]) / 2, (u.min[2] + u.max[2]) / 2] };
}

/** oriented boxes of an item's meshes that can collide (flat ones such as rugs are skipped) */
export const solidObbs = (rec: ItemRecord, pose: Pose): Obb[] => rec.boxes.filter(b => !isFlat(b)).map(b => obbOf(b, pose, rec.base));

const HOUSE_H = 3.0; // house walls and colliders count as this tall above their floor
const furnitureColliders = (built: Built) => new Set(Object.values(built.records).filter(r => r.item.source === 'furniture').flatMap(r => r.colliders.map(c => c.c)));

/** wall faces for snapping: the 2D plan wall rects of a floor */
export const wallRects = (built: Built, level: number): Rect[] => built.plan[level].filter(r => r.kind === 'wall');

/** fixed obstacles of a floor: house walk colliders and 2D plan wall / window rects (not every house mesh: slabs, steps and
 *  seams would always collide) */
export function houseObstacles(built: Built, level: number): Obb[] {
  const base = level === 2 ? built.F2 : 0, mine = furnitureColliders(built);
  return [
    ...built.colliders[level].filter(c => !mine.has(c)).map(c => rectObb(c, base, base + HOUSE_H)),
    ...built.plan[level].filter(r => r.kind === 'wall' || r.kind === 'window').map(r => rectObb(r, base, base + HOUSE_H)),
  ];
}

/** does item `id` at `pose` overlap another furniture mesh on its floor or a fixed obstacle? (never blocks the move) */
export function collides(built: Built, id: string, pose: Pose, poses: (id: string) => Pose, house = houseObstacles(built, built.records[id].level)): boolean {
  const rec = built.records[id], mine = solidObbs(rec, pose);
  if (!mine.length) return false;
  const others: Obb[] = [...house];
  for (const r of Object.values(built.records)) {
    if (r === rec || r.item.source !== 'furniture' || r.level !== rec.level) continue;
    others.push(...solidObbs(r, poses(r.item.id)));
  }
  return mine.some(a => others.some(b => obbOverlap(a, b)));
}

/** every pair of colliding things in the layout as it is (documents existing touching / overlaps) */
export function collisionList(built: Built, poses: (id: string) => Pose): string[] {
  const out: string[] = [];
  for (const rec of Object.values(built.records)) {
    if (rec.item.source !== 'furniture') continue;
    if (collides(built, rec.item.id, poses(rec.item.id), poses)) out.push(rec.item.id);
  }
  return out;
}

/**
 * Pose while dragging: start pose + pointer delta, snapped in 5 cm steps relative to the start, then flush to a wall face
 * within 10 cm (wall snap wins; only for rotations that are multiples of 90°). `free` (Shift) = no snapping.
 */
export function dragPose(rec: ItemRecord, start: Pose, delta: XZ, walls: Rect[], free = false): Pose {
  let dx = free ? delta[0] : snapDelta(delta[0]), dz = free ? delta[1] : snapDelta(delta[1]);
  if (!free && isRightAngle(start.rotY)) {
    const f = footprint(rec, { pos: [start.pos[0] + dx, start.pos[1] + dz], rotY: start.rotY }).rect;
    const [sx, sz] = wallSnap(f, walls);
    dx += sx; dz += sz;
  }
  return { pos: [roundPos(start.pos[0] + dx), roundPos(start.pos[1] + dz)], rotY: start.rotY };
}
