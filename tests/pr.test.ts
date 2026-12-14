// Issue #46: editor saves go to the branch editor/<projectId> and a PR into main, never to main. src/save/pr.ts (prepareBranch,
// finishPr, viaPr, fetchPrStates), the GitHub client's ref / pull calls, and the PR-aware fate of saved bases and scheme index
// entries (src/save/savedBase.ts fate / pickBase / peekSaved, src/schemes.ts pruneIndex). fetch is a fake in-memory GitHub
// with branches, commits and pull requests.
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { PROBE_BRANCH, PR_FORBIDDEN, fromBase64, github, httpError, toBase64, type FetchLike } from '../src/save/github';
import { createScheme, deleteScheme, renameScheme, saveEdits, type Schemas } from '../src/save/save';
import { editorBranch, fetchPrStates, prTitle, viaPr } from '../src/save/pr';
import { PR_TTL, SAVED_TTL, closedNote, fate, peekSaved, pickBase, savedKey, writeSavedBase, type PrStates, type SavedBase } from '../src/save/savedBase';
import { emptyIndex, pruneIndex, readIndex, writeIndex, schemePath } from '../src/schemes';
import { emptyEdits, itemPose, type Edits } from '../src/edit/edits';
import { SCHEMAS } from '../src/schema';
import type { FurnitureFile } from '../src/project';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const PID = 'aoyuan-loft', BRANCH = editorBranch(PID);
const FILES = ['catalog/ikea.json', 'catalog/prefabs.json', 'catalog/materials.json', ...['project', 'house', 'furniture'].map(k => `projects/${PID}/${k}.json`)];
const FUR = `projects/${PID}/furniture.json`;
const furniture = JSON.parse(read(FUR)) as FurnitureFile;
const schemas = async () => SCHEMAS as Schemas;
const names = Object.fromEntries(furniture.items.map(i => [i.id, i.name]));
const moveOf = (id: string, dx: number): Edits => {
  const it = furniture.items.find(i => i.id === id)!, base = itemPose(it);
  return { ...emptyEdits(), moves: { [id]: { base, value: { ...base, pos: [base.pos[0] + dx, base.pos[1]] } } } };
};
const [A, B, C] = furniture.items;

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

