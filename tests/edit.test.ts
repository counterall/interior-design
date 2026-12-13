import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLayout } from '../src/three/builder';
import type { Layout } from '../src/layout';
import { layout as realLayout, files } from '../src/currentProject';
import { corners, distToPoly, normRot, obbOf, obbOverlap, rectObb, rotateAbout, snapDelta, wallSnap, type Pose } from '../src/edit/geom';
import { collides, collisionList, dragPose, footprint, houseObstacles, movable, poseOf, wallRects } from '../src/edit/model';
import { EditStore, MAX_HISTORY, changesText, loadOverrides, reconcile, storageKey, type StorageLike } from '../src/edit/store';

const makeLabel = () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const build = (l: Layout = realLayout) => buildLayout(clone(l), new THREE.Scene(), { makeLabel });
const P = (x: number, z: number, rotY = 0): Pose => ({ pos: [x, z], rotY });

describe('geom', () => {
  it('snapDelta: whole 5 cm steps of the delta (positions off the grid stay off it)', () => {
    expect(snapDelta(0.23)).toBeCloseTo(0.25, 12);
    expect(snapDelta(0.024)).toBe(0);
    expect(snapDelta(-0.076)).toBeCloseTo(-0.1, 12);
    expect(1.885 + snapDelta(0.051)).toBeCloseTo(1.935, 12);
  });
  it('normRot: (-180, 180], rounded', () => {
    expect(normRot(270)).toBe(-90);
    expect(normRot(-270)).toBe(90);
    expect(normRot(180)).toBe(180);
    expect(normRot(-180)).toBe(180);
    expect(normRot(360.004)).toBe(0);
  });
  describe('wallSnap', () => {
    const wall = { x1: -0.12, x2: 0, z1: 0, z2: 9 };
    it('snaps flush to a wall face within 10 cm, inside or slightly through it', () => {
      expect(wallSnap({ x1: 0.08, x2: 0.5, z1: 1, z2: 2 }, [wall])[0]).toBeCloseTo(-0.08, 12);
      expect(wallSnap({ x1: -0.05, x2: 0.4, z1: 1, z2: 2 }, [wall])[0]).toBeCloseTo(0.05, 12);
    });
    it('no snap beyond 10 cm', () => expect(wallSnap({ x1: 0.11, x2: 0.5, z1: 1, z2: 2 }, [wall])).toEqual([0, 0]));
    it('ignores walls whose extent on the other axis does not overlap the item', () => {
      expect(wallSnap({ x1: 0.05, x2: 0.5, z1: 9.5, z2: 10 }, [wall])).toEqual([0, 0]);
    });
    it('the nearest face wins; the far side of a room uses the wall near face; both axes at once', () => {
      const right = { x1: 3.4, x2: 3.52, z1: 0, z2: 9 }, front = { x1: 0, x2: 3.4, z1: -0.12, z2: 0 };
      const [dx, dz] = wallSnap({ x1: 2.9, x2: 3.33, z1: 0.04, z2: 0.6 }, [wall, right, front]);
      expect(dx).toBeCloseTo(0.07, 12);
      expect(dz).toBeCloseTo(-0.04, 12);
    });
  });
  describe('oriented boxes (SAT)', () => {
    const box = (c: [number, number], ang: number, hu: number, hv: number) => obbOf({ min: [-hu, 0, -hv], max: [hu, 1, hv] }, P(c[0], c[1], ang), 0);
    it('45° case: AABBs overlap but the boxes do not', () => {
      // two 45° unit squares (diamonds |x| + |z| ≤ 0.707) side by side diagonally: their AABBs overlap, the diamonds are 13 cm apart
      const a = box([0, 0], 45, 0.5, 0.5), b = box([1.0, 0.6], 45, 0.5, 0.5), h = Math.SQRT1_2;
      expect(obbOverlap(rectObb({ x1: -h, x2: h, z1: -h, z2: h }, 0, 1), rectObb({ x1: 1 - h, x2: 1 + h, z1: 0.6 - h, z2: 0.6 + h }, 0, 1))).toBe(true);
      expect(obbOverlap(a, b)).toBe(false);
      expect(obbOverlap(a, box([0.7, 0.3], 45, 0.5, 0.5))).toBe(true);
    });
    it('1 cm tolerance: touching or 1 cm deep is no collision, 2 cm is', () => {
      const a = rectObb({ x1: 0, x2: 1, z1: 0, z2: 1 }, 0, 1);
      expect(obbOverlap(a, rectObb({ x1: 1, x2: 2, z1: 0, z2: 1 }, 0, 1))).toBe(false);
      expect(obbOverlap(a, rectObb({ x1: 0.995, x2: 2, z1: 0, z2: 1 }, 0, 1))).toBe(false);
      expect(obbOverlap(a, rectObb({ x1: 0.98, x2: 2, z1: 0, z2: 1 }, 0, 1))).toBe(true);
    });
    it('y ranges must overlap (speaker on a shelf, things on another floor)', () => {
      const a = rectObb({ x1: 0, x2: 1, z1: 0, z2: 1 }, 0, 0.8);
      expect(obbOverlap(a, rectObb({ x1: 0, x2: 1, z1: 0, z2: 1 }, 0.8, 1.2))).toBe(false);
      expect(obbOverlap(a, rectObb({ x1: 0, x2: 1, z1: 0, z2: 1 }, 0.7, 1.2))).toBe(true);
    });
    it('corners / distToPoly', () => {
      const poly = corners(rectObb({ x1: 0, x2: 2, z1: 0, z2: 1 }, 0, 1));
      expect(distToPoly([1, 0.5], poly)).toBe(0);
      expect(distToPoly([3, 0.5], poly)).toBeCloseTo(1, 12);
      expect(distToPoly([3, 2], poly)).toBeCloseTo(Math.SQRT2, 12);
    });
  });
});

