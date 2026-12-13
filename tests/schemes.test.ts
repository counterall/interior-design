// 多方案 (several furniture layouts per house): scheme ids, paths and storage ids, ?s= picking and the scheme URL, the local
// index (pending + tombstones, pruning), the dropdown list, save to a scheme path, 另存为 (create: no sha, 422 retry, $schema
// rewrite, conflicts), 改名, 删除, 清单 对比, check.ts's scheme rules, apply-edits --scheme, and the edits file's "scheme".
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fromBase64, github, httpError, toBase64, type FetchLike } from '../src/save/github';
import { createScheme, deleteScheme, renameScheme, saveEdits, type Schemas } from '../src/save/save';
import { SAVED_TTL, peekSaved, savedKey, writeSavedBase } from '../src/save/savedBase';
import { editsFileName, editsFileText } from '../src/save/device';
import { emptyEdits, editsScheme, itemPose, parseEdits, toFile, type Edits } from '../src/edit/edits';
import { changesText, storageKey } from '../src/edit/store';
import { formatJson } from '../src/format';
import { SCHEMAS } from '../src/schema';
import { compareLists, shoppingList } from '../src/shopping';
import { catalog, projectUrl } from '../src/projects';
import {
  MAIN, asScheme, emptyIndex, indexKey, isSid, listSchemes, nameProblem, newSid, pickScheme, pruneIndex, readIndex, schemaRef, schemePath, schemeUrl, storageId, writeIndex,
  type SchemeIndex,
} from '../src/schemes';
import type { FurnitureFile } from '../src/project';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const FUR = 'projects/aoyuan-loft/furniture.json';
const FILES = ['catalog/ikea.json', 'catalog/prefabs.json', 'catalog/materials.json', 'projects/aoyuan-loft/project.json', 'projects/aoyuan-loft/house.json', FUR];
const furniture = JSON.parse(read(FUR)) as FurnitureFile;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const schemas = async () => SCHEMAS as Schemas;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'schemes-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

