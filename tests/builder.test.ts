import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { buildLayout, localToWorld, POSTER_BG } from '../src/three/builder';
import { footprint, poseOf } from '../src/edit/model';
import type { Layout } from '../src/layout';
import { layout as realLayout } from './loft';

const makeLabel = () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; };
const base = (items: Layout['items'], extra: Partial<Layout> = {}): Layout => ({
  dims: { W: 3.4, D: 11, D1: 9, F2: 2.8 },
  materials: { oak: { color: '#c39a6b' }, wall: { color: '#ffffff' }, glass: { color: '#aaccee' }, brass: { color: '#b08d57' } },
  items, views: {}, walkSpots: {}, ...extra,
});
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));

describe('localToWorld (worldZ = pz − x·sin(rotY))', () => {
  it('is a plain offset without rotation', () => close(localToWorld(1, 0, 2, 0)(0.5, 0.3, 0.25), [1.5, 0.3, 2.25]));
  it('rotY 90°: local +x goes to world −z, local +z to world +x', () => {
    const tw = localToWorld(1, 2.8, 5, Math.PI / 2);
    close(tw(1, 0, 0), [1, 2.8, 4]);
    close(tw(0, 0, 1), [2, 2.8, 5]);
  });
  it('rotY −90° (chair at the −z side of a table): local +x goes to world +z', () => close(localToWorld(0, 0, 0, -Math.PI / 2)(1, 0, 0), [0, 0, 1]));
  it('matches three.js Object3D rotation about +y', () => {
    for (const deg of [0, 30, 90, 180, -90, 247]) {
      const g = new THREE.Group(); g.position.set(1.2, 2.8, 3.4); g.rotation.y = deg * Math.PI / 180; g.updateMatrixWorld();
      const v = new THREE.Vector3(0.7, 0.4, -0.3).applyMatrix4(g.matrixWorld);
      close(localToWorld(1.2, 2.8, 3.4, deg * Math.PI / 180)(0.7, 0.4, -0.3), [v.x, v.y, v.z]);
    }
  });
});

