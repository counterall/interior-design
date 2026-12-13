// Phase 6 (3D 拖动): the ray–plane grab with its guard, wall drags up / down (离地 clamps), the live elev preview, the 3D pick
// order and the selection frame.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLayout } from '../src/three/builder';
import { layout } from './loft';
import { grabDelta, rayPlane, type V3 } from '../src/edit/geom';
import { heightInfo, itemHeight, movable, poseOf, previewPlace, wallDragPose, wallSegment } from '../src/edit/model';
import { NO_PICK, pickHits } from '../src/three/pick3d';
import { SelFrame } from '../src/three/highlight';
import { pickable } from '../src/viewer';
import type { Item } from '../src/layout';

const makeLabel = () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const build = () => buildLayout(clone(layout), new THREE.Scene(), { makeLabel });
const unit = (v: V3): V3 => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; };

describe('rayPlane / grabDelta', () => {
  const up: V3 = [0, 1, 0];
  it('hits the plane in front of the origin', () => {
    const q = rayPlane([0, 5, 0], unit([1, -1, 0]), [0, 1, 0], up)!;
    expect(q[0]).toBeCloseTo(4, 9); expect(q[1]).toBeCloseTo(1, 9); expect(q[2]).toBeCloseTo(0, 9);
  });
  it('null when the plane is nearly edge-on (under 8°), fine just above', () => {
    const at = (deg: number) => rayPlane([0, 1, 0], [Math.cos(deg * Math.PI / 180), -Math.sin(deg * Math.PI / 180), 0], [0, 0, 0], up, { reach: 100 });
    expect(at(7.5)).toBeNull();
    expect(at(8.5)).not.toBeNull();
  });
  it('null behind the origin and farther than 15 m', () => {
    expect(rayPlane([0, 1, 0], [0, 1, 0], [0, 0, 0], up)).toBeNull(); // plane below, ray going up
    expect(rayPlane([0, 20, 0], [0, -1, 0], [0, 0, 0], up)).toBeNull(); // 20 m away
    expect(rayPlane([0, 14, 0], [0, -1, 0], [0, 0, 0], up)).not.toBeNull();
  });
  it('grabDelta: the reach grows with the grab point\'s distance (2.5 ×, at least 15 m)', () => {
    const g = { p: [0, 0, 0] as V3, n: up };
    expect(grabDelta([0, 30, 0], unit([0.2, -1, 0]), g)).not.toBeNull(); // 30 m away (a phone's overview camera)
    expect(grabDelta([0, 30, 0], unit([2.6, -1, 0]), g)).toBeNull();     // ~83 m along the ray: more than 2.5 × 30
    expect(grabDelta([0, 4, 0], unit([3.5, -1, 0]), g)).not.toBeNull();  // grab 4 m away: the reach is still 15 m (hit ~14.6 m away)
    expect(grabDelta([0, 4, 0], unit([4.5, -1, 0]), g)).toBeNull();      // ~18.4 m
  });
  it('tracking: the grabbed point moved by the delta stays under the pointer', () => {
    const cam = new THREE.PerspectiveCamera(45, 1.6, 0.05, 200);
    cam.position.set(8.5, 9, 11.5); cam.lookAt(1.7, 0, 4.5); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    const ray = new THREE.Raycaster(), toV = (v: THREE.Vector3): V3 => [v.x, v.y, v.z];
    ray.setFromCamera(new THREE.Vector2(0.1, 0.05), cam);
    const g = { p: rayPlane(toV(ray.ray.origin), toV(ray.ray.direction), [0, 0.6, 0], up)!, n: up };
    for (const ndc of [[0.25, -0.1], [-0.3, 0.2], [0.1, 0.05]] as [number, number][]) {
      ray.setFromCamera(new THREE.Vector2(...ndc), cam);
      const d = grabDelta(toV(ray.ray.origin), toV(ray.ray.direction), g)!;
      expect(d[1]).toBeCloseTo(0, 9); // stays on the horizontal plane
      const s = new THREE.Vector3(g.p[0] + d[0], g.p[1] + d[1], g.p[2] + d[2]).project(cam);
      expect(s.x).toBeCloseTo(ndc[0], 6); expect(s.y).toBeCloseTo(ndc[1], 6);
    }
  });
});

