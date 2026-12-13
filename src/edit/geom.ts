// Pure plan geometry for the 2D furniture editor (no DOM, no three.js): delta snap, wall snap, oriented boxes (SAT), rotation
// about the footprint centre. Plan coordinates are metres: x across the flat, z depth (see README "Data files").
import { localToWorld } from '../three/builder.ts';

export type XZ = [number, number];
/** an item's placement: origin (x, z), rotation in degrees, and (editor store, phase 2b) its floor and height above it.
 *  `level` / `elev` are optional for plain plan geometry; missing = 1 / 0 */
export type Pose = { pos: XZ; rotY: number; level?: 1 | 2; elev?: number };
export type Rect = { x1: number; x2: number; z1: number; z2: number };
/** local axis-aligned box of one mesh in its item's frame (metres; y measured from the item origin) */
export type LocalBox = { min: [number, number, number]; max: [number, number, number] };
/** oriented box: centre, unit axes u / v in the plan, half sizes along them, world y range */
export type Obb = { c: XZ; u: XZ; v: XZ; hu: number; hv: number; y1: number; y2: number };

const DEG = Math.PI / 180;
export const SNAP_STEP = 0.05;      // moves go in 5 cm steps relative to the drag start
export const WALL_SNAP = 0.10;      // a footprint edge within 10 cm of a wall face snaps flush
export const COLLIDE_TOL = 0.01;    // boxes must overlap by more than 1 cm to count as a collision
export const FLAT = 0.03;           // meshes lower than 3 cm (rugs) never collide

/** round to 0.1 mm (positions) */
export const roundPos = (v: number) => Math.round(v * 1e4) / 1e4 || 0;
/** degrees -> (-180, 180], rounded to 0.01° */
export function normRot(deg: number): number {
  let r = ((deg % 360) + 360) % 360;
  if (r > 180) r -= 360;
  return Math.round(r * 100) / 100 || 0;
}
export const samePose = (a: Pose, b: Pose) => Math.abs(a.pos[0] - b.pos[0]) < 1e-7 && Math.abs(a.pos[1] - b.pos[1]) < 1e-7 && Math.abs(normRot(a.rotY) - normRot(b.rotY)) < 1e-7
  && (a.level ?? 1) === (b.level ?? 1) && Math.abs((a.elev ?? 0) - (b.elev ?? 0)) < 1e-7;

/** snap a drag delta to whole steps (positions that are not on a grid stay off it: the delta is snapped, not the result) */
export const snapDelta = (d: number, step = SNAP_STEP) => Math.round(d / step) * step;

/** is rotY a multiple of 90° (wall snap only works for those) */
export const isRightAngle = (deg: number) => Math.abs(deg / 90 - Math.round(deg / 90)) < 1e-6;

/**
 * Wall snap: correction [dx, dz] that puts a footprint edge flush with the nearest wall face within `dist`.
 * Only walls whose extent on the other axis overlaps the footprint count. Each axis is snapped on its own.
 */
export function wallSnap(f: Rect, walls: Rect[], dist = WALL_SNAP): XZ {
  const best = (cands: number[]) => cands.reduce((b, c) => (Math.abs(c) <= dist && (b === null || Math.abs(c) < Math.abs(b)) ? c : b), null as number | null) ?? 0;
  const overlaps = (a1: number, a2: number, b1: number, b2: number) => Math.min(a2, b2) - Math.max(a1, b1) > 1e-6;
  const cx: number[] = [], cz: number[] = [];
  for (const w of walls) {
    if (overlaps(f.z1, f.z2, w.z1, w.z2)) {
      // wall left of the item: its right face (x2) meets the item's left edge (x1), and the other way round
      if ((f.x1 + f.x2) / 2 >= (w.x1 + w.x2) / 2) cx.push(w.x2 - f.x1); else cx.push(w.x1 - f.x2);
    }
    if (overlaps(f.x1, f.x2, w.x1, w.x2)) {
      if ((f.z1 + f.z2) / 2 >= (w.z1 + w.z2) / 2) cz.push(w.z2 - f.z1); else cz.push(w.z1 - f.z2);
    }
  }
  return [best(cx), best(cz)];
}

/** world oriented box of a local mesh box for an item at `pose` on floor height `base` */
export function obbOf(b: LocalBox, pose: Pose, base: number): Obb {
  const r = pose.rotY * DEG, tw = localToWorld(pose.pos[0], base, pose.pos[1], r);
  const [cx, , cz] = tw((b.min[0] + b.max[0]) / 2, 0, (b.min[2] + b.max[2]) / 2);
  const cs = Math.cos(r), sn = Math.sin(r);
  // local +x -> world (cos, -sin), local +z -> world (sin, cos)  (see localToWorld)
  return { c: [cx, cz], u: [cs, -sn], v: [sn, cs], hu: (b.max[0] - b.min[0]) / 2, hv: (b.max[2] - b.min[2]) / 2, y1: base + b.min[1], y2: base + b.max[1] };
}
/** axis-aligned world rect as an Obb with a y range */
export const rectObb = (r: Rect, y1: number, y2: number): Obb => ({ c: [(r.x1 + r.x2) / 2, (r.z1 + r.z2) / 2], u: [1, 0], v: [0, 1], hu: (r.x2 - r.x1) / 2, hv: (r.z2 - r.z1) / 2, y1, y2 });