describe('builder placeItem', () => {
  const at = (pose: Pose) => {
    const l = clone(realLayout), it = l.items.find(i => i.id === 'coffee-table')!;
    it.pos = pose.pos; it.rotY = pose.rotY;
    return build(l);
  };
  const worldBoxes = (g: THREE.Object3D) => { g.updateWorldMatrix(true, true); return g.children.filter(o => (o as THREE.Mesh).isMesh).map(m => new THREE.Box3().setFromObject(m)); };
  it('after moving, every mesh box, collider and label equals building the item there from scratch', () => {
    const moved = build(), target = P(2.1, 6.4, 90);
    const others = moved.colliders[1].filter(c => !moved.records['coffee-table'].colliders.some(r => r.c === c)).map(c => ({ ...c }));
    const before = moved.records['coffee-table'].colliders.map(r => r.c);
    moved.placeItem('coffee-table', target);
    const fresh = at(target);
    const a = worldBoxes(moved.itemGroups['coffee-table']), b = worldBoxes(fresh.itemGroups['coffee-table']);
    expect(a).toHaveLength(b.length);
    a.forEach((bb, i) => { for (const k of ['min', 'max'] as const) for (const ax of ['x', 'y', 'z'] as const) expect(bb[k][ax]).toBeCloseTo(b[i][k][ax], 6); });
    // colliders: the same objects, mutated in place, equal to a fresh build; other items' colliders untouched
    expect(moved.records['coffee-table'].colliders.map(r => r.c)).toEqual(before);
    expect(moved.records['coffee-table'].colliders.map(r => r.c)).toEqual(fresh.records['coffee-table'].colliders.map(r => r.c));
    expect(moved.colliders[1].filter(c => !before.includes(c))).toEqual(others);
    expect(moved.colliders[1]).toEqual(fresh.colliders[1]); // same order: the walk world sees the table at the new place
    // labels
    const la = moved.records['coffee-table'].labels.map(l => l.sp.position.toArray()), lb = fresh.records['coffee-table'].labels.map(l => l.sp.position.toArray());
    la.forEach((v, i) => v.forEach((n, j) => expect(n).toBeCloseTo(lb[i][j], 9)));
    expect(moved.itemGroups['coffee-table'].matrixWorld.elements[12]).toBeCloseTo(2.1, 9); // world matrix refreshed (raycasts, select2D)
  });
  it('the house shell (fading walls) cannot be moved; unknown ids fail', () => {
    const r = build();
    expect(() => r.placeItem('shell-1f', P(0, 0))).toThrow(/fading walls/);
    expect(() => r.placeItem('nope', P(0, 0))).toThrow(/unknown item/);
  });
  it('rotating a KALLAX (origin at a corner) about its footprint centre keeps the centre', () => {
    const r = build(), rec = r.records['kallax-1'], p0 = poseOf(rec.item);
    const f0 = footprint(rec, p0);
    for (const deg of [90, -90, 180, 37]) {
      const p1 = rotateAbout(p0, f0.centre, deg), f1 = footprint(rec, p1);
      expect(f1.obb.c[0]).toBeCloseTo(f0.obb.c[0], 3);
      expect(f1.obb.c[1]).toBeCloseTo(f0.obb.c[1], 3);
      expect(p1.rotY).toBe(normRot(deg));
      // direction matches Object3D rotation: the placed group's mesh boxes have the same centre (right angles: world AABB = footprint)
      if (deg === 37) continue;
      r.placeItem('kallax-1', p1);
      const bb = new THREE.Box3(); r.itemGroups['kallax-1'].traverse(o => { if ((o as THREE.Mesh).isMesh) bb.expandByObject(o); });
      expect((bb.min.x + bb.max.x) / 2).toBeCloseTo(f0.obb.c[0], 3);
      expect((bb.min.z + bb.max.z) / 2).toBeCloseTo(f0.obb.c[1], 3);
    }
  });
});