type Req = { method: string; path: string; body?: { message: string; content?: string; sha?: string; branch: string } };
/** in-memory GitHub contents: GET, PUT (with sha = update, 409 on a stale sha; without = create, 422 when it exists), DELETE */
function fakeGitHub(extra: Record<string, string> = {}, opts: { status?: (r: Req) => number | null } = {}) {
  const files = new Map([...FILES.map(f => [f, read(f)] as const), ...Object.entries(extra)].map(([f, t], i) => [f, { text: t, sha: 'blob' + i }]));
  const reqs: Req[] = [];
  let commits = 0;
  const fetchFn: FetchLike = async (url, init = {}) => {
    const p = decodeURIComponent(new URL(url).pathname.replace(/^\/repos\/counterall\/interior-design\/contents\//, ''));
    const r: Req = { method: init.method ?? 'GET', path: p, ...(init.body ? { body: JSON.parse(init.body as string) } : {}) };
    reqs.push(r);
    const json = (status: number, v: unknown) => new Response(JSON.stringify(v), { status });
    const forced = opts.status?.(r);
    if (forced) return json(forced, { message: 'x' });
    const f = files.get(p);
    const commit = () => ({ commit: { sha: 'c0ffee' + ++commits, committer: { date: '2026-12-13T20:00:00Z' } } });
    if (p === '/repos/counterall/interior-design') return json(200, {});
    if (r.method === 'GET') {
      if (f) return json(200, { type: 'file', encoding: 'base64', content: toBase64(f.text), sha: f.sha });
      const kids = [...files.keys()].filter(k => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'));
      if (kids.length) return json(200, kids.map(k => ({ type: 'file', name: k.slice(p.length + 1), path: k })));
      return json(404, {});
    }
    if (r.method === 'DELETE') {
      if (!f) return json(404, {});
      if (r.body!.sha !== f.sha) return json(409, {});
      files.delete(p); return json(200, commit());
    }
    if (!r.body!.sha) { if (f) return json(422, { message: 'sha wasn\'t supplied' }); }
    else if (!f || r.body!.sha !== f.sha) return json(409, {});
    const c = commit();
    files.set(p, { text: fromBase64(r.body!.content!), sha: 'blob-new' + commits });
    return json(200, c);
  };
  return { files, reqs, fetchFn, json: (p: string) => JSON.parse(files.get(p)!.text) as FurnitureFile };
}

const sofa = furniture.items.find(i => i.id === 'sofa')!;
const moveOf = (f: FurnitureFile, id: string, dx: number): Edits => {
  const it = f.items.find(i => i.id === id)!, base = itemPose(it);
  return { ...emptyEdits(), moves: { [id]: { base, value: { ...base, pos: [base.pos[0] + dx, base.pos[1]] } } } };
};
const names = Object.fromEntries(furniture.items.map(i => [i.id, i.name]));
const SID = 's-abc';
const schemeFile = (name = '沙发靠窗', f = furniture) => formatJson(asScheme(clone(f), SID, name));
const SCHEME_PATH = schemePath('aoyuan-loft', SID);

describe('scheme ids, paths, storage ids', () => {
  it('main is furniture.json and keeps the pre-scheme storage keys; others live in schemes/ under "<pid>~<sid>"', () => {
    expect(schemePath('aoyuan-loft', MAIN)).toBe('projects/aoyuan-loft/furniture.json');
    expect(schemePath('aoyuan-loft', 's-1')).toBe('projects/aoyuan-loft/schemes/s-1.json');
    expect(storageId('aoyuan-loft', MAIN)).toBe('aoyuan-loft');
    expect(storageId('aoyuan-loft', 's-1')).toBe('aoyuan-loft~s-1');
    expect(storageKey(storageId('aoyuan-loft', MAIN))).toBe('interior-design:v2:aoyuan-loft:edits');
    expect(savedKey(storageId('aoyuan-loft', 's-1'))).toBe('interior-design:v2:aoyuan-loft~s-1:saved');
    expect(schemaRef(MAIN)).toBe('../../schema/furniture.schema.json');
    expect(schemaRef('s-1')).toBe('../../../schema/scheme.schema.json');
  });
  it('sids: kebab-case, never "main"; newSid is time-based and skips taken ones', () => {
    expect(isSid('s-mj3k2')).toBe(true);
    expect(isSid('main')).toBe(false);
    expect(isSid('S-1')).toBe(false);
    expect(isSid('a_b')).toBe(false);
    const t = Date.UTC(2026, 11, 13);
    expect(newSid(t, [])).toBe('s-' + t.toString(36));
    expect(newSid(t, ['s-' + t.toString(36)])).toBe('s-' + (t + 1).toString(36));
    expect(isSid(newSid(t, []))).toBe(true);
  });
  it('asScheme sets name and the folder\'s $schema, keeps the items, key order $schema / schemaVersion / name / items', () => {
    const s = asScheme({ ...clone(furniture), $schema: '../../schema/furniture.schema.json' }, 's-1', '新');
    expect(Object.keys(s)).toEqual(['$schema', 'schemaVersion', 'name', 'items']);
    expect(s.$schema).toBe('../../../schema/scheme.schema.json');
    expect(s.items).toEqual(furniture.items);
    expect(SCHEMAS.scheme.safeParse(s).success).toBe(true);
  });
  it('names: required in a scheme file, optional in furniture.json; nameProblem', () => {
    const { name: _n, ...noName } = asScheme(clone(furniture), 's-1', 'x');
    expect(SCHEMAS.scheme.safeParse(noName).success).toBe(false);
    expect(SCHEMAS.scheme.safeParse({ ...noName, name: '  ' }).success).toBe(false);
    expect(SCHEMAS.furniture.safeParse(noName).success).toBe(true);
    expect(SCHEMAS.furniture.safeParse({ ...noName, name: '主方案 A' }).success).toBe(true);
    expect(nameProblem(' ', [])).toContain('请输入');
    expect(nameProblem('A', ['A'])).toContain('已经有');
    expect(nameProblem('x'.repeat(31), [])).toContain('最多');
    expect(nameProblem(' B ', ['A'])).toBeNull();
  });
  it('the JSON schema files are current (npm run schema)', () => {
    expect(fs.existsSync(path.join(root, 'schema/scheme.schema.json'))).toBe(true);
    expect(JSON.parse(read('schema/scheme.schema.json')).required).toContain('name');
  });
});

describe('pickScheme / schemeUrl / listSchemes', () => {
  const bundled = { 's-a': asScheme(clone(furniture), 's-a', 'B 方案'), 's-b': asScheme(clone(furniture), 's-b', 'A 方案') };
  const info = { commitSha: 'c', committerDate: '2026-12-13T20:00:00Z', savedAt: 1 };
  const idx: SchemeIndex = { pending: { 's-p': { name: 'C 新的', ...info } }, deleted: { 's-b': info } };
  it('no ?s / ?s=main opens main; a bundled or pending sid opens it; deleted and unknown sids open main with a note', () => {
    expect(pickScheme('', bundled, idx)).toEqual({ sid: MAIN });
    expect(pickScheme('?s=main', bundled, idx)).toEqual({ sid: MAIN });
    expect(pickScheme('?p=aoyuan-loft&s=s-a', bundled, idx)).toEqual({ sid: 's-a' });
    expect(pickScheme('?s=s-p', bundled, idx)).toEqual({ sid: 's-p', pending: true });
    expect(pickScheme('?s=s-b', bundled, idx)).toMatchObject({ sid: MAIN, missing: 's-b', note: expect.stringContaining('已删除') });
    expect(pickScheme('?s=s-zz', bundled, idx)).toMatchObject({ sid: MAIN, missing: 's-zz', note: expect.stringContaining('没有找到方案') });
  });
  it('schemeUrl keeps ?p, ?soft and the hash; main drops ?s. projectUrl drops ?s and the hash', () => {
    const loc = { pathname: '/interior-design/', search: '?soft&p=aoyuan-loft&s=s-a', hash: '#plan-f2' };
    expect(schemeUrl(loc, 's-b')).toBe('/interior-design/?soft=&p=aoyuan-loft&s=s-b#plan-f2');
    expect(schemeUrl(loc, MAIN)).toBe('/interior-design/?soft=&p=aoyuan-loft#plan-f2');
    expect(schemeUrl({ pathname: '/', search: '', hash: '#walk-nook' }, 's-1')).toBe('/?s=s-1#walk-nook');
    expect(schemeUrl({ pathname: '/', search: '?s=s-1', hash: '' }, MAIN)).toBe('/');
    expect(projectUrl(loc, 'demo-studio')).toBe('/interior-design/?soft=&p=demo-studio');
  });
  it('the list: main first (default name 主方案), then bundled + pending by name, deleted hidden; newer names win', () => {
    expect(listSchemes(furniture, bundled, idx)).toEqual([{ sid: MAIN, name: '主方案' }, { sid: 's-a', name: 'B 方案' }, { sid: 's-p', name: 'C 新的', pending: true }]);
    expect(listSchemes({ ...furniture, name: '原版' }, bundled, emptyIndex(), { 's-a': '0 改名' }).map(s => s.name)).toEqual(['原版', '0 改名', 'A 方案']);
  });
});

describe('the local index', () => {
  const build = { sha: 'bundle', date: '2026-12-13T19:00:00Z' };
  const at = (date: string, savedAt = Date.now()) => ({ commitSha: 'c-' + date, committerDate: date, savedAt });
  it('read / write round trip; bad entries dropped; an empty index removes the key', () => {
    const s = new MemStorage();
    const idx: SchemeIndex = { pending: { 's-1': { name: 'A', ...at('2026-12-13T20:00:00Z') } }, deleted: { 's-2': at('2026-12-13T20:00:00Z') } };
    expect(writeIndex(s, 'p', idx)).toBe(true);
    expect(readIndex(s, 'p')).toEqual(idx);
    s.setItem(indexKey('p'), JSON.stringify({ pending: { main: { name: 'x', ...at('x') }, 's-3': { name: '' }, 's-4': 5 }, deleted: { 'BAD ID': at('x') } }));
    expect(readIndex(s, 'p')).toEqual(emptyIndex());
    s.setItem(indexKey('p'), '{nope');
    expect(readIndex(s, 'p')).toEqual(emptyIndex());
    writeIndex(s, 'p', emptyIndex());
    expect(s.getItem(indexKey('p'))).toBeNull();
    expect(readIndex(null, 'p')).toEqual(emptyIndex());
  });
  it('prune: pending goes once bundled or live or expired; a tombstone stays until the build is as new as the delete, or expires', () => {
    const newer = '2026-12-13T20:00:00Z', older = '2026-12-13T18:00:00Z';
    const idx: SchemeIndex = {
      pending: { 's-new': { name: 'n', ...at(newer) }, 's-bundled': { name: 'b', ...at(newer) }, 's-live': { name: 'l', ...at(older) }, 's-old': { name: 'o', ...at(newer, Date.now() - SAVED_TTL - 1) } },
      deleted: { 's-del': at(newer), 's-del-live': at(older), 's-del-old': at(newer, Date.now() - SAVED_TTL - 1) },
    };
    const out = pruneIndex(idx, { bundled: ['s-bundled', 's-del'], build });
    expect(Object.keys(out.pending)).toEqual(['s-new']);
    expect(Object.keys(out.deleted)).toEqual(['s-del']);
    // a pending scheme deleted on this device before its deploy: the tombstone wins, the pending entry goes
    expect(pruneIndex({ pending: { 's-x': { name: 'x', ...at(newer) } }, deleted: { 's-x': at(newer) } }, { bundled: [], build }).pending).toEqual({});
  });
  it('peekSaved: a newer saved base, without touching storage; live / expired / junk -> null', () => {
    const s = new MemStorage(), id = storageId('aoyuan-loft', 's-1');
    const b = { furniture: asScheme(clone(furniture), 's-1', 'A'), commitSha: 'c1', committerDate: '2026-12-13T20:00:00Z', savedAt: Date.now() };
    writeSavedBase(s, id, b);
    expect(peekSaved(s, id, build)?.furniture.name).toBe('A');
    expect(peekSaved(s, id, { sha: 'c1', date: '' })).toBeNull();
    expect(peekSaved(s, id, build, Date.now() + SAVED_TTL + 1)).toBeNull();
    expect(s.getItem(savedKey(id))).not.toBeNull();
    s.setItem(savedKey(id), 'junk');
    expect(peekSaved(s, id, build)).toBeNull();
  });
});

describe('save / create / rename / delete', () => {
  it('saving a scheme writes its own file (validated as a scheme), the commit message names it', async () => {
    const gh = fakeGitHub({ [SCHEME_PATH]: schemeFile() });
    const r = await saveEdits({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, schemeName: '沙发靠窗', edits: moveOf(furniture, sofa.id, 0.1), names, schemas });
    expect(r).toMatchObject({ status: 'saved', sid: SID, count: 1 });
    const puts = gh.reqs.filter(q => q.method === 'PUT');
    expect(puts.map(q => q.path)).toEqual([SCHEME_PATH]);
    expect(puts[0].body!.message.split('\n')[0]).toBe('编辑器保存（方案「沙发靠窗」）：1 处改动');
    expect(gh.json(SCHEME_PATH).items.find(i => i.id === sofa.id)!.pos[0]).toBeCloseTo(sofa.pos[0] + 0.1);
    expect(gh.json(SCHEME_PATH).name).toBe('沙发靠窗');
    expect(gh.files.get(FUR)!.text).toBe(read(FUR)); // main untouched
  });
  it('a scheme file without a name fails validation (nothing written); 409 texts name the file', async () => {
    const { name: _n, ...noName } = asScheme(clone(furniture), SID, 'x');
    const gh = fakeGitHub({ [SCHEME_PATH]: formatJson(noName) });
    const r = await saveEdits({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, edits: moveOf(furniture, sofa.id, 0.1), names, schemas });
    expect(r.status).toBe('invalid');
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
    const res = (status: number) => ({ status, headers: new Headers() });
    expect(httpError(res(409), SCHEME_PATH).message).toContain(SCHEME_PATH);
    expect(httpError(res(422), SCHEME_PATH)).toMatchObject({ kind: 'http' }); // 'exists' only from putFile without sha (review fixes)
    expect(httpError(res(404), SCHEME_PATH).message).toContain(SCHEME_PATH);
    const twice = fakeGitHub({ [SCHEME_PATH]: schemeFile() }, { status: q => (q.method === 'PUT' ? 409 : null) });
    const r2 = await saveEdits({ client: github('tok', twice.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, edits: moveOf(furniture, sofa.id, 0.1), names, schemas });
    expect(r2).toMatchObject({ status: 'error', kind: 'conflict', message: expect.stringContaining(SCHEME_PATH) });
  });
  it('另存为: main at the branch + the edits -> a new schemes/<sid>.json (PUT without sha), named, $schema rewritten, valid', async () => {
    const gh = fakeGitHub();
    const now = Date.UTC(2026, 11, 13, 21);
    const r = await createScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeName: '主方案', edits: moveOf(furniture, sofa.id, 0.2), names, schemas, name: ' 沙发靠窗 ', taken: [], now: () => now });
    const sid = 's-' + now.toString(36);
    expect(r).toMatchObject({ status: 'saved', sid, count: 1 });
    const put = gh.reqs.find(q => q.method === 'PUT')!;
    expect(put.path).toBe(`projects/aoyuan-loft/schemes/${sid}.json`);
    expect(put.body!.sha).toBeUndefined();
    expect(put.body!.message.split('\n')[0]).toBe('新方案「沙发靠窗」：复制自「主方案」，含 1 处未保存改动');
    expect(put.body!.message).toContain(`移动 ${sofa.name}`);
    const f = gh.json(put.path);
    expect(f.$schema).toBe('../../../schema/scheme.schema.json');
    expect(f.name).toBe('沙发靠窗');
    expect(f.items.find(i => i.id === sofa.id)!.pos[0]).toBeCloseTo(sofa.pos[0] + 0.2);
    expect(SCHEMAS.scheme.safeParse(f).success).toBe(true);
    expect(gh.files.get(FUR)!.text).toBe(read(FUR));
  });
  it('另存为 without edits copies the scheme; a taken sid (422) gets the next one; sids in `taken` are skipped', async () => {
    const now = Date.UTC(2026, 11, 13, 21), first = 's-' + now.toString(36), second = 's-' + (now + 1).toString(36), third = 's-' + (now + 2).toString(36);
    const gh = fakeGitHub({ [schemePath('aoyuan-loft', second)]: schemeFile('别的') });
    const r = await createScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', edits: emptyEdits(), names, schemas, name: '复制', taken: [first], now: () => now });
    expect(r).toMatchObject({ status: 'saved', sid: third, count: 0 });
    expect(gh.reqs.filter(q => q.method === 'PUT').map(q => q.path)).toEqual([schemePath('aoyuan-loft', second), schemePath('aoyuan-loft', third)]);
    expect(gh.json(schemePath('aoyuan-loft', third)).$schema).toBe('../../../schema/scheme.schema.json');
    expect(gh.reqs.find(q => q.method === 'PUT')!.body!.message).toBe('新方案「复制」：复制自「main」');
  });
  it('另存为 from a scheme reads that scheme; conflicts come back first, only the rest is copied after 只保存其余', async () => {
    const changed = clone(furniture);
    changed.items.find(i => i.id === sofa.id)!.pos[0] += 0.5; // moved in the repo since the edit
    const gh = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲', changed) });
    const other = furniture.items.find(i => i.id !== sofa.id && !i.locked)!;
    const edits: Edits = { ...moveOf(furniture, sofa.id, 0.1), moves: { ...moveOf(furniture, sofa.id, 0.1).moves, ...moveOf(furniture, other.id, 0.1).moves } };
    const o = { client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, schemeName: '甲', edits, names, schemas, name: '乙', taken: [] };
    const r = await createScheme(o);
    expect(r).toMatchObject({ status: 'conflicts', conflicts: [{ kind: 'move', id: sofa.id }] });
    expect(gh.reqs.filter(q => q.method === 'GET')[0].path).toBe(SCHEME_PATH);
    const r2 = await createScheme({ ...o, skipConflicts: [{ kind: 'move', id: sofa.id }] });
    expect(r2).toMatchObject({ status: 'saved', count: 1 });
    const f = gh.json(schemePath('aoyuan-loft', (r2 as { sid: string }).sid));
    expect(f.items.find(i => i.id === sofa.id)!.pos[0]).toBeCloseTo(sofa.pos[0] + 0.5);
    expect(f.items.find(i => i.id === other.id)!.pos[0]).toBeCloseTo(other.pos[0] + 0.1);
  });
  it('改名: PUT with the sha, only the name changes; main can be renamed too', async () => {
    const gh = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲') });
    const r = await renameScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, name: '乙 ', schemas });
    expect(r).toMatchObject({ status: 'done', commitSha: 'c0ffee1', furniture: { name: '乙' } });
    const put = gh.reqs.find(q => q.method === 'PUT')!;
    expect(put.body).toMatchObject({ sha: 'blob6', message: '方案改名：「甲」→「乙」' });
    expect(gh.json(SCHEME_PATH)).toEqual({ ...JSON.parse(schemeFile('甲')), name: '乙' });
    const r2 = await renameScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: MAIN, name: '原版', schemas });
    expect(r2.status).toBe('done');
    expect(gh.json(FUR).name).toBe('原版');
    expect(gh.json(FUR).$schema).toBe('../../schema/furniture.schema.json');
    expect(gh.reqs.filter(q => q.method === 'PUT')[1].body!.message).toBe('方案改名：「主方案」→「原版」');
  });
  it('删除: DELETE with the sha; an already deleted file counts as done; main cannot be deleted', async () => {
    const gh = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲') });
    const r = await deleteScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, name: '甲' });
    expect(r).toMatchObject({ status: 'done', commitSha: 'c0ffee1' });
    expect(gh.reqs.find(q => q.method === 'DELETE')).toMatchObject({ path: SCHEME_PATH, body: { sha: 'blob6', message: '删除方案「甲」', branch: 'main' } });
    expect(gh.files.has(SCHEME_PATH)).toBe(false);
    const again = await deleteScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, name: '甲', now: () => Date.UTC(2026, 11, 13, 22) });
    expect(again).toEqual({ status: 'done', commitSha: '', committerDate: '2026-12-13T22:00:00.000Z' });
    expect(await deleteScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: MAIN, name: 'x' })).toMatchObject({ status: 'error' });
    const gh2 = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲') }, { status: q => (q.method === 'DELETE' ? 403 : null) });
    expect(await deleteScheme({ client: github('tok', gh2.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, name: '甲' })).toMatchObject({ status: 'error', kind: 'forbidden' });
  });
});