/** corners of an Obb in the plan, in order around it */
export function corners(o: Obb): XZ[] {
  const p = (a: number, b: number): XZ => [o.c[0] + o.u[0] * o.hu * a + o.v[0] * o.hv * b, o.c[1] + o.u[1] * o.hu * a + o.v[1] * o.hv * b];
  return [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)];
}

/** do two oriented boxes overlap by more than `tol` (separating axis test on the plan + y range overlap)? */
export function obbOverlap(a: Obb, b: Obb, tol = COLLIDE_TOL): boolean {
  if (Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) <= tol) return false;
  const d: XZ = [b.c[0] - a.c[0], b.c[1] - a.c[1]];
  for (const ax of [a.u, a.v, b.u, b.v]) {
    const proj = (o: Obb) => o.hu * Math.abs(o.u[0] * ax[0] + o.u[1] * ax[1]) + o.hv * Math.abs(o.v[0] * ax[0] + o.v[1] * ax[1]);
    const gap = Math.abs(d[0] * ax[0] + d[1] * ax[1]) - (proj(a) + proj(b));
    if (gap >= -tol) return false; // separated (or overlapping by at most tol) on this axis
  }
  return true;
}

export const isFlat = (b: LocalBox) => b.max[1] - b.min[1] < FLAT;

/** union of local boxes (the item's footprint box) */
export function unionBox(boxes: LocalBox[]): LocalBox {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], b.min[i]); max[i] = Math.max(max[i], b.max[i]); }
  return { min, max };
}

/** bounding rect of several rects (多选: the group's union footprint) */
export function unionRect(rs: Rect[]): Rect {
  return { x1: Math.min(...rs.map(r => r.x1)), x2: Math.max(...rs.map(r => r.x2)), z1: Math.min(...rs.map(r => r.z1)), z2: Math.max(...rs.map(r => r.z2)) };
}

/** world AABB of an Obb */
export function obbRect(o: Obb): Rect {
  const cs = corners(o), xs = cs.map(c => c[0]), zs = cs.map(c => c[1]);
  return { x1: Math.min(...xs), x2: Math.max(...xs), z1: Math.min(...zs), z2: Math.max(...zs) };
}

/**
 * New pose for rotating an item to `rotY` degrees about its footprint centre (local point `lc` = [x, z]),
 * so the centre stays where it is (prefab origins of KALLAX / PAX sit at a corner).
 */
export function rotateAbout(pose: Pose, lc: XZ, rotY: number): Pose {
  const r0 = pose.rotY * DEG, r1 = normRot(rotY) * DEG;
  const [wx, , wz] = localToWorld(pose.pos[0], 0, pose.pos[1], r0)(lc[0], 0, lc[1]);
  const [ox, , oz] = localToWorld(0, 0, 0, r1)(lc[0], 0, lc[1]);
  return { ...pose, pos: [roundPos(wx - ox), roundPos(wz - oz)], rotY: normRot(rotY) };
}

/** distance (m) from point p to polygon poly; 0 inside */
export function distToPoly(p: XZ, poly: XZ[]): number {
  let inside = false, d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi) inside = !inside;
    const ex = xj - xi, ez = zj - zi, L2 = ex * ex + ez * ez;
    const t = L2 ? Math.max(0, Math.min(1, ((p[0] - xi) * ex + (p[1] - zi) * ez) / L2)) : 0;
    d = Math.min(d, Math.hypot(p[0] - (xi + ex * t), p[1] - (zi + ez * t)));
  }
  return inside ? 0 : d;
}

// ---------- 3D drag (phase 6): the pointer ray meets the grab plane ----------

export type V3 = [number, number, number];
/** a 3D drag stops following the pointer when its ray meets the grab plane at less than this angle (degrees) */
export const GRAZE_DEG = 8;
/** … or farther from the camera than this (m), or than REACH_K × the grab point's distance when that is more (the default
 *  overview cameras are 13–18 m away on a desktop and up to ~35 m on a phone held upright) */
export const MAX_REACH = 15;
export const REACH_K = 2.5;
/** the plane a 3D drag moves the item on: through the first hit point p, unit normal n (up for floor items, the wall's facing
 *  direction for wall items) */
export type GrabPlane = { p: V3; n: V3 };

const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Where the ray (origin o, unit direction d) meets the plane through p with unit normal n. null (the item keeps its last pose)
 * when the plane is nearly edge-on (under GRAZE_DEG), the point is behind the origin or farther than `reach`.
 */
export function rayPlane(o: V3, d: V3, p: V3, n: V3, { graze = GRAZE_DEG, reach = MAX_REACH } = {}): V3 | null {
  const dn = dot3(d, n);
  if (Math.abs(dn) < Math.sin(graze * DEG)) return null;
  const t = dot3([p[0] - o[0], p[1] - o[1], p[2] - o[2]], n) / dn;
  if (!(t > 1e-9) || t > reach) return null;
  return [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t];
}

/** how far the grabbed point moved: the ray's point on the grab plane minus the grab point (null: guarded, see rayPlane; the
 *  reach is MAX_REACH or REACH_K × the grab point's distance from the ray origin, whichever is more) */
export function grabDelta(o: V3, d: V3, g: GrabPlane): V3 | null {
  const reach = Math.max(MAX_REACH, REACH_K * Math.hypot(g.p[0] - o[0], g.p[1] - o[1], g.p[2] - o[2]));
  const q = rayPlane(o, d, g.p, g.n, { reach });
  return q && [q[0] - g.p[0], q[1] - g.p[1], q[2] - g.p[2]];
}
