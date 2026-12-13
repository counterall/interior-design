// Phase 4a 保存到 GitHub: the GitHub client (error mapping, UTF-8 base64), saveEdits (request sequence, 409 retry, conflicts,
// validation, nothing to commit), the commit message, the saved base rules and the deploy poll. fetch is a fake in-memory GitHub.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { GitHubError, fromBase64, github, httpError, toBase64, type FetchLike } from '../src/save/github';
import { MAX_MESSAGE_LINES, commitMessage, saveEdits, splitEdits, type Schemas } from '../src/save/save';
import { SAVED_TTL, isLive, pickBase, savedKey, watchDeploy, writeSavedBase, type DeployState, type SavedBase } from '../src/save/savedBase';
import { TOKEN_KEY, editsFileName, editsFileText, forgetToken, getToken, setToken } from '../src/save/device';
import { emptyEdits, itemHash, itemPose, parseEdits, type Edits } from '../src/edit/edits';
import { applyEdits } from '../src/edit/apply';
import { formatJson } from '../src/format';
import { SCHEMAS } from '../src/schema';
import type { FurnitureFile } from '../src/project';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const FILES = ['catalog/ikea.json', 'catalog/prefabs.json', 'catalog/materials.json', 'projects/aoyuan-loft/project.json', 'projects/aoyuan-loft/house.json', 'projects/aoyuan-loft/furniture.json'];
const FUR = 'projects/aoyuan-loft/furniture.json';
const furniture = JSON.parse(read(FUR)) as FurnitureFile;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const schemas = async () => SCHEMAS as Schemas;

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

type Req = { method: string; url: string; body?: { message: string; content: string; sha: string; branch: string }; headers: Record<string, string>; cache?: string };
/** in-memory GitHub: GET /repos/o/r, GET/PUT contents; `fail` answers the n-th matching request with a status */
function fakeGitHub(opts: { files?: string[]; putStatus?: number[]; status?: (r: Req) => { status: number; headers?: Record<string, string> } | null; onPut?: (files: Map<string, { text: string; sha: string }>) => void } = {}) {
  const files = new Map((opts.files ?? FILES).map((f, i) => [f, { text: read(f), sha: 'blob' + i }]));
  const reqs: Req[] = [];
  let puts = 0, commits = 0;
  const fetchFn: FetchLike = async (url, init = {}) => {
    const r: Req = { method: init.method ?? 'GET', url, headers: init.headers as Record<string, string>, cache: init.cache, ...(init.body ? { body: JSON.parse(init.body as string) } : {}) };
    reqs.push(r);
    const forced = opts.status?.(r);
    const json = (status: number, v: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers });
    if (forced) return json(forced.status, { message: 'x' }, forced.headers);
    const u = new URL(url);
    if (u.pathname === '/repos/counterall/interior-design') return json(200, { full_name: 'counterall/interior-design' });
    const m = u.pathname.match(/^\/repos\/counterall\/interior-design\/contents\/(.+)$/);
    if (!m) return json(404, {});
    const p = decodeURIComponent(m[1]);
    if (r.method === 'GET') {
      const f = files.get(p);
      if (!f) return json(404, {});
      const b64 = toBase64(f.text).replace(/(.{60})/g, '$1\n'); // GitHub wraps the base64 at 60 chars
      return json(200, { type: 'file', encoding: 'base64', content: b64, sha: f.sha });
    }
    const st = opts.putStatus?.[puts++];
    opts.onPut?.(files);
    if (st) return json(st, { message: 'x' });
    const f = files.get(p)!;
    if (r.body!.sha !== f.sha) return json(409, { message: 'sha mismatch' });
    commits++;
    files.set(p, { text: fromBase64(r.body!.content), sha: 'blob-new' + commits });
    return json(200, { content: {}, commit: { sha: 'c0ffee' + commits, committer: { date: '2026-12-13T20:00:00Z' } } });
  };
  return { files, reqs, fetchFn, get commits() { return commits; } };
}