describe('rayPlane / grabDelta (audit)', () => {
  it('the normal\'s sign does not matter (a plane facing down is hit the same)', () => {
    const a = rayPlane([0, 5, 0], unit([1, -1, 0]), [0, 1, 0], [0, 1, 0])!, b = rayPlane([0, 5, 0], unit([1, -1, 0]), [0, 1, 0], [0, -1, 0])!;
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 9));
  });
  it('a wall face plane (horizontal normal): the grabbed point stays on the wall and under the pointer', () => {
    const cam = new THREE.PerspectiveCamera(45, 1.6, 0.05, 200);
    cam.position.set(4, 1.6, 4); cam.lookAt(0, 1.4, 4); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    const ray = new THREE.Raycaster(), toV = (v: THREE.Vector3): V3 => [v.x, v.y, v.z], n: V3 = [1, 0, 0];
    ray.setFromCamera(new THREE.Vector2(0, 0), cam);
    const g = { p: rayPlane(toV(ray.ray.origin), toV(ray.ray.direction), [0, 0, 0], n)!, n };
    expect(g.p[0]).toBeCloseTo(0, 9);
    for (const ndc of [[0.2, 0.3], [-0.25, -0.1]] as [number, number][]) {
      ray.setFromCamera(new THREE.Vector2(...ndc), cam);
      const d = grabDelta(toV(ray.ray.origin), toV(ray.ray.direction), g)!;
      expect(d[0]).toBeCloseTo(0, 9); // in the wall plane: no move across the wall
      expect(Math.abs(d[1])).toBeGreaterThan(0.01); // the vertical component (离地) is there
      const s = new THREE.Vector3(g.p[0] + d[0], g.p[1] + d[1], g.p[2] + d[2]).project(cam);
      expect(s.x).toBeCloseTo(ndc[0], 6); expect(s.y).toBeCloseTo(ndc[1], 6);
    }
  });
});

describe('wallDragPose: along the wall and up / down', () => {
  it('a wall item facing −x (sofa-art): across-wall delta dropped, along-wall in 5 cm steps', () => {
    const built = build(), hi = heightInfo(layout.dims, layout.floors), rec = built.records['sofa-art'];
    const p0 = { ...poseOf(rec.item), level: 1 as const, elev: rec.item.elev ?? 0 };
    expect(wallSegment(built, rec, p0)!.n).toEqual([-1, 0]);
    const a = wallDragPose(built, rec, p0, [-0.4, 0.07], 0, hi);
    expect(a.pos[0]).toBe(p0.pos[0]);
    expect(a.pos[1]).toBeCloseTo(p0.pos[1] + 0.05, 9);
    expect(a.elev ?? 0).toBe(p0.elev);
  });
  const built = build(), hi = heightInfo(layout.dims, layout.floors);
  const at = (id: string) => ({ rec: built.records[id], p0: { ...poseOf(built.records[id].item), level: built.records[id].level as 1 | 2, elev: built.records[id].item.elev ?? 0 } });
  it('vertical delta in 5 cm steps; Shift = free; along-wall delta moves along the wall only', () => {
    const { rec, p0 } = at('frame-1');
    const w = wallSegment(built, rec, p0)!;
    expect(w.axis).toBe('x');
    const a = wallDragPose(built, rec, p0, [0.3, 0.12], 0.12, hi);
    expect(a.elev).toBeCloseTo(p0.elev + 0.1, 9);
    expect(a.pos[0]).toBe(p0.pos[0]); // across the wall: dropped
    expect(a.pos[1]).toBeCloseTo(p0.pos[1] + 0.1, 9);
    const b = wallDragPose(built, rec, p0, [0, 0.12], 0.12, hi, true);
    expect(b.elev).toBeCloseTo(p0.elev + 0.12, 9);
    expect(b.pos[1]).toBeCloseTo(p0.pos[1] + 0.12, 9);
    expect(wallDragPose(built, rec, p0, [0, 0], 0, hi)).toEqual(p0); // no move: the same pose (2D drags pass dy 0)
  });
  it('clamped to the floor and the ceiling', () => {
    const { rec, p0 } = at('frame-1');
    expect(itemHeight(rec, wallDragPose(built, rec, p0, [0, 0], -5, hi), hi).bottom).toBeCloseTo(0, 6);
    expect(itemHeight(rec, wallDragPose(built, rec, p0, [0, 0], 5, hi), hi).top).toBeCloseTo(hi.ceil[2], 6);
  });
  it('on the 2F raised step the floor under it is the step', () => {
    const { rec, p0 } = at('recess-mirror');
    expect(itemHeight(rec, p0, hi).step).toBeGreaterThan(0.1);
    const down = wallDragPose(built, rec, p0, [0, 0], -5, hi), h = itemHeight(rec, down, hi);
    expect(h.bottom).toBeCloseTo(0, 6);
    expect(h.step).toBeGreaterThan(0.1); // its bottom sits on the step, not on the 2F floor
  });
});

