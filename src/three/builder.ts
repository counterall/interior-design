// Turns the composed Layout (src/project.ts) into a three.js scene (runs in the browser and in Node: check.ts, unit tests).
// Every item becomes a THREE.Group placed at (pos.x, level floor, pos.z) and rotated by rotY (degrees);
// its parts are in the item's local coordinates (items without pos use absolute x/z).
import * as THREE from 'three';
import type { Item, LabelDef, Layout, Part, Range, V3, XZ } from '../layout';

const DEG = Math.PI / 180;

export type Collider = { x1: number; x2: number; z1: number; z2: number; maxH?: number };
export type PlanRect = { kind: string; item: string; x1: number; x2: number; z1: number; z2: number };
export type FadeWall = { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; n: THREE.Vector3; c: THREE.Vector3 };
export type GroupKey = 'f1' | 'f2' | 'stair' | 'roof' | 'labels1' | 'labels2';
export interface BuildHooks {
  /** canvas text -> sprite; must set sprite.userData.base (the scale to restore) */
  makeLabel: (text: string, sub?: string) => THREE.Sprite;
  /** poster picture -> texture; omitted in Node, where the poster gets a flat background colour */
  makePoster?: (p: Part) => THREE.Texture | null;
}
export type Built = ReturnType<typeof buildLayout>;
/** local axis-aligned box of one mesh in its item's frame (y from the item origin) */
export type MeshBox = { min: V3; max: V3 };
/** what the editor needs to move an item after the build (placeItem) */
export interface ItemRecord {
  item: Item; level: number; g: THREE.Group;
  /** floor height of the item's level + elev */
  base: number;
  /** walk colliders / plan footprints of this item: the objects in colliders[level] / plan[level] and their local ranges */
  colliders: { c: Collider; x: Range; z: Range }[];
  plans: { r: PlanRect; x: Range; z: Range }[];
  labels: { sp: THREE.Sprite; at: V3 }[];
  /** one local box per mesh (part), in the item's frame */
  boxes: MeshBox[];
  /** has fading walls (house shell): cannot be moved */
  fixed: boolean;
}

type Ctx = {
  item: Item; level: number; g: THREE.Group; rec: ItemRecord;
  toWorld: (x: number, y: number, z: number) => V3;
  rotDir: (d: V3) => V3;
  mat: (name: string) => THREE.MeshStandardMaterial;
  addCollider: (x: Range, z: Range, maxH?: number) => void;
  addPlan: (kind: string, x: Range, y: Range | null, z: Range) => void;
};
type MeshOpts = { cast?: boolean; receive?: boolean; seg?: number; open?: boolean; noReceive?: boolean; [field: string]: unknown };

/** local (x, y, z) of an item at origin (px, base, pz) rotated rotY radians -> world, matching Object3D rotation about +y */
export function localToWorld(px: number, base: number, pz: number, rotY: number) {
  const cs = Math.cos(rotY), sn = Math.sin(rotY);
  return (x: number, y: number, z: number): V3 => [px + x * cs + z * sn, base + y, pz - x * sn + z * cs];
}

/** local box of every mesh that is a direct child of an item group, in the group's frame */
function meshBoxes(g: THREE.Group): MeshBox[] {
  const out: MeshBox[] = [], bb = new THREE.Box3();
  for (const o of g.children) {
    const m = o as THREE.Mesh;
    if (!m.isMesh) continue;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    m.updateMatrix();
    bb.copy(m.geometry.boundingBox!).applyMatrix4(m.matrix);
    out.push({ min: bb.min.toArray() as V3, max: bb.max.toArray() as V3 });
  }
  return out;
}

// fallback poster colours (Node / check.ts, where there is no canvas to draw the picture)
export const POSTER_BG: Record<string, string> = { bluenote: '#f1ead8', bw: '#2b2b2b', lp: '#1d1d1f', landscape: '#9fb6c4' };

