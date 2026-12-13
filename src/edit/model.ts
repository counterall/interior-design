// Editor model: the furniture-specific geometry on top of the builder's item records (src/three/builder.ts) and the pure
// helpers in geom.ts. No DOM: used by the viewer and the unit tests.
import type { Built, ItemRecord } from '../three/builder.ts';
import type { Item } from '../layout.ts';
import { COLLIDE_TOL, corners, isFlat, isRightAngle, normRot, obbOf, obbOverlap, obbRect, rectObb, rotateAbout, roundPos, snapDelta, unionBox, unionRect, wallSnap, type Obb, type Pose, type Rect, type XZ } from './geom.ts';

/** can the editor move this item? Only furniture that is not locked (house items, curtains and the like stay put; wall items slide along their wall) */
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

/** does item `id` at `pose` overlap another furniture mesh on its floor or a fixed obstacle? (never blocks the move)
 *  skip: other items that never count (多选: the other members of the group) */
export function collides(built: Built, id: string, pose: Pose, poses: (id: string) => Pose, house = houseObstacles(built, built.records[id].level), skip?: Set<string>): boolean {
  const rec = built.records[id], mine = solidObbs(rec, pose);
  if (!mine.length) return false;
  const others: Obb[] = [...house];
  for (const r of Object.values(built.records)) {
    if (r === rec || r.item.source !== 'furniture' || r.level !== rec.level || skip?.has(r.item.id)) continue;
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
  return { ...start, pos: [roundPos(start.pos[0] + dx), roundPos(start.pos[1] + dz)], rotY: start.rotY };
}

// ---------- 多选 (phase 2d): a group of items moved / rotated rigidly ----------

/** the group's union footprint (plan AABB of every member's footprint at its pose) */
export const groupRect = (recs: Record<string, ItemRecord>, poses: Record<string, Pose>): Rect =>
  unionRect(Object.keys(poses).map(id => footprint(recs[id], poses[id]).rect));

/**
 * Poses while dragging a group: every member moves by the same delta from its start pose, snapped in 5 cm steps; when every
 * member is at a right angle, the union footprint then snaps flush to a wall face within 10 cm (so a chair sticking out past
 * its table stops at the wall, not the table). `free` (Shift) = no snapping.
 */
export function groupDragPoses(recs: Record<string, ItemRecord>, starts: Record<string, Pose>, delta: XZ, walls: Rect[], free = false): Record<string, Pose> {
  let dx = free ? delta[0] : snapDelta(delta[0]), dz = free ? delta[1] : snapDelta(delta[1]);
  const at = (ddx: number, ddz: number) => Object.fromEntries(Object.entries(starts).map(([id, p]) => [id, { ...p, pos: [roundPos(p.pos[0] + ddx), roundPos(p.pos[1] + ddz)] as XZ }]));
  if (!free && Object.values(starts).every(p => isRightAngle(p.rotY))) {
    const [sx, sz] = wallSnap(groupRect(recs, at(dx, dz)), walls);
    dx += sx; dz += sz;
  }
  return at(dx, dz);
}

/**
 * Rotate a group by `deg` degrees about the centre of its union footprint: each member's footprint centre turns about that
 * point and the member turns by `deg` about its own footprint centre (rotateAbout), so the group turns as one piece.
 */
export function groupRotate(recs: Record<string, ItemRecord>, poses: Record<string, Pose>, deg: number): Record<string, Pose> {
  const u = groupRect(recs, poses), C: XZ = [(u.x1 + u.x2) / 2, (u.z1 + u.z2) / 2];
  const r = deg * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
  const out: Record<string, Pose> = {};
  for (const [id, p] of Object.entries(poses)) {
    const fp = footprint(recs[id], p), [fx, fz] = fp.obb.c, dx = fx - C[0], dz = fz - C[1];
    // same turn as the builder's localToWorld: (x, z) -> (x cos + z sin, −x sin + z cos)
    const tx = C[0] + dx * cs + dz * sn, tz = C[1] - dx * sn + dz * cs;
    const q = rotateAbout(p, fp.centre, normRot(p.rotY + deg));
    out[id] = { ...q, pos: [roundPos(q.pos[0] + tx - fx), roundPos(q.pos[1] + tz - fz)] };
  }
  return out;
}

/** floor geometry the editor checks a footprint against: 2F voids (house.floors["2"].holes) and where each floor ends */
export interface FloorInfo { W: number; D: number; D1: number; holes2: Rect[]; levels: 1 | 2 }
export const floorInfo = (built: Built, floors?: Record<string, { holes?: { x: [number, number]; z: [number, number] }[] }>): FloorInfo =>
  ({ ...built.bounds, levels: built.levels, holes2: (floors?.['2']?.holes ?? []).map(h => ({ x1: h.x[0], x2: h.x[1], z1: h.z[0], z2: h.z[1] })) });

/**
 * Does the item at `pose` stand where its floor has no floor? 2F: its footprint overlaps a void (the stairwell) by more than
 * 1 cm; 1F: it reaches past the 1F depth D1 (in the loft 2F runs on past the 1F entry wall). Returns the note to show,
 * or null. Rugs count too (they would hang in the air).
 */
export function floorProblem(rec: ItemRecord, pose: Pose, f: FloorInfo): string | null {
  const { obb, rect } = footprint(rec, pose), lv = pose.level ?? rec.level, flat = { ...obb, y1: 0, y2: 1 };
  if (lv === 2 && f.holes2.some(h => obbOverlap(flat, rectObb(h, 0, 1)))) return '落在楼梯井 / 楼板开洞上方（这里没有楼板）';
  if (lv === 1 && rect.z2 > f.D1 + COLLIDE_TOL) return f.levels === 2 ? '超出 1F 楼板范围' : '超出楼板范围';
  return null;
}

// ---------- wall items (phase 2c): items with `mount` slide along the wall they hang on and have a height (离地) ----------

export type Mount = NonNullable<Item['mount']>;
const MOUNT_DIR: Record<Mount, XZ> = { '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] };
/** how far the item's back may be from a wall face, either side (frames sit a little inside the wall or proud of it) */
export const WALL_CONTACT = 0.03;
/** depth of the strip in front of a wall face that a wall / window / door must reach into to break the face (a pillar, a partition) */
export const WALL_STRIP = 0.05;
/** gap between a wall item and its copy (复制一件), along the wall */
export const WALL_DUP_GAP = 0.10;
const EPS = 1e-6;

/** is this a wall item the editor can slide (movable furniture with `mount`)? */
export const isWallItem = (item: Item) => movable(item) && !!item.mount;

/** world direction (unit, axis-aligned) the item faces at rotation rotY (degrees): its mount direction rotated (rotY is a multiple of 90°) */
export function faceDir(mount: Mount, rotY: number): XZ {
  const [lx, lz] = MOUNT_DIR[mount], r = rotY * Math.PI / 180, cs = Math.cos(r), sn = Math.sin(r);
  return [Math.round(lx * cs + lz * sn) || 0, Math.round(-lx * sn + lz * cs) || 0];
}

/** the wall an item hangs on: n = facing direction, axis = the normal axis ('x': a wall along z), face = the wall face
 *  coordinate on that axis, seg = the free stretch [from, to] of the face along the tangent that holds the item (null: no wall found) */
export interface WallSeg { n: XZ; axis: 'x' | 'z'; face: number; seg: [number, number] | null }

type R4 = { n1: number; n2: number; t1: number; t2: number };
const along = (r: Rect, axis: 'x' | 'z'): R4 => (axis === 'x' ? { n1: r.x1, n2: r.x2, t1: r.z1, t2: r.z2 } : { n1: r.z1, n2: r.z2, t1: r.x1, t2: r.x2 });

/** house plan rects of a floor (walls, windows, doors): what wall items hang on and stop at */
const housePlan = (built: Built, level: number) => built.plan[level].filter(r => built.records[r.item]?.item.source === 'house');

/**
 * The free wall stretch an item at `pose` hangs on. The face line is the house wall face within WALL_CONTACT of the item's back
 * (the side opposite its facing direction); every house wall rect with a face on that line adds its stretch (the entry mirror's
 * face is the bathroom wall + the shaft). Every house wall / window / door rect that reaches into the WALL_STRIP in front of the
 * face cuts it (the corridor pillar, the bedroom partition). The stretch containing the item's centre (else the nearest) wins.
 */
export function wallSegment(built: Built, rec: ItemRecord, pose: Pose, face?: number): WallSeg | null {
  const mount = rec.item.mount;
  if (!mount) return null;
  const n = faceDir(mount, pose.rotY), axis = n[0] ? 'x' : 'z', s = n[0] || n[1];
  const f = along(footprint(rec, pose).rect, axis), back = s > 0 ? f.n1 : f.n2;
  const rects = housePlan(built, pose.level ?? rec.level).map(r => ({ r, a: along(r, axis) }));
  const walls = rects.filter(({ r }) => r.kind === 'wall');
  const faceOf = (a: R4) => (s > 0 ? a.n2 : a.n1); // a wall behind an item facing +x shows its x2 face
  if (face === undefined) {
    let best: number | null = null;
    for (const { a } of walls) {
      const fc = faceOf(a);
      if (Math.abs(fc - back) > WALL_CONTACT + EPS || Math.min(a.t2, f.t2) - Math.max(a.t1, f.t1) <= EPS) continue;
      if (best === null || Math.abs(fc - back) < Math.abs(best - back)) best = fc;
    }
    if (best === null) return { n, axis, face: back, seg: null };
    face = best;
  }
  const F = face;
  let parts: [number, number][] = walls.filter(({ a }) => Math.abs(faceOf(a) - F) < 1e-3).map(({ a }) => [a.t1, a.t2] as [number, number]).sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const p of parts) { const l = merged[merged.length - 1]; if (l && p[0] <= l[1] + 1e-3) l[1] = Math.max(l[1], p[1]); else merged.push([p[0], p[1]]); }
  parts = merged;
  // strip in front of the face: (F, F + WALL_STRIP) for an item facing +, (F − WALL_STRIP, F) for one facing −
  const lo = s > 0 ? F : F - WALL_STRIP, hi = s > 0 ? F + WALL_STRIP : F;
  for (const { a } of rects) {
    if (!(a.n1 < hi - EPS && a.n2 > lo + EPS)) continue;
    parts = parts.flatMap(([p1, p2]): [number, number][] => {
      if (a.t2 <= p1 + EPS || a.t1 >= p2 - EPS) return [[p1, p2]];
      return ([[p1, a.t1], [a.t2, p2]] as [number, number][]).filter(([u, v]) => v - u > 1e-3);
    });
  }
  // never past the floor's edge along the wall (the end face of the front shell wall shares x 2.4 with the AC-room wall)
  const tmax = axis === 'x' ? ((pose.level ?? rec.level) === 2 ? built.bounds.D : built.bounds.D1) : built.bounds.W;
  parts = parts.map(([p1, p2]): [number, number] => [Math.max(0, p1), Math.min(tmax, p2)]).filter(([u, v]) => v - u > 1e-3);
  if (!parts.length) return { n, axis, face: F, seg: null };
  const c = (f.t1 + f.t2) / 2, dist = (p: [number, number]) => (c < p[0] ? p[0] - c : c > p[1] ? c - p[1] : 0);
  const seg = parts.reduce((b, p) => (dist(p) < dist(b) ? p : b));
  return { n, axis, face: F, seg };
}

/**
 * The one place that keeps a wall item on its wall: `want` (from a drag, a nudge, a key, a distance input) projected onto the
 * wall line of `cur` (the normal coordinate, rotY and level stay as in `cur`; elev comes from `want`), then shifted along the
 * wall so the footprint stays inside the wall stretch (an item longer than the stretch is aligned to its start).
 */
export function constrainWall(built: Built, rec: ItemRecord, cur: Pose, want: Pose): Pose {
  const w = wallSegment(built, rec, cur);
  const out: Pose = { ...cur, pos: [want.pos[0], want.pos[1]], elev: want.elev ?? cur.elev };
  if (!w) return out;
  const ni = w.axis === 'x' ? 0 : 1, ti = 1 - ni;
  out.pos[ni] = cur.pos[ni];
  if (w.seg) {
    const f = along(footprint(rec, out).rect, w.axis);
    const shift = f.t1 < w.seg[0] || f.t2 - f.t1 > w.seg[1] - w.seg[0] ? w.seg[0] - f.t1 : f.t2 > w.seg[1] ? w.seg[1] - f.t2 : 0;
    out.pos[ti] += shift;
  }
  out.pos = [roundPos(out.pos[0]), roundPos(out.pos[1])];
  return out;
}

/** does the footprint at `pose` fit in its wall stretch as it is (constrainWall would not move it along the wall)? */
export function fitsWall(built: Built, rec: ItemRecord, cur: Pose, pose: Pose): boolean {
  const c = constrainWall(built, rec, cur, pose);
  return Math.abs(c.pos[0] - roundPos(pose.pos[0])) < 1e-4 && Math.abs(c.pos[1] - roundPos(pose.pos[1])) < 1e-4;
}

/** floor info for heights: 2F raised areas (house.floors["2"].raised) and the ceiling height above each floor */
export interface HeightInfo { raised2: (Rect & { h: number })[]; ceil: Record<1 | 2, number> }
export const heightInfo = (dims: { CEIL1?: number; CEIL2?: number }, floors?: Record<string, { raised?: { x: [number, number]; z: [number, number]; h: number }[] }>): HeightInfo =>
  ({ raised2: (floors?.['2']?.raised ?? []).map(a => ({ x1: a.x[0], x2: a.x[1], z1: a.z[0], z2: a.z[1], h: a.h })), ceil: { 1: dims.CEIL1 ?? Infinity, 2: dims.CEIL2 ?? Infinity } });

/** height of the floor under a plan rect above its level's floor: the highest raised area it overlaps (the 2F recess step is 18 cm up) */
export const floorUnder = (hi: HeightInfo, level: number, r: Rect): number =>
  level === 2 ? Math.max(0, ...hi.raised2.filter(a => Math.min(r.x2, a.x2) - Math.max(r.x1, a.x1) > EPS && Math.min(r.z2, a.z2) - Math.max(r.z1, a.z1) > EPS).map(a => a.h)) : 0;

/** an item's height at `pose`: bottom of its boxes above the floor under its footprint (离地), top above its level's floor, the step */
export function itemHeight(rec: ItemRecord, pose: Pose, hi: HeightInfo): { bottom: number; top: number; step: number } {
  const u = unionBox(rec.boxes), e = pose.elev ?? 0;
  const step = floorUnder(hi, pose.level ?? rec.level, footprint(rec, pose).rect);
  return { bottom: e + u.min[1] - step, top: e + u.max[1], step };
}

/** elev that puts the item's bottom `bottom` m above the floor under it, clamped: bottom ≥ 0 and top ≤ the ceiling */
export function elevFor(rec: ItemRecord, pose: Pose, bottom: number, hi: HeightInfo): number {
  const u = unionBox(rec.boxes), { step } = itemHeight(rec, pose, hi), ceil = hi.ceil[(pose.level ?? rec.level) === 2 ? 2 : 1];
  const lo = step - u.min[1], up = ceil - u.max[1];
  return roundPos(Math.max(lo, Math.min(up, bottom + step - u.min[1])));
}

/** the pose with its elev clamped as elevFor does (after a slide onto the step its bottom must not sink into it) */
export const clampElev = (rec: ItemRecord, pose: Pose, hi: HeightInfo): Pose => {
  const e = elevFor(rec, pose, itemHeight(rec, pose, hi).bottom, hi);
  return Math.abs(e - (pose.elev ?? 0)) < 1e-9 ? pose : { ...pose, elev: e };
};

/** a wall item's own boxes for collisions: the part behind its wall face (up to WALL_CONTACT inside the wall) trimmed off, so the
 *  wall it hangs on never counts; flat boxes (picture ledges) count too */
export function wallItemObbs(built: Built, rec: ItemRecord, pose: Pose): Obb[] {
  const w = wallSegment(built, rec, pose), out: Obb[] = [];
  for (const b of rec.boxes) {
    const o = obbOf(b, pose, rec.base - (rec.item.elev ?? 0) + (pose.elev ?? 0));
    if (!w) { out.push(o); continue; }
    const r = obbRect(o), a = along(r, w.axis), s = w.n[0] || w.n[1];
    const n1 = s > 0 ? Math.max(a.n1, w.face) : a.n1, n2 = s > 0 ? a.n2 : Math.min(a.n2, w.face);
    if (n2 - n1 <= EPS) continue;
    const t: Rect = w.axis === 'x' ? { x1: n1, x2: n2, z1: a.t1, z2: a.t2 } : { x1: a.t1, x2: a.t2, z1: n1, z2: n2 };
    out.push(rectObb(t, o.y1, o.y2));
  }
  return out;
}

/** obstacles of a wall item besides other furniture: houseObstacles + the boxes of pickable, movable-looking house items
 *  (AC units, radiators, beams, kitchen cabinets) */
export function wallObstacles(built: Built, level: number): Obb[] {
  const extra = Object.values(built.records).filter(r => r.item.source === 'house' && r.level === level && !r.fixed && r.item.pick !== false)
    .flatMap(r => solidObbs(r, poseOf(r.item)));
  return [...houseObstacles(built, level), ...extra];
}

/**
 * Does a wall item at `pose` overlap furniture (other wall items too), house colliders / walls / windows or house fixtures?
 * The wall it hangs on never counts: its own boxes are trimmed at the face (wallItemObbs), and house obstacles that straddle the
 * face line (walk colliders are a little thicker than the wall) lose their first WALL_CONTACT in front of it.
 */
export function wallCollides(built: Built, id: string, pose: Pose, poses: (id: string) => Pose, house = wallObstacles(built, built.records[id].level)): boolean {
  const rec = built.records[id], mine = wallItemObbs(built, rec, pose);
  if (!mine.length) return false;
  const w = wallSegment(built, rec, pose), others: Obb[] = [];
  for (const o of house) {
    const ux = Math.abs(o.u[0]);
    if (!w || (Math.abs(ux - 1) > 1e-9 && ux > 1e-9)) { others.push(o); continue; } // rotated off the axes: keep as it is
    const r = obbRect(o), a = along(r, w.axis), s = w.n[0] || w.n[1];
    if (!(a.n1 < w.face - EPS && a.n2 > w.face + EPS)) { others.push(o); continue; }
    const n1 = s > 0 ? w.face + WALL_CONTACT : a.n1, n2 = s > 0 ? a.n2 : w.face - WALL_CONTACT;
    if (n2 - n1 > EPS) others.push(rectObb(w.axis === 'x' ? { x1: n1, x2: n2, z1: a.t1, z2: a.t2 } : { x1: a.t1, x2: a.t2, z1: n1, z2: n2 }, o.y1, o.y2));
  }
  for (const r of Object.values(built.records)) {
    if (r === rec || r.item.source !== 'furniture' || r.level !== rec.level) continue;
    others.push(...solidObbs(r, poses(r.item.id)));
  }
  return mine.some(a => others.some(b => obbOverlap(a, b)));
}

/** 复制一件 of a wall item: on the same wall stretch next to the original, its width + WALL_DUP_GAP along the wall (the + side
 *  first, else the − side); a side where the copy overlaps nothing (`clear`, e.g. !wallCollides) wins over one that only fits the
 *  stretch; when neither fits, the + side kept inside the stretch. Same height, rotY and level */
export function wallDupPose(built: Built, rec: ItemRecord, p0: Pose, clear: (p: Pose) => boolean = () => true): Pose {
  const w = wallSegment(built, rec, p0), r = footprint(rec, p0).rect, ti = w?.axis === 'z' ? 0 : 1;
  const off = (ti === 1 ? r.z2 - r.z1 : r.x2 - r.x1) + WALL_DUP_GAP;
  const cands = [off, -off].map(d => { const pos: XZ = [p0.pos[0], p0.pos[1]]; pos[ti] = roundPos(pos[ti] + d); return { ...p0, pos }; });
  const fit = w?.seg ? cands.filter(c => fitsWall(built, rec, p0, c)) : [];
  return fit.find(clear) ?? fit[0] ?? constrainWall(built, rec, p0, cands[0]);
}

/**
 * Where a new wall item (`probe`: its record built at pos [0, 0], rotY 0) goes on floor `level`: on the house wall face nearest to
 * the plan point `at` where it fits, facing into the room (rotY turns its mount direction to the face's normal), its back on the
 * face, centred along the wall on `at` and kept inside the free stretch. Faces outside the floor (x 0..W, z 0..depth) are skipped.
 * Positions are rounded to 1 mm. null when no wall stretch on the floor is long enough.
 */
export function nearestWallPose(built: Built, probe: ItemRecord, level: 1 | 2, at: XZ, floor: { W: number; depth: number }): Pose | null {
  const mount = probe.item.mount;
  if (!mount) return null;
  const ROT: Record<string, number> = { '1,0': 0, '-1,0': 180, '0,1': -90, '0,-1': 90 }; // rotY that turns local +x to this direction
  const mountRot = ({ '+x': 0, '-x': 180, '+z': 90, '-z': -90 } as const)[mount];  // rotY that turns the mount direction to local +x
  let best: { pose: Pose; d: number } | null = null;
  for (const r of housePlan(built, level)) {
    if (r.kind !== 'wall') continue;
    for (const [n, F, t1, t2] of [[[1, 0], r.x2, r.z1, r.z2], [[-1, 0], r.x1, r.z1, r.z2], [[0, 1], r.z2, r.x1, r.x2], [[0, -1], r.z1, r.x1, r.x2]] as [XZ, number, number, number][]) {
      const axis = n[0] ? 'x' : 'z', s = n[0] || n[1];
      if (F < -EPS || F > (axis === 'x' ? floor.W : floor.depth) + EPS) continue;
      let rotY = ROT[n.join(',')] + mountRot;
      rotY = ((rotY % 360) + 540) % 360 - 180 || 0;
      if (rotY === -180) rotY = 180;
      const p0: Pose = { pos: [0, 0], rotY, level, elev: 0 };
      const f = along(footprint(probe, p0).rect, axis);
      const tc = Math.max(t1, Math.min(t2, axis === 'x' ? at[1] : at[0]));
      const pn = F - (s > 0 ? f.n1 : f.n2), pt = tc - (f.t1 + f.t2) / 2;
      const want: Pose = { ...p0, pos: axis === 'x' ? [pn, pt] : [pt, pn] };
      const w = wallSegment(built, probe, want);
      if (!w?.seg || w.face !== F && Math.abs(w.face - F) > 1e-6 || w.seg[1] - w.seg[0] < f.t2 - f.t1 - EPS) continue;
      const pose = constrainWall(built, probe, want, want), c = footprint(probe, pose).rect;
      const d = Math.hypot((c.x1 + c.x2) / 2 - at[0], (c.z1 + c.z2) / 2 - at[1]);
      if (!best || d < best.d - 1e-9) best = { pose, d };
    }
  }
  if (!best) return null;
  const mm = (v: number) => Math.round(v * 1000) / 1000 || 0;
  return { ...best.pose, pos: [mm(best.pose.pos[0]), mm(best.pose.pos[1])] };
}

// ---------- drags of wall items, the live elev preview (phase 6: 3D drag) ----------

/**
 * Pose of a wall item while dragged: the start pose moved by the pointer delta along its wall (delta[x] or delta[z], whichever
 * the wall runs along; the part across the wall is dropped) and `dy` up (3D drags on the wall face plane; 2D passes 0). Both in
 * 5 cm steps from the start (free = Shift: no steps); kept on its wall stretch (constrainWall) and its elev clamped to the floor
 * under it and the ceiling (clampElev).
 */
export function wallDragPose(built: Built, rec: ItemRecord, start: Pose, delta: XZ, dy: number, hi: HeightInfo, free = false): Pose {
  const w = wallSegment(built, rec, start), ti = w?.axis === 'z' ? 0 : 1;
  const pos: XZ = [start.pos[0], start.pos[1]];
  pos[ti] += free ? delta[ti] : snapDelta(delta[ti]);
  const de = free ? dy : snapDelta(dy);
  const want: Pose = Math.abs(de) > 1e-9 ? { ...start, pos, elev: roundPos((start.elev ?? 0) + de) } : { ...start, pos };
  return clampElev(rec, constrainWall(built, rec, start, want), hi);
}

/**
 * Move an item to `pose` during a drag (not committed): placeItem, plus the live height of a wall item's group (its labels and
 * walk colliders stay at the built height until the commit rebuilds it). The builder put the
 * group at rec.base, which already holds the elev it was built with, so a different pose.elev only offsets the group's y by
 * the difference. rec.base stays as built (syncScene compares it to decide on a rebuild; the plan cut uses it). Placing the
 * start pose again (cancel) puts the group back at rec.base.
 */
export function previewPlace(built: Built, id: string, pose: Pose) {
  built.placeItem(id, pose);
  const rec = built.records[id], dy = (pose.elev ?? 0) - (rec.item.elev ?? 0);
  if (Math.abs(dy) > 1e-9) { rec.g.position.y = rec.base + dy; rec.g.updateMatrixWorld(true); }
}