describe('editor model (real project)', () => {
  const r = build(), poses = (id: string) => poseOf(r.records[id].item);
  it('movable: furniture that is not locked; house items and the locked wall-hung things are not', () => {
    const LOCKED = ['curtains-1f', 'curtains-2f', 'frame-1', 'frame-2', 'frame-3', 'frame-4', 'sofa-art', 'bedroom-art', 'nook-frames', 'entry', 'recess-mirror', 'mosslanda', 'bedroom-wall-lamps'];
    for (const it of realLayout.items) expect(movable(it), it.id).toBe(it.source === 'furniture' && !LOCKED.includes(it.id));
    expect(files.furniture.items.filter(i => i.locked).map(i => i.id).sort()).toEqual([...LOCKED].sort());
  });
  it('collision snapshot of the current layout (documents existing overlaps: none today)', () => {
    expect(collisionList(r, poses)).toEqual([]);
  });
  it('collides with other furniture, house walls and colliders; flat rugs never collide', () => {
    expect(collides(r, 'coffee-table', P(2.9, 2.3), poses)).toBe(true);      // into the sofa
    expect(collides(r, 'coffee-table', P(0.1, 6.5), poses)).toBe(true);      // into the left wall
    expect(collides(r, 'coffee-table', P(0.5, 5.4), poses)).toBe(true);      // into the kitchen pipe chase collider
    expect(collides(r, 'coffee-table', P(1.7, 6.5), poses)).toBe(false);
    expect(collides(r, 'living-rug', P(1.0, 5.0), poses)).toBe(false);      // flat: never collides
    expect(houseObstacles(r, 1).length).toBeGreaterThan(0);
  });
  it('dragPose: delta snapped in 5 cm steps, then flush to a wall within 10 cm; Shift = free; no wall snap at 45°', () => {
    const rec = r.records['coffee-table'], walls = wallRects(r, 1), start = P(1.775, 6.0);
    expect(dragPose(rec, start, [0.23, 0.012], walls)).toEqual(P(2.025, 6.0));
    expect(dragPose(rec, start, [0.231, 0.012], walls, true)).toEqual(P(2.006, 6.012));
    // footprint x1 = pos − 0.28: dragging to x1 ≈ 0.06 snaps flush to the left wall face at x = 0
    const near = dragPose(rec, start, [-1.43, 0], walls);
    expect(footprint(rec, near).rect.x1).toBeCloseTo(0, 4);
    const tilted = dragPose(rec, { ...start, rotY: 45 }, [-1.43, 0], walls);
    expect(tilted.pos[0]).toBeCloseTo(1.775 - 1.45, 9);
  });
});

