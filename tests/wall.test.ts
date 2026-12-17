// Phase 2c: wall items (mount) slide along their wall and have a height (离地). Model functions on the real project, the store /
// apply round trip with elev, the builder rebuild after a height change, and the entry split.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLayout } from '../src/three/builder';
import type { Layout } from '../src/layout';
import { layout as realLayout, files, catalog } from './loft';
import type { Pose } from '../src/edit/geom';
import {
  clampElev, constrainWall, elevFor, faceDir, fitsWall, footprint, heightInfo, itemHeight, nearestWallPose, poseOf, wallCollides, wallDupPose, wallItemObbs, wallSegment,
  type HeightInfo,
} from '../src/edit/model';
import { EditStore, changesText } from '../src/edit/store';
import { itemPose, sameExceptPose, withPose } from '../src/edit/edits';
import { applyEdits } from '../src/edit/apply';
import { FurnitureFile } from '../src/schema';
import { formatJson } from '../src/format';
import { composeLayout, type FurnitureItem } from '../src/project';

const makeLabel = () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const build = (l: Layout = realLayout) => buildLayout(clone(l), new THREE.Scene(), { makeLabel });
const hi: HeightInfo = heightInfo(realLayout.dims, realLayout.floors);

describe('wall segment (real project)', () => {
  const b = build(), pose = (id: string): Pose => ({ ...poseOf(b.records[id].item), level: b.records[id].level as 1 | 2, elev: b.records[id].item.elev ?? 0 });
  const seg = (id: string) => wallSegment(b, b.records[id], pose(id));
  it('faceDir: mount turned by rotY', () => {
    expect(faceDir('+x', 0)).toEqual([1, 0]);
    expect(faceDir('+x', 180)).toEqual([-1, 0]);
    expect(faceDir('+x', 90)).toEqual([0, -1]);
    expect(faceDir('+x', -90)).toEqual([0, 1]);
    expect(faceDir('-z', 90)).toEqual([-1, 0]);
  });
  it('2F left wall: the corridor pillar (z 5.15–5.6) and the bedroom partition (z 3.65) cut the stretch', () => {
    for (const id of ['frame-1', 'frame-2']) expect(seg(id)).toMatchObject({ axis: 'x', face: 0, n: [1, 0] });
    expect(seg('frame-1')!.seg![0]).toBeCloseTo(3.65, 6);
    expect(seg('frame-2')!.seg![1]).toBeCloseTo(5.15, 6);
    expect(seg('frame-3')!.seg![0]).toBeCloseTo(5.6, 6);
    expect(seg('recess-mirror')!.seg).toEqual([5.6, 11.07]); // 2 cm proud of the wall: still found
    expect(seg('bedroom-art')!.seg![0]).toBeCloseTo(0.4, 6); // bedroom pier (z 0–0.4)
    expect(seg('bedroom-art')!.seg![1]).toBeCloseTo(3.55, 6);
  });
  it('the entry mirror: one face line from the bathroom wall and the shaft (x 1.9), the bathroom door breaks it', () => {
    const s = seg('entry-mirror')!;
    expect(s).toMatchObject({ axis: 'x', face: 1.9, n: [-1, 0] });
    expect(s.seg![0]).toBeCloseTo(7.9, 6); // door 7.2–7.9: a gap in the wall
    expect(s.seg![1]).toBeCloseTo(9.27, 6);
  });
  it('1F: sofa-art on the right wall between the AC room and the shaft; mosslanda on the left wall up to the kitchen wall', () => {
    expect(seg('sofa-art')).toMatchObject({ axis: 'x', face: 3.4, seg: [1, 8.57] });
    expect(seg('mosslanda')!.seg![0]).toBe(0); // the window reveal (z < 0) is past the floor edge
    expect(seg('mosslanda')!.seg![0]).toBeCloseTo(0, 6);
    expect(seg('mosslanda')!.seg![1]).toBeCloseTo(5.15, 6);
  });
  it('the AC-room wall face (x 2.4, facing −x) stops at the floor edge, not in the window reveal', () => {
    const it: FurnitureItem = { id: 'probe', name: 'p', level: 1, pos: [2.4, 0.3], mount: '+x', prefab: 'silverhojden-50x70', rotY: 180 };
    const b2 = build({ ...realLayout, items: [...realLayout.items, { ...it, source: 'furniture' }] });
    const s = wallSegment(b2, b2.records.probe, { pos: [2.4, 0.5], rotY: 180, level: 1 })!;
    expect(s).toMatchObject({ axis: 'x', face: 2.4, n: [-1, 0] });
    expect(s.seg![0]).toBe(0);
    expect(s.seg![1]).toBeCloseTo(1, 6);
  });
  it('a window breaks a stretch too (a frame on the 2F front wall, facing +z)', () => {
    const it: FurnitureItem = { id: 'probe', name: 'p', level: 2, pos: [3, 0], mount: '+x', prefab: 'silverhojden-50x70', rotY: -90 };
    const b2 = build({ ...realLayout, items: [...realLayout.items, { ...it, source: 'furniture' }] });
    const s = wallSegment(b2, b2.records.probe, { pos: [3, 0], rotY: -90, level: 2 })!;
    expect(s).toMatchObject({ axis: 'z', face: 0, n: [0, 1] });
    expect(s.seg![0]).toBeCloseTo(2.5, 6); // window x 0.15–2.4 reaches the strip; the AC-room wall x 2.4–2.5 too
    expect(s.seg![1]).toBeCloseTo(3.4, 6);
  });
});