type Files = Map<string, { text: string; sha: string }>;
type Pr = { number: number; branch: string; state: 'open' | 'closed'; merged_at: string | null; merge_commit_sha: string | null; title: string; body: string; head: string; mergeable_state: string };
type Req = { method: string; path: string; query: URLSearchParams; body?: Record<string, unknown> };
/** an in-memory GitHub repo: commits (sha -> files), branches (name -> sha), pull requests. `status(req)` forces an answer */
function fakeRepo(o: { status?: (r: Req) => number | null } = {}) {
  let n = 0;
  const commits = new Map<string, Files>(), parents = new Map<string, string[]>(), branches = new Map<string, string>(), prs: Pr[] = [], reqs: Req[] = [];
  const commit = (files: Files, ps: string[] = []) => { const sha = `c${++n}`; commits.set(sha, files); parents.set(sha, ps); return sha; };
  const reach = (sha: string, out = new Set<string>()): Set<string> => { if (!out.has(sha)) { out.add(sha); for (const p of parents.get(sha) ?? []) reach(p, out); } return out; };
  branches.set('main', commit(new Map(FILES.map((f, i) => [f, { text: read(f), sha: 'blob' + i }]))));
  const filesOf = (b: string) => commits.get(branches.get(b)!)!;
  const prJson = (p: Pr) => ({ number: p.number, html_url: `https://github.com/counterall/interior-design/pull/${p.number}`, state: p.state, merged_at: p.merged_at,
    merge_commit_sha: p.merge_commit_sha, mergeable_state: p.mergeable_state, head: { sha: p.state === 'open' ? branches.get(p.branch) : p.head, ref: p.branch } });
  const fetchFn: FetchLike = async (url, init = {}) => {
    const u = new URL(url), method = init.method ?? 'GET';
    const r: Req = { method, path: u.pathname.replace('/repos/counterall/interior-design', ''), query: u.searchParams, ...(init.body ? { body: JSON.parse(init.body as string) } : {}) };
    reqs.push(r);
    const json = (status: number, v: unknown = { message: 'x' }) => new Response(JSON.stringify(v), { status });
    const forced = o.status?.(r);
    if (forced) return json(forced);
    const p = r.path;
    if (p === '') return json(200, {});
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^\/git\/ref\/heads\/(.+)$/))) { const sha = branches.get(decodeURIComponent(m[1])); return sha ? json(200, { object: { sha } }) : json(404); }
    if (p === '/git/refs' && method === 'POST') {
      const ref = String(r.body!.ref).replace('refs/heads/', '');
      if (branches.has(ref)) return json(422);
      branches.set(ref, String(r.body!.sha)); return json(201, {});
    }
    if ((m = p.match(/^\/compare\/(.+)\.\.\.(.+)$/))) {
      const b = reach(branches.get(decodeURIComponent(m[1]))!), h = reach(branches.get(decodeURIComponent(m[2]))!);
      return json(200, { ahead_by: [...h].filter(x => !b.has(x)).length, behind_by: [...b].filter(x => !h.has(x)).length });
    }
    if ((m = p.match(/^\/git\/refs\/heads\/(.+)$/)) && method === 'PATCH') { branches.set(decodeURIComponent(m[1]), String(r.body!.sha)); return json(200, {}); }
    if (p === '/pulls' && method === 'GET') {
      const head = r.query.get('head')!.replace('counterall:', ''), state = r.query.get('state');
      const list = prs.filter(x => x.branch === head && (state === 'all' || x.state === state)).sort((a, b) => b.number - a.number);
      return json(200, list.slice(0, Number(r.query.get('per_page') ?? 30)).map(prJson));
    }
    if (p === '/pulls' && method === 'POST') {
      const head = String(r.body!.head);
      if (head === PROBE_BRANCH || !branches.has(head)) return json(422);
      if (branches.get(head) === branches.get('main')) return json(422, { message: 'No commits between main and ' + head });
      const pr: Pr = { number: 10 + prs.length, branch: head, state: 'open', merged_at: null, merge_commit_sha: null, title: String(r.body!.title), body: String(r.body!.body), head: '', mergeable_state: 'clean' };
      prs.push(pr); return json(201, prJson(pr));
    }
    if ((m = p.match(/^\/pulls\/(\d+)$/))) { const pr = prs.find(x => x.number === Number(m![1])); return pr ? json(200, prJson(pr)) : json(404); }
    if ((m = p.match(/^\/contents\/(.+)$/))) {
      const file = decodeURIComponent(m[1]);
      if (method === 'GET') {
        const ref = r.query.get('ref')!, files = filesOf(ref);
        if (file.endsWith('/schemes')) return json(200, [...files.keys()].filter(k => k.startsWith(file + '/')).map(k => ({ type: 'file', name: k.slice(file.length + 1) })));
        const f = files.get(file);
        return f ? json(200, { type: 'file', encoding: 'base64', content: toBase64(f.text), sha: f.sha }) : json(404);
      }
      const b = String(r.body!.branch), files = new Map(filesOf(b)), cur = files.get(file);
      if (method === 'PUT') {
        if (r.body!.sha ? cur?.sha !== r.body!.sha : cur) return json(r.body!.sha ? 409 : 422);
        files.set(file, { text: fromBase64(String(r.body!.content)), sha: `blob-${n + 1}` });
      } else {
        if (!cur) return json(404);
        if (cur.sha !== r.body!.sha) return json(409);
        files.delete(file);
      }
      const sha = commit(files, [branches.get(b)!]); branches.set(b, sha);
      return json(200, { content: {}, commit: { sha, committer: { date: '2026-12-14T10:00:00Z' } } });
    }
    return json(404);
  };
  return {
    fetchFn, reqs, branches, prs, filesOf,
    text: (b: string, f = FUR) => filesOf(b).get(f)?.text,
    /** merge a PR (merge commit on main with the branch's files) */
    merge(num: number) { const pr = prs.find(x => x.number === num)!; pr.head = branches.get(pr.branch)!; const sha = commit(new Map(filesOf(pr.branch)), [branches.get('main')!, pr.head]); branches.set('main', sha); Object.assign(pr, { state: 'closed', merged_at: '2026-12-14T11:00:00Z', merge_commit_sha: sha }); },
    /** squash-merge a PR (one new commit on main with the branch's files; the branch's commits never become ancestors of main) */
    squash(num: number) { const pr = prs.find(x => x.number === num)!; pr.head = branches.get(pr.branch)!; const sha = commit(new Map(filesOf(pr.branch)), [branches.get('main')!]); branches.set('main', sha); Object.assign(pr, { state: 'closed', merged_at: '2026-12-14T11:00:00Z', merge_commit_sha: sha }); },
    close(num: number) { const pr = prs.find(x => x.number === num)!; pr.head = branches.get(pr.branch)!; pr.state = 'closed'; },
    /** someone else commits to main (moves main ahead) */
    bumpMain() { const files = new Map(filesOf('main')); files.set('README.md', { text: 'x', sha: 'r' + n }); branches.set('main', commit(files, [branches.get('main')!])); },
    writes: () => reqs.filter(q => q.method !== 'GET' && !(q.path === '/pulls' && q.body?.head === PROBE_BRANCH)),
  };
}