export function buildLayout(layout: Layout, scene: THREE.Object3D, { makeLabel, makePoster }: BuildHooks) {
  const { W, D } = layout.dims, levels: 1 | 2 = layout.levels === 1 ? 1 : 2;
  const F2 = layout.dims.F2 ?? 0; // one-floor houses have no 2F (src/validate.ts rejects level-2 content there)
  const levelY = (lv: number) => (lv === 2 ? F2 : 0);

  // ---------- materials ----------
  const M: Record<string, THREE.MeshStandardMaterial> = {};
  for (const [key, m] of Object.entries(layout.materials)) {
    const o: Record<string, unknown> = { roughness: 0.8, ...m, color: new THREE.Color(m.color) };
    if (m.emissive) o.emissive = new THREE.Color(m.emissive);
    if (m.side === 'double') o.side = THREE.DoubleSide; else delete o.side;
    M[key] = new THREE.MeshStandardMaterial(o as THREE.MeshStandardMaterialParameters);
  }

  // ---------- groups ----------
  const G: Record<GroupKey, THREE.Group> = { f1: new THREE.Group(), f2: new THREE.Group(), stair: new THREE.Group(), roof: new THREE.Group(), labels1: new THREE.Group(), labels2: new THREE.Group() };
  for (const [k, g] of Object.entries(G)) { g.name = k; scene.add(g); }
  G.roof.visible = false;

  const colliders: Record<number, Collider[]> = { 1: [], 2: [] }; // world rects {x1,x2,z1,z2}
  const plan: Record<number, PlanRect[]> = { 1: [], 2: [] };      // 2D plan footprints {kind: wall|window|door, x1,x2,z1,z2} cut at PLAN_CUT above the floor
  const PLAN_CUT = 1.2;
  const fadeWalls: FadeWall[] = [];
  const labelSprites: THREE.Sprite[] = [];
  const itemGroups: Record<string, THREE.Group> = {};
  const records: Record<string, ItemRecord> = {};
  // world AABB of a local rectangle (x, z ranges) under a transform
  const rectOf = (toWorld: (x: number, y: number, z: number) => V3, x: Range, z: Range) => {
    const pts = ([[x[0], z[0]], [x[1], z[0]], [x[0], z[1]], [x[1], z[1]]] as Range[]).map(([a, b]) => toWorld(a, 0, b));
    const xs = pts.map(p => p[0]), zs = pts.map(p => p[2]);
    return { x1: Math.min(...xs), x2: Math.max(...xs), z1: Math.min(...zs), z2: Math.max(...zs) };
  };
  const planRectOf = (toWorld: (x: number, y: number, z: number) => V3, x: Range, z: Range) => {
    const pts = ([[x[0], z[0]], [x[1], z[1]]] as Range[]).map(([a, b]) => toWorld(a, 0, b));
    return { x1: Math.min(pts[0][0], pts[1][0]), x2: Math.max(pts[0][0], pts[1][0]), z1: Math.min(pts[0][2], pts[1][2]), z2: Math.max(pts[0][2], pts[1][2]) };
  };

  // ---------- per-item context ----------
  function itemCtx(item: Item): Ctx {
    const level = item.level || 1;
    const groupKey = (item.group || (level === 2 ? 'f2' : 'f1')) as GroupKey;
    if (!G[groupKey]) throw new Error(`item ${item.id}: unknown group "${groupKey}"`);
    const [px, pz] = item.pos || [0, 0];
    const rot = (item.rotY || 0) * DEG, cs = Math.cos(rot), sn = Math.sin(rot);
    const elev = item.elev || 0, base = levelY(level) + elev; // elev: item origin height above its floor (wall-mounted things)
    const g = new THREE.Group();
    g.name = item.id; g.userData.item = item;
    g.position.set(px, base, pz); g.rotation.y = rot;
    G[groupKey].add(g);
    itemGroups[item.id] = g;
    const rec: ItemRecord = { item, level, g, base, colliders: [], plans: [], labels: [], boxes: [], fixed: false };
    records[item.id] = rec;
    const toWorld = localToWorld(px, base, pz, rot);
    const rotDir = ([x, y, z]: V3): V3 => [x * cs + z * sn, y, -x * sn + z * cs];
    const mat = (name: string) => {
      const key = name && name.startsWith('$') ? item.vars?.[name.slice(1)] : name;
      if (!key || !M[key]) throw new Error(`item ${item.id}: unknown material "${name}"`);
      return M[key];
    };
    // walk-mode obstacle: world AABB of the (rotated) rectangle, so non-90° rotations are conservative
    const addCollider = (x: Range, z: Range, maxH?: number) => {
      const c: Collider = { ...rectOf(toWorld, x, z), maxH };
      colliders[level].push(c);
      rec.colliders.push({ c, x, z });
    };
    // 2D plan footprint of a vertical element that crosses the plan cut height
    const addPlan = (kind: string, x: Range, y: Range | null, z: Range) => {
      if (y && !(Math.min(...y) + elev <= PLAN_CUT && Math.max(...y) + elev >= PLAN_CUT)) return;
      const r: PlanRect = { kind, item: item.id, ...planRectOf(toWorld, x, z) };
      plan[level].push(r);
      rec.plans.push({ r, x, z });
    };
    return { item, level, g, rec, toWorld, rotDir, mat, addCollider, addPlan };
  }

  // ---------- part builders ----------
  const mesh = (ctx: Ctx, geo: THREE.BufferGeometry, material: THREE.Material, p: MeshOpts, { cast = true, receive = true }: MeshOpts = {}) => {
    const m = new THREE.Mesh(geo, material);
    m.castShadow = p.cast ?? cast; m.receiveShadow = p.receive ?? receive;
    ctx.g.add(m); return m;
  };
  const boxRange = (ctx: Ctx, x: Range, y: Range, z: Range, material: THREE.Material, p: MeshOpts = {}) => {
    const m = mesh(ctx, new THREE.BoxGeometry(Math.abs(x[1] - x[0]), Math.abs(y[1] - y[0]), Math.abs(z[1] - z[0])), material, p);
    m.position.set((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2);
    return m;
  };
  const rod = (ctx: Ctx, x: number, [y1, z1]: Range, [y2, z2]: Range, [w, t]: Range, material: THREE.Material, p: MeshOpts = {}) => {
    const m = mesh(ctx, new THREE.BoxGeometry(w, t, Math.hypot(y2 - y1, z2 - z1)), material, p, { receive: false });
    m.position.set(x, (y1 + y2) / 2, (z1 + z2) / 2); m.rotation.x = -Math.atan2(y2 - y1, z2 - z1);
    return m;
  };
  const cylinder = (ctx: Ctx, [x, z]: XZ, [y1, y2]: Range, r: number | Range, material: THREE.Material, p: MeshOpts = {}) => {
    const [rt, rb] = Array.isArray(r) ? r : [r, r];
    const m = mesh(ctx, new THREE.CylinderGeometry(rt, rb, y2 - y1, p.seg || 20, 1, !!p.open), material, p, { receive: !p.open && !p.noReceive });
    m.position.set(x, (y1 + y2) / 2, z);
    return m;
  };
  const archPath = <T extends THREE.Path>(P: T, [x1, x2]: Range, [y1, ys]: Range): T => {
    const rr = (x2 - x1) / 2;
    P.moveTo(x1, y1); P.lineTo(x2, y1); P.lineTo(x2, ys); P.absarc(x1 + rr, ys, rr, 0, Math.PI, false); P.lineTo(x1, y1);
    return P;
  };

  const PARTS: Record<string, (ctx: Ctx, p: Part) => void> = {
    box(ctx, p) {
      boxRange(ctx, p.x, p.y, p.z, ctx.mat(p.mat), p);
      if (p.collide) ctx.addCollider(p.x, p.z);
      const kind = p.plan || ({ wall: 'wall', wallIn: 'wall', window: 'window' } as Record<string, string>)[p.mat];
      if (kind && kind !== 'none') ctx.addPlan(kind, p.x, p.y, p.z);
    },
    // thin flat strips on a floor (tile grout grid or wood plank joints) merged into one mesh.
    // grid: [dx, dz] spacing of lines (0 = none); planks: { w, len } = boards running along z, staggered end joints
    seams(ctx, p) {
      const [x1, x2] = p.x as Range, [z1, z2] = p.z as Range, y = p.y ?? 0.001, hw = (p.w || 0.004) / 2, v: number[] = [];
      const quad = (a1: number, a2: number, b1: number, b2: number) => v.push(a1, y, b1, a1, y, b2, a2, y, b1, a2, y, b1, a1, y, b2, a2, y, b2);
      if (p.grid) {
        const [gx, gz] = p.grid as Range, ox = p.origin?.[0] ?? x1, oz = p.origin?.[1] ?? z1;
        if (gx) for (let x = ox + Math.ceil((x1 - ox) / gx + 1e-6) * gx; x < x2 - 1e-6; x += gx) quad(x - hw, x + hw, z1, z2);
        if (gz) for (let z = oz + Math.ceil((z1 - oz) / gz + 1e-6) * gz; z < z2 - 1e-6; z += gz) quad(x1, x2, z - hw, z + hw);
      }
      if (p.planks) {
        const { w, len } = p.planks as { w: number; len: number };
        for (let i = 0, x = x1; x < x2 - 1e-6; i++, x += w) {
          if (x > x1 + 1e-6) quad(x - hw, x + hw, z1, z2);
          const xe = Math.min(x + w, x2), off = (i * 0.37 * len) % len || len;
          for (let z = z1 + off; z < z2 - 1e-6; z += len) quad(x, xe, z - hw, z + hw);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      geo.computeVertexNormals();
      mesh(ctx, geo, ctx.mat(p.mat), p, { cast: false });
    },
    // exterior wall piece that fades out when the camera is on its outer side (n = outward normal)
    wall(ctx, p) {
      const material = ctx.mat(p.mat || 'wall').clone(); material.transparent = true;
      const m = boxRange(ctx, p.x, p.y, p.z, material, p) as FadeWall['mesh'];
      const c = ctx.toWorld(m.position.x, m.position.y, m.position.z);
      fadeWalls.push({ mesh: m, n: new THREE.Vector3(...ctx.rotDir(p.n)), c: new THREE.Vector3(...c) }); ctx.rec.fixed = true;
      if (p.collide) ctx.addCollider(p.x, p.z);
      ctx.addPlan('wall', p.x, p.y, p.z);
    },
    rbox(ctx, p) {
      const m = mesh(ctx, new THREE.BoxGeometry(...(p.size as V3)), ctx.mat(p.mat), p, { receive: false });
      m.position.set(...(p.c as V3)); m.rotation.x = p.rotX || 0; m.rotation.y = p.rotY || 0;
    },
    // vertical by default (at [x, z], y range); with axis 'x' | 'z' it lies along that axis: centre c [x, y, z], length len
    // (r [top, bottom]: top = the + end of the axis), e.g. a wall clock's disc facing ±x
    cyl(ctx, p) {
      if (!p.axis || p.axis === 'y') { cylinder(ctx, p.at, p.y, p.r, ctx.mat(p.mat), p); return; }
      if (p.axis !== 'x' && p.axis !== 'z') throw new Error(`item ${ctx.item.id}: cyl axis must be "x", "y" or "z"`);
      if (!Array.isArray(p.c) || p.c.length !== 3 || !(typeof p.len === 'number' && p.len > 0)) throw new Error(`item ${ctx.item.id}: a cyl with axis needs c [x, y, z] and len > 0`);
      const [cx, cy, cz] = p.c as V3, h = p.len;
      const m = cylinder(ctx, [0, 0], [-h / 2, h / 2], p.r, ctx.mat(p.mat), p);
      m.position.set(cx, cy, cz);
      if (p.axis === 'x') m.rotation.z = -Math.PI / 2; else m.rotation.x = Math.PI / 2;
    },
    sphere(ctx, p) {
      const [ws, hs] = (p.seg || [16, 12]) as Range;
      const m = mesh(ctx, new THREE.SphereGeometry(p.r, ws, hs), ctx.mat(p.mat), p, { receive: false });
      m.position.set(...(p.at as V3)); if (p.scale) m.scale.set(...(p.scale as V3));
    },
    rod(ctx, p) { rod(ctx, p.x, p.from, p.to, p.size, ctx.mat(p.mat), p); },
    light(ctx, p) {
      const l = new THREE.PointLight(new THREE.Color(p.color), p.intensity, p.distance, p.decay);
      l.position.set(...(p.at as V3)); ctx.g.add(l);
    },
    collider(ctx, p) { ctx.addCollider(p.x, p.z, p.maxH); }, // maxH: only blocks walkers standing lower than this (e.g. a room under the stairs)
    // flat glass balustrade with a brass cap, standing on height y
    glassPanel(ctx, p) {
      const h = p.h || 1.0, [x1, x2] = p.x as Range, [z1, z2] = p.z as Range;
      boxRange(ctx, p.x, [p.y, p.y + h], p.z, M.glass, { cast: false });
      boxRange(ctx, [x1 - 0.025, x2 + 0.025], [p.y + h, p.y + h + 0.05], [z1 - 0.025, z2 + 0.025], M.brass);
    },
    // glass balustrade + brass handrail following a stair flight; from/to = [floor y, z]
    slopedRail(ctx, p) {
      const off = (pt: Range, dy: number): Range => [pt[0] + dy, pt[1]];
      rod(ctx, p.x, off(p.from, 0.5), off(p.to, 0.5), [0.015, 0.9], M.glass, { cast: false });
      rod(ctx, p.x, off(p.from, 0.97), off(p.to, 0.97), [0.05, 0.05], M.brass);
    },
    // glass balustrade + brass handrail between two floor points [x, y, z] (any direction)
    rail(ctx, p) {
      const seg = (dy: number, size: Range, material: THREE.Material, o: MeshOpts) => {
        const a = new THREE.Vector3(p.from[0], p.from[1] + dy, p.from[2]), b = new THREE.Vector3(p.to[0], p.to[1] + dy, p.to[2]);
        const m = mesh(ctx, new THREE.BoxGeometry(size[0], size[1], a.distanceTo(b)), material, o, { receive: false });
        m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(b, a, new THREE.Vector3(0, 1, 0)));
      };
      // vertical glass sheet between the two points (double-sided plane), brass rail on top
      const [ax, ay, az] = p.from as V3, [bx, by, bz] = p.to as V3, lo = 0.05, hi = 0.95;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([ax, ay + lo, az, bx, by + lo, bz, bx, by + hi, bz, ax, ay + lo, az, bx, by + hi, bz, ax, ay + hi, az], 3));
      geo.computeVertexNormals();
      if (!M.__glass2) { M.__glass2 = M.glass.clone(); M.__glass2.side = THREE.DoubleSide; }
      mesh(ctx, geo, M.__glass2, { cast: false, receive: false });
      seg(0.97, [0.05, 0.05], M.brass, {});
    },
    // solid vertical panel: polygon [[x, y], ...] in the x/y plane, extruded over z = [z1, z2]
    panelXY(ctx, p) {
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape((p.poly as Range[]).map(([x, y]) => new THREE.Vector2(x, y))), { depth: p.z[1] - p.z[0], bevelEnabled: false });
      geo.translate(0, 0, p.z[0]);
      mesh(ctx, geo, ctx.mat(p.mat || 'white'), p);
    },
    // wall in the x/y plane at depth z with rectangular and arched openings
    shapeWall(ctx, p) {
      const [x1, x2] = p.x as Range, sh = new THREE.Shape();
      sh.moveTo(x1, 0); sh.lineTo(x2, 0); sh.lineTo(x2, p.h); sh.lineTo(x1, p.h); sh.lineTo(x1, 0);
      for (const hole of (p.holes || []) as Part[]) {
        const P = new THREE.Path();
        if (hole.rect) { const { x, y } = hole.rect; P.moveTo(x[0], y[0]); P.lineTo(x[1], y[0]); P.lineTo(x[1], y[1]); P.lineTo(x[0], y[1]); P.lineTo(x[0], y[0]); }
        else if (hole.arch) archPath(P, hole.arch.x, hole.arch.y);
        sh.holes.push(P);
      }
      const material = ctx.mat(p.mat || 'wall').clone(); material.transparent = true;
      const m = mesh(ctx, new THREE.ExtrudeGeometry(sh, { depth: p.depth || 0.1, bevelEnabled: false }), material, p) as FadeWall['mesh'];
      m.position.set(0, 0, p.z);
      // plan footprint: the wall minus openings that cross the cut height (doors)
      const cuts = ((p.holes || []) as Part[]).filter(h => h.rect && h.rect.y[0] <= PLAN_CUT && h.rect.y[1] >= PLAN_CUT).map(h => h.rect.x as Range).sort((a, b) => a[0] - b[0]);
      let from = x1;
      for (const [a, b] of [...cuts, [x2, x2] as Range]) { if (a > from) ctx.addPlan('wall', [from, a], null, [p.z, p.z + (p.depth || 0.1)]); from = Math.max(from, b); }
      if (p.n) ctx.rec.fixed = true;
      if (p.n) fadeWalls.push({ mesh: m, n: new THREE.Vector3(...ctx.rotDir(p.n)), c: new THREE.Vector3(...ctx.toWorld(...((p.fadeCenter || [(x1 + x2) / 2, p.h / 2, p.z]) as V3))) });
    },
    // arched glass window with a white grid (bars = vertical bars, rails = horizontal bar heights)
    archWindow(ctx, p) {
      const [x1, x2] = p.x as Range, [y1, ys] = p.y as Range, rr = (x2 - x1) / 2, w = x2 - x1, n = (p.bars ?? 3) + 1;
      const gl = new THREE.Mesh(new THREE.ShapeGeometry(archPath(new THREE.Shape(), p.x, p.y)), M.window);
      gl.position.set(0, 0, p.z); ctx.g.add(gl);
      const zr: Range = [p.z - 0.02, p.z + 0.02];
      for (let i = 1; i < n; i++) {
        const dx = i * w / n, top = ys + Math.sqrt(Math.max(0, rr * rr - (dx - rr) ** 2));
        boxRange(ctx, [x1 + dx - 0.015, x1 + dx + 0.015], [y1, top], zr, M.white);
      }
      for (const y of (p.rails || []) as number[]) boxRange(ctx, [x1, x2], [y - 0.015, y + 0.015], zr, M.white);
    },
    // printed picture on a wall: a flat plane at centre `at` [x, y, z] of size [w, h], facing `face` (+x / -x / +z / -z, into the room).
    // Its picture comes from the injected makePoster(p) -> texture (canvas, drawn in canvasArt.ts); without it (Node / check.ts)
    // the plane gets the poster's background colour. Optional frame: `frame` = material (brass, black …), `border` (m), `depth` (m, behind the picture).
    poster(ctx, p) {
      const [w, h] = p.size as Range, [cx, cy, cz] = p.at as V3;
      const ROT: Record<string, number> = { '+z': 0, '+x': Math.PI / 2, '-z': Math.PI, '-x': -Math.PI / 2 };
      if (!(p.face in ROT)) throw new Error(`item ${ctx.item.id}: poster face must be one of ${Object.keys(ROT).join(' ')}`);
      // one material per distinct picture: everything that changes the drawing (style, title, scene, seed, colours, size), not where it hangs.
      // Keep this list of placement/frame fields in sync when poster parts get new non-visual fields (extra fields only split materials, never merge them)
      const { at: _at, face: _face, frame: _frame, border: _border, depth: _depth, note: _note, cast: _cast, receive: _receive, ...look } = p;
      const key = 'poster:' + JSON.stringify(look);
      if (!M[key]) {
        const tex = makePoster ? makePoster(p) : null;
        M[key] = new THREE.MeshStandardMaterial(tex
          ? { map: tex, roughness: 0.75 }
          : { color: new THREE.Color(p.bg || POSTER_BG[p.style] || '#f1ead8'), roughness: 0.75 });
      }
      const m = mesh(ctx, new THREE.PlaneGeometry(w, h), M[key], p, { cast: false });
      m.position.set(cx, cy, cz); m.rotation.y = ROT[p.face];
      if (p.frame) { // frame box from `depth` behind the picture up to 8 mm behind it (less loses the soft renderer's depth test from far away), `border` wider on every side
        const b = p.border ?? 0.02, d = p.depth ?? 0.025, hw = w / 2 + b;
        const nx = Math.round(Math.sin(ROT[p.face])), nz = Math.round(Math.cos(ROT[p.face])); // facing direction
        const back = (c: number, s: number): Range => (s > 0 ? [c - d, c - 0.008] : [c + 0.008, c + d]);
        const xr: Range = nx ? back(cx, nx) : [cx - hw, cx + hw];
        const zr: Range = nz ? back(cz, nz) : [cz - hw, cz + hw];
        boxRange(ctx, xr, [cy - h / 2 - b, cy + h / 2 + b], zr, ctx.mat(p.frame), { cast: false });
      }
    },
    // spiral of small cylinder shades hanging from a round ceiling plate
    spiralChandelier(ctx, p) {
      const [cx, cz] = p.at as XZ;
      cylinder(ctx, [cx, cz], [p.top - 0.04, p.top], p.plateR, M.brass, { seg: 32 });
      for (let k = 0; k < p.count; k++) {
        const a = k * p.angleStep, y = p.yStart - k * p.yStep;
        const x = cx + Math.cos(a) * p.radius, z = cz + Math.sin(a) * p.radius;
        cylinder(ctx, [x, z], [y + 0.07, p.top - 0.04], 0.003, M.brass, { seg: 4 });
        cylinder(ctx, [x, z], [y - 0.075, y + 0.075], 0.055, M.bulb, { seg: 14, cast: false, noReceive: true });
      }
    },
  };

  function addParts(ctx: Ctx, parts: Part[]) {
    for (const p of parts) {
      const fn = PARTS[p.t];
      if (!fn) throw new Error(`item ${ctx.item.id}: unknown part type "${p.t}"`);
      fn(ctx, p);
    }
  }

  // ---------- items ----------
  /** build one item: its group (added to its floor group), records / itemGroups entry, colliders, plan rects and labels */
  function buildItem(item: Item): ItemRecord {
    const ctx = itemCtx(item);
    if (item.prefab) {
      const pf = layout.prefabs?.[item.prefab];
      if (!pf) throw new Error(`item ${item.id}: unknown prefab "${item.prefab}"`);
      addParts(ctx, pf.parts);
    }
    addParts(ctx, item.parts || []);
    for (const l of item.label ? ([] as LabelDef[]).concat(item.label) : []) {
      // label.at is local to the item: y is measured from the ITEM's level floor; label.level only picks
      // which floor's label layer it belongs to (shown/hidden with that floor)
      const lv = l.level || ctx.level;
      const [x, y, z] = ctx.toWorld(...l.at);
      const sp = makeLabel(l.text, l.sub);
      sp.position.set(x, y, z);
      if (l.always) sp.userData.always = true;
      Object.assign(sp.userData, { text: l.text, level: lv });
      (lv === 2 ? G.labels2 : G.labels1).add(sp);
      labelSprites.push(sp);
      ctx.rec.labels.push({ sp, at: l.at });
    }
    ctx.rec.boxes = meshBoxes(ctx.g);
    return ctx.rec;
  }
  for (const item of layout.items) buildItem(item);

  // ---------- stairs ----------
  const st = layout.stairs;
  let stairHeight: (x: number, z: number, cur?: number) => number | null = () => null;
  if (st) {
    if (st.kind !== 'dogleg' && st.kind !== 'steps') throw new Error(`stairs: unsupported kind "${st.kind}"`);
    const ctx = itemCtx({ id: st.id || 'stairs', level: 1, group: 'stair' });
    const R = F2 / st.risers;
    const body = M[st.materials?.body || 'white'], tread = M[st.materials?.tread || 'oak'];
    if (st.kind === 'steps') {
      const steps = st.steps || [];
      // every step is a polygon [[x, z], ...] at riser n (top = n * R); "under" = solid depth below the tread (default: down to the floor)
      const inPoly = (x: number, z: number, P: XZ[]) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, zi] = P[i], [xj, zj] = P[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
      const prism = (P: XZ[], y1: number, y2: number, material: THREE.Material) => {
        const sh = new THREE.Shape(P.map(([x, z]) => new THREE.Vector2(x, z)));
        const geo = new THREE.ExtrudeGeometry(sh, { depth: y2 - y1, bevelEnabled: false });
        geo.rotateX(Math.PI / 2); geo.translate(0, y2, 0);
        mesh(ctx, geo, material, {});
      };
      for (const s of steps) {
        const top = s.riser * R, bot = s.under ? Math.max(0, top - s.under) : 0;
        prism(s.poly, bot, top - 0.03, body); prism(s.poly, top - 0.03, top, tread);
      }
      // a walker well below a step with open space underneath (soffit) passes under it
      stairHeight = (x, z, cur = 0) => { let h: number | null = null; for (const s of steps) { const top = s.riser * R; if (inPoly(x, z, s.poly) && !(s.under && cur < top - s.under - 1.0)) h = Math.max(h ?? 0, top); } return h; };
    } else {
    const lo = st.lower!, up = st.upper!, wd = st.winder!;
    const ZL = lo.zStart - lo.treads * lo.tread; // where the lower flight meets the winder
    for (let i = 0; i < lo.treads; i++) { // lower flight rises toward -z
      const z2 = lo.zStart - i * lo.tread, z1 = z2 - lo.tread, y = (i + 1) * R;
      boxRange(ctx, lo.x, [0, y - 0.03], [z1, z2], body);
      boxRange(ctx, lo.x, [y - 0.03, y], [z1 - 0.02, z2], tread);
    }
    for (const s of wd.steps) {
      boxRange(ctx, s.x, [0, s.riser * R - 0.03], [wd.zEnd, ZL], body);
      boxRange(ctx, s.x, [s.riser * R - 0.03, s.riser * R], [wd.zEnd, ZL], tread);
    }
    const topWinder = Math.max(...wd.steps.map(s => s.riser));
    const TU = (up.zEnd - ZL) / up.treads;
    for (let i = 0; i < up.treads; i++) { // upper flight rises toward +z; last riser steps onto 2F
      const z1 = ZL + i * TU, y = (topWinder + 1 + i) * R;
      boxRange(ctx, up.x, [0, y - 0.03], [z1, z1 + TU], body);
      boxRange(ctx, up.x, [y - 0.03, y], [z1, z1 + TU + 0.02], tread);
    }
    const inX = (x: number, r: Range) => x >= r[0] && x < r[1] + (r[1] >= W ? 1e-9 : 0);
    stairHeight = (x, z) => {
      if (inX(x, lo.x) && z >= ZL && z <= lo.zStart) return Math.max(0, (lo.zStart - z) / (lo.zStart - ZL) * lo.treads * R);
      for (const s of wd.steps) if (inX(x, s.x) && z >= wd.zEnd && z < ZL) return s.riser * R;
      if (inX(x, up.x) && z >= ZL && z <= up.zEnd) return topWinder * R + (z - ZL) / (up.zEnd - ZL) * (st.risers - topWinder) * R;
      return null;
    };
    }
  }

  // ---------- floor height for walking ----------
  const fl2 = layout.floors?.['2'] || {};
  // a walker higher than this is on 2F (within 0.8 m of its floor; 2.0 in the loft); never in a one-floor house
  const upstairs = levels === 2 ? Math.round((F2 - 0.8) * 1e6) / 1e6 : Infinity;
  function heightAt(x: number, z: number, cur: number) {
    const s = stairHeight(x, z, cur);
    if (s !== null) return s; // stair is solid underneath, so 1F walkers are stopped by the height difference
    if (cur > upstairs) {
      if ((fl2.holes || []).some(a => x > a.x[0] && x < a.x[1] + 1e-9 && z > a.z[0] && z < a.z[1])) return 0;
      const r = (fl2.raised || []).find(a => x >= a.x[0] && x < a.x[1] && z >= a.z[0] && z <= a.z[1]);
      return F2 + (r ? r.h : 0);
    }
    return 0;
  }

  /**
   * Move an item to a new origin / rotation after the build (2D editor): group transform (and its world matrices, which
   * raycasts and selectItem read), its walk colliders and plan footprints (the same objects, mutated in place), its labels.
   * Meshes are not rebuilt. Items with fading walls (the house shell) cannot be moved.
   */
  function placeItem(id: string, { pos, rotY }: { pos: XZ; rotY: number }) {
    const rec = records[id];
    if (!rec) throw new Error(`placeItem: unknown item "${id}"`);
    if (rec.fixed) throw new Error(`placeItem: item "${id}" has fading walls and cannot be moved`);
    const rot = rotY * DEG, toWorld = localToWorld(pos[0], rec.base, pos[1], rot);
    rec.g.position.set(pos[0], rec.base, pos[1]); rec.g.rotation.y = rot;
    rec.g.updateMatrixWorld(true);
    for (const { c, x, z } of rec.colliders) Object.assign(c, rectOf(toWorld, x, z));
    for (const { r, x, z } of rec.plans) Object.assign(r, planRectOf(toWorld, x, z));
    for (const { sp, at } of rec.labels) sp.position.set(...toWorld(...at));
  }

  /**
   * Build one more item after the build (2D editor: 复制一件 / 添加, undo of a delete, the second half of a floor change).
   * The id must be free. Returns its record; the group's world matrices are current (raycasts, selectItem).
   */
  function addItem(item: Item): ItemRecord {
    if (records[item.id]) throw new Error(`addItem: item "${item.id}" exists`);
    const rec = buildItem(item);
    rec.g.updateMatrixWorld(true);
    return rec;
  }

  /**
   * Take one item out of the scene (2D editor: 删除, undo of an add, the first half of a floor change): its group, geometries
   * and label textures are disposed, its colliders / plan rects spliced out of colliders[level] / plan[level] IN PLACE (the walk
   * world holds the same arrays), its labels and records / itemGroups entries removed. Materials in M are shared and stay.
   * Items with fading walls (the house shell) cannot be removed.
   */
  function removeItem(id: string) {
    const rec = records[id];
    if (!rec) throw new Error(`removeItem: unknown item "${id}"`);
    if (rec.fixed) throw new Error(`removeItem: item "${id}" has fading walls and cannot be removed`);
    const cut = <T>(arr: T[], gone: Set<T>) => { for (let i = arr.length - 1; i >= 0; i--) if (gone.has(arr[i])) arr.splice(i, 1); };
    cut(colliders[rec.level], new Set(rec.colliders.map(c => c.c)));
    cut(plan[rec.level], new Set(rec.plans.map(p => p.r)));
    const sprites = new Set(rec.labels.map(l => l.sp));
    cut(labelSprites, sprites);
    for (const sp of sprites) { sp.removeFromParent(); sp.material.map?.dispose(); sp.material.dispose(); }
    rec.g.removeFromParent();
    rec.g.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    delete records[id]; delete itemGroups[id];
  }

  return { M, G, colliders, fadeWalls, labelSprites, itemGroups, records, placeItem, addItem, removeItem, heightAt, plan, bounds: { W, D, D1: layout.dims.D1 ?? D }, F2, levels, upstairs };
}