describe('review fixes', () => {
  it('另存为 / 改名 refuse a name another scheme already has in the repo (this device\'s list may be stale)', async () => {
    const gh = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲'), [schemePath('aoyuan-loft', 's-other')]: formatJson(asScheme(clone(furniture), 's-other', '别的设备建的')) });
    const c = await createScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', edits: emptyEdits(), names, schemas, name: '别的设备建的', taken: [] });
    expect(c).toMatchObject({ status: 'invalid', errors: [expect.stringContaining('仓库里已经有叫「别的设备建的」的方案了')] });
    expect(await createScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', edits: emptyEdits(), names, schemas, name: '主方案', taken: [] })).toMatchObject({ status: 'invalid' });
    const r = await renameScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, name: '别的设备建的', schemas });
    expect(r).toMatchObject({ status: 'invalid' });
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
    // renaming to its own current name is not a clash
    expect(await renameScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, name: '甲', schemas })).toMatchObject({ status: 'done' });
    expect(await createScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', edits: emptyEdits(), names, schemas, name: '新名字', taken: [] })).toMatchObject({ status: 'saved' });
  });
  it('a 422 is "exists" only for a create; on an update it is a plain HTTP error', async () => {
    const gh = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲') }, { status: q => (q.method === 'PUT' ? 422 : null) });
    const r = await saveEdits({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, edits: moveOf(furniture, sofa.id, 0.1), names, schemas });
    expect(r).toMatchObject({ status: 'error', kind: 'http' });
    expect((r as { message: string }).message).not.toContain('已经存在');
    const created = await github('tok', gh.fetchFn).putFile('x.json', { text: '{}', message: 'm', branch: 'main' }).catch(e => e);
    expect(created).toMatchObject({ kind: 'exists', message: 'x.json 已经存在' });
  });
  it('删除: a 404 counts as already deleted only when the repo itself is readable', async () => {
    const gh = fakeGitHub({}, { status: q => (q.path === '/repos/counterall/interior-design' ? 404 : null) });
    const r = await deleteScheme({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', schemeId: SID, name: '甲' });
    expect(r).toMatchObject({ status: 'error', kind: 'notfound' });
  });
});

