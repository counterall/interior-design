// 多选 (phase 2d): group steps in the edit store, the group drag / rotate geometry, collisions inside a group, the group drawing.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildLayout } from '../src/three/builder';
import type { Layout } from '../src/layout';
import { layout as realLayout } from './loft';
import { unionRect, type Pose } from '../src/edit/geom';
import { collides, footprint, groupDragPoses, groupRect, groupRotate, poseOf, wallRects } from '../src/edit/model';
import { EditStore } from '../src/edit/store';
import type { FurnitureItem } from '../src/project';
import { PlanSvg, type PlanInput } from '../src/ui/Plan2D';
import { DeployStatus, PrStatus, type SaveEnv } from '../src/ui/SaveDialog';

const makeLabel = () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const build = (l: Layout = realLayout) => buildLayout(clone(l), new THREE.Scene(), { makeLabel });
const Q = (x: number, z: number, rotY = 0, level: 1 | 2 = 1): Pose => ({ pos: [x, z], rotY, level, elev: 0 });

describe('edit store: group steps (commitMany / removeMany)', () => {
  const box = [{ t: 'box', x: [-0.2, 0.2], y: [0, 0.5], z: [-0.2, 0.2], mat: 'white' }] as FurnitureItem['parts'];
  const repo: FurnitureItem[] = [
    { id: 'a', name: 'A', level: 1, pos: [1, 1], parts: box },
    { id: 'b', name: 'B', level: 1, pos: [2, 1], parts: box },
    { id: 'c', name: 'C', level: 1, pos: [3, 1], parts: box },
  ];
  it('one undo step for the whole group; undo / redo report the ids and the group flag', () => {
    const s = new EditStore(repo);
    expect(s.commitMany({ a: Q(1.5, 1), b: Q(2.5, 1) })).toBe(true);
    expect(s.pose('a')).toEqual(Q(1.5, 1)); expect(s.pose('b')).toEqual(Q(2.5, 1));
    expect(s.getSnapshot().count).toBe(2);
    expect(s.undo()).toEqual({ ids: ['a', 'b'], group: true });
    expect(s.pose('a')).toEqual(Q(1, 1)); expect(s.pose('b')).toEqual(Q(2, 1));
    expect(s.getSnapshot().canUndo).toBe(false);
    expect(s.redo()).toEqual({ ids: ['a', 'b'], group: true });
    expect(s.pose('b')).toEqual(Q(2.5, 1));
  });
  it('members whose pose does not change are skipped but the step records the whole group; no change -> no step', () => {
    const s = new EditStore(repo);
    expect(s.commitMany({ a: Q(1, 1), b: Q(2, 1) })).toBe(false);
    expect(s.getSnapshot().canUndo).toBe(false);
    expect(s.commitMany({ a: Q(1.2, 1), b: Q(2, 1), c: Q(3, 1) })).toBe(true);
    expect(Object.keys(s.edits.moves)).toEqual(['a']);
    expect(s.undo().ids.sort()).toEqual(['a', 'b', 'c']);
  });
  it('an unknown id throws before anything changes', () => {
    const s = new EditStore(repo);
    expect(() => s.commitMany({ a: Q(1.5, 1), nope: Q(0, 0) })).toThrow(/unknown item/);
    expect(s.pose('a')).toEqual(Q(1, 1)); expect(s.getSnapshot().canUndo).toBe(false);
  });
  it('removeMany: one group step; undo brings them all back; ids not in the scene are ignored', () => {
    const s = new EditStore(repo);
    s.commit('a', Q(1.3, 1));
    expect(s.removeMany(['a', 'b', 'nope'])).toBe(true);
    expect(s.has('a')).toBe(false); expect(s.has('b')).toBe(false); expect(s.has('c')).toBe(true);
    expect(s.edits.moves.a).toBeUndefined();
    expect(s.undo()).toEqual({ ids: ['a', 'b'], group: true });
    expect(s.has('a')).toBe(true); expect(s.pose('a')).toEqual(Q(1.3, 1)); expect(s.has('b')).toBe(true);
    expect(s.removeMany(['nope'])).toBe(false);
  });
  it('single-item steps and 全部丢弃 are not group steps (undo of discardAll returns many ids, group false)', () => {
    const s = new EditStore(repo);
    s.commitMany({ a: Q(1.5, 1), b: Q(2.5, 1) });
    s.commit('c', Q(3.5, 1));
    expect(s.discardAll().sort()).toEqual(['a', 'b', 'c']);
    const u = s.undo();
    expect(u.ids.sort()).toEqual(['a', 'b', 'c']); expect(u.group).toBe(false);
    expect(s.undo()).toEqual({ ids: ['c'], group: false });
    expect(s.undo().group).toBe(true);
  });
  it('rapid group nudges over the same id set merge; another set does not; ◀ then ▶ leaves no step', () => {
    let t = 0; const s = new EditStore(repo, { now: () => t });
    s.commitMany({ a: Q(1.01, 1), b: Q(2.01, 1) }, 'nudge'); t += 100;
    s.commitMany({ b: Q(2.02, 1), a: Q(1.02, 1) }, 'nudge'); t += 100; // same set, other order
    s.commitMany({ a: Q(1.03, 1), c: Q(3.01, 1) }, 'nudge'); // another set: its own step
    s.undo(); expect(s.pose('a')).toEqual(Q(1.02, 1)); expect(s.pose('c')).toEqual(Q(3, 1));
    s.undo(); expect(s.pose('a')).toEqual(Q(1, 1)); expect(s.pose('b')).toEqual(Q(2, 1));
    expect(s.getSnapshot().canUndo).toBe(false);
    // ◀ then ▶: every id back where it started -> no step
    const s2 = new EditStore(repo, { now: () => t });
    s2.commitMany({ a: Q(0.99, 1), b: Q(1.99, 1) }, 'nudge'); s2.commitMany({ a: Q(1, 1), b: Q(2, 1) }, 'nudge');
    expect(s2.getSnapshot().canUndo).toBe(false);
    // one member back but the other not: the step stays
    const s3 = new EditStore(repo, { now: () => t });
    s3.commitMany({ a: Q(0.99, 1), b: Q(1.99, 1) }, 'nudge'); s3.commitMany({ a: Q(1, 1), b: Q(2.05, 1) }, 'nudge');
    expect(s3.getSnapshot().canUndo).toBe(true);
    // a single-item nudge never merges into a group step
    const s4 = new EditStore(repo, { now: () => t });
    s4.commitMany({ a: Q(1.01, 1), b: Q(2.01, 1) }, 'nudge'); s4.commit('a', Q(1.02, 1), 'nudge');
    expect(s4.undo()).toEqual({ ids: ['a'], group: false });
  });
  it('a group with an added item: commitMany moves it inside `added`, removeMany drops it (no deleted entry), undo restores both', () => {
    const s = new EditStore(repo);
    s.add({ id: 'd', name: 'D', level: 1, pos: [4, 1], parts: box }, 'a');
    expect(s.commitMany({ a: Q(1.1, 1), d: Q(4.1, 1) })).toBe(true);
    expect(s.edits.added.d.item.pos).toEqual([4.1, 1]); expect(s.edits.moves.d).toBeUndefined();
    expect(Object.keys(s.edits.moves)).toEqual(['a']);
    expect(s.removeMany(['a', 'd'])).toBe(true);
    expect(s.edits.added.d).toBeUndefined(); expect(s.edits.deleted.d).toBeUndefined(); expect(s.edits.deleted.a).toBeDefined();
    expect(s.undo()).toEqual({ ids: ['a', 'd'], group: true });
    expect(s.pose('d')).toEqual(Q(4.1, 1)); expect(s.pose('a')).toEqual(Q(1.1, 1));
  });
  it('a group step back to the repo pose drops the moves entries (one entry per item, none when unchanged)', () => {
    const s = new EditStore(repo);
    s.commitMany({ a: Q(1.5, 1), b: Q(2.5, 1) });
    s.commitMany({ a: Q(1, 1), b: Q(2, 1) });
    expect(s.edits.moves).toEqual({}); expect(s.getSnapshot().count).toBe(0);
    expect(s.getSnapshot().canUndo).toBe(true);
  });
  it('group nudges with another merge key, or after the merge window, are separate steps', () => {
    let t = 0; const s = new EditStore(repo, { now: () => t });
    s.commitMany({ a: Q(1.01, 1), b: Q(2.01, 1) }, 'nudge');
    s.commitMany({ a: Q(1.02, 1), b: Q(2.02, 1) }, 'other');
    t += 10_000;
    s.commitMany({ a: Q(1.03, 1), b: Q(2.03, 1) }, 'other');
    s.undo(); expect(s.pose('a')).toEqual(Q(1.02, 1));
    s.undo(); expect(s.pose('a')).toEqual(Q(1.01, 1));
    s.undo(); expect(s.getSnapshot().canUndo).toBe(false);
  });
  it('a new step after undo clears redo (group steps too)', () => {
    const s = new EditStore(repo);
    s.commitMany({ a: Q(1.5, 1), b: Q(2.5, 1) });
    s.undo();
    s.commit('c', Q(3.5, 1));
    expect(s.redo()).toEqual({ ids: [], group: false });
  });
});