describe('constrainWall', () => {
  const b = build(), rec = (id: string) => b.records[id];
  const cur = (id: string): Pose => ({ ...poseOf(rec(id).item), level: rec(id).level as 1 | 2, elev: 0 });
  it('keeps the normal coordinate, rotY and level; slides along the wall', () => {
    const p = constrainWall(b, rec('frame-2'), cur('frame-2'), { pos: [0.4, 4.3], rotY: 45, level: 1 });
    expect(p).toEqual({ pos: [0, 4.3], rotY: 0, level: 2, elev: 0 });
  });
  it('frame-2 slid toward the pillar stops at z 5.15; frame-1 stops at the bedroom partition', () => {
    const p = constrainWall(b, rec('frame-2'), cur('frame-2'), { ...cur('frame-2'), pos: [0, 5.3] });
    expect(footprint(rec('frame-2'), p).rect.z2).toBeCloseTo(5.15, 6);
    expect(p.pos).toEqual([0, 4.65]);
    const q = constrainWall(b, rec('frame-1'), cur('frame-1'), { ...cur('frame-1'), pos: [0, 3] });
    expect(footprint(rec('frame-1'), q).rect.z1).toBeCloseTo(3.65, 6);
  });
  it('keys / the distance input go through the same projection (a move across the wall changes nothing)', () => {
    const c = cur('sofa-art');
    expect(constrainWall(b, rec('sofa-art'), c, { ...c, pos: [c.pos[0] - 0.05, c.pos[1]] }).pos).toEqual(c.pos);
    expect(constrainWall(b, rec('sofa-art'), c, { ...c, pos: [c.pos[0], 0.2] }).pos[1]).toBeCloseTo(1 + 0.7, 6); // stretch starts at 1.0
  });
  it('fitsWall: inside the stretch yes, past its end no', () => {
    const c = cur('frame-4');
    expect(fitsWall(b, rec('frame-4'), c, c)).toBe(true);
    expect(fitsWall(b, rec('frame-4'), c, { ...c, pos: [0, 10.8] })).toBe(false);
  });
});