const sofa = furniture.items.find(i => i.id === 'sofa') ?? furniture.items[0];
const other = furniture.items.find(i => i.id !== sofa.id)!;
const moveOf = (id: string, dx: number): Edits => {
  const it = furniture.items.find(i => i.id === id)!, base = itemPose(it);
  return { ...emptyEdits(), moves: { [id]: { base, value: { ...base, pos: [base.pos[0] + dx, base.pos[1]] } } } };
};
const names = Object.fromEntries(furniture.items.map(i => [i.id, i.name]));
const run = (gh: ReturnType<typeof fakeGitHub>, edits: Edits, extra: Partial<Parameters<typeof saveEdits>[0]> = {}) =>
  saveEdits({ client: github('tok', gh.fetchFn), projectId: 'aoyuan-loft', edits, names, schemas, ...extra });

describe('github client', () => {
  it('base64 round trip of UTF-8 text (Chinese names)', () => {
    const t = '{"name": "沙发 KIVIK 三人位 · ÄÖ ✓"}\n';
    expect(fromBase64(toBase64(t))).toBe(t);
    expect(fromBase64(toBase64(t).replace(/(.{4})/g, '$1\n'))).toBe(t);
  });
  const res = (status: number, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers) });
  it('maps statuses to Chinese messages', () => {
    expect(httpError(res(401))).toMatchObject({ kind: 'token' });
    expect(httpError(res(401)).message).toContain('token 无效');
    expect(httpError(res(403))).toMatchObject({ kind: 'forbidden' });
    expect(httpError(res(403)).message).toContain('没有写权限');
    expect(httpError(res(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Date.UTC(2026, 11, 13, 20, 5) / 1000) }))).toMatchObject({ kind: 'ratelimit' });
    expect(httpError(res(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' })).message).toMatch(/限流.*\d\d:\d\d 以后再试/);
    expect(httpError(res(429))).toMatchObject({ kind: 'ratelimit' });
    expect(httpError(res(403, { 'retry-after': '60', 'x-ratelimit-remaining': '4000' }))).toMatchObject({ kind: 'ratelimit' }); // secondary limit
    expect(httpError(res(403, { 'retry-after': '60' })).message).toContain('1 分钟后再试');
    expect(httpError(res(429)).message).toContain('过一会儿再试');
    expect(httpError(res(404))).toMatchObject({ kind: 'notfound' });
    expect(httpError(res(404)).message).toContain('token 没有授权这个仓库');
    expect(httpError(res(500))).toMatchObject({ kind: 'http', status: 500 });
  });
  it('verify = GET /repos/{o}/{r} with the token, no-store', async () => {
    const gh = fakeGitHub();
    await github('tok', gh.fetchFn).verify();
    expect(gh.reqs).toHaveLength(1);
    expect(gh.reqs[0]).toMatchObject({ method: 'GET', url: 'https://api.github.com/repos/counterall/interior-design', cache: 'no-store' });
    expect(gh.reqs[0].headers.Authorization).toBe('Bearer tok');
  });
  it('a network error becomes a GitHubError', async () => {
    const err = await github('tok', async () => { throw new TypeError('Failed to fetch'); }).verify().catch(e => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect(err).toMatchObject({ kind: 'network' });
    expect(err.message).toContain('网络错误');
  });
});