describe('group geometry (real project: dining table + chairs)', () => {
  const r = build(), poses = (id: string) => poseOf(r.records[id].item);
  const ids = ['dining-table', 'dining-chair-1', 'dining-chair-2'];
  const start = Object.fromEntries(ids.map(id => [id, poses(id)]));
  it('groupRect: the union of the members\' footprints', () => {
    const u = groupRect(r.records, start);
    expect(u).toEqual(unionRect(ids.map(id => footprint(r.records[id], start[id]).rect)));
    expect(u.x2).toBeGreaterThan(footprint(r.records['dining-table'], start['dining-table']).rect.x2); // chair 2 sticks out on +x
  });
  it('drag: every member moves by the same 5 cm-snapped delta; Shift = free', () => {
    const out = groupDragPoses(r.records, start, [0.12, -0.03], []);
    for (const id of ids) {
      expect(out[id].pos[0]).toBeCloseTo(start[id].pos[0] + 0.1, 9);
      expect(out[id].pos[1]).toBeCloseTo(start[id].pos[1] - 0.05, 9);
      expect(out[id].rotY).toBe(start[id].rotY);
    }
    const free = groupDragPoses(r.records, start, [0.123, -0.031], [], true);
    expect(free['dining-table'].pos[0]).toBeCloseTo(start['dining-table'].pos[0] + 0.123, 9);
  });
  it('wall snap on the union rect: the chair sticking out past the table stops flush at the wall', () => {
    const walls = wallRects(r, 1), u0 = groupRect(r.records, start);
    // the nearest wall face on +x that overlaps the group in z
    const face = Math.min(...walls.filter(w => w.x1 >= u0.x2 - 1e-6 && Math.min(w.z2, u0.z2) - Math.max(w.z1, u0.z1) > 1e-6).map(w => w.x1));
    expect(Number.isFinite(face)).toBe(true);
    const out = groupDragPoses(r.records, start, [face - u0.x2 - 0.04, 0], walls);
    const u = groupRect(r.records, out);
    expect(u.x2).toBeCloseTo(face, 6);
    // rigid: every member moved by the same delta
    const dx = out['dining-table'].pos[0] - start['dining-table'].pos[0];
    for (const id of ids) expect(out[id].pos[0] - start[id].pos[0]).toBeCloseTo(dx, 6);
    // the table alone would have gone further (its own edge is short of the wall)
    expect(footprint(r.records['dining-table'], out['dining-table']).rect.x2).toBeLessThan(face - 0.05);
    // not every member at a right angle: delta snap only
    const tilted = { ...start, 'dining-chair-2': { ...start['dining-chair-2'], rotY: 135 } };
    const t = groupDragPoses(r.records, tilted, [face - u0.x2 - 0.04, 0], walls);
    expect(t['dining-table'].pos[0] - start['dining-table'].pos[0]).toBeCloseTo(Math.round((face - u0.x2 - 0.04) / 0.05) * 0.05, 6);
  });
  it('rotate ±90°: about the union centre, each member turned by the same angle; −90 undoes +90', () => {
    const u0 = groupRect(r.records, start), c0 = [(u0.x1 + u0.x2) / 2, (u0.z1 + u0.z2) / 2];
    const rot = groupRotate(r.records, start, 90), u1 = groupRect(r.records, rot);
    expect((u1.x1 + u1.x2) / 2).toBeCloseTo(c0[0], 3); expect((u1.z1 + u1.z2) / 2).toBeCloseTo(c0[1], 3);
    expect(u1.x2 - u1.x1).toBeCloseTo(u0.z2 - u0.z1, 3); expect(u1.z2 - u1.z1).toBeCloseTo(u0.x2 - u0.x1, 3);
    expect(rot['dining-table'].rotY).toBe(90); expect(rot['dining-chair-1'].rotY).toBe(0); expect(rot['dining-chair-2'].rotY).toBe(-90);
    // +90 turns world +x to −z (builder: (x, z) -> (x cos + z sin, −x sin + z cos)): chair 2 (right of the table) ends up above it
    const cT = footprint(r.records['dining-table'], rot['dining-table']).obb.c, c2 = footprint(r.records['dining-chair-2'], rot['dining-chair-2']).obb.c;
    expect(c2[1]).toBeLessThan(cT[1] - 0.3); expect(Math.abs(c2[0] - cT[0])).toBeLessThan(0.1);
    const back = groupRotate(r.records, rot, -90);
    for (const id of ids) {
      expect(back[id].pos[0]).toBeCloseTo(start[id].pos[0], 3); expect(back[id].pos[1]).toBeCloseTo(start[id].pos[1], 3);
      expect(back[id].rotY).toBe(start[id].rotY ?? 0);
    }
  });
  it('rotate: four turns of +90° come back to the start; rotY stays in (−180, 180]', () => {
    let cur = start;
    for (let i = 0; i < 4; i++) {
      cur = groupRotate(r.records, cur, 90);
      for (const id of ids) { expect(cur[id].rotY).toBeGreaterThan(-180); expect(cur[id].rotY).toBeLessThanOrEqual(180); }
    }
    for (const id of ids) {
      expect(cur[id].pos[0]).toBeCloseTo(start[id].pos[0], 3); expect(cur[id].pos[1]).toBeCloseTo(start[id].pos[1], 3);
      expect(cur[id].rotY).toBe(start[id].rotY ?? 0);
    }
    // the members' relative layout is kept: pairwise centre distances unchanged after a turn
    const cs = (ps: Record<string, Pose>) => ids.map(id => footprint(r.records[id], ps[id]).obb.c);
    const d = (ps: Record<string, Pose>) => { const c = cs(ps); return [Math.hypot(c[0][0] - c[1][0], c[0][1] - c[1][1]), Math.hypot(c[0][0] - c[2][0], c[0][1] - c[2][1])]; };
    const one = groupRotate(r.records, start, -90);
    d(one).forEach((v, i) => expect(v).toBeCloseTo(d(start)[i], 3));
  });
  it('drag: no walls within 10 cm -> plain delta snap (no wall pull)', () => {
    const walls = wallRects(r, 1);
    const out = groupDragPoses(r.records, start, [-0.3, 0], walls);
    for (const id of ids) expect(out[id].pos[0]).toBeCloseTo(start[id].pos[0] - 0.3, 9);
  });
  it('collides with a skip set: other members never count', () => {
    // chair 1 moved so one of its legs stands on a table leg (the 2 cm table top and seat are flat and never collide)
    const t = footprint(r.records['dining-table'], start['dining-table']).rect, c1 = footprint(r.records['dining-chair-1'], start['dining-chair-1']).obb.c;
    const into: Pose = { ...start['dining-chair-1'], pos: [start['dining-chair-1'].pos[0] + (t.x1 + 0.205 - c1[0]), start['dining-chair-1'].pos[1] + (t.z1 + 0.205 - c1[1])] };
    expect(collides(r, 'dining-chair-1', into, poses)).toBe(true);
    expect(collides(r, 'dining-chair-1', into, poses, undefined, new Set(ids))).toBe(false);
    // the house still counts with a skip set: into the left wall
    expect(collides(r, 'dining-chair-1', { ...into, pos: [0.05, into.pos[1]] }, poses, undefined, new Set(ids))).toBe(true);
  });
});