describe('test audit: retries, exhausted sids, repo names, edge picks', () => {
  const client = (gh: ReturnType<typeof fakeGitHub>) => github('tok', gh.fetchFn);
  /** the first `method` request: another device changes the file (new sha, the bed moved) and the request gets a 409 */
  const raceOnce = (method: string) => {
    let done = false;
    const gh: ReturnType<typeof fakeGitHub> = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲') }, {
      status: q => {
        if (done || q.method !== method || q.path !== SCHEME_PATH) return null;
        done = true;
        const f = gh.json(SCHEME_PATH), bed = f.items.find(i => i.id === 'bed')!;
        bed.pos = [bed.pos[0] + 0.1, bed.pos[1]];
        gh.files.set(SCHEME_PATH, { text: formatJson(f), sha: 'blob-theirs' });
        return 409;
      },
    });
    return gh;
  };
  const bedX = furniture.items.find(i => i.id === 'bed')!.pos[0];

  it('保存 on a scheme: a 409 reads the file again and PUTs with the new sha; both changes are kept', async () => {
    const gh = raceOnce('PUT');
    const r = await saveEdits({ client: client(gh), projectId: 'aoyuan-loft', schemeId: SID, schemeName: '甲', edits: moveOf(furniture, sofa.id, 0.1), names, schemas });
    expect(r).toMatchObject({ status: 'saved', sid: SID, count: 1 });
    expect(gh.reqs.filter(q => q.method === 'PUT').map(q => q.body!.sha)).toEqual(['blob6', 'blob-theirs']);
    const f = gh.json(SCHEME_PATH);
    expect(f.items.find(i => i.id === sofa.id)!.pos[0]).toBeCloseTo(sofa.pos[0] + 0.1);
    expect(f.items.find(i => i.id === 'bed')!.pos[0]).toBeCloseTo(bedX + 0.1);
    expect(f.name).toBe('甲');
  });
  it('改名: a 409 reads the file again; the other device\'s change survives the rename', async () => {
    const gh = raceOnce('PUT');
    const r = await renameScheme({ client: client(gh), projectId: 'aoyuan-loft', schemeId: SID, name: '乙', schemas });
    expect(r).toMatchObject({ status: 'done', furniture: { name: '乙' } });
    expect(gh.reqs.filter(q => q.method === 'PUT').map(q => q.body!.sha)).toEqual(['blob6', 'blob-theirs']);
    expect(gh.json(SCHEME_PATH).name).toBe('乙');
    expect(gh.json(SCHEME_PATH).items.find(i => i.id === 'bed')!.pos[0]).toBeCloseTo(bedX + 0.1);
  });
  it('删除: a 409 reads the sha again and deletes; 409 twice -> a conflict error naming the file', async () => {
    const gh = raceOnce('DELETE');
    expect(await deleteScheme({ client: client(gh), projectId: 'aoyuan-loft', schemeId: SID, name: '甲' })).toMatchObject({ status: 'done' });
    expect(gh.reqs.filter(q => q.method === 'DELETE').map(q => q.body!.sha)).toEqual(['blob6', 'blob-theirs']);
    expect(gh.files.has(SCHEME_PATH)).toBe(false);
    const always = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲') }, { status: q => (q.method === 'DELETE' ? 409 : null) });
    const r = await deleteScheme({ client: client(always), projectId: 'aoyuan-loft', schemeId: SID, name: '甲' });
    expect(r).toMatchObject({ status: 'error', kind: 'conflict', message: expect.stringContaining(SCHEME_PATH) });
    expect(always.files.has(SCHEME_PATH)).toBe(true);
  });
  it('另存为: every sid taken (422 five times) -> an "exists" error, nothing written', async () => {
    const gh = fakeGitHub({}, { status: q => (q.method === 'PUT' ? 422 : null) });
    const now = Date.UTC(2026, 11, 13, 21);
    const r = await createScheme({ client: client(gh), projectId: 'aoyuan-loft', edits: emptyEdits(), names, schemas, name: '新', taken: [], now: () => now });
    expect(r).toMatchObject({ status: 'error', kind: 'exists' });
    const puts = gh.reqs.filter(q => q.method === 'PUT');
    expect(puts).toHaveLength(5);
    expect(new Set(puts.map(q => q.path)).size).toBe(5); // a new sid each time
    expect(puts.every(q => q.body!.sha === undefined)).toBe(true);
    expect([...gh.files.keys()].some(k => k.includes('/schemes/'))).toBe(false);
  });
  it('另存为: the repo-name check skips a listed scheme that is gone (404) and non-JSON / unreadable files', async () => {
    const gone = schemePath('aoyuan-loft', 's-gone');
    const gh = fakeGitHub({ [gone]: schemeFile('已删'), 'projects/aoyuan-loft/schemes/README.md': '# x', [schemePath('aoyuan-loft', 's-junk')]: '{nope' },
      { status: q => (q.method === 'GET' && q.path === gone ? 404 : null) });
    const r = await createScheme({ client: client(gh), projectId: 'aoyuan-loft', edits: emptyEdits(), names, schemas, name: '已删', taken: [] });
    expect(r).toMatchObject({ status: 'saved' });
    expect(gh.reqs.some(q => q.path.endsWith('README.md'))).toBe(false);
  });
  it('另存为 / 改名: any other error reading a listed scheme stops (no PUT): a duplicate name would block every deploy', async () => {
    const other = schemePath('aoyuan-loft', 's-other');
    const gh = fakeGitHub({ [SCHEME_PATH]: schemeFile('甲'), [other]: schemeFile('乙') }, { status: q => (q.method === 'GET' && q.path === other ? 500 : null) });
    expect(await createScheme({ client: client(gh), projectId: 'aoyuan-loft', edits: emptyEdits(), names, schemas, name: '丙', taken: [] })).toMatchObject({ status: 'error', kind: 'http' });
    expect(await renameScheme({ client: client(gh), projectId: 'aoyuan-loft', schemeId: SID, name: '丙', schemas })).toMatchObject({ status: 'error', kind: 'http' });
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
  });
  it('pickScheme: a tombstone without a name uses the bundled name; deleted beats pending; listSchemes hides it', () => {
    const info = { commitSha: 'c', committerDate: '2026-12-13T20:00:00Z', savedAt: 1 };
    const bundled = { 's-a': asScheme(clone(furniture), 's-a', '甲') };
    expect(pickScheme('?s=s-a', bundled, { pending: {}, deleted: { 's-a': info } })).toMatchObject({ sid: MAIN, missing: 's-a', name: '甲', note: '方案「甲」已删除，已打开主方案' });
    const idx: SchemeIndex = { pending: { 's-p': { name: '新', ...info } }, deleted: { 's-p': { ...info, name: '新' } } };
    expect(pickScheme('?s=s-p', {}, idx)).toMatchObject({ sid: MAIN, missing: 's-p', note: expect.stringContaining('已删除') });
    expect(listSchemes(furniture, {}, idx).map(s => s.sid)).toEqual([MAIN]);
  });
  it('the dropdown sorts names in zh order with the sid as a tie-break and never lists a bundled sid twice when also pending', () => {
    const info = { commitSha: 'c', committerDate: '2026-12-13T20:00:00Z', savedAt: 1 };
    const bundled = { 's-b': asScheme(clone(furniture), 's-b', '同名'), 's-a': asScheme(clone(furniture), 's-a', '同名') };
    const l = listSchemes(furniture, bundled, { pending: { 's-a': { name: '同名', ...info } }, deleted: {} });
    expect(l.map(s => s.sid)).toEqual([MAIN, 's-a', 's-b']);
    expect(l.some(s => s.pending)).toBe(false);
  });
});