describe('height (离地)', () => {
  const b = build(), rec = (id: string) => b.records[id], cur = (id: string): Pose => ({ ...poseOf(rec(id).item), level: rec(id).level as 1 | 2, elev: 0 });
  it('bottom above the floor under the item: the recess mirror stands over the 18 cm step', () => {
    expect(itemHeight(rec('frame-2'), cur('frame-2'), hi).bottom).toBeCloseTo(1.05, 6);
    const m = itemHeight(rec('recess-mirror'), cur('recess-mirror'), hi);
    expect(m.step).toBeCloseTo(0.18, 6);
    expect(m.bottom).toBeCloseTo(0.12, 6);
  });
  it('a slide onto the step: clampElev lifts the bottom back onto it; an item over the step edge counts the step', () => {
    const p = { ...cur('recess-mirror'), pos: [0.03, 8.5] as [number, number], elev: -0.3 }; // bottom on the slab, off the step
    expect(itemHeight(rec('recess-mirror'), p, hi).bottom).toBeCloseTo(0, 6);
    const on = clampElev(rec('recess-mirror'), { ...p, pos: [0.03, 9.7] }, hi);
    expect(on.elev).toBeCloseTo(-0.12, 6);
    expect(itemHeight(rec('recess-mirror'), { ...p, pos: [0.03, 9.5] }, hi).step).toBeCloseTo(0.18, 6); // z 9.3–9.7 over the edge 9.47
  });
  it('elevFor: wanted bottom -> elev, clamped to the floor (step included) and the ceiling (CEIL1 / CEIL2)', () => {
    expect(elevFor(rec('frame-2'), cur('frame-2'), 1.2, hi)).toBeCloseTo(0.15, 6);
    expect(elevFor(rec('frame-2'), cur('frame-2'), -1, hi)).toBeCloseTo(-1.05, 6); // bottom on the floor
    expect(elevFor(rec('frame-2'), cur('frame-2'), 5, hi)).toBeCloseTo(2.25 - 1.75, 6); // top at CEIL2
    expect(elevFor(rec('recess-mirror'), cur('recess-mirror'), 0, hi)).toBeCloseTo(0.18 - 0.3, 6); // on the step
    expect(elevFor(rec('sofa-art'), cur('sofa-art'), 5, hi)).toBeCloseTo(2.65 - 2.0, 6); // top at CEIL1
  });
});

describe('wall item collisions', () => {
  const b = build(), poses = (id: string) => poseOf(b.records[id].item);
  it('the wall it hangs on never counts (the part inside the wall is trimmed); today no wall item collides', () => {
    for (const id of ['sofa-art', 'bedroom-art', 'frame-1', 'frame-2', 'frame-3', 'frame-4', 'mosslanda', 'recess-mirror', 'entry-mirror']) {
      expect(wallCollides(b, id, poses(id), poses), id).toBe(false);
    }
    const o = wallItemObbs(b, b.records['bedroom-art'], poses('bedroom-art'));
    expect(Math.min(...o.map(x => x.c[0] - x.hu))).toBeGreaterThanOrEqual(-1e-9);
  });
  it('furniture, other wall items and the AC unit count, with the height', () => {
    const p = poses('frame-2');
    expect(wallCollides(b, 'frame-2', { ...p, pos: [0, 3.9] }, poses)).toBe(true); // onto frame-1
    expect(wallCollides(b, 'frame-2', { ...p, pos: [0, 5.3] }, poses)).toBe(true); // into the pillar (not clamped here)
    const s = poses('sofa-art');
    expect(wallCollides(b, 'sofa-art', { ...s, elev: 0.6 }, poses)).toBe(true); // up into the AC unit (y 2.2+, z 1.07–1.93)
    expect(wallCollides(b, 'sofa-art', { ...s, elev: 0.15 }, poses)).toBe(false);
  });
});

describe('store / apply with elev', () => {
  const repo = files.furniture.items;
  it('elev 0 is left out; sameExceptPose ignores elev; the copy text shows a height change', () => {
    const f2 = repo.find(i => i.id === 'frame-2')!;
    expect('elev' in withPose(f2, { ...itemPose(f2), elev: 0 })).toBe(false);
    expect(withPose({ ...f2, elev: 0.2 }, { ...itemPose(f2), elev: 0 })).not.toHaveProperty('elev');
    expect(withPose(f2, { ...itemPose(f2), elev: 0.15 }).elev).toBe(0.15);
    expect(sameExceptPose(f2, { ...f2, elev: 0.3, pos: [1, 1] })).toBe(true);
    const st = new EditStore(repo);
    st.commit('frame-2', { ...st.pose('frame-2'), elev: 0.15 });
    const t = changesText(st.edits, { 'frame-2': f2.name });
    expect(t).toContain('移动 走廊风景画 · 昼（frame-2）：2F (0, 4485) mm, 0°, elev 0 mm → 2F (0, 4485) mm, 0°, elev 150 mm');
  });
  it('round trip: commit elev -> applyEdits writes it, the result is valid and formatJson-stable; back to 0 drops the field', () => {
    const st = new EditStore(repo);
    st.commit('frame-2', { pos: [0, 4.6], rotY: 0, elev: 0.15 });
    const r = applyEdits(files.furniture, st.edits);
    expect(r.conflicts).toEqual([]);
    const it = r.furniture.items.find(i => i.id === 'frame-2')!;
    expect(it.elev).toBe(0.15);
    expect(it.pos).toEqual([0, 4.6]);
    expect(FurnitureFile.safeParse(r.furniture).success).toBe(true);
    expect(formatJson(JSON.parse(formatJson(r.furniture)))).toBe(formatJson(r.furniture));
    const st2 = new EditStore(r.furniture.items);
    st2.commit('frame-2', { ...st2.pose('frame-2'), elev: 0 });
    expect(applyEdits(r.furniture, st2.edits).furniture.items.find(i => i.id === 'frame-2')).not.toHaveProperty('elev');
  });
});

