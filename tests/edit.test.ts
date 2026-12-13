import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildLayout } from '../src/three/builder';
import type { Layout } from '../src/layout';
import { layout as realLayout, files, catalog } from '../src/currentProject';
import { corners, distToPoly, normRot, obbOf, obbOverlap, rectObb, rotateAbout, snapDelta, wallSnap, type Pose } from '../src/edit/geom';
import { collides, collisionList, dragPose, footprint, houseObstacles, movable, poseOf, wallRects } from '../src/edit/model';
import { EditStore, MAX_HISTORY, changesText, legacyStorageKey, loadEdits, migrateV1, reconcile, storageKey, type StorageLike } from '../src/edit/store';
import { emptyEdits, itemHash, nextId, nextName, parseEdits, toFile, withPose } from '../src/edit/edits';
import { applyEdits } from '../src/edit/apply';
import { floorInfo, floorProblem } from '../src/edit/model';
import { formatJson } from '../src/format';
import { FurnitureFile } from '../src/schema';
import { composeLayout, type FurnitureItem } from '../src/project';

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
  it('movable: furniture that is not locked; house items and the locked things are not; wall items (mount) are movable', () => {
    const LOCKED = ['curtains-1f', 'curtains-2f', 'nook-frames', 'entry', 'bedroom-wall-lamps'];
    const WALL = { 'sofa-art': '-x', 'bedroom-art': '+x', 'frame-1': '+x', 'frame-2': '+x', 'frame-3': '+x', 'frame-4': '+x', mosslanda: '+x', 'recess-mirror': '+x', 'entry-mirror': '-x' };
    for (const it of realLayout.items) expect(movable(it), it.id).toBe(it.source === 'furniture' && !LOCKED.includes(it.id));
    expect(files.furniture.items.filter(i => i.locked).map(i => i.id).sort()).toEqual([...LOCKED].sort());
    expect(Object.fromEntries(files.furniture.items.filter(i => i.mount).map(i => [i.id, i.mount]))).toEqual(WALL);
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

describe('edit store v2', () => {
  const box = [{ t: 'box', x: [-0.2, 0.2], y: [0, 0.5], z: [-0.2, 0.2], mat: 'white' }] as FurnitureItem['parts'];
  const A: FurnitureItem = { id: 'a', name: '茶几', level: 1, pos: [1, 1], parts: box };
  const B: FurnitureItem = { id: 'b', name: '床', level: 1, pos: [2, 2], rotY: 90, parts: box, buy: [{ product: 'p' }] };
  const C: FurnitureItem = { id: 'chair-1', name: '餐椅', level: 2, pos: [3, 3], prefab: 'lisabo-chair' };
  const repoList = [A, B, C], repo = Object.fromEntries(repoList.map(i => [i.id, i]));
  /** a full store pose (level / elev filled) */
  const Q = (x: number, z: number, rotY = 0, level: 1 | 2 = 1): Pose => ({ pos: [x, z], rotY, level, elev: 0 });
  const memStorage = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } satisfies StorageLike & { m: Map<string, string> }; };
  const copyOf = (s: EditStore, src: string, pos: [number, number]): FurnitureItem => {
    const { label: _l, ...it } = s.item(src)!;
    return { ...it, id: s.newId(src), name: s.newName(it.name), pos };
  };

  it('one step per commit; a no-op commit makes no step; redo cleared by a new edit', () => {
    const s = new EditStore(repoList);
    expect(s.commit('a', P(1, 1))).toBe(false);
    expect(s.getSnapshot().canUndo).toBe(false);
    s.commit('a', P(1.5, 1)); s.commit('a', P(2, 1));
    expect(s.undo()).toEqual({ ids: ['a'], group: false }); expect(s.pose('a')).toEqual(Q(1.5, 1));
    expect(s.getSnapshot().canRedo).toBe(true);
    s.commit('b', P(3, 3, 90));
    expect(s.getSnapshot().canRedo).toBe(false);
  });
  it('a commit without level / elev keeps the current ones; samePose compares level', () => {
    const s = new EditStore(repoList);
    s.commit('chair-1', P(3.5, 3));
    expect(s.pose('chair-1')).toEqual(Q(3.5, 3, 0, 2));
    expect(s.commit('chair-1', { ...Q(3.5, 3, 0, 2) })).toBe(false);
    expect(s.commit('chair-1', Q(3.5, 3, 0, 1))).toBe(true); // floor change
    expect(s.item('chair-1')!.level).toBe(1);
  });
  it('history is capped at 200 steps', () => {
    const s = new EditStore(repoList);
    for (let i = 1; i <= MAX_HISTORY + 20; i++) s.commit('a', P(1 + i / 100, 1));
    let n = 0; while (s.undo().ids.length) n++;
    expect(n).toBe(MAX_HISTORY);
  });
  it('rapid nudges merge into one step; slow ones do not; ◀ then ▶ leaves no step', () => {
    let t = 0; const s = new EditStore(repoList, { now: () => t });
    s.commit('a', P(1.01, 1), 'nudge'); t += 100; s.commit('a', P(1.02, 1), 'nudge'); t += 2000; s.commit('a', P(1.03, 1), 'nudge');
    s.undo(); expect(s.pose('a')).toEqual(Q(1.02, 1));
    s.undo(); expect(s.pose('a')).toEqual(Q(1, 1));
    const s2 = new EditStore(repoList, { now: () => t });
    s2.commit('a', P(0.99, 1), 'nudge'); s2.commit('a', P(1, 1), 'nudge');
    expect(s2.getSnapshot().canUndo).toBe(false);
    // nudges of an added item merge too
    const s3 = new EditStore(repoList, { now: () => t });
    s3.add(copyOf(s3, 'a', [1.3, 1]), 'a');
    s3.commit('a-2', P(1.31, 1), 'nudge'); s3.commit('a-2', P(1.32, 1), 'nudge');
    s3.undo(); expect(s3.pose('a-2')).toEqual(Q(1.3, 1));
  });
  it('a value equal to the repo drops the move; 复原 and 全部丢弃 are undoable steps', () => {
    const s = new EditStore(repoList);
    s.commit('a', P(1.5, 1)); s.commit('b', P(2, 2, 0));
    expect(s.getSnapshot().count).toBe(2);
    s.commit('b', P(2, 2, 450)); // = 90°: back to the repo value
    expect(s.edits.moves.b).toBeUndefined();
    expect(s.revert('a')).toBe(true); expect(s.getSnapshot().count).toBe(0);
    s.undo(); expect(s.pose('a')).toEqual(Q(1.5, 1));
    s.commit('b', P(0, 0, 90));
    expect(s.discardAll().sort()).toEqual(['a', 'b']); expect(s.getSnapshot().count).toBe(0);
    const u = s.undo(); expect(u.ids.sort()).toEqual(['a', 'b']); expect(u.group).toBe(false); expect(s.getSnapshot().count).toBe(2);
  });
  it('duplicate (add with from): new id, deep copy, pose lives in the added item; undo / redo', () => {
    const s = new EditStore(repoList);
    const copy = copyOf(s, 'b', [2.3, 2]);
    expect(copy.id).toBe('b-2'); expect(copy.name).toBe('床 2');
    s.add(copy, 'b');
    expect(s.has('b-2')).toBe(true); expect(s.isAdded('b-2')).toBe(true);
    expect(s.pose('b-2')).toEqual(Q(2.3, 2, 90));
    expect(s.ids()).toEqual(['a', 'b', 'chair-1', 'b-2']);
    (copy.buy as { product: string }[])[0].product = 'changed'; // the store keeps its own copy
    expect(s.item('b-2')!.buy![0].product).toBe('p');
    s.commit('b-2', P(2.5, 2, 90));
    expect(s.edits.moves['b-2']).toBeUndefined(); // added items keep their pose in added[id].item
    expect(s.item('b-2')!.pos).toEqual([2.5, 2]);
    expect(s.getSnapshot().count).toBe(1);
    expect(s.undo().ids).toEqual(['b-2']); expect(s.pose('b-2')).toEqual(Q(2.3, 2, 90));
    expect(s.undo().ids).toEqual(['b-2']); expect(s.has('b-2')).toBe(false);
    expect(s.redo().ids).toEqual(['b-2']); expect(s.has('b-2')).toBe(true);
    expect(() => s.add({ ...copy, id: 'a' })).toThrow(/taken/);
    expect(() => s.commit('nope', P(0, 0))).toThrow(/unknown item/);
  });
  it('delete: a repo item becomes a tombstone (its move goes with it), an added one disappears; both undoable', () => {
    const s = new EditStore(repoList);
    s.commit('a', P(1.5, 1));
    expect(s.remove('a')).toBe(true);
    expect(s.edits.deleted.a).toEqual({ base: itemHash(A) });
    expect(s.edits.moves.a).toBeUndefined();
    expect(s.has('a')).toBe(false); expect(s.item('a')).toBeNull();
    expect(s.ids()).toEqual(['b', 'chair-1']);
    expect(s.remove('a')).toBe(false);
    expect(() => s.commit('a', P(1, 1))).toThrow(/unknown item/);
    s.undo(); expect(s.has('a')).toBe(true); expect(s.pose('a')).toEqual(Q(1.5, 1));
    s.add(copyOf(s, 'a', [1.3, 1]), 'a');
    s.remove('a-2');
    expect(s.edits.added['a-2']).toBeUndefined(); expect(s.edits.deleted['a-2']).toBeUndefined();
    s.undo(); expect(s.has('a-2')).toBe(true);
  });
  it('floor change is one step and undoable', () => {
    const s = new EditStore(repoList);
    s.commit('a', { ...s.pose('a'), level: 2 });
    expect(s.edits.moves.a).toEqual({ base: Q(1, 1), value: Q(1, 1, 0, 2) });
    expect(s.item('a')).toMatchObject({ level: 2, pos: [1, 1] });
    s.undo(); expect(s.item('a')).toBe(A);
  });
  it('ids: next free number (house, repo, added and deleted ids count); names: next free " N"', () => {
    expect(nextId('dining-chair-1', ['dining-chair-1', 'dining-chair-2'])).toBe('dining-chair-3');
    expect(nextId('sofa', ['sofa'])).toBe('sofa-2');
    expect(nextId('kallax', ['kallax-1', 'kallax-2'])).toBe('kallax-3');
    expect(nextId('pax', ['sofa'])).toBe('pax-2');
    expect(nextName('餐椅', ['餐椅', '餐椅 2'])).toBe('餐椅 3');
    expect(nextName('餐椅 2', ['餐椅', '餐椅 2'])).toBe('餐椅 3');
    const s = new EditStore(repoList, { reserved: ['b-2'] }); // e.g. a house item called b-2
    expect(s.newId('b')).toBe('b-3');
    s.remove('chair-1');
    expect(s.newId('chair-1')).toBe('chair-2'); // the deleted chair-1 still counts
    s.add({ ...A, id: 'chair-2', name: 'x' });
    expect(s.newId('chair-1')).toBe('chair-3');
  });
  it('autosave v2: { version: 2, moves, added, deleted } written on every change, key removed when empty', () => {
    const st = memStorage(), key = storageKey('aoyuan-loft');
    expect(key).toBe('interior-design:v2:aoyuan-loft:edits');
    const s = new EditStore(repoList, { storage: st, key });
    s.commit('a', P(1.5, 1)); s.remove('b'); s.add(copyOf(s, 'a', [1.8, 1]), 'a');
    const saved = JSON.parse(st.m.get(key)!);
    expect(saved).toEqual(toFile(s.edits));
    expect(saved.version).toBe(2);
    const back = loadEdits(st, 'aoyuan-loft', repo);
    expect(back).toEqual({ edits: s.edits, notes: [], warning: null, migrated: false });
    s.discardAll(); expect(st.m.has(key)).toBe(false);
  });
  it('v1 autosave is migrated (level / elev from the repo) without losing moves', () => {
    const st = memStorage();
    st.setItem(legacyStorageKey('p'), JSON.stringify({ 'chair-1': { base: P(3, 3), value: P(3.25, 3, 90) }, b: { base: P(2, 2, 0), value: P(9, 9) } }));
    const r = loadEdits(st, 'p', repo);
    expect(r.migrated).toBe(true);
    expect(r.edits.moves).toEqual({ 'chair-1': { base: Q(3, 3, 0, 2), value: Q(3.25, 3, 90, 2) } }); // b: the repo has rotY 90 now -> note
    expect(r.notes).toHaveLength(1);
    expect(migrateV1('junk', repo)).toEqual({ version: 2, moves: {}, added: {}, deleted: {} });
    // the v2 key wins over v1
    st.setItem(storageKey('p'), JSON.stringify(toFile(emptyEdits())));
    expect(loadEdits(st, 'p', repo).migrated).toBe(false);
    // a v2 key that is not an Edits v2 object is dropped with a note
    st.setItem(storageKey('q'), JSON.stringify({ moves: {} }));
    expect(loadEdits(st, 'q', repo).notes).toHaveLength(1);
  });
  it('reconcile: moves / deletes vs the repo, unknown ids, added ids that now exist in the repo', () => {
    const changedB = { ...B, buy: [{ product: 'q' }] };
    const r = reconcile({
      version: 2,
      moves: {
        a: { base: Q(1, 1), value: Q(1, 1) },               // equal to the repo: dropped silently
        b: { base: Q(2, 2), value: Q(5, 5) },               // repo has rotY 90: the repo wins, note
        gone: { base: Q(0, 0), value: Q(1, 0) },            // unknown: note
        'chair-1': { base: Q(3, 3, 0, 2), value: Q(3, 3, 0, 1) },
      },
      deleted: { b: { base: itemHash(changedB) }, a: { base: itemHash(A) }, gone2: { base: 'x' } },
      added: {
        'a-2': { item: { ...A, id: 'a-2', pos: [1.3, 1] }, from: 'a' },
        b: { item: { ...B, pos: [9, 9] }, from: 'b' },                    // committed by the agent (same apart from pose): dropped silently
        'chair-1': { item: { ...C, name: 'other chair' }, from: 'prefab:lisabo-chair' }, // a different repo item took the id: renamed
        bad: { item: { id: 'bad' } },
      },
    }, repo, { names: { b: '床' } });
    expect(Object.keys(r.edits.moves)).toEqual(['chair-1']);
    expect(r.edits.deleted).toEqual({ a: { base: itemHash(A) } });
    expect(Object.keys(r.edits.added)).toEqual(['a-2', 'chair-2']);
    expect(r.edits.added['chair-2'].item.id).toBe('chair-2');
    expect(r.notes.join('\n')).toContain('chair-2');
    expect(r.notes.join('\n')).toContain('床');
    expect(r.notes).toHaveLength(5); // b move, gone move, b delete, rename, bad (gone2: already deleted, silent)
    expect(reconcile('junk', repo)).toEqual({ edits: emptyEdits(), notes: [] });
    expect(reconcile({ moves: {} }, repo)).toEqual({ edits: emptyEdits(), notes: [] }); // no version: not v2
    // validate hook (unknown prefab / product) drops an added item with a note
    const v = reconcile({ version: 2, added: { x: { item: { ...A, id: 'x' } } } }, repo, { validate: () => 'unknown product' });
    expect(v.edits.added).toEqual({}); expect(v.notes[0]).toContain('unknown product');
  });
  it('storage errors become a warning and editing still works', () => {
    const bad: StorageLike = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceeded'); }, removeItem: () => {} };
    expect(loadEdits(bad, 'k', repo).warning).toBeTruthy();
    const s = new EditStore(repoList, { storage: bad, key: 'k' });
    expect(s.commit('a', P(2, 1))).toBe(true);
    expect(s.persist()).toBe(false);
    expect(s.getSnapshot().warning).toBeTruthy();
    expect(s.pose('a')).toEqual(Q(2, 1));
  });
  it('copy text: moves (with floors), added items with their source, deletes, then the Edits v2 JSON', () => {
    const s = new EditStore(repoList);
    s.commit('a', P(1.25, 1, 90)); s.commit('chair-1', Q(3, 3, 0, 1));
    s.add(copyOf(s, 'b', [2.3, 2]), 'b'); s.add({ id: 'pax-1', name: 'PAX 衣柜', level: 2, pos: [1, 9], prefab: 'pax-100' }, 'prefab:pax-100');
    s.remove('b');
    const t = changesText(s.edits, { a: '茶几', b: '床', 'chair-1': '餐椅' });
    expect(t).toContain('移动 茶几（a）：1F (1000, 1000) mm, 0° → 1F (1250, 1000) mm, 90°');
    expect(t).toContain('移动 餐椅（chair-1）：2F (3000, 3000) mm, 0° → 1F (3000, 3000) mm, 0°');
    expect(t).toContain('新增 床 2（b-2，复制自 床（b））');
    expect(t).toContain('新增 PAX 衣柜（pax-1，添加自 pax-100）：2F (1000, 9000) mm');
    expect(t).toContain('删除 床（b）');
    expect(parseEdits(JSON.parse(t.slice(t.indexOf('\n{') + 1)))).toEqual(s.edits);
  });
});