const save = (gh: ReturnType<typeof fakeRepo>, edits: Edits) => {
  const client = github('tok', gh.fetchFn);
  return viaPr({ client, projectId: PID, projectName: '奥园 loft' }, branch => saveEdits({ client, projectId: PID, edits, names, schemas, branch }), r => (r.status === 'saved' ? r.message : null));
};

describe('editor saves go to a PR (viaPr)', () => {
  it('first save: probe the PR permission, create editor/<id> at main, commit there, open the PR (title + change lines); main untouched', async () => {
    const gh = fakeRepo(), main0 = gh.branches.get('main');
    const r = await save(gh, moveOf(A.id, 0.1));
    expect(r.status).toBe('saved');
    if (r.status !== 'saved') return;
    expect(r.pr?.number).toBe(10);
    expect(r.prError).toBeUndefined();
    expect(gh.branches.get('main')).toBe(main0);
    expect(gh.text(BRANCH)).not.toBe(gh.text('main'));
    const w = gh.writes().map(q => `${q.method} ${q.path}`);
    expect(w).toEqual(['POST /git/refs', `PUT /contents/${FUR}`, 'POST /pulls']);
    expect(gh.writes()[0].body).toEqual({ ref: `refs/heads/${BRANCH}`, sha: main0 });
    expect(gh.writes()[1].body!.branch).toBe(BRANCH);
    expect(gh.prs[0]).toMatchObject({ title: prTitle('奥园 loft'), branch: BRANCH });
    expect(gh.prs[0].title).toBe('编辑器保存：奥园 loft');
    expect(gh.prs[0].body).toBe(r.message);
    expect(gh.prs[0].body).toContain(A.name);
    // the permission probe came before the first write
    const probe = gh.reqs.findIndex(q => q.method === 'POST' && q.path === '/pulls' && q.body?.head === PROBE_BRANCH);
    expect(probe).toBeGreaterThan(-1);
    expect(probe).toBeLessThan(gh.reqs.findIndex(q => q.method === 'POST' && q.path === '/git/refs'));
    // validation read the catalog from the editor branch
    expect(gh.reqs.filter(q => q.method === 'GET' && q.path.startsWith('/contents/')).every(q => q.query.get('ref') === BRANCH)).toBe(true);
  });

  it('second save while the PR is open: same branch, same PR, no new ref or PR, no probe', async () => {
    const gh = fakeRepo();
    await save(gh, moveOf(A.id, 0.1));
    const before = gh.reqs.length;
    const r = await save(gh, moveOf(B.id, 0.2));
    expect(r.status).toBe('saved');
    expect(r.status === 'saved' && r.pr?.number).toBe(10);
    const w = gh.reqs.slice(before).filter(q => q.method !== 'GET').map(q => `${q.method} ${q.path}`);
    expect(w).toEqual([`PUT /contents/${FUR}`]);
    expect(gh.prs).toHaveLength(1);
    // both changes are on the branch
    const items = (JSON.parse(gh.text(BRANCH)!) as FurnitureFile).items;
    expect(items.find(i => i.id === A.id)!.pos).not.toEqual(A.pos);
    expect(items.find(i => i.id === B.id)!.pos).not.toEqual(B.pos);
  });

  for (const how of ['merged', 'closed'] as const) {
    it(`a ${how} PR: the branch is reset to main's head (force) and a new PR opens`, async () => {
      const gh = fakeRepo();
      await save(gh, moveOf(A.id, 0.1));
      if (how === 'merged') gh.merge(10); else gh.close(10);
      const main = gh.branches.get('main'), before = gh.reqs.length;
      const r = await save(gh, moveOf(B.id, 0.2));
      expect(r.status).toBe('saved');
      expect(r.status === 'saved' && r.pr?.number).toBe(11);
      const w = gh.reqs.slice(before).filter(q => q.method !== 'GET' && q.body?.head !== PROBE_BRANCH);
      expect(w.map(q => `${q.method} ${q.path}`)).toEqual([`PATCH /git/refs/heads/${BRANCH}`, `PUT /contents/${FUR}`, 'POST /pulls']);
      expect(w[0].body).toEqual({ sha: main, force: true });
      // after a close, the thrown-away edit is not in the new PR; after a merge it is in main anyway
      const items = (JSON.parse(gh.text(BRANCH)!) as FurnitureFile).items;
      expect(items.find(i => i.id === A.id)!.pos).toEqual(how === 'merged' ? (JSON.parse(gh.text('main')!) as FurnitureFile).items.find(i => i.id === A.id)!.pos : A.pos);
    });
  }

  it('a squash-merged PR (main has none of the branch\'s commits): the branch head is the PR\'s head -> reset to main, new PR', async () => {
    const gh = fakeRepo();
    await save(gh, moveOf(A.id, 0.1));
    gh.squash(10);
    const main = gh.branches.get('main'), before = gh.reqs.length;
    const r = await save(gh, moveOf(B.id, 0.2));
    expect(r.status === 'saved' && r.pr?.number).toBe(11);
    const w = gh.reqs.slice(before).filter(q => q.method !== 'GET' && q.body?.head !== PROBE_BRANCH);
    expect(w.map(q => `${q.method} ${q.path}`)).toEqual([`PATCH /git/refs/heads/${BRANCH}`, `PUT /contents/${FUR}`, 'POST /pulls']);
    expect(w[0].body).toEqual({ sha: main, force: true });
    // the squashed edit is in main, so it is on the reset branch too
    const items = (JSON.parse(gh.text(BRANCH)!) as FurnitureFile).items;
    expect(items.find(i => i.id === A.id)!.pos).not.toEqual(A.pos);
  });

  it('a closed PR, then the PR creation fails: the branch was reset once; the retry reuses it (no second reset) and opens PR #11', async () => {
    let failPr = false;
    const gh = fakeRepo({ status: r => (failPr && r.method === 'POST' && r.path === '/pulls' && r.body?.head === BRANCH ? 500 : null) });
    await save(gh, moveOf(A.id, 0.1));
    gh.close(10);
    failPr = true;
    const r1 = await save(gh, moveOf(B.id, 0.2));
    expect(r1.status === 'saved' && r1.prError).toContain('PR 没有创建成功');
    expect(gh.reqs.filter(q => q.method === 'PATCH')).toHaveLength(1);
    failPr = false;
    const before = gh.reqs.length;
    const r2 = await save(gh, moveOf(C.id, 0.3));
    expect(r2.status === 'saved' && r2.pr?.number).toBe(11);
    expect(gh.reqs.slice(before).some(q => q.method === 'PATCH')).toBe(false);
    const items = (JSON.parse(gh.text(BRANCH)!) as FurnitureFile).items;
    expect(items.find(i => i.id === A.id)!.pos).toEqual(A.pos); // the closed PR's edit is gone
    expect(items.find(i => i.id === B.id)!.pos).not.toEqual(B.pos);
    expect(items.find(i => i.id === C.id)!.pos).not.toEqual(C.pos);
  });

  it('a branch whose head is still main (e.g. created, then the save failed validation) is reused without a reset', async () => {
    const gh = fakeRepo();
    gh.branches.set(BRANCH, gh.branches.get('main')!);
    await save(gh, moveOf(A.id, 0.1));
    expect(gh.writes().map(q => `${q.method} ${q.path}`)).toEqual([`PUT /contents/${FUR}`, 'POST /pulls']);
  });

  it('a branch without commits of its own at an older main (no PR ever) is moved to main\'s head first: reads never see an old main', async () => {
    const gh = fakeRepo();
    gh.branches.set(BRANCH, gh.branches.get('main')!);
    gh.bumpMain(); gh.bumpMain();
    const main = gh.branches.get('main');
    const r = await save(gh, moveOf(A.id, 0.1));
    expect(r.status === 'saved' && r.pr?.number).toBe(10);
    const w = gh.writes();
    expect(w.map(q => `${q.method} ${q.path}`)).toEqual([`PATCH /git/refs/heads/${BRANCH}`, `PUT /contents/${FUR}`, 'POST /pulls']);
    expect(w[0].body).toEqual({ sha: main, force: true });
    expect(gh.filesOf(BRANCH).has('README.md')).toBe(true);
  });

  it('PR creation fails after the commit: saved with prError (commit kept on the branch); the retry reuses the branch and opens the PR', async () => {
    let failPr = true;
    const gh = fakeRepo({ status: r => (failPr && r.method === 'POST' && r.path === '/pulls' && r.body?.head === BRANCH ? 500 : null) });
    const r = await save(gh, moveOf(A.id, 0.1));
    expect(r.status).toBe('saved');
    if (r.status !== 'saved') return;
    expect(r.pr).toBeUndefined();
    expect(r.prError).toContain(BRANCH);
    expect(r.prError).toContain('PR 没有创建成功');
    const head = gh.branches.get(BRANCH);
    expect(gh.prs).toHaveLength(0);
    // retry with the same edits (the UI kept nothing new): nothing to commit, but the branch differs from main -> PR now
    failPr = false;
    const before = gh.reqs.length;
    const again = await save(gh, moveOf(A.id, 0.1));
    expect(again.status).toBe('nothing');
    expect('pr' in again && again.pr?.number).toBe(10);
    const w = gh.reqs.slice(before).filter(q => q.method !== 'GET' && q.body?.head !== PROBE_BRANCH).map(q => `${q.method} ${q.path}`);
    expect(w).toEqual(['POST /pulls']); // no reset, no new branch
    expect(gh.branches.get(BRANCH)).toBe(head);
  });

  it('PR creation failed after a merged PR: the next save keeps the unmerged commit (no reset) and opens a PR with both', async () => {
    let failPr = false;
    const gh = fakeRepo({ status: r => (failPr && r.method === 'POST' && r.path === '/pulls' && r.body?.head === BRANCH ? 500 : null) });
    await save(gh, moveOf(A.id, 0.1));
    gh.merge(10);
    failPr = true;
    const r1 = await save(gh, moveOf(B.id, 0.2));
    expect(r1.status === 'saved' && r1.prError).toBeTruthy();
    failPr = false;
    const before = gh.reqs.length;
    const r2 = await save(gh, moveOf(C.id, 0.3));
    expect(r2.status === 'saved' && r2.pr?.number).toBe(11);
    expect(gh.reqs.slice(before).some(q => q.method === 'PATCH')).toBe(false);
    const items = (JSON.parse(gh.text(BRANCH)!) as FurnitureFile).items;
    expect(items.find(i => i.id === B.id)!.pos).not.toEqual(B.pos);
  });

  it('nothing to commit and the branch equals main: no PR (no empty PR)', async () => {
    const gh = fakeRepo();
    const r = await save(gh, emptyEdits());
    expect(r.status).toBe('nothing');
    expect(gh.prs).toHaveLength(0);
    expect(gh.writes().map(q => `${q.method} ${q.path}`)).toEqual(['POST /git/refs']);
  });

  it('403 on the PR permission check: the Pull requests message, nothing written (no branch, no commit)', async () => {
    const gh = fakeRepo({ status: r => (r.method === 'POST' && r.path === '/pulls' ? 403 : null) });
    const r = await save(gh, moveOf(A.id, 0.1));
    expect(r).toMatchObject({ status: 'error', kind: 'forbidden', message: PR_FORBIDDEN });
    expect(PR_FORBIDDEN).toContain('Pull requests');
    expect(PR_FORBIDDEN).toContain('Read and write');
    expect(PR_FORBIDDEN).toContain('编辑现有的');
    expect(gh.writes()).toHaveLength(0);
    expect(gh.branches.has(BRANCH)).toBe(false);
  });

  it('403 on listing PRs (token without access) -> the PR permission message too', async () => {
    const gh = fakeRepo({ status: r => (r.method === 'GET' && r.path === '/pulls' ? 403 : null) });
    expect(await save(gh, moveOf(A.id, 0.1))).toMatchObject({ status: 'error', message: PR_FORBIDDEN });
  });

  it('httpError: a 403 on a pulls call names Pull requests; the Contents 403 names both permissions', () => {
    const res = (status: number) => ({ status, headers: new Headers() });
    expect(httpError(res(403), undefined, 'pulls').message).toBe(PR_FORBIDDEN);
    expect(httpError(res(403)).message).toMatch(/Contents.*Pull requests/);
    expect(httpError(res(403), undefined, 'pulls')).toMatchObject({ kind: 'forbidden' });
  });

  it('conflicts / invalid results come back unchanged and open no PR', async () => {
    const gh = fakeRepo();
    const bad: Edits = { ...emptyEdits(), added: { 'zz-new': { item: { ...(furniture.items.find(i => i.id === 'sofa') ?? A), id: 'zz-new', name: '新', buy: [{ product: 'no-such-product' }] } } } };
    const r = await save(gh, bad);
    expect(r.status).toBe('invalid');
    expect(gh.prs).toHaveLength(0);
  });

  it('另存为 / 改名 / 删除 go through the same branch and PR (the PR body is the commit message)', async () => {
    const gh = fakeRepo();
    const client = github('tok', gh.fetchFn), o = { client, projectId: PID, projectName: '奥园 loft' };
    const c = await viaPr(o, branch => createScheme({ client, projectId: PID, edits: emptyEdits(), names, schemas, name: '沙发靠窗', taken: [], branch, now: () => 1e12 }), r => (r.status === 'saved' ? r.message : null));
    expect(c.status === 'saved' && c.pr?.number).toBe(10);
    const sid = c.status === 'saved' ? c.sid : '';
    expect(gh.filesOf(BRANCH).has(schemePath(PID, sid))).toBe(true);
    expect(gh.filesOf('main').has(schemePath(PID, sid))).toBe(false);
    expect(gh.prs[0].body).toContain('新方案「沙发靠窗」');
    const rn = await viaPr(o, branch => renameScheme({ client, projectId: PID, schemeId: sid, name: '沙发靠窗 B', branch, schemas }), r => (r.status === 'done' ? r.message ?? null : null));
    expect(rn).toMatchObject({ status: 'done', message: '方案改名：「沙发靠窗」→「沙发靠窗 B」' });
    expect(rn.status === 'done' && rn.pr?.number).toBe(10);
    const del = await viaPr(o, branch => deleteScheme({ client, projectId: PID, schemeId: sid, name: '沙发靠窗 B', branch }), r => (r.status === 'done' ? r.message ?? null : null));
    expect(del.status === 'done' && del.pr?.number).toBe(10);
    expect(gh.filesOf(BRANCH).has(schemePath(PID, sid))).toBe(false);
    expect(gh.prs).toHaveLength(1);
  });

  it('fetchPrStates: one GET per PR; errors and slow answers are left out (unknown)', async () => {
    const gh = fakeRepo();
    await save(gh, moveOf(A.id, 0.1));
    await save(gh, moveOf(B.id, 0.1));
    const client = github('tok', gh.fetchFn);
    const s = await fetchPrStates(client, [10, 10, 99]);
    expect(s[10]).toMatchObject({ state: 'open', mergeable: 'clean' });
    expect(s[99]).toBeUndefined();
    gh.merge(10);
    expect((await fetchPrStates(client, [10]))[10]).toMatchObject({ state: 'merged', mergeSha: gh.branches.get('main'), mergedAt: '2026-12-14T11:00:00Z' });
    const slow = github('tok', () => new Promise<Response>(() => {}));
    expect(await fetchPrStates(slow, [10], 20)).toEqual({});
    expect(await fetchPrStates(slow, [])).toEqual({});
  });
});