describe('builder: rebuild after a height change', () => {
  it('removeItem + addItem with the new elev equals a fresh build (mesh boxes, world matrices)', () => {
    const l = clone(realLayout), b = build(l);
    const it = clone(b.records['frame-2'].item);
    b.removeItem('frame-2');
    b.addItem({ ...it, elev: 0.2 });
    const fresh = build({ ...l, items: l.items.map(i => (i.id === 'frame-2' ? { ...i, elev: 0.2 } : i)) });
    const world = (bb: typeof b) => {
      const out: string[] = [], box = new THREE.Box3();
      bb.G.f2.updateMatrixWorld(true);
      bb.G.f2.traverse(o => { if ((o as THREE.Mesh).isMesh) { box.setFromObject(o); out.push([...box.min.toArray(), ...box.max.toArray()].map(v => v.toFixed(5)).join(',')); } });
      return out.sort();
    };
    expect(world(b)).toEqual(world(fresh));
    expect(b.records['frame-2'].base).toBeCloseTo(2.8 + 0.2, 9);
  });
});

describe('entry split', () => {
  it('entry-mirror holds the NISSEDAL parts at the same world place; entry keeps the label and the hooks', () => {
    const e = files.furniture.items.find(i => i.id === 'entry')!, m = files.furniture.items.find(i => i.id === 'entry-mirror')!;
    expect(e.parts).toBeUndefined();
    expect(e.buy).toEqual([{ product: 'tjusig-hook' }]);
    expect(e.label).toBeDefined();
    expect(m.buy).toEqual([{ product: 'nissedal-mirror-black-40x150' }]);
    const b = build(), box = new THREE.Box3().setFromObject(b.itemGroups['entry-mirror']);
    expect(box.min.toArray().map(v => +v.toFixed(4))).toEqual([1.87, 0.5, 8.7]);
    expect(box.max.toArray().map(v => +v.toFixed(4))).toEqual([1.9, 2, 9.1]);
    expect(b.records.entry.boxes).toHaveLength(0);
  });
  it('the composed layout still validates (a locked item may be a label + buy only)', () => {
    expect(() => composeLayout(files, catalog)).not.toThrow();
    expect(FurnitureFile.safeParse(files.furniture).success).toBe(true);
    expect(FurnitureFile.safeParse({ ...files.furniture, items: [{ id: 'x', name: 'x', level: 1, pos: [0, 0] }] }).success).toBe(false);
    expect(FurnitureFile.safeParse({ ...files.furniture, items: [{ id: 'x', name: 'x', level: 1, pos: [0, 0], prefab: 'p', mount: '+x', locked: true }] }).success).toBe(false);
  });
});

