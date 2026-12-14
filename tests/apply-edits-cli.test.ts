// The `npm run apply-edits` CLI (tools/apply-edits.ts) run as a child process: --dry-run leaves the repo untouched, a real
// write goes to a temp copy of the project (--project <absolute dir>), conflicts / invalid results / non-v2 input are refused.
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { applyEdits } from '../src/edit/apply';
import { itemHash, itemPose, parseEdits } from '../src/edit/edits';
import { formatJson } from '../src/format';
import type { FurnitureFile, FurnitureItem } from '../src/project';
import { copyProject as copyFixture, readData } from './loft';

const root = path.resolve(import.meta.dirname, '..');
// the live file is only checked to be left untouched; the edits are made against the frozen fixture (#45)
const repoFurniture = path.join(root, 'projects/aoyuan-loft/furniture.json');
const repoText = fs.readFileSync(repoFurniture, 'utf8');
const furniture = JSON.parse(readData('projects/aoyuan-loft/furniture.json')) as FurnitureFile;
const byId = (id: string) => furniture.items.find(i => i.id === id)!;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-edits-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const run = (...args: string[]) => {
  const r = spawnSync(process.execPath, ['tools/apply-edits.ts', ...args], { cwd: root, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};
const write = (name: string, v: unknown) => { const f = path.join(tmp, name); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); return f; };
/** a fresh copy of projects/aoyuan-loft (fixture furniture) under the temp dir */
const copyProject = (name: string) => {
  const dir = path.join(tmp, name);
  copyFixture('aoyuan-loft', dir);
  return dir;
};

// one of each: a move, a duplicate (no label), a delete
const ct = byId('coffee-table'), base = itemPose(ct);
const { label: _label, ...chair } = structuredClone(byId('dining-chair-1')) as FurnitureItem & { label?: unknown };
const edits = {
  version: 2,
  moves: { 'coffee-table': { base, value: { ...base, pos: [base.pos[0], base.pos[1] + 0.2] } } },
  added: { 'dining-chair-3': { item: { ...chair, id: 'dining-chair-3', name: '餐椅 2', pos: [chair.pos[0] + 0.3, chair.pos[1]] }, from: 'dining-chair-1' } },
  deleted: { 'floor-lamp-sofa': { base: itemHash(byId('floor-lamp-sofa')) } },
};

describe('npm run apply-edits (CLI)', () => {
  it('--dry-run reports the changes and writes nothing', () => {
    const dir = copyProject('dry'), before = fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8');
    const r = run(write('edits.json', edits), '--project', dir, '--dry-run');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('dry run: 3 change(s)');
    expect(r.out).toContain('move coffee-table');
    expect(r.out).toContain('add dining-chair-3 (from dining-chair-1)');
    expect(r.out).toContain('delete floor-lamp-sofa');
    expect(fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8')).toBe(before);
    expect(fs.readFileSync(repoFurniture, 'utf8')).toBe(repoText);
  });

  it('writes formatJson(applyEdits(...)) into the --project furniture.json; accepts the 复制改动 text (list + JSON)', () => {
    const dir = copyProject('write');
    const copied = '移动 茶几（coffee-table）：…\n新增 餐椅 2（dining-chair-3，复制自 餐椅（dining-chair-1））\n删除 沙发旁落地灯（floor-lamp-sofa）\n\n' + JSON.stringify(edits, null, 2);
    const r = run(write('copied.txt', copied), '--project', dir);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('(3 change(s))');
    const out = fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8');
    expect(out).toBe(formatJson(applyEdits(furniture, parseEdits(edits)!).furniture));
    const ids = (JSON.parse(out) as FurnitureFile).items.map(i => i.id);
    expect(ids).toContain('dining-chair-3');
    expect(ids).not.toContain('floor-lamp-sofa');
    expect(ids.indexOf('dining-chair-3')).toBe(ids.indexOf('dining-chair-1') + 1);
    // running it again: everything is already there, 0 changes, file unchanged
    const again = run(path.join(tmp, 'copied.txt'), '--project', dir);
    expect(again.code, again.out).toBe(0);
    expect(again.out).toContain('(0 change(s))');
    expect(fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8')).toBe(out);
    expect(fs.readFileSync(repoFurniture, 'utf8')).toBe(repoText);
  });

  it('refuses a conflicting entry (nothing written) unless --force, which skips it', () => {
    const dir = copyProject('conflict'), before = fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8');
    const bad = { ...edits, moves: { ...edits.moves, 'sofa': { base: { ...itemPose(byId('sofa')), pos: [9, 9] }, value: { ...itemPose(byId('sofa')), pos: [1, 1] } } } };
    const f = write('conflict.json', bad);
    const r = run(f, '--project', dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain('CONFLICT move sofa');
    expect(r.out).toMatch(/1 conflict\(s\): nothing written/);
    expect(fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8')).toBe(before);
    const forced = run(f, '--project', dir, '--force');
    expect(forced.code, forced.out).toBe(0);
    const out = JSON.parse(fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8')) as FurnitureFile;
    expect(out.items.find(i => i.id === 'sofa')!.pos).toEqual(byId('sofa').pos);
    expect(out.items.find(i => i.id === 'coffee-table')!.pos[1]).toBeCloseTo(base.pos[1] + 0.2, 9);
  });

  it('never writes an invalid result (unknown material in an added item)', () => {
    const dir = copyProject('invalid'), before = fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8');
    const bad = { version: 2, moves: {}, deleted: {}, added: { 'stale-box': { item: { id: 'stale-box', name: '旧盒子', level: 1, pos: [1.2, 6], rotY: 0, parts: [{ t: 'box', x: [-0.2, 0.2], y: [0, 0.4], z: [-0.2, 0.2], mat: 'no-such-material' }] } } } };
    const r = run(write('invalid.json', bad), '--project', dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain('no-such-material');
    expect(r.out).toContain('nothing written');
    expect(fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8')).toBe(before);
  });

  it('refuses input that is not an Edits v2 JSON, and runs without a file', () => {
    const r = run(write('v1.json', { 'coffee-table': { base: { pos: [0, 0], rotY: 0 }, value: { pos: [1, 1], rotY: 0 } } }), '--dry-run');
    expect(r.code).toBe(1);
    expect(r.out).toContain('not an Edits v2 JSON');
    const n = run(write('nojson.txt', 'no json here'), '--dry-run');
    expect(n.code).toBe(1);
    expect(n.out).toContain('no JSON found');
    const u = run();
    expect(u.code).toBe(1);
    expect(u.out).toContain('usage');
    expect(fs.readFileSync(repoFurniture, 'utf8')).toBe(repoText);
  });
});