describe('applyEdits (npm run apply-edits)', () => {
  const furniture = clone(files.furniture);
  const s = new EditStore(furniture.items, { reserved: files.house.items.map(i => i.id) });
  s.commit('coffee-table', { ...s.pose('coffee-table'), pos: [1.8, 2.5] });
  s.commit('poang', { ...s.pose('poang'), level: 1, pos: [1.0, 6.0] });
  const { label: _l, ...chair } = s.item('dining-chair-1')!;
  s.add({ ...chair, id: s.newId('dining-chair-1'), name: s.newName(chair.name), pos: [2.37, 4.9] }, 'dining-chair-1');
  s.add({ id: s.newId('kallax'), name: 'KALLAX 搁架', level: 2, pos: [1, 9], rotY: 0, prefab: 'kallax-2x2-doors', buy: [{ product: 'kallax-77x77' }, { product: 'kallax-door-insert', qty: 4 }] }, 'prefab:kallax-2x2-doors');
  s.remove('floor-lamp-sofa');
  const edits = JSON.parse(JSON.stringify(toFile(s.edits)));

  it('furniture + edits -> a valid, formatJson-stable furniture.json; the input is not mutated', () => {
    const before = JSON.stringify(furniture);
    const r = applyEdits(furniture, parseEdits(edits)!);
    expect(r.conflicts).toEqual([]);
    expect(JSON.stringify(furniture)).toBe(before);
    expect(FurnitureFile.safeParse(r.furniture).success).toBe(true);
    const text = formatJson(r.furniture);
    expect(formatJson(JSON.parse(text))).toBe(text);
    const out = Object.fromEntries(r.furniture.items.map(i => [i.id, i]));
    expect(out['coffee-table'].pos).toEqual([1.8, 2.5]);
    expect(out['coffee-table'].rotY).toBeUndefined(); // no "rotY": 0 added to an item that never had one
    expect(out.poang).toMatchObject({ level: 1, pos: [1.0, 6.0] });
    expect(out['floor-lamp-sofa']).toBeUndefined();
    expect(out['dining-chair-3']).toMatchObject({ prefab: 'lisabo-chair', pos: [2.37, 4.9], name: '餐椅 2' });
    expect(out['kallax-3']).toMatchObject({ level: 2, prefab: 'kallax-2x2-doors' });
    const ids = r.furniture.items.map(i => i.id);
    expect(ids.indexOf('dining-chair-3')).toBe(ids.indexOf('dining-chair-1') + 1); // after its source
    expect(ids[ids.length - 1]).toBe('kallax-3');
    // the composed project still builds, and its items equal the editor's view of the scene
    const l = composeLayout({ ...files, furniture: r.furniture }, catalog);
    expect(() => build(l)).not.toThrow();
    expect(r.furniture.items.map(i => i.id).sort()).toEqual(s.ids().sort());
    for (const id of s.ids()) expect(out[id], id).toEqual(JSON.parse(JSON.stringify(s.item(id))));
    // applying again is a no-op (everything "already there")
    const again = applyEdits(r.furniture, parseEdits(edits)!);
    expect(again.conflicts).toEqual([]);
    expect(formatJson(again.furniture)).toBe(text);
    // and the reloaded editor drops every entry silently (the agent applied them)
    expect(reconcile(edits, Object.fromEntries(r.furniture.items.map(i => [i.id, i])))).toEqual({ edits: emptyEdits(), notes: [] });
  });
  it('conflicts: the repo changed since the edit', () => {
    const changed = clone(furniture);
    const ct = changed.items.find(i => i.id === 'coffee-table')!; ct.pos = [0.5, 0.5];
    const lamp = changed.items.find(i => i.id === 'floor-lamp-sofa')!; lamp.name = 'renamed';
    changed.items.push({ id: 'kallax-3', name: 'other', level: 1, pos: [0, 0], parts: [{ t: 'box' }] });
    const r = applyEdits(changed, parseEdits(edits)!);
    expect(r.conflicts.map(c => c.split(':')[0]).sort()).toEqual(['add kallax-3', 'delete floor-lamp-sofa', 'move coffee-table']);
    expect(r.furniture.items.find(i => i.id === 'coffee-table')!.pos).toEqual([0.5, 0.5]);
    expect(r.furniture.items.find(i => i.id === 'floor-lamp-sofa')).toBeTruthy();
  });
  it('withPose keeps key order and only writes elev when it changes', () => {
    const q: Pose = { pos: [1, 1], rotY: 90, level: 1, elev: 0 };
    expect(Object.keys(withPose({ id: 'x', pos: [0, 0] as [number, number], level: 1, name: 'n' }, q))).toEqual(['id', 'pos', 'level', 'name', 'rotY']);
    expect(withPose({ id: 'x', pos: [0, 0] as [number, number] }, { ...q, rotY: 0 })).toEqual({ id: 'x', pos: [1, 1], level: 1 });
  });
});