describe('buildLayout', () => {
  it('places a rotated 2F item: group transform, collider AABB and plan footprint in world coordinates', () => {
    const scene = new THREE.Scene();
    const r = buildLayout(base([{ id: 'desk', level: 2, pos: [2, 4], rotY: 90, parts: [{ t: 'box', x: [0, 1], y: [0, 1.5], z: [0, 0.5], mat: 'oak', collide: true, plan: 'wall' }] }]), scene, { makeLabel });
    const g = r.itemGroups.desk;
    expect(g.position.toArray()).toEqual([2, 2.8, 4]);
    expect(g.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(r.G.f2.children).toContain(g);
    // local x [0, 1] → world z [3, 4]; local z [0, 0.5] → world x [2, 2.5]
    const c = r.colliders[2][0];
    close([c.x1, c.x2, c.z1, c.z2], [2, 2.5, 3, 4]);
    const p = r.plan[2][0];
    expect(p.kind).toBe('wall');
    close([p.x1, p.x2, p.z1, p.z2], [2, 2.5, 3, 4]);
    // the mesh's world bounding box agrees with the collider
    scene.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(g);
    close([bb.min.x, bb.max.x, bb.min.z, bb.max.z], [2, 2.5, 3, 4]);
  });
  it('rbox part rotY (radians) turns the box about +y: mesh boxes and the world bounding box follow it', () => {
    const scene = new THREE.Scene();
    const r = buildLayout(base([{ id: 'r', pos: [1, 2], parts: [
      { t: 'rbox', c: [0, 0.5, 0], size: [0.8, 0.2, 0.04], rotY: Math.PI / 2, mat: 'oak' },
      { t: 'rbox', c: [0, 0.5, 1], size: [0.8, 0.2, 0.04], mat: 'oak' },
    ] }]), scene, { makeLabel });
    const [turned, flat] = r.records.r.boxes;
    // turned: 0.8 long along local x → 0.8 along z, 0.04 thin along x
    expect(turned.max[0] - turned.min[0]).toBeCloseTo(0.04, 6);
    expect(turned.max[2] - turned.min[2]).toBeCloseTo(0.8, 6);
    expect(flat.max[0] - flat.min[0]).toBeCloseTo(0.8, 6);
    expect((r.itemGroups.r.children[0] as THREE.Mesh).rotation.x).toBe(0);
    scene.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(r.itemGroups.r.children[0]);
    [bb.min.x, bb.max.x, bb.min.z, bb.max.z].forEach((v, i) => expect(v).toBeCloseTo([0.98, 1.02, 1.6, 2.4][i], 6)); // float32 geometry
  });
  it('cyl axis "x" / "z" lays the cylinder on its side about centre c (len along the axis); default stays vertical', () => {
    const scene = new THREE.Scene();
    const r = buildLayout(base([{ id: 'c', pos: [1, 2], parts: [
      { t: 'cyl', axis: 'x', c: [0.02, 1.75, 0], len: 0.04, r: 0.16, seg: 32, mat: 'oak' },
      { t: 'cyl', axis: 'z', c: [0, 1, 0.5], len: 0.2, r: 0.05, mat: 'oak' },
      { t: 'cyl', at: [0, 0], y: [0, 0.3], r: 0.05, mat: 'oak' },
    ] }]), scene, { makeLabel });
    const [onX, onZ, up] = r.records.c.boxes;
    const size = (b: typeof onX) => [0, 1, 2].map(i => b.max[i] - b.min[i]);
    // disc facing ±x: thin in x (= len), Ø32 in y and z, centred on c
    size(onX).forEach((v, i) => expect(v).toBeCloseTo([0.04, 0.32, 0.32][i], 5));
    [0, 1, 2].forEach(i => expect((onX.min[i] + onX.max[i]) / 2).toBeCloseTo([0.02, 1.75, 0][i], 5));
    size(onZ).forEach((v, i) => expect(v).toBeCloseTo([0.1, 0.1, 0.2][i], 5));  // long along z, not y
    [onZ.min[2], onZ.max[2]].forEach((v, i) => expect(v).toBeCloseTo([0.4, 0.6][i], 5));
    size(up).forEach((v, i) => expect(v).toBeCloseTo([0.1, 0.3, 0.1][i], 5));
    // [top, bottom] radii: the top (r[0]) is the + end of the axis
    const cone = buildLayout(base([{ id: 'k', parts: [
      { t: 'cyl', axis: 'x', c: [0, 1, 0], len: 0.2, r: [0, 0.1], mat: 'oak' },
      { t: 'cyl', axis: 'z', c: [0, 1, 0], len: 0.2, r: [0, 0.1], mat: 'oak' },
    ] }]), new THREE.Scene(), { makeLabel });
    const [kx, kz] = cone.itemGroups.k.children as THREE.Mesh[];
    kx.updateMatrix(); kz.updateMatrix();
    expect(new THREE.Vector3(0, 0.1, 0).applyMatrix4(kx.matrix).x).toBeCloseTo(0.1, 6);  // apex (top) at +x
    expect(new THREE.Vector3(0, 0.1, 0).applyMatrix4(kz.matrix).z).toBeCloseTo(0.1, 6);  // apex (top) at +z
    expect(() => buildLayout(base([{ id: 'bad', parts: [{ t: 'cyl', axis: 'q', c: [0, 1, 0], len: 0.1, r: 0.1, mat: 'oak' }] }]), new THREE.Scene(), { makeLabel }))
      .toThrow(/cyl axis/);
    expect(() => buildLayout(base([{ id: 'nolen', parts: [{ t: 'cyl', axis: 'x', c: [0, 1, 0], r: 0.1, mat: 'oak' }] }]), new THREE.Scene(), { makeLabel }))
      .toThrow(/nolen.*c \[x, y, z\] and len/);
  });
  it('rbox part rotY turns about the part centre c (not the item origin); negative rotY brings the +z end toward −x', () => {
    const scene = new THREE.Scene(), a = 0.18, L = 0.4;
    const r = buildLayout(base([{ id: 'r', pos: [0, 0], parts: [
      { t: 'rbox', c: [0.5, 0.5, 1], size: [0.02, 0.2, L], rotY: -a, mat: 'oak' },
      { t: 'rbox', c: [0.5, 0.5, -1], size: [0.02, 0.2, L], rotY: a, mat: 'oak' },
    ] }]), scene, { makeLabel });
    const [plus, minus] = r.itemGroups.r.children as THREE.Mesh[];
    expect(plus.rotation.y).toBeCloseTo(-a, 9);
    expect(plus.rotation.x).toBe(0);
    scene.updateMatrixWorld(true);
    const end = (m: THREE.Mesh, z: number) => new THREE.Vector3(0, 0, z).applyMatrix4(m.matrixWorld);
    // centre stays at c
    close(end(plus, 0).toArray(), [0.5, 0.5, 1]);
    // the +z end of the −a segment is at smaller x than its −z end (curved screen facing −x: edges come forward)
    expect(end(plus, L / 2).x).toBeCloseTo(0.5 - (L / 2) * Math.sin(a), 6);
    expect(end(plus, -L / 2).x).toBeCloseTo(0.5 + (L / 2) * Math.sin(a), 6);
    // mirrored segment on the −z side: its −z end comes forward
    expect(end(minus, -L / 2).x).toBeCloseTo(0.5 - (L / 2) * Math.sin(a), 6);
    // the local mesh box is centred on c and widened in x by the turn
    const b = r.records.r.boxes[0];
    expect((b.min[0] + b.max[0]) / 2).toBeCloseTo(0.5, 6);
    expect((b.min[2] + b.max[2]) / 2).toBeCloseTo(1, 6);
    expect(b.max[0] - b.min[0]).toBeCloseTo(L * Math.sin(a) + 0.02 * Math.cos(a), 5);
  });
  it('rbox part rotY (radians) composes with the item rotY (degrees)', () => {
    const scene = new THREE.Scene();
    // item turned 90° plus a part turned −π/2: the 0.8 m long box ends up long along world x again
    const r = buildLayout(base([{ id: 'r', level: 2, pos: [1, 4], rotY: 90, parts: [
      { t: 'rbox', c: [0, 0.5, 0], size: [0.8, 0.2, 0.04], rotY: -Math.PI / 2, mat: 'oak' },
    ] }]), scene, { makeLabel });
    scene.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(r.itemGroups.r);
    [bb.min.x, bb.max.x, bb.min.z, bb.max.z].forEach((v, i) => expect(v).toBeCloseTo([0.6, 1.4, 3.98, 4.02][i], 6));
    expect(bb.min.y).toBeCloseTo(2.8 + 0.4, 6);
  });
  it('labels: position from the item transform, level from the item unless given', () => {
    const r = buildLayout(base([{ id: 'a', level: 2, pos: [1, 1], label: { text: 'A', at: [0.5, 1, 0] } }, { id: 'b', label: [{ text: 'B', at: [1, 2, 3], level: 2 }] }]), new THREE.Scene(), { makeLabel });
    expect(r.labelSprites.map(s => s.userData)).toMatchObject([{ text: 'A', level: 2 }, { text: 'B', level: 2 }]);
    close(r.labelSprites[0].position.toArray(), [1.5, 3.8, 1]);
    expect(r.G.labels2.children).toHaveLength(2);
  });
  it('fails on unknown materials, part types, prefabs and groups', () => {
    const bad = (item: Layout['items'][number]) => () => buildLayout(base([item]), new THREE.Scene(), { makeLabel });
    expect(bad({ id: 'x', parts: [{ t: 'box', x: [0, 1], y: [0, 1], z: [0, 1], mat: 'nope' }] })).toThrow(/unknown material "nope"/);
    expect(bad({ id: 'x', parts: [{ t: 'blob' }] })).toThrow(/unknown part type "blob"/);
    expect(bad({ id: 'x', prefab: 'nope' })).toThrow(/unknown prefab "nope"/);
    expect(bad({ id: 'x', group: 'attic' })).toThrow(/unknown group "attic"/);
  });
  it('collider part: maxH is kept; a 45° rotation gives the conservative world AABB', () => {
    const r = buildLayout(base([
      { id: 'under', parts: [{ t: 'collider', x: [0, 1], z: [5, 6], maxH: 1.9 }] },
      { id: 'tilt', pos: [2, 2], rotY: 45, parts: [{ t: 'collider', x: [0, 1], z: [0, 1] }] },
    ]), new THREE.Scene(), { makeLabel });
    expect(r.colliders[1][0]).toEqual({ x1: 0, x2: 1, z1: 5, z2: 6, maxH: 1.9 });
    const c = r.colliders[1][1], s = Math.SQRT1_2;
    close([c.x1, c.x2, c.z1, c.z2], [2, 2 + 2 * s, 2 - s, 2 + s]);
    expect(c.maxH).toBeUndefined();
  });
  it('plan footprint: only parts crossing the 1.2 m cut (elev counts), plan "none" skipped, shapeWall minus door openings', () => {
    const r = buildLayout(base([
      { id: 'high', parts: [{ t: 'box', x: [0, 1], y: [1.5, 2], z: [0, 1], mat: 'wall' }] },
      { id: 'mounted', elev: 1.0, parts: [{ t: 'box', x: [0, 1], y: [0, 0.5], z: [0, 1], mat: 'wall' }] },
      { id: 'hidden', parts: [{ t: 'box', x: [0, 1], y: [0, 2], z: [0, 1], mat: 'wall', plan: 'none' }] },
      { id: 'pane', parts: [{ t: 'box', x: [0, 1], y: [0, 2], z: [0, 0.1], mat: 'glass', plan: 'window' }] },
      { id: 'sw', parts: [{ t: 'shapeWall', x: [0, 3], h: 2.6, z: 4, depth: 0.1, holes: [{ rect: { x: [1, 2], y: [0, 2.1] } }, { rect: { x: [2.3, 2.8], y: [1.5, 2] } }] }] },
    ]), new THREE.Scene(), { makeLabel });
    expect(r.plan[1].map(p => p.item)).toEqual(['mounted', 'pane', 'sw', 'sw']);
    expect(r.plan[1][1].kind).toBe('window');
    const sw = r.plan[1].filter(p => p.item === 'sw').map(p => [p.x1, p.x2, p.z1, p.z2]);
    sw.forEach((v, i) => close(v, [[0, 1, 4, 4.1], [2, 3, 4, 4.1]][i]));
  });
  it('prefab "$name" materials come from the item vars', () => {
    const layout = base([{ id: 'p', prefab: 'shelf', vars: { wood: 'oak' } }], { prefabs: { shelf: { parts: [{ t: 'box', x: [0, 1], y: [0, 1], z: [0, 1], mat: '$wood' }] } } });
    const r = buildLayout(layout, new THREE.Scene(), { makeLabel });
    expect((r.itemGroups.p.children[0] as THREE.Mesh).material).toBe(r.M.oak);
    const noVar = base([{ id: 'q', prefab: 'shelf' }], { prefabs: layout.prefabs });
    expect(() => buildLayout(noVar, new THREE.Scene(), { makeLabel })).toThrow(/item q: unknown material "\$wood"/);
  });
  it('fading walls: normal rotated with the item, centre in world coordinates', () => {
    const r = buildLayout(base([{ id: 'w', pos: [1, 2], rotY: 90, parts: [{ t: 'wall', x: [0, 2], y: [0, 2], z: [0, 0.1], n: [0, 0, 1] }] }]), new THREE.Scene(), { makeLabel });
    const w = r.fadeWalls[0];
    close(w.n.toArray(), [1, 0, 0]);
    close(w.c.toArray(), [1.05, 1, 1]);
    expect(w.mesh.material).not.toBe(r.M.wall); // cloned: fading one wall must not fade the others
    expect(w.mesh.material.transparent).toBe(true);
  });
});

describe('posters', () => {
  const poster = (over: Record<string, unknown>) => ({ t: 'poster', at: [1, 1.5, 0.01], size: [0.5, 0.7], face: '+z', style: 'landscape', scene: 'sea', seed: 1, ...over });
  it('one material per distinct picture: placement and frame do not split it, the picture fields do', () => {
    const makePoster = vi.fn(() => new THREE.Texture());
    const r = buildLayout(base([{ id: 'a', parts: [
      poster({}),
      poster({ at: [2, 1.4, 5], face: '-x', frame: 'brass', border: 0.03, depth: 0.03, note: 'other wall' }),
      poster({ seed: 2 }),
      poster({ size: [0.6, 0.7] }),
    ] }]), new THREE.Scene(), { makeLabel, makePoster });
    const mats = r.itemGroups.a.children.filter(m => (m as THREE.Mesh).geometry.type === 'PlaneGeometry').map(m => (m as THREE.Mesh).material);
    expect(mats).toHaveLength(4);
    expect(mats[1]).toBe(mats[0]);
    expect(new Set(mats).size).toBe(3);
    expect(makePoster).toHaveBeenCalledTimes(3);
  });
  it('frame box sits behind the picture (into the wall) for every face', () => {
    for (const [face, axis, sign] of [['+z', 2, -1], ['-z', 2, 1], ['+x', 0, -1], ['-x', 0, 1]] as const) {
      const r = buildLayout(base([{ id: 'f', parts: [poster({ at: [1, 1.5, 2], face, frame: 'brass' })] }]), new THREE.Scene(), { makeLabel });
      const frame = r.itemGroups.f.children[1] as THREE.Mesh;
      const off = frame.position.getComponent(axis) - [1, 1.5, 2][axis];
      expect(Math.sign(off)).toBe(sign);
      expect(Math.abs(off)).toBeCloseTo((0.025 + 0.008) / 2, 9);
    }
  });
  it('without makePoster (Node): flat background colour; bad face fails', () => {
    const r = buildLayout(base([{ id: 'n', parts: [poster({ style: 'lp', title: 'X' }), poster({ style: 'lp', title: 'Y', bg: '#ff0000' })] }]), new THREE.Scene(), { makeLabel });
    const [m1, m2] = r.itemGroups.n.children.map(m => (m as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material);
    expect(m1.color.getHex()).toBe(new THREE.Color(POSTER_BG.lp).getHex());
    expect(m2.color.getHex()).toBe(new THREE.Color('#ff0000').getHex());
    expect(() => buildLayout(base([{ id: 'b', parts: [poster({ face: 'up' })] }]), new THREE.Scene(), { makeLabel })).toThrow(/item b: poster face must be one of/);
  });
});

describe('heightAt (walking floor)', () => {
  // R = 2.8 / 16 = 0.175
  const R = 0.175;
  it('dogleg: lower flight ramps toward −z, winder treads are flat, upper flight ramps to F2', () => {
    const r = buildLayout(base([], { stairs: {
      kind: 'dogleg', risers: 16,
      lower: { x: [0, 1], zStart: 6, treads: 4, tread: 0.25 },        // meets the winder at z = 5
      winder: { zEnd: 4, steps: [{ x: [0, 1], riser: 5 }, { x: [1, 2], riser: 6 }] },
      upper: { x: [2, 3.4], zEnd: 8, treads: 9 },
    } }), new THREE.Scene(), { makeLabel });
    const h = r.heightAt;
    expect(h(0.5, 6, 0)).toBeCloseTo(0);
    expect(h(0.5, 5.5, 0)).toBeCloseTo(2 * R);
    expect(h(0.5, 5, 0)).toBeCloseTo(4 * R);
    expect(h(0.5, 4.5, 0)).toBeCloseTo(5 * R);
    expect(h(1.5, 4.5, 0)).toBeCloseTo(6 * R);
    expect(h(3.4, 5, 0)).toBeCloseTo(6 * R);   // right wall edge (x = W) still on the upper flight
    expect(h(3, 6.5, 0)).toBeCloseTo(6 * R + 0.5 * 10 * R);
    expect(h(3, 8, 0)).toBeCloseTo(2.8);
    expect(h(1, 1, 0)).toBe(0);
    // treads: lower 4 + winder 2 + upper 9, each body + tread
    expect(r.G.stair.children[0].children).toHaveLength(2 * 15);
    expect(() => buildLayout(base([], { stairs: { kind: 'spiral', risers: 16 } as unknown as Layout['stairs'] }), new THREE.Scene(), { makeLabel })).toThrow(/unsupported kind "spiral"/);
  });
  it('steps: highest tread under the walker; a walker well below a step with "under" passes beneath it', () => {
    const sq = (x: number, z: number): [number, number][] => [[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]];
    const r = buildLayout(base([], { stairs: { kind: 'steps', risers: 16, steps: [
      { poly: sq(0, 0), riser: 2 },
      { poly: sq(0.5, 0), riser: 3 },                 // overlaps the first in x [0.5, 1]
      { poly: sq(2, 2), riser: 14, under: 0.3 },      // top 2.45, soffit at 2.15
    ] } }), new THREE.Scene(), { makeLabel });
    const h = r.heightAt;
    expect(h(0.25, 0.5, 0)).toBeCloseTo(2 * R);
    expect(h(0.75, 0.5, 0)).toBeCloseTo(3 * R);
    expect(h(2.5, 2.5, 0)).toBe(0);                 // 1F walker passes under the soffit
    expect(h(2.5, 2.5, 2.2)).toBeCloseTo(14 * R);   // coming from above: stands on it
  });
  it('2F: holes drop to 0, raised areas add their height, 1F stays at 0', () => {
    const r = buildLayout(base([], { floors: { 2: { holes: [{ x: [1.5, 3.4], z: [3.6, 7.1] }], raised: [{ x: [0, 3.4], z: [9.5, 11], h: 0.18 }] } } }), new THREE.Scene(), { makeLabel });
    const h = r.heightAt;
    expect(h(2, 5, 2.8)).toBe(0);
    expect(h(3.4, 5, 2.8)).toBe(0);          // the hole reaches the right wall
    expect(h(1, 5, 2.8)).toBe(2.8);
    expect(h(1, 10, 2.8)).toBeCloseTo(2.98);
    expect(h(1, 10, 0)).toBe(0);
  });
  it('real project (aoyuan-loft, fixture furniture): every walk spot stands on its floor height', () => {
    const r = buildLayout(realLayout, new THREE.Scene(), { makeLabel });
    for (const [k, s] of Object.entries(realLayout.walkSpots)) {
      const cur = s.level === 2 ? 2.8 : 0;
      expect(Math.abs(r.heightAt(s.x, s.z, cur) - cur), k).toBeLessThanOrEqual(0.4);
    }
  });
});

describe('real layout', () => {
  it('builds the real project: live house + fixture furniture (same counts as the old builder.js and layout.json; the 1b recess-mirror split moves a mesh, not adds one; +1 for its black backing, Kan 2026-12-12)', () => {
    const scene = new THREE.Scene();
    const r = buildLayout(realLayout, scene, { makeLabel });
    let meshes = 0; scene.traverse(o => { if ((o as THREE.Mesh).isMesh) meshes++; });
    expect([meshes, r.labelSprites.length, r.colliders[1].length, r.colliders[2].length]).toEqual([461, 28, 19, 17]);  // #49 kitchen remodel: +25 meshes (fridge, washer), colliders unchanged
  });
});

describe('table decor parts (#54 hydrangeas on the dining table)', () => {
  // the #54 vase + stems + leaves + hydrangea heads, copied here so the test does not read the live furniture (README "Tests and live data")
  const FLOWERS: NonNullable<Layout['items'][number]['parts']> = [
    { t: 'cyl', at: [0, 0], y: [0.74, 0.91], r: [0.05, 0.045], seg: 24, mat: 'glass', cast: false },
    { t: 'cyl', at: [0, 0], y: [0.75, 1.06], r: 0.018, seg: 8, mat: 'plant' },
    { t: 'sphere', at: [0.075, 0.98, 0.035], r: 0.055, seg: [10, 8], scale: [1.4, 0.5, 1], mat: 'plant' },
    { t: 'sphere', at: [-0.07, 0.99, -0.04], r: 0.055, seg: [10, 8], scale: [1.3, 0.5, 1.1], mat: 'plant' },
    { t: 'sphere', at: [-0.06, 1.09, 0.045], r: 0.075, seg: [14, 10], scale: [1, 0.9, 1], mat: 'hydrangeaLilac' },
    { t: 'sphere', at: [0.07, 1.1, 0.025], r: 0.075, seg: [14, 10], scale: [1, 0.9, 1], mat: 'hydrangeaLilac' },
    { t: 'sphere', at: [0.005, 1.14, -0.06], r: 0.075, seg: [14, 10], scale: [1, 0.9, 1], mat: 'hydrangeaLilac' },
  ];
  const table = realLayout.items.find(i => i.id === 'dining-table')!;
  const build = (item: Layout['items'][number]) =>
    buildLayout({ ...realLayout, items: [item] }, new THREE.Scene(), { makeLabel }).records[item.id];
  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  const fp = (rec: ReturnType<typeof build>) => { const r = footprint(rec, poseOf(rec.item)).rect; return [r.x1, r.x2, r.z1, r.z2].map(r4); };

  it('the fixture table is the 88×78 LISABO top on 4 legs', () => {
    const rec = build(table);
    const [x1, x2, z1, z2] = fp(rec);
    expect([r4(x2 - x1), r4(z2 - z1)]).toEqual([0.88, 0.78]);
  });
  it.each([0, 90, 37])('adding the flowers (rotY %i°) keeps colliders, plan rects and the 88×78 footprint; the parts move with the table', rotY => {
    const plain = build({ ...table, rotY }), deco = build({ ...table, rotY, parts: [...table.parts!, ...FLOWERS] });
    expect(deco.colliders.map(c => c.c)).toEqual(plain.colliders.map(c => c.c));
    expect(deco.plans).toEqual(plain.plans);
    expect(fp(deco)).toEqual(fp(plain));
    expect(deco.boxes).toHaveLength(plain.boxes.length + FLOWERS.length);
    // every flower mesh is a child of the table's group (moves / turns with it), above the top, inside the top's outline
    const extra = deco.g.children.slice(plain.g.children.length) as THREE.Mesh[];
    expect(extra).toHaveLength(FLOWERS.length);
    for (const m of extra) expect(m.parent).toBe(deco.g);
    for (const b of deco.boxes.slice(plain.boxes.length)) {
      expect(b.min[1]).toBeGreaterThanOrEqual(0.74 - 1e-6);
      expect(b.min[0]).toBeGreaterThan(-0.44); expect(b.max[0]).toBeLessThan(0.44);
      expect(b.min[2]).toBeGreaterThan(-0.39); expect(b.max[2]).toBeLessThan(0.39);
    }
  });
  it('hydrangeaLilac is a catalog material and the heads use it', () => {
    expect(realLayout.materials.hydrangeaLilac).toBeDefined();
    const deco = build({ ...table, parts: [...table.parts!, ...FLOWERS] });
    const heads = (deco.g.children as THREE.Mesh[]).filter(m => (m.material as THREE.MeshStandardMaterial).color?.getHexString() === realLayout.materials.hydrangeaLilac.color.slice(1));
    expect(heads).toHaveLength(3);
  });
});