describe('the edits file carries the scheme', () => {
  const e = moveOf(furniture, sofa.id, 0.1);
  it('toFile / editsFileText / editsFileName / changesText; parseEdits accepts it, editsScheme reads it', () => {
    expect(toFile(e)).not.toHaveProperty('scheme');
    expect(JSON.parse(editsFileText(e)).scheme).toBe('main');
    expect(JSON.parse(editsFileText(e, 's-1')).scheme).toBe('s-1');
    expect(parseEdits(JSON.parse(editsFileText(e, 's-1')))).toEqual(e);
    expect(editsScheme({ version: 2 })).toBe('main');
    expect(editsScheme({ version: 2, scheme: 's-1' })).toBe('s-1');
    expect(editsScheme({ version: 2, scheme: 5 })).toBeNull();
    expect(editsFileName('aoyuan-loft', new Date(2026, 11, 3, 9, 5), 's-1')).toBe('aoyuan-loft-s-1-改动-20261203-0905.json');
    expect(editsFileName('aoyuan-loft', new Date(2026, 11, 3, 9, 5))).toBe('aoyuan-loft-改动-20261203-0905.json');
    const t = changesText(e, names, { id: 's-1', name: '甲' });
    expect(t.split('\n')[0]).toContain('（方案「甲」）');
    expect(JSON.parse(t.slice(t.indexOf('\n{') + 1)).scheme).toBe('s-1');
  });
});