describe('floor checks (移到 2F / 1F)', () => {
  const r = build(), f = floorInfo(r, realLayout.floors);
  it('2F: a footprint over the stairwell void is flagged; 1F: past the entry wall (D1) is flagged', () => {
    const rec = r.records['coffee-table'];
    expect(floorProblem(rec, { pos: [2.4, 5.0], rotY: 0, level: 2 }, f)).toContain('楼梯井');
    expect(floorProblem(rec, { pos: [0.6, 2.0], rotY: 0, level: 2 }, f)).toBeNull();
    expect(floorProblem(rec, { pos: [1.7, 9.2], rotY: 0, level: 1 }, f)).toContain('超出 1F');
    expect(floorProblem(rec, { pos: [1.7, 6.5], rotY: 0, level: 1 }, f)).toBeNull();
  });
});

describe('builder addItem / removeItem', () => {
  /** everything the walk world, the plan and the labels see, as sorted multisets */
  const state = (b: ReturnType<typeof build>) => {
    const r6 = (v: number) => Math.round(v * 1e6) / 1e6, sort = (a: string[]) => a.sort();
    const col = (lv: number) => sort(b.colliders[lv].map(c => JSON.stringify([r6(c.x1), r6(c.x2), r6(c.z1), r6(c.z2), c.maxH ?? null])));
    const pl = (lv: number) => sort(b.plan[lv].map(p => JSON.stringify([p.kind, p.item, r6(p.x1), r6(p.x2), r6(p.z1), r6(p.z2)])));
    const labels = sort(b.labelSprites.map(sp => JSON.stringify([sp.userData.text, sp.userData.level, sp.position.toArray().map(r6), sp.parent?.name])));
    const recs = sort(Object.values(b.records).map(rc => JSON.stringify([rc.item.id, rc.level, rc.base, rc.boxes.length, rc.colliders.length, rc.plans.length, rc.labels.length, rc.g.parent?.name])));
    let meshes = 0; for (const g of [b.G.f1, b.G.f2]) g.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes++; });
    return { c1: col(1), c2: col(2), p1: pl(1), p2: pl(2), labels, recs, groups: sort(Object.keys(b.itemGroups)), meshes };
  };
  it('add, remove and a floor change equal a fresh build of the edited layout', () => {
    const b = build();
    const arrays = () => [b.colliders[1], b.colliders[2], b.plan[1], b.plan[2]];
    const walkArrays = arrays();
    // delete the sofa (has a label), move the coffee table (label) to 2F, add a copy of nook-shelves (point lights, label dropped)
    b.removeItem('sofa');
    const ct = clone(b.records['coffee-table'].item);
    b.removeItem('coffee-table');
    b.addItem({ ...ct, level: 2, pos: [0.6, 2.0] });
    const { label: _l, ...shelves } = clone(b.records['nook-shelves'].item);
    b.addItem({ ...shelves, id: 'nook-shelves-2', pos: [shelves.pos![0], shelves.pos![1] - 0.5] });
    // the same arrays (the walk world holds them), mutated in place
    arrays().forEach((a, i) => expect(a).toBe(walkArrays[i]));
    const l = clone(realLayout);
    l.items = l.items.filter(i => i.id !== 'sofa').map(i => (i.id === 'coffee-table' ? { ...i, level: 2, pos: [0.6, 2.0] } : i));
    l.items.push({ ...clone(shelves), id: 'nook-shelves-2', pos: [shelves.pos![0], shelves.pos![1] - 0.5] });
    expect(state(b)).toEqual(state(build(l)));
    expect(b.itemGroups.sofa).toBeUndefined(); expect(b.records.sofa).toBeUndefined();
    let lights = 0; b.itemGroups['nook-shelves-2'].traverse(o => { if ((o as THREE.PointLight).isPointLight) lights++; });
    expect(lights).toBeGreaterThan(0);
  });
  it('refuses the house shell, unknown ids and taken ids', () => {
    const b = build();
    expect(() => b.removeItem('shell-1f')).toThrow(/fading walls/);
    expect(() => b.removeItem('nope')).toThrow(/unknown item/);
    expect(() => b.addItem(clone(b.records.sofa.item))).toThrow(/exists/);
  });
});