describe('saved base and scheme index with a PR', () => {
  const T = Date.UTC(2026, 11, 14, 12);
  const savedAt = T - 3600e3;
  const info = { commitSha: 'cBranch', committerDate: '2026-12-14T10:00:00Z', savedAt, pr: 10 };
  const newer = { sha: 'cMainLater', date: '2026-12-14T11:30:00Z' }; // main moved on after the save (another PR merged)
  const open: PrStates = { 10: { state: 'open', url: 'u', mergeable: 'behind' } };
  const merged: PrStates = { 10: { state: 'merged', url: 'u', mergeSha: 'cMerge', mergedAt: '2026-12-14T11:00:00Z' } };
  const closed: PrStates = { 10: { state: 'closed', url: 'u' } };
  const base = (pr?: number): SavedBase => ({ furniture, ...info, ...(pr === undefined ? { pr: undefined } : { pr }) });
  const stored = (b: SavedBase) => { const s = new MemStorage(); writeSavedBase(s, PID, b); return s; };

  it('open PR: kept even when main has newer commits (and long after 24 h)', () => {
    expect(fate(newer, info, open, T)).toBe('keep');
    expect(fate(newer, info, open, T + 30 * 24 * 3600e3)).toBe('keep');
    const s = stored(base(10));
    expect(pickBase({ storage: s, projectId: PID, build: newer, now: T, prs: open }).saved?.pr).toBe(10);
    expect(peekSaved(s, PID, newer, T, open)?.pr).toBe(10);
  });

  it('merged PR: live once the build has the merge commit (sha, or a build at least as new); else kept', () => {
    expect(fate({ sha: 'cMerge', date: '2026-12-14T10:59:00Z' }, info, merged, T)).toBe('live');
    expect(fate({ sha: 'x', date: '2026-12-14T11:00:00Z' }, info, merged, T)).toBe('live');
    expect(fate({ sha: 'x', date: '2026-12-14T10:30:00Z' }, info, merged, T)).toBe('keep'); // built before the merge (git pull + restart dev)
    expect(fate({ sha: 'x', date: '2026-12-14T10:30:00Z' }, info, merged, Date.parse('2026-12-14T11:00:00Z') + SAVED_TTL + 1)).toBe('expired');
    const s = stored(base(10));
    expect(pickBase({ storage: s, projectId: PID, build: { sha: 'cMerge', date: '' }, now: T, prs: merged })).toEqual({ saved: null, notes: [] });
    expect(s.getItem(savedKey(PID))).toBeNull();
  });

  it('PR closed without merge: the base is dropped with a note, main\'s version shows', () => {
    expect(fate(newer, info, closed, T)).toBe('closed');
    const s = stored(base(10));
    const r = pickBase({ storage: s, projectId: PID, build: { sha: 'old', date: '2026-12-01T00:00:00Z' }, now: T, prs: closed });
    expect(r.saved).toBeNull();
    expect(r.notes).toEqual([closedNote(10)]);
    expect(closedNote(10)).toContain('PR #10');
    expect(s.getItem(savedKey(PID))).toBeNull();
  });

  it('unknown PR state (no token / network error): the date rule, with the longer PR TTL', () => {
    expect(fate(newer, info, {}, T)).toBe('live');
    const older = { sha: 'old', date: '2026-12-01T00:00:00Z' };
    expect(fate(older, info, {}, savedAt + SAVED_TTL + 1)).toBe('keep');
    expect(fate(older, info, {}, savedAt + PR_TTL + 1)).toBe('expired');
    const r = pickBase({ storage: stored(base(10)), projectId: PID, build: older, now: savedAt + PR_TTL + 1 });
    expect(r.notes[0]).toContain('PR #10');
    // a PR-flow base whose PR could not be created (branch, no pr): the PR TTL too
    expect(fate(older, { ...info, pr: undefined, branch: BRANCH }, {}, savedAt + SAVED_TTL + 1)).toBe('keep');
    expect(fate(older, { ...info, pr: undefined, branch: BRANCH }, {}, savedAt + PR_TTL + 1)).toBe('expired');
    // a base without a PR (saved before issue #46) keeps the 24 h rule
    const plain = { ...info, pr: undefined };
    expect(fate(older, plain, {}, savedAt + SAVED_TTL + 1)).toBe('expired');
  });

  it('a stored base with a bad pr field is unreadable (dropped)', () => {
    const s = new MemStorage();
    s.setItem(savedKey(PID), JSON.stringify({ ...base(10), pr: 'x' }));
    expect(pickBase({ storage: s, projectId: PID, build: newer, now: T }).saved).toBeNull();
    expect(s.getItem(savedKey(PID))).toBeNull();
  });

  it('pruneIndex keeps pending / deleted entries while their PR is open; drops them when it was closed; merged follows the build', () => {
    const idx = { pending: { 's-a': { ...info, name: 'A' } }, deleted: { 's-b': { ...info, name: 'B' } } };
    const s = new MemStorage();
    writeIndex(s, PID, idx);
    const back = readIndex(s, PID);
    expect(back.pending['s-a'].pr).toBe(10);
    expect(back.deleted['s-b'].pr).toBe(10);
    expect(pruneIndex(back, { bundled: [], build: newer, now: T, prs: open })).toEqual(idx);
    expect(pruneIndex(back, { bundled: [], build: newer, now: T, prs: closed })).toEqual(emptyIndex());
    expect(pruneIndex(back, { bundled: [], build: { sha: 'cMerge', date: '' }, now: T, prs: merged })).toEqual(emptyIndex());
    expect(pruneIndex(back, { bundled: [], build: { sha: 'x', date: '2026-12-01T00:00:00Z' }, now: T, prs: merged })).toEqual(idx);
    // without PR states: the old date rule (main newer -> gone)
    expect(pruneIndex(back, { bundled: [], build: newer, now: T })).toEqual(emptyIndex());
  });
});