describe('清单 对比', () => {
  it('the other scheme\'s 要买合计, the difference, and the products whose quantity differs', () => {
    const cur = clone(furniture), other = clone(furniture);
    const withBuy = other.items.filter(i => i.buy?.length);
    const dropped = withBuy[0];
    other.items = other.items.filter(i => i !== dropped);
    const a = shoppingList(cur.items, catalog), b = shoppingList(other.items, catalog);
    const c = compareLists(a, b, catalog);
    expect(c.otherBuy).toBe(b.totals.buy);
    expect(c.diff).toBeCloseTo(a.totals.buy - b.totals.buy, 2);
    const prods = new Set(dropped.buy!.map(x => x.product));
    expect(c.rows.length).toBeGreaterThan(0);
    for (const r of c.rows) { expect(prods.has(r.product)).toBe(true); expect(r.qty).toBeGreaterThan(r.other); }
    expect(compareLists(a, a, catalog)).toEqual({ otherBuy: a.totals.buy, diff: 0, rows: [] });
    // a product only the other scheme has: qty 0 here
    const c2 = compareLists(b, a, catalog);
    expect(c2.rows.every(r => r.qty < r.other)).toBe(true);
    expect(c2.diff).toBeCloseTo(-c.diff, 2);
  });
});

describe('check.ts: schemes', () => {
  /** a repo-like temp folder: the real catalog + aoyuan-loft + the given scheme files */
  const tempRoot = (name: string, schemes: Record<string, unknown>) => {
    const r = path.join(tmp, name);
    fs.cpSync(path.join(root, 'catalog'), path.join(r, 'catalog'), { recursive: true });
    fs.cpSync(path.join(root, 'projects/aoyuan-loft'), path.join(r, 'projects/aoyuan-loft'), { recursive: true });
    fs.mkdirSync(path.join(r, 'projects/aoyuan-loft/schemes'), { recursive: true });
    for (const [f, v] of Object.entries(schemes)) fs.writeFileSync(path.join(r, 'projects/aoyuan-loft/schemes', f), typeof v === 'string' ? v : formatJson(v));
    return r;
  };
  const check = (r: string) => { const x = spawnSync(process.execPath, ['check.ts', '--root', r], { cwd: root, encoding: 'utf8' }); return { code: x.status, out: x.stdout + x.stderr }; };
  it('a valid scheme is built and gets its own 清单 line', () => {
    const r = check(tempRoot('ok', { 's-1.json': asScheme(clone(furniture), 's-1', '沙发靠窗') }));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('projects/aoyuan-loft 方案「沙发靠窗」(s-1):');
    expect(r.out).toContain('清单（沙发靠窗）: 要买');
  });
  it('rejects: bad sid, wrong $schema, missing name, a name used twice (main included), unknown product', () => {
    const bad = asScheme(clone(furniture), 's-5', 'P');
    bad.items[0] = { ...bad.items[0], buy: [{ product: 'no-such-product' }] };
    const { name: _n, ...noName } = asScheme(clone(furniture), 's-3', 'x');
    const r = check(tempRoot('bad', {
      'Bad_Id.json': asScheme(clone(furniture), 's-x', 'A'),
      'main.json': asScheme(clone(furniture), 's-x', 'B'),
      's-1.json': { ...asScheme(clone(furniture), 's-1', 'C'), $schema: '../../schema/furniture.schema.json' },
      's-2.json': asScheme(clone(furniture), 's-2', '主方案'),
      's-3.json': noName,
      's-4.json': asScheme(clone(furniture), 's-4', 'C'),
      's-5.json': bad,
    }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('schemes/Bad_Id.json: "Bad_Id" is not a scheme id');
    expect(r.out).toContain('schemes/main.json: "main" is not a scheme id');
    expect(r.out).toContain('schemes/s-1.json: "$schema" must be "../../../schema/scheme.schema.json"');
    expect(r.out).toContain('schemes/s-2.json: the scheme name "主方案" is already used by projects/aoyuan-loft/furniture.json');
    expect(r.out).toMatch(/schemes\/s-3\.json: name: /);
    expect(r.out).toContain('schemes/s-4.json: the scheme name "C" is already used by projects/aoyuan-loft/schemes/s-1.json');
    expect(r.out).toMatch(/schemes\/s-5\.json.*no-such-product/);
  });
  it('products used only by a scheme do not count as unused', () => {
    const ids = new Set(furniture.items.flatMap(i => i.buy ?? []).map(b => b.product));
    const unused = JSON.parse(read('catalog/ikea.json')).products.map((p: { id: string }) => p.id).filter((id: string) => !ids.has(id) && !JSON.stringify(JSON.parse(read('catalog/prefabs.json'))).includes(`"${id}"`));
    const base = check(tempRoot('used0', {}));
    const s = asScheme(clone(furniture), 's-1', 'U');
    if (!unused.length) {
      // every product is used: add one to the catalog that only the scheme uses
      const r0 = tempRoot('used1', {});
      const ikea = JSON.parse(fs.readFileSync(path.join(r0, 'catalog/ikea.json'), 'utf8'));
      ikea.products.push({ id: 'only-in-scheme', name: 'X' });
      fs.writeFileSync(path.join(r0, 'catalog/ikea.json'), formatJson(ikea));
      expect(check(r0).out).toContain('unused: only-in-scheme');
      s.items[0] = { ...s.items[0], buy: [...(s.items[0].buy ?? []), { product: 'only-in-scheme' }] };
      fs.writeFileSync(path.join(r0, 'projects/aoyuan-loft/schemes/s-1.json'), formatJson(s));
      expect(check(r0).out).not.toMatch(/unused:.*only-in-scheme/);
    } else {
      expect(base.out).toContain(unused[0]);
      s.items[0] = { ...s.items[0], buy: [...(s.items[0].buy ?? []), { product: unused[0] }] };
      expect(check(tempRoot('used2', { 's-1.json': s })).out).not.toMatch(new RegExp(`unused:.*\\b${unused[0]}\\b`));
    }
  });
});

describe('apply-edits --scheme', () => {
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, ['tools/apply-edits.ts', ...args], { cwd: root, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
  const copy = (name: string) => {
    const dir = path.join(tmp, name);
    fs.cpSync(path.join(root, 'projects/aoyuan-loft'), dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'schemes'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'schemes', 's-1.json'), schemeFile('甲'));
    return dir;
  };
  const write = (name: string, v: unknown) => { const f = path.join(tmp, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  const e = moveOf(furniture, sofa.id, 0.1);
  it('the JSON\'s scheme picks the file; --scheme must match it', () => {
    const dir = copy('apply1');
    const f = write('e-s1.json', toFile(e, 's-1'));
    const r = run(f, '--project', dir);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('schemes/s-1.json');
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'schemes/s-1.json'), 'utf8')) as FurnitureFile;
    expect(s.items.find(i => i.id === sofa.id)!.pos[0]).toBeCloseTo(sofa.pos[0] + 0.1);
    expect(s.name).toBe('甲');
    expect(fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8')).toBe(read(FUR));
    const bad = run(f, '--project', dir, '--scheme', 'main', '--dry-run');
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('the edits are for scheme "s-1", not "main"');
    const noField = write('e-main.json', toFile(e));
    expect(run(noField, '--project', dir, '--scheme', 's-1', '--dry-run').out).toContain('the edits are for scheme "main", not "s-1"');
    expect(run(noField, '--project', dir, '--dry-run').out).toContain('would be written to');
  });
  it('an unknown scheme file is refused', () => {
    const dir = copy('apply2');
    const r = run(write('e-s9.json', toFile(e, 's-9')), '--project', dir, '--dry-run');
    expect(r.code).toBe(1);
    expect(r.out).toContain('does not exist (scheme "s-9")');
  });
});