describe('duplicate / add on a wall', () => {
  const b = build(), rec = (id: string) => b.records[id], cur = (id: string): Pose => ({ ...poseOf(rec(id).item), level: rec(id).level as 1 | 2, elev: 0 });
  it('a copy goes next to the original on the same stretch (width + 10 cm), else the other side', () => {
    expect(wallDupPose(b, rec('frame-3'), cur('frame-3')).pos).toEqual([0, 5.75 + 0.6]); // + side fits (stretch to z 11.07)
    expect(wallDupPose(b, rec('frame-2'), cur('frame-2')).pos).toEqual([0, 3.885]); // + side hits the pillar: − side (only fits)
    // a side that overlaps nothing wins: frame-3's + side (z 6.35) lands on frame-4, its − side (z 5.15) is past the pillar: + kept
    const clearOf = (id: string) => (p: Pose) => !wallCollides(b, id, p, i => poseOf(b.records[i].item));
    expect(clearOf('frame-3')(wallDupPose(b, rec('frame-3'), cur('frame-3')))).toBe(false);
    expect(wallDupPose(b, rec('frame-1'), cur('frame-1'), clearOf('frame-1')).pos).toEqual([0, 3.835 + 0.6]); // only + fits (partition)
    const one = wallDupPose(b, rec('frame-4'), cur('frame-4'), clearOf('frame-4'));
    expect(one.pos).toEqual([0, 7]); // + side: clear of frame-3 (− side z 5.8 lands on it)
    const e = { ...cur('frame-2'), elev: 0.2 };
    expect(wallDupPose(b, rec('frame-2'), e).elev).toBe(0.2);
  });
  it('添加 SILVERHÖJDEN: nearest wall face to the view centre, facing into the room, inside the free stretch', () => {
    const l = clone(realLayout), it = { id: 'frame-5', name: 'f', level: 2, pos: [0, 0], rotY: 0, prefab: 'silverhojden-50x70', mount: '+x', source: 'furniture' } as const;
    const b2 = build({ ...l, items: [...l.items, { ...it, pos: [0, 0] as [number, number] }] }), probe = b2.records['frame-5'];
    const fl = { W: 3.4, depth: 11.07 };
    // near the 2F left wall in the corridor: on it (rotY 0, +x), centred on z 6.5
    expect(nearestWallPose(b2, probe, 2, [0.5, 6.5], fl)).toEqual({ pos: [0, 6.25], rotY: 0, level: 2, elev: 0 });
    // near the right wall: facing −x (rotY 180), back on x 3.4; origin is the far corner after the turn
    const r = nearestWallPose(b2, probe, 2, [3.0, 2.0], fl)!;
    expect(r.rotY).toBe(180);
    expect(footprint(probe, r).rect.x2).toBeCloseTo(3.4, 6);
    expect((footprint(probe, r).rect.z1 + footprint(probe, r).rect.z2) / 2).toBeCloseTo(2.0, 6);
    // next to the pillar: kept off it (stretch z 3.65–5.15 on the left wall)
    const q = nearestWallPose(b2, probe, 2, [0.3, 5.1], fl)!;
    expect(footprint(probe, q).rect.z2).toBeLessThanOrEqual(5.15 + 1e-6);
    // near the 2F back wall (z 11.07), facing −z
    const z = nearestWallPose(b2, probe, 2, [1.5, 10.9], fl)!;
    expect(z.rotY).toBe(90);
    expect(footprint(probe, z).rect.z2).toBeCloseTo(11.07, 6);
  });
});

describe('wall item collisions: the wall it hangs on', () => {
  it('a frame on the corridor side of the bedroom partition: the partition walk collider (2 cm thicker than the wall) does not count', () => {
    const l = clone(realLayout);
    l.items.push({ id: 'frame-9', name: 'f', level: 2, pos: [1.95, 3.65], rotY: -90, prefab: 'silverhojden-50x70', mount: '+x', source: 'furniture' });
    const b = build(l), poses = (id: string) => poseOf(b.records[id].item);
    expect(wallSegment(b, b.records['frame-9'], poses('frame-9'))).toMatchObject({ axis: 'z', face: 3.65, n: [0, 1] });
    expect(wallCollides(b, 'frame-9', poses('frame-9'), poses)).toBe(false);
  });
});