describe('saveEdits', () => {
  it('another project (demo-studio): reads and writes projects/demo-studio/furniture.json, validates against its own house', async () => {
    const DEMO = ['catalog/ikea.json', 'catalog/prefabs.json', 'catalog/materials.json', ...['project', 'house', 'furniture'].map(k => `projects/demo-studio/${k}.json`)];
    const demo = JSON.parse(read('projects/demo-studio/furniture.json')) as FurnitureFile, it0 = demo.items[0], base = itemPose(it0);
    const gh = fakeGitHub({ files: DEMO });
    const edits: Edits = { ...emptyEdits(), moves: { [it0.id]: { base, value: { ...base, pos: [base.pos[0] - 0.1, base.pos[1]] } } } };
    const r = await saveEdits({ client: github('tok', gh.fetchFn), projectId: 'demo-studio', edits, names: { [it0.id]: it0.name }, schemas });
    expect(r.status).toBe('saved');
    expect(gh.reqs[0].url).toBe('https://api.github.com/repos/counterall/interior-design/contents/projects/demo-studio/furniture.json?ref=main');
    expect(gh.reqs.filter(q => q.method === 'GET').map(q => new URL(q.url).pathname.split('/contents/')[1]).sort()).toEqual([...DEMO].sort());
    const puts = gh.reqs.filter(q => q.method === 'PUT');
    expect(puts.map(q => new URL(q.url).pathname.split('/contents/')[1])).toEqual(['projects/demo-studio/furniture.json']);
    // moving an item to 2F in a one-floor house is refused by the validation (no PUT)
    const gh2 = fakeGitHub({ files: DEMO });
    const up: Edits = { ...emptyEdits(), moves: { [it0.id]: { base, value: { ...base, level: 2 } } } };
    const r2 = await saveEdits({ client: github('tok', gh2.fetchFn), projectId: 'demo-studio', edits: up, names: {}, schemas });
    expect(r2.status).toBe('invalid');
    if (r2.status === 'invalid') expect(r2.errors.join('\n')).toContain('one-floor house');
    expect(gh2.reqs.filter(q => q.method === 'PUT')).toHaveLength(0);
  });
  it('happy path: GET furniture, GET the 5 validation files, one PUT with path / sha / branch / message / UTF-8 content', async () => {
    const gh = fakeGitHub(), edits = moveOf(sofa.id, 0.1);
    const r = await run(gh, edits);
    expect(r.status).toBe('saved');
    if (r.status !== 'saved') return;
    expect(r).toMatchObject({ count: 1, commitSha: 'c0ffee1', committerDate: '2026-12-13T20:00:00Z' });
    expect(gh.reqs[0]).toMatchObject({ method: 'GET', url: `https://api.github.com/repos/counterall/interior-design/contents/${FUR}?ref=main` });
    const gets = gh.reqs.filter(q => q.method === 'GET').map(q => new URL(q.url).pathname.split('/contents/')[1]).sort();
    expect(gets).toEqual([...FILES].sort());
    const puts = gh.reqs.filter(q => q.method === 'PUT');
    expect(puts).toHaveLength(1);
    expect(puts[0].url).toBe(`https://api.github.com/repos/counterall/interior-design/contents/${FUR}`);
    expect(puts[0].body).toMatchObject({ sha: 'blob5', branch: 'main' });
    expect(puts[0].body!.message.split('\n')[0]).toBe('编辑器保存：1 处改动');
    expect(puts[0].body!.message).toContain(`移动 ${sofa.name}（${sofa.id}）`);
    const written = fromBase64(puts[0].body!.content);
    expect(written).toBe(formatJson(applyEdits(furniture, edits).furniture));
    expect(written).toContain(sofa.name); // Chinese names survive the round trip
    expect(JSON.parse(written).items.find((i: { id: string }) => i.id === sofa.id).pos[0]).toBeCloseTo(itemPose(sofa).pos[0] + 0.1);
    expect(r.furniture).toEqual(JSON.parse(written));
    expect(gh.commits).toBe(1);
  });
  it('409 then success: the whole flow runs again (re-reads the file and its sha)', async () => {
    const gh = fakeGitHub({ putStatus: [409] });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r.status).toBe('saved');
    expect(gh.reqs.filter(q => q.method === 'PUT')).toHaveLength(2);
    expect(gh.reqs.filter(q => q.method === 'GET' && q.url.includes('furniture.json'))).toHaveLength(2);
  });
  it('409 caused by a concurrent commit: the retry applies the edits on top of it', async () => {
    let bumped = false;
    const gh = fakeGitHub({
      onPut: files => { // someone moved another item between our GET and PUT
        if (bumped) return; bumped = true;
        const f = JSON.parse(files.get(FUR)!.text) as FurnitureFile;
        f.items.find(i => i.id === other.id)!.pos[0] += 0.5;
        files.set(FUR, { text: formatJson(f), sha: 'blob-theirs' });
      },
    });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r.status).toBe('saved');
    const puts = gh.reqs.filter(q => q.method === 'PUT');
    expect(puts.map(p => p.body!.sha)).toEqual(['blob5', 'blob-theirs']);
    const out = JSON.parse(gh.files.get(FUR)!.text) as FurnitureFile;
    expect(out.items.find(i => i.id === other.id)!.pos[0]).toBeCloseTo(itemPose(other).pos[0] + 0.5);
    expect(out.items.find(i => i.id === sofa.id)!.pos[0]).toBeCloseTo(itemPose(sofa).pos[0] + 0.1);
  });
  it('409 twice -> error, nothing committed', async () => {
    const gh = fakeGitHub({ putStatus: [409, 409] });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r).toMatchObject({ status: 'error', kind: 'conflict' });
    expect(gh.reqs.filter(q => q.method === 'PUT')).toHaveLength(2);
    expect(gh.commits).toBe(0);
  });
  it('conflicts are listed with names (no PUT); skipConflicts saves the rest', async () => {
    const gh = fakeGitHub();
    const f = clone(furniture); f.items.find(i => i.id === sofa.id)!.pos[0] += 1; // the repo moved the sofa since the edit
    gh.files.set(FUR, { text: formatJson(f), sha: 'blob-moved' });
    const edits: Edits = { ...moveOf(sofa.id, 0.1), deleted: { [other.id]: { base: itemHash(other) } } };
    const r = await run(gh, edits);
    expect(r.status).toBe('conflicts');
    if (r.status !== 'conflicts') return;
    expect(r.conflicts).toEqual([{ kind: 'move', id: sofa.id, name: sofa.name, text: expect.stringContaining(sofa.name) }]);
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
    const r2 = await run(gh, edits, { skipConflicts: r.conflicts });
    expect(r2).toMatchObject({ status: 'saved', count: 1 });
    const put = gh.reqs.find(q => q.method === 'PUT')!;
    expect(put.body!.message).toContain(`删除 ${other.name}`);
    expect(put.body!.message).not.toContain(`移动 ${sofa.name}`);
    const out = JSON.parse(gh.files.get(FUR)!.text) as FurnitureFile;
    expect(out.items.some(i => i.id === other.id)).toBe(false);
    expect(out.items.find(i => i.id === sofa.id)!.pos[0]).toBeCloseTo(itemPose(sofa).pos[0] + 1); // the repo's move stays
  });
  it('skipConflicts only drops the conflicts the user saw: a new one returns the dialog again', async () => {
    const gh = fakeGitHub();
    const f = clone(furniture); f.items.find(i => i.id === sofa.id)!.pos[0] += 1; f.items.find(i => i.id === other.id)!.pos[0] += 1;
    gh.files.set(FUR, { text: formatJson(f), sha: 'b' });
    const edits: Edits = { moves: { ...moveOf(sofa.id, 0.1).moves, ...moveOf(other.id, 0.1).moves }, added: {}, deleted: {} };
    const r = await run(gh, edits, { skipConflicts: [{ kind: 'move', id: sofa.id }] });
    expect(r.status).toBe('conflicts');
    if (r.status === 'conflicts') expect(r.conflicts.map(c => c.id).sort()).toEqual([sofa.id, other.id].sort());
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
  });
  it('every entry an accepted conflict -> nothing (dropped)', async () => {
    const gh = fakeGitHub();
    const f = clone(furniture); f.items.find(i => i.id === sofa.id)!.pos[0] += 1;
    gh.files.set(FUR, { text: formatJson(f), sha: 'b' });
    expect(await run(gh, moveOf(sofa.id, 0.1), { skipConflicts: [{ kind: 'move', id: sofa.id }] })).toEqual({ status: 'nothing', dropped: true });
  });
  it('splitEdits: keep = the rest, only = the conflicting entries', () => {
    const edits: Edits = { ...moveOf(sofa.id, 0.1), deleted: { [other.id]: { base: 'x' } } };
    const { keep, only } = splitEdits(edits, [{ kind: 'move', id: sofa.id }]);
    expect(Object.keys(keep.moves)).toEqual([]); expect(Object.keys(keep.deleted)).toEqual([other.id]);
    expect(Object.keys(only.moves)).toEqual([sofa.id]); expect(Object.keys(only.deleted)).toEqual([]);
  });
  it('a validation failure (unknown product in an added item) blocks the PUT', async () => {
    const gh = fakeGitHub();
    const item = { ...clone(sofa), id: 'sofa-x', name: '新沙发', buy: [{ product: 'no-such-product' }] };
    const r = await run(gh, { ...emptyEdits(), added: { 'sofa-x': { item } } });
    expect(r.status).toBe('invalid');
    if (r.status === 'invalid') expect(r.errors.join('\n')).toContain('unknown product "no-such-product"');
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
  });
  it('a zod failure (bad level) blocks the PUT', async () => {
    const gh = fakeGitHub();
    const f = clone(furniture); (f.items.find(i => i.id !== sofa.id && i.id !== other.id) as { level: number }).level = 3; // an item the edit does not touch
    gh.files.set(FUR, { text: formatJson(f), sha: 'b' });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r.status).toBe('invalid');
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
  });
  it('validates against the remote catalog: a product removed there blocks the save', async () => {
    const gh = fakeGitHub();
    const used = furniture.items.flatMap(i => i.buy ?? []).map(b => b.product)[0];
    const ikea = JSON.parse(read('catalog/ikea.json')); ikea.products = ikea.products.filter((p: { id: string }) => p.id !== used);
    gh.files.set('catalog/ikea.json', { text: formatJson(ikea), sha: 'c' });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r.status).toBe('invalid');
  });
  it('nothing to commit: the edits are already in the repo', async () => {
    const gh = fakeGitHub(), edits = moveOf(sofa.id, 0.1);
    gh.files.set(FUR, { text: formatJson(applyEdits(furniture, edits).furniture), sha: 'b' });
    const r = await run(gh, edits);
    expect(r).toEqual({ status: 'nothing' });
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
  });
  it.each([[401, 'token'], [403, 'forbidden'], [404, 'notfound'], [429, 'ratelimit']] as const)('HTTP %i on the first GET -> error %s', async (status, kind) => {
    const gh = fakeGitHub({ status: () => ({ status }) });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r).toMatchObject({ status: 'error', kind });
  });
  it('403 with x-ratelimit-remaining: 0 on the PUT -> ratelimit, not forbidden', async () => {
    const gh = fakeGitHub({ status: q => (q.method === 'PUT' ? { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000000000' } } : null) });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r).toMatchObject({ status: 'error', kind: 'ratelimit' });
  });
  it('a network error -> error network with a Chinese message, nothing committed', async () => {
    const r = await saveEdits({ client: github('tok', async () => { throw new TypeError('NetworkError when attempting to fetch resource.'); }), projectId: 'aoyuan-loft', edits: moveOf(sofa.id, 0.1), names, schemas });
    expect(r).toMatchObject({ status: 'error', kind: 'network' });
    if (r.status === 'error') expect(r.message).toContain('网络错误');
  });
  it('409 then 401 on the retry -> the 401 error (not the conflict message)', async () => {
    const gh = fakeGitHub({ putStatus: [409, 401] });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r).toMatchObject({ status: 'error', kind: 'token' });
    expect(gh.commits).toBe(0);
  });
  it('the PUT sends JSON with the API headers; every request is no-store', async () => {
    const gh = fakeGitHub();
    await run(gh, moveOf(sofa.id, 0.1));
    const put = gh.reqs.find(q => q.method === 'PUT')!;
    expect(put.headers).toMatchObject({ Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', Authorization: 'Bearer tok' });
    expect(Object.keys(put.body!).sort()).toEqual(['branch', 'content', 'message', 'sha']);
    expect(gh.reqs.every(q => q.cache === 'no-store' && q.url.startsWith('https://api.github.com/'))).toBe(true);
  });
  it('the remote furniture.json is not JSON -> invalid, no PUT', async () => {
    const gh = fakeGitHub();
    gh.files.set(FUR, { text: '{ broken', sha: 'b' });
    const r = await run(gh, moveOf(sofa.id, 0.1));
    expect(r.status).toBe('invalid');
    if (r.status === 'invalid') expect(r.errors[0]).toContain('不是有效的 JSON');
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
  });
  it('a Contents answer that is not a base64 file (directory / too large) -> error, no PUT', async () => {
    const fetchFn: FetchLike = async (url, init) => (init?.method === 'PUT' ? new Response('{}', { status: 500 })
      : new Response(JSON.stringify({ type: 'file', encoding: 'none', content: '', sha: 'x' }), { status: 200 }));
    const r = await saveEdits({ client: github('tok', fetchFn), projectId: 'aoyuan-loft', edits: moveOf(sofa.id, 0.1), names, schemas });
    expect(r).toMatchObject({ status: 'error', kind: 'http' });
    if (r.status === 'error') expect(r.message).toContain('不是普通文件');
  });
  it('conflict texts for delete and add name the item (added items by their own name)', async () => {
    const gh = fakeGitHub();
    const f = clone(furniture);
    f.items.find(i => i.id === other.id)!.pos[0] += 1; // changed since the delete
    f.items.push({ ...clone(sofa), id: 'sofa-2', name: '仓库里的沙发' }); // the repo already has a different sofa-2
    gh.files.set(FUR, { text: formatJson(f), sha: 'b' });
    const added = { ...clone(sofa), id: 'sofa-2', name: '我的新沙发', pos: [sofa.pos[0] + 1, sofa.pos[1]] as [number, number] };
    const edits: Edits = { moves: {}, added: { 'sofa-2': { item: added, from: sofa.id } }, deleted: { [other.id]: { base: itemHash(other) } } };
    const r = await run(gh, edits, { names: { ...names, 'sofa-2': '我的新沙发' } });
    expect(r.status).toBe('conflicts');
    if (r.status !== 'conflicts') return;
    const byKind = Object.fromEntries(r.conflicts.map(c => [c.kind, c.text]));
    expect(byKind.delete).toBe(`删除「${other.name}」：仓库里这件已被修改`);
    expect(byKind.add).toBe('新增「我的新沙发」：仓库里已有同名编号的另一件家具');
    expect(gh.reqs.some(q => q.method === 'PUT')).toBe(false);
  });
});

describe('commitMessage', () => {
  it('title + one line per change', () => {
    const m = commitMessage(moveOf(sofa.id, 0.1), names).split('\n');
    expect(m[0]).toBe('编辑器保存：1 处改动');
    expect(m[1]).toBe('');
    expect(m[2]).toMatch(/^移动 /);
  });
  it(`truncated after ${MAX_MESSAGE_LINES} lines with 「…另 N 处」`, () => {
    const deleted = Object.fromEntries(Array.from({ length: 75 }, (_, i) => [`x${String(i).padStart(2, '0')}`, { base: 'h' }]));
    const m = commitMessage({ ...emptyEdits(), deleted }, {}).split('\n');
    expect(m[0]).toBe('编辑器保存：75 处改动');
    expect(m).toHaveLength(2 + MAX_MESSAGE_LINES + 1);
    expect(m[m.length - 1]).toBe('…另 15 处');
  });
  it(`exactly ${MAX_MESSAGE_LINES} changes: not truncated`, () => {
    const deleted = Object.fromEntries(Array.from({ length: MAX_MESSAGE_LINES }, (_, i) => [`x${String(i).padStart(2, '0')}`, { base: 'h' }]));
    const m = commitMessage({ ...emptyEdits(), deleted }, {}).split('\n');
    expect(m).toHaveLength(2 + MAX_MESSAGE_LINES);
    expect(m.some(l => l.startsWith('…另'))).toBe(false);
  });
});

describe('saved base', () => {
  const saved = (o: Partial<SavedBase> = {}): SavedBase => ({ furniture: clone(furniture), commitSha: 'abc', committerDate: '2026-12-13T20:00:00Z', savedAt: 1_000_000, ...o });
  const setup = (b: SavedBase | string) => { const s = new MemStorage(); s.setItem(savedKey('p'), typeof b === 'string' ? b : JSON.stringify(b)); return s; };
  const pick = (s: MemStorage, build: { sha: string; date: string }, extra: Partial<Parameters<typeof pickBase>[0]> = {}) => pickBase({ storage: s, projectId: 'p', build, now: 1_000_000 + 60_000, ...extra });
  it('isLive: same sha, or a build commit at least as new', () => {
    const s = saved();
    expect(isLive({ sha: 'abc', date: '' }, s)).toBe(true);
    expect(isLive({ sha: 'x', date: '2026-12-13T20:00:00Z' }, s)).toBe(true);
    expect(isLive({ sha: 'x', date: '2026-12-13T21:00:00+01:00' }, s)).toBe(true); // same instant, other zone
    expect(isLive({ sha: 'x', date: '2026-12-13T19:59:59Z' }, s)).toBe(false);
    expect(isLive({ sha: '', date: '' }, s)).toBe(false);
    expect(isLive(null, s)).toBe(false);
  });
  it('newer than the bundle -> used', () => {
    const s = setup(saved());
    const r = pick(s, { sha: 'old', date: '2026-12-13T19:00:00Z' });
    expect(r.saved?.commitSha).toBe('abc'); expect(r.notes).toEqual([]);
    expect(s.getItem(savedKey('p'))).not.toBeNull();
  });
  it('bundle built without git info -> used', () => {
    expect(pick(setup(saved()), { sha: '', date: '' }).saved).not.toBeNull();
  });
  it('bundle as new or newer -> dropped silently', () => {
    const s = setup(saved());
    expect(pick(s, { sha: 'new', date: '2026-12-13T20:05:00Z' })).toEqual({ saved: null, notes: [] });
    expect(s.getItem(savedKey('p'))).toBeNull();
  });
  it('equal sha -> dropped', () => {
    const s = setup(saved());
    expect(pick(s, { sha: 'abc', date: '2026-12-13T19:00:00Z' }).saved).toBeNull();
    expect(s.getItem(savedKey('p'))).toBeNull();
  });
  it('older than 24 h -> dropped with a note', () => {
    const s = setup(saved());
    const r = pick(s, { sha: 'old', date: '2026-12-13T19:00:00Z' }, { now: 1_000_000 + SAVED_TTL + 1 });
    expect(r.saved).toBeNull(); expect(r.notes[0]).toContain('24 小时');
    expect(s.getItem(savedKey('p'))).toBeNull();
  });
  it('failing crossCheck -> bundled file with a note', () => {
    const s = setup(saved());
    const r = pick(s, { sha: 'old', date: '2026-12-13T19:00:00Z' }, { check: () => ['unknown product "x"'] });
    expect(r.saved).toBeNull(); expect(r.notes[0]).toContain('unknown product "x"');
    expect(s.getItem(savedKey('p'))).toBeNull();
  });
  it('unreadable -> dropped; no storage -> nothing', () => {
    const s = setup('{oops');
    expect(pick(s, { sha: '', date: '' })).toEqual({ saved: null, notes: [] });
    expect(s.getItem(savedKey('p'))).toBeNull();
    expect(pickBase({ storage: null, projectId: 'p', build: { sha: '', date: '' } })).toEqual({ saved: null, notes: [] });
  });
  it('writeSavedBase round trip', () => {
    const s = new MemStorage();
    expect(writeSavedBase(s, 'p', saved())).toBe(true);
    expect(pick(s, { sha: '', date: '' }).saved).toEqual(saved());
  });
  it('wrong shape (no items / no savedAt) -> dropped silently', () => {
    for (const bad of [{ ...saved(), furniture: {} }, { ...saved(), savedAt: undefined }, { ...saved(), commitSha: 1 }]) {
      const s = setup(JSON.stringify(bad));
      expect(pick(s, { sha: '', date: '' })).toEqual({ saved: null, notes: [] });
      expect(s.getItem(savedKey('p'))).toBeNull();
    }
  });
  it('just under 24 h -> still used; the crossCheck only runs on a base that would be used', () => {
    const check = vi.fn(() => []);
    expect(pick(setup(saved()), { sha: 'old', date: '2026-12-13T19:00:00Z' }, { now: 1_000_000 + SAVED_TTL, check }).saved).not.toBeNull();
    expect(check).toHaveBeenCalledTimes(1);
    const check2 = vi.fn(() => ['x']);
    pick(setup(saved()), { sha: 'abc', date: '' }, { check: check2 });
    expect(check2).not.toHaveBeenCalled();
  });
  it('isLive: an unparsable build date is not live', () => {
    expect(isLive({ sha: 'x', date: 'garbage' }, saved())).toBe(false);
    expect(isLive({ sha: 'x' }, saved())).toBe(false);
  });
});

describe('watchDeploy', () => {
  afterEach(() => { vi.useRealTimers(); });
  const saved: SavedBase = { furniture, commitSha: 'abc', committerDate: '2026-12-13T20:00:00Z', savedAt: 0 };
  it('pending -> live when version.json shows the commit; cache-busting no-store requests every 15 s', async () => {
    vi.useFakeTimers();
    let t = 0, live = false;
    const urls: string[] = [], states: DeployState[] = [];
    const fetchFn: FetchLike = async (u, init) => { urls.push(u); expect(init?.cache).toBe('no-store'); return new Response(JSON.stringify(live ? { sha: 'abc', date: '2026-12-13T20:00:00Z' } : { sha: 'old', date: '2026-12-13T19:00:00Z' })); };
    watchDeploy(saved, { url: '/x/version.json', fetchFn, now: () => t, onState: s => states.push(s) });
    await vi.advanceTimersByTimeAsync(0);
    expect(states).toEqual(['pending']);
    t = 15_000; await vi.advanceTimersByTimeAsync(15_000);
    live = true; t = 30_000; await vi.advanceTimersByTimeAsync(15_000);
    expect(states).toEqual(['pending', 'live']);
    expect(urls).toEqual(['/x/version.json?t=0', '/x/version.json?t=15000', '/x/version.json?t=30000']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(urls).toHaveLength(3); // stopped
  });
  it('failed after 10 minutes; fetch errors just wait', async () => {
    vi.useFakeTimers();
    let t = 0;
    const states: DeployState[] = [];
    watchDeploy(saved, { url: 'v.json', fetchFn: async () => { throw new Error('offline'); }, now: () => t, onState: s => states.push(s) });
    for (let i = 0; i < 40; i++) { t += 15_000; await vi.advanceTimersByTimeAsync(15_000); }
    expect(states).toEqual(['pending', 'failed']);
  });
  it('a 404 version.json just waits; a build with a newer date (other sha) counts as live', async () => {
    vi.useFakeTimers();
    let t = 0, n = 0;
    const states: DeployState[] = [];
    const fetchFn: FetchLike = async () => (++n < 3 ? new Response('nope', { status: 404 }) : new Response(JSON.stringify({ sha: 'later', date: '2026-12-13T20:10:00Z' })));
    watchDeploy(saved, { url: 'v.json', fetchFn, now: () => t, onState: s => states.push(s) });
    for (let i = 0; i < 3; i++) { await vi.advanceTimersByTimeAsync(0); t += 15_000; await vi.advanceTimersByTimeAsync(15_000); }
    expect(states).toEqual(['pending', 'live']);
    expect(n).toBe(3);
  });
  it('stop() ends the polling', async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn(async () => new Response('{}'));
    const stop = watchDeploy(saved, { url: 'v.json', fetchFn, now: () => 0, onState: () => {} });
    await vi.advanceTimersByTimeAsync(0); stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('device: token + download file', () => {
  it('token set / get / forget', () => {
    const s = new MemStorage();
    expect(getToken(s)).toBeNull();
    expect(setToken(s, 'github_pat_x')).toBe(true);
    expect(s.getItem(TOKEN_KEY)).toBe('github_pat_x');
    expect(getToken(s)).toBe('github_pat_x');
    forgetToken(s); expect(getToken(s)).toBeNull();
    expect(setToken(null, 'x')).toBe(false);
  });
  it('file name and text = the Edits v2 JSON', () => {
    expect(editsFileName('aoyuan-loft', new Date(2026, 11, 3, 9, 5))).toBe('aoyuan-loft-改动-20261203-0905.json');
    const e = moveOf(sofa.id, 0.1);
    expect(parseEdits(JSON.parse(editsFileText(e)))).toEqual(e);
    expect(JSON.parse(editsFileText(e)).version).toBe(2);
  });
});