describe('edit store', () => {
  const repo = { a: P(1, 1), b: P(2, 2, 90) };
  const memStorage = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } satisfies StorageLike & { m: Map<string, string> }; };
  it('one step per commit; a no-op commit makes no step; redo cleared by a new edit', () => {
    const s = new EditStore(repo);
    expect(s.commit('a', P(1, 1))).toBe(false);
    expect(s.getSnapshot().canUndo).toBe(false);
    s.commit('a', P(1.5, 1)); s.commit('a', P(2, 1));
    expect(s.undo()).toEqual(['a']); expect(s.pose('a')).toEqual(P(1.5, 1));
    expect(s.getSnapshot().canRedo).toBe(true);
    s.commit('b', P(3, 3, 90));
    expect(s.getSnapshot().canRedo).toBe(false);
  });
  it('history is capped at 200 steps', () => {
    const s = new EditStore(repo);
    for (let i = 1; i <= MAX_HISTORY + 20; i++) s.commit('a', P(1 + i / 100, 1));
    let n = 0; while (s.undo().length) n++;
    expect(n).toBe(MAX_HISTORY);
  });
  it('rapid nudges merge into one step; slow ones do not', () => {
    let t = 0; const s = new EditStore(repo, { now: () => t });
    s.commit('a', P(1.01, 1), 'nudge'); t += 100; s.commit('a', P(1.02, 1), 'nudge'); t += 2000; s.commit('a', P(1.03, 1), 'nudge');
    s.undo(); expect(s.pose('a')).toEqual(P(1.02, 1));
    s.undo(); expect(s.pose('a')).toEqual(P(1, 1));
    // ◀ then ▶ within the merge window: back where it started, no undo step left
    const s2 = new EditStore(repo, { now: () => t });
    s2.commit('a', P(0.99, 1), 'nudge'); s2.commit('a', P(1, 1), 'nudge');
    expect(s2.getSnapshot().canUndo).toBe(false);
  });
  it('a value equal to the repo drops the override; 复原 and 全部丢弃 are undoable steps', () => {
    const s = new EditStore(repo);
    s.commit('a', P(1.5, 1)); s.commit('b', P(2, 2, 0));
    expect(s.getSnapshot().count).toBe(2);
    s.commit('b', P(2, 2, 450)); // = 90°: back to the repo value
    expect(s.overrides.b).toBeUndefined();
    expect(s.revert('a')).toBe(true); expect(s.getSnapshot().count).toBe(0);
    s.undo(); expect(s.pose('a')).toEqual(P(1.5, 1));
    s.commit('b', P(0, 0, 90));
    expect(s.discardAll().sort()).toEqual(['a', 'b']); expect(s.getSnapshot().count).toBe(0);
    expect(s.undo().sort()).toEqual(['a', 'b']); expect(s.getSnapshot().count).toBe(2);
  });
  it('autosave round trip: overrides written on every change, key removed when empty', () => {
    const st = memStorage(), key = storageKey('aoyuan-loft');
    expect(key).toBe('interior-design:v1:aoyuan-loft:overrides');
    const s = new EditStore(repo, { storage: st, key });
    s.commit('a', P(1.5, 1));
    expect(JSON.parse(st.m.get(key)!)).toEqual({ a: { base: P(1, 1), value: P(1.5, 1) } });
    const back = loadOverrides(st, key, repo);
    expect(back).toEqual({ overrides: { a: { base: P(1, 1), value: P(1.5, 1) } }, notes: [], warning: null });
    s.discardAll(); expect(st.m.has(key)).toBe(false);
  });
  it('reconcile: equal-to-repo dropped silently, base mismatch (repo changed) and unknown ids dropped with a note', () => {
    const r = reconcile({
      a: { base: P(1, 1), value: P(1, 1) },
      b: { base: P(2, 2, 0), value: P(5, 5, 0) },       // repo now has rotY 90: the repo wins
      gone: { base: P(0, 0), value: P(1, 0) },
    }, repo, { b: '床' });
    expect(r.overrides).toEqual({});
    expect(r.notes).toHaveLength(2);
    expect(r.notes.join()).toContain('床');
    expect(r.notes.join()).toContain('gone');
    expect(reconcile('junk', repo)).toEqual({ overrides: {}, notes: [] });
    // the copied change was committed to the repo: base is the old repo value, value = the repo now -> dropped silently
    expect(reconcile({ b: { base: P(2, 2, 0), value: P(2, 2, 90) } }, repo)).toEqual({ overrides: {}, notes: [] });
  });
  it('storage errors become a warning and editing still works', () => {
    const bad: StorageLike = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceeded'); }, removeItem: () => {} };
    expect(loadOverrides(bad, 'k', repo).warning).toBeTruthy();
    const s = new EditStore(repo, { storage: bad, key: 'k' });
    expect(s.commit('a', P(2, 1))).toBe(true);
    expect(s.getSnapshot().warning).toBeTruthy();
    expect(s.pose('a')).toEqual(P(2, 1));
  });
  it('copy text: name, from -> to in mm and degrees, then the overrides JSON', () => {
    const s = new EditStore(repo);
    s.commit('a', P(1.25, 1, 90));
    const t = changesText(s.overrides, { a: '茶几' });
    expect(t).toContain('茶几（a）：(1000, 1000) mm, 0° → (1250, 1000) mm, 90°');
    expect(JSON.parse(t.slice(t.indexOf('{')))).toEqual(s.overrides);
  });
});