describe('2D plan: 多选 group', () => {
  const input = (over: Partial<PlanInput> = {}): PlanInput => ({
    lv: 1, W: 3.4, D: 11, D1: 9, vw: 1280, vh: 800,
    P: (x, z) => [100 + x * 60, 50 + z * 60],
    plan: [{ kind: 'wall', item: 'shell', x1: 0, x2: 0.1, z1: 0, z2: 9 }],
    labels: [], sel: null, edit: true, ...over,
  });
  it('member outlines (red when bad), dashed union rect, 「已选 N 件」 card with the union size and distances; no single card', () => {
    const html = renderToStaticMarkup(<PlanSvg input={input({
      sel: { id: 't', name: '餐桌', sub: 'LISABO', x1: 1, x2: 2, z1: 3, z2: 4, poly: [[1, 3], [2, 3], [2, 4], [1, 4]], movable: true },
      group: {
        ids: ['t', 'c'], key: 'c,t', x1: 1, x2: 2.5, z1: 3, z2: 4,
        members: [
          { id: 't', poly: [[1, 3], [2, 3], [2, 4], [1, 4]], bad: null, note: null },
          { id: 'c', poly: [[2, 3.2], [2.5, 3.2], [2.5, 3.7], [2, 3.7]], bad: 'collides', note: '与其他物体重叠' },
        ],
      },
    })} />);
    expect(html).toContain('data-member="t" data-state="ok"');
    expect(html).toContain('data-member="c" data-state="collides"');
    expect(html.match(/data-member=/g)?.length).toBe(2);
    expect(html).toMatch(/<rect[^>]*stroke-dasharray="6 4"[^>]*data-group="2"/);
    expect(html).toContain('已选 2 件 · 1500 × 1000 mm');
    expect(html).toContain('与其他物体重叠');
    expect(html).toContain('>1000</text>'); // left wall → group
    expect(html).toContain('>900</text>');  // group → right wall
    expect(html).not.toContain('餐桌 · '); // the single-item card is not drawn
    expect(html).not.toContain('data-sel=');
  });
});

describe('save banner: 已提交到 PR #n (issue #46)', () => {
  const env: SaveEnv = { projectId: 'aoyuan-loft', projectName: '奥园', storage: null, saved: null, versionUrl: 'version.json' };
  it('links 「PR #n」 to the PR; no deploy text; the Update branch hint only for dirty / behind', () => {
    const html = renderToStaticMarkup(<DeployStatus env={{ ...env, pr: { number: 7, url: 'https://github.com/counterall/interior-design/pull/7', mergeable: 'clean' } }} />);
    expect(html).toContain('<span>已提交到 <a class="prlink" href="https://github.com/counterall/interior-design/pull/7" target="_blank" rel="noreferrer">PR #7</a> · 合并后生效</span>');
    expect(html).not.toContain('网站更新中');
    expect(html).not.toContain('pr-update');
    for (const m of ['dirty', 'behind']) expect(renderToStaticMarkup(<PrStatus env={env} pr={{ number: 7, mergeable: m }} />)).toContain('Update branch');
    // no URL known (no token on load): the link is built from the number
    expect(renderToStaticMarkup(<PrStatus env={env} pr={{ number: 8 }} />)).toContain('href="https://github.com/counterall/interior-design/pull/8"');
  });
});