describe('previewPlace: the live height of a dragged wall item', () => {
  it('offsets the group by the elev change, keeps rec.base; the start pose puts it back', () => {
    const built = build(), rec = built.records['frame-1'], base = rec.base;
    const p0 = { ...poseOf(rec.item), level: 2 as const, elev: rec.item.elev ?? 0 };
    previewPlace(built, 'frame-1', { ...p0, pos: [p0.pos[0], p0.pos[1] + 0.1], elev: p0.elev + 0.2 });
    expect(rec.g.position.y).toBeCloseTo(base + 0.2, 9);
    expect(rec.g.position.z).toBeCloseTo(p0.pos[1] + 0.1, 9);
    expect(rec.base).toBe(base);
    previewPlace(built, 'frame-1', p0); // cancel
    expect(rec.g.position.y).toBe(base);
    expect(rec.g.position.z).toBeCloseTo(p0.pos[1], 9);
  });
});

describe('3D pick order (pickHits)', () => {
  // a small scene along the −z ray from z = 10: things at z = 6 (front) … 0 (back)
  const item = (id: string, z: number, opts: { mat?: THREE.MeshStandardMaterial; extra?: Partial<Item> } = {}) => {
    const g = new THREE.Group(), m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.2), opts.mat ?? new THREE.MeshStandardMaterial());
    g.userData.item = { id, source: 'furniture', ...opts.extra }; g.position.z = z; g.add(m); return g;
  };
  const faded = () => new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.08 });
  const run = (objs: THREE.Object3D[]) => {
    const root = new THREE.Group(); root.add(...objs); root.updateMatrixWorld(true);
    const r = new THREE.Raycaster(new THREE.Vector3(0, 0, 10), new THREE.Vector3(0, 0, -1));
    const p = pickHits(r.intersectObjects([root], true), pickable);
    return { ids: p.items.map(o => o.userData.item.id), block: p.block?.id ?? null };
  };
  it('a faded wall does not block; items stack until an opaque house mesh', () => {
    expect(run([item('shell', 6, { mat: faded(), extra: { source: 'house', pick: false } }), item('sofa', 4), item('rug', 2), item('floor', 0, { extra: { source: 'house', pick: false } }), item('behind', -2)]))
      .toEqual({ ids: ['sofa', 'rug'], block: 'sofa' });
  });
  it('an opaque wall in front blocks everything behind it', () => {
    expect(run([item('wall', 6, { extra: { source: 'house', pick: false } }), item('sofa', 4)])).toEqual({ ids: [], block: null });
  });
  it('hidden parents, the selection frame are skipped', () => {
    const hidden = item('sofa', 4); hidden.visible = false;
    const frame = item('frame', 5); frame.children[0].userData[NO_PICK] = true;
    expect(run([new THREE.Group().add(hidden), frame, item('table', 3)])).toEqual({ ids: ['table'], block: 'table' });
    const parent = new THREE.Group(); parent.visible = false; parent.add(item('chair', 4.5));
    expect(run([parent, item('table', 3)]).ids).toEqual(['table']);
  });
  it('multi-material meshes: see-through only when every material is faded', () => {
    const multi = (mats: THREE.Material[], id: string, z: number, house = true) => {
      const g = new THREE.Group(), m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.2), mats);
      g.userData.item = { id, source: house ? 'house' : 'furniture', pick: house ? false : undefined }; g.position.z = z; g.add(m); return g;
    };
    const six = (last: THREE.Material) => [faded(), faded(), faded(), faded(), faded(), last]; // a box has 6 material groups
    expect(run([multi(six(faded()), 'glass', 6), item('sofa', 4)]).ids).toEqual(['sofa']);
    expect(run([multi(six(new THREE.MeshStandardMaterial()), 'wall', 6), item('sofa', 4)])).toEqual({ ids: [], block: null });
  });
  it('a locked item is picked (read-only: not movable)', () => {
    const r = run([item('kitchen', 4, { extra: { locked: true } })]);
    expect(r.ids).toEqual(['kitchen']);
    expect(movable({ id: 'kitchen', source: 'furniture', locked: true } as Item)).toBe(false);
  });
});

describe('SelFrame', () => {
  it('12 edge meshes around the box, never picked, no shadows; red when bad', () => {
    const f = new SelFrame(), box = new THREE.Box3(new THREE.Vector3(1, 0, 2), new THREE.Vector3(2, 0.5, 4));
    f.set(box, false, 0.02);
    expect(f.group.visible).toBe(true);
    expect(f.group.children).toHaveLength(12);
    const bb = new THREE.Box3().setFromObject(f.group);
    expect(bb.min.x).toBeCloseTo(0.99, 9); expect(bb.max.z).toBeCloseTo(4.01, 9);
    for (const m of f.group.children as THREE.Mesh[]) { expect(m.userData[NO_PICK]).toBe(true); expect(m.castShadow).toBe(false); }
    expect(f.bad).toBe(false);
    f.set(box, true, 0.02); expect(f.bad).toBe(true);
    f.hide(); expect(f.group.visible).toBe(false);
  });
});