// #62: the pugg-clock prefab (lying cyl parts, axis 'x') as a wall item on the 1F pipe chase's aisle face (x 0.6, z 5.15–5.8).
// A synthetic item on the fixture layout, so no live furniture id is used.
describe('pugg-clock prefab on the 1F pipe chase', () => {
  const l = clone(realLayout);
  l.items.push({ id: 'clock-probe', name: 'c', level: 1, pos: [0.6, 5.475], mount: '+x', prefab: 'pugg-clock', source: 'furniture' });
  const b = build(l), rec = b.records['clock-probe'], cur: Pose = { ...poseOf(rec.item), level: 1, elev: 0 };
  it('builds as a Ø32 disc on the wall face, centre y 1.75, about 5 cm deep', () => {
    const r = footprint(rec, cur).rect;  // world plan rect
    [r.x1, r.x2].forEach((v, i) => expect(v).toBeCloseTo([0.6, 0.652][i], 2));
    [r.z1, r.z2].forEach((v, i) => expect(v).toBeCloseTo([5.315, 5.635][i], 5));
    const h = itemHeight(rec, cur, hi);
    expect(h.bottom).toBeCloseTo(1.59, 5);
    expect(h.top).toBeCloseTo(1.91, 5);
  });
  it('hands at 10:10, in front of the dial (12 = +y, 3 = −z: the viewer\'s right when facing −x)', () => {
    const parts = realLayout.prefabs!['pugg-clock'].parts as { t: string; note?: string; x?: number; c?: number[]; len?: number; from?: number[]; to?: number[] }[];
    const dial = parts.find(p => p.note?.startsWith('white dial'))!, dialFront = dial.c![0] + dial.len! / 2;
    // clockwise angle from 12 o'clock, in degrees
    const angle = (p: (typeof parts)[number]) => (Math.atan2(-(p.to![1] - p.from![1]), p.to![0] - p.from![0]) * 180 / Math.PI + 360) % 360;
    const hour = parts.find(p => p.note?.startsWith('hour hand'))!, minute = parts.find(p => p.note?.startsWith('minute hand'))!;
    expect(angle(hour)).toBeCloseTo(305, 0);   // 10 h + 10 min: 300° + 5°
    expect(angle(minute)).toBeCloseTo(60, 0);
    expect(Math.hypot(minute.to![0] - minute.from![0], minute.to![1] - minute.from![1]))
      .toBeGreaterThan(Math.hypot(hour.to![0] - hour.from![0], hour.to![1] - hour.from![1]));
    for (const p of [hour, minute]) expect(p.x!).toBeGreaterThan(dialFront);
    const twelve = parts.find(p => p.note?.startsWith('hour marks'))!;
    expect(angle(twelve)).toBeCloseTo(0, 0);
  });
  it('hangs on the chase face x 0.6, stretch z 5.15–5.8, and does not collide there', () => {
    const w = wallSegment(b, rec, cur)!;
    expect(w).toMatchObject({ axis: 'x', n: [1, 0] });
    expect(w.face).toBeCloseTo(0.6, 6);
    expect(w.seg![0]).toBeCloseTo(5.15, 6);
    expect(w.seg![1]).toBeCloseTo(5.8, 6);
    expect(fitsWall(b, rec, cur, cur)).toBe(true);
    expect(wallCollides(b, 'clock-probe', cur, id => (id === 'clock-probe' ? cur : poseOf(b.records[id].item)))).toBe(false);
  });
  it('slides along the face within the stretch, never off the wall line; height clamps to floor and ceiling', () => {
    const at = (pos: [number, number], elev = 0) => constrainWall(b, rec, cur, { ...cur, pos, elev });
    expect(at([0.6, 5.5]).pos).toEqual([0.6, 5.5]);
    expect(at([0.6, 7]).pos[1]).toBeCloseTo(5.8 - 0.16, 6);  // right end stops at z 5.8
    expect(at([0.6, 4]).pos[1]).toBeCloseTo(5.15 + 0.16, 6); // left end stops at z 5.15
    expect(at([1.2, 5.4]).pos).toEqual([0.6, 5.4]);          // the normal coordinate stays on the wall
    expect(at([0.6, 5.475], 0.25).elev).toBe(0.25);          // height comes from the move
    const ceil = clampElev(rec, { ...cur, elev: 5 }, hi), floor = clampElev(rec, { ...cur, elev: -5 }, hi);
    expect(itemHeight(rec, ceil, hi).top).toBeCloseTo(realLayout.dims.CEIL1!, 6);
    expect(itemHeight(rec, floor, hi).bottom).toBeCloseTo(0, 6);
    expect(elevFor(rec, cur, 1.4, hi)).toBeCloseTo(1.4 - 1.59, 6); // 离地 1.40 → centre at 1.56
  });
});
