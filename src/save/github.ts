// Minimal GitHub REST client for the editor's 保存 (phase 4a) and the scheme actions (多方案): verify a token, read, create,
// update and delete one file (Contents API) on a branch; read, create and reset branches (Git refs); find, create and read pull
// requests (issue #46: every save goes to the branch editor/<projectId> and a PR into main, see src/save/pr.ts).
// fetch is injected (tests mock it). Every request uses cache: 'no-store' (api.github.com sends max-age=60, a cached GET would
// return a stale sha). Errors become a GitHubError with a Chinese message for the UI.
// No DOM besides fetch / TextEncoder / btoa / atob (all in Node 22 too); erasable TS with .ts import extensions.

export const API = 'https://api.github.com';
/** the repo the site saves to (the one that hosts it on GitHub Pages); branch: the base branch the editor's PRs go into */
export const REPO = { owner: 'counterall', repo: 'interior-design', branch: 'main' } as const;
export const ACTIONS_URL = `https://github.com/${REPO.owner}/${REPO.repo}/actions`;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
/** exists: 422 on a create (PUT without sha): the file is already there (putFile maps it; any other 422 is 'http') */
export type ErrorKind = 'token' | 'forbidden' | 'ratelimit' | 'notfound' | 'conflict' | 'exists' | 'network' | 'http';

export class GitHubError extends Error {
  readonly kind: ErrorKind;
  readonly status: number;
  constructor(kind: ErrorKind, status: number, message: string) { super(message); this.kind = kind; this.status = status; }
}

/** UTF-8 text <-> base64 (GitHub's content field; btoa / atob alone only handle Latin-1) */
export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function fromBase64(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** what a request was about: a pull request call gets its own 403 text (the token lacks the Pull requests permission) */
export type CallKind = 'contents' | 'pulls';
export const PR_FORBIDDEN = '没有创建 PR 的权限：token 需要这个仓库的 Pull requests 读写权限（Read and write）。可以在 GitHub 上编辑现有的 fine-grained token 加上这个权限，不用重新创建';
/** a failed response -> GitHubError (rate limit is checked before 403 / 429: GitHub uses both for it); file: the repo path the
 *  request was about (named in the 404 / 409 texts); kind: 'pulls' for the PR calls */
export function httpError(res: { status: number; headers: { get(k: string): string | null } }, file?: string, kind: CallKind = 'contents'): GitHubError {
  const s = res.status, remaining = res.headers.get('x-ratelimit-remaining'), reset = Number(res.headers.get('x-ratelimit-reset'));
  // secondary rate limit: 403 with retry-after (seconds) while x-ratelimit-remaining is not 0
  const ra = res.headers.get('retry-after'), retry = ra === null ? NaN : Number(ra);
  if (s === 429 || (s === 403 && (remaining === '0' || retry > 0))) {
    if (retry > 0) return new GitHubError('ratelimit', s, `GitHub 限流：请求太多，${Math.ceil(retry / 60)} 分钟后再试`);
    const at = Number.isFinite(reset) && reset > 0 ? `，${hhmm(new Date(reset * 1000))} 以后再试` : '，过一会儿再试';
    return new GitHubError('ratelimit', s, `GitHub 限流：请求太多${at}`);
  }
  if (s === 401) return new GitHubError('token', s, 'token 无效或已过期：请在「⚙ 设置」里换一个新的');
  if (s === 403 && kind === 'pulls') return new GitHubError('forbidden', s, PR_FORBIDDEN);
  if (s === 403) return new GitHubError('forbidden', s, '没有写权限：token 需要这个仓库的 Contents 和 Pull requests 读写权限（都选 Read and write）');
  if (s === 404) return new GitHubError('notfound', s, file ? `找不到 ${file}（可能已被删除），或者 token 没有授权这个仓库` : '找不到仓库或文件，或者 token 没有授权这个仓库');
  if (s === 409) return new GitHubError('conflict', s, `保存时 ${file ?? '文件'} 刚被别人改过`);
  return new GitHubError('http', s, `GitHub 出错（HTTP ${s}），请稍后再试`);
}

export interface RemoteFile { text: string; sha: string }
export interface PutResult { commitSha: string; committerDate: string }

const commitOf = (j: unknown): PutResult => {
  const c = (j as { commit?: { sha?: string; committer?: { date?: string } } })?.commit;
  return { commitSha: c?.sha ?? '', committerDate: c?.committer?.date ?? '' };
};

export function github(token: string, fetchFn: FetchLike = (u, i) => fetch(u, i), repo: { owner: string; repo: string } = REPO) {
  const base = `${API}/repos/${repo.owner}/${repo.repo}`;
  const call = async (url: string, init: RequestInit = {}, file?: string, kind?: CallKind): Promise<Response> => {
    let res: Response;
    try {
      res = await fetchFn(url, {
        ...init, cache: 'no-store',
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch { throw new GitHubError('network', 0, '网络错误：连不上 GitHub，请检查网络后再试'); }
    if (!res.ok) throw httpError(res, file, kind);
    return res;
  };
  const path = (p: string) => p.split('/').map(encodeURIComponent).join('/');
  return {
    /** the token can see the repo (200). Not `permissions.push`: on a fine-grained PAT it reflects the user, not the token */
    async verify(): Promise<void> { await call(base); },
    /** a file's text (UTF-8) and blob sha at a ref (Contents API, never raw.githubusercontent.com: its CDN caches) */
    async getFile(p: string, ref: string): Promise<RemoteFile> {
      const j = await (await call(`${base}/contents/${path(p)}?ref=${encodeURIComponent(ref)}`, {}, p)).json() as { content?: string; encoding?: string; sha: string; type?: string };
      if (j.type !== 'file' || j.encoding !== 'base64' || typeof j.content !== 'string') throw new GitHubError('http', 200, `GitHub 返回的 ${p} 不是普通文件（或文件太大）`);
      return { text: fromBase64(j.content), sha: j.sha };
    },
    /** write a file as one commit on `branch`; `sha` = the blob it replaces (409 when the file changed meanwhile). Without sha
     *  it creates the file (422 'exists' when it is already there) */
    async putFile(p: string, o: { text: string; sha?: string; message: string; branch: string }): Promise<PutResult> {
      try {
        const res = await call(`${base}/contents/${path(p)}`, { method: 'PUT', body: JSON.stringify({ message: o.message, content: toBase64(o.text), ...(o.sha ? { sha: o.sha } : {}), branch: o.branch }) }, p);
        return commitOf(await res.json());
      } catch (e) {
        if (!o.sha && e instanceof GitHubError && e.status === 422) throw new GitHubError('exists', 422, `${p} 已经存在`);
        throw e;
      }
    },
    /** the file names in a folder at a ref (Contents API listing); a missing folder is empty */
    async listDir(p: string, ref: string): Promise<string[]> {
      let j: unknown;
      try { j = await (await call(`${base}/contents/${path(p)}?ref=${encodeURIComponent(ref)}`, {}, p)).json(); } catch (e) {
        if (e instanceof GitHubError && e.kind === 'notfound') return [];
        throw e;
      }
      return Array.isArray(j) ? j.filter(x => x?.type === 'file' && typeof x.name === 'string').map(x => x.name as string) : [];
    },
    /** delete a file as one commit on `branch`; `sha` = its blob (409 when it changed meanwhile, 404 when it is gone) */
    async deleteFile(p: string, o: { sha: string; message: string; branch: string }): Promise<PutResult> {
      const res = await call(`${base}/contents/${path(p)}`, { method: 'DELETE', body: JSON.stringify({ message: o.message, sha: o.sha, branch: o.branch }) }, p);
      return commitOf(await res.json());
    },
    /** a branch's head commit sha, or null when the branch does not exist (404) */
    async getRef(branch: string): Promise<string | null> {
      try {
        const j = await (await call(`${base}/git/ref/heads/${path(branch)}`)).json() as { object?: { sha?: string } };
        return j.object?.sha ?? null;
      } catch (e) {
        if (e instanceof GitHubError && e.kind === 'notfound') return null;
        throw e;
      }
    },
    /** create a branch at a commit */
    async createRef(branch: string, sha: string): Promise<void> {
      await call(`${base}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }) });
    },
    /** how far `head` is from `base` (both branch names): ahead_by = commits on head that base does not have */
    async compare(baseRef: string, head: string): Promise<{ ahead_by: number; behind_by: number }> {
      const j = await (await call(`${base}/compare/${path(baseRef)}...${path(head)}`)).json() as { ahead_by?: number; behind_by?: number };
      return { ahead_by: Number(j.ahead_by ?? 0), behind_by: Number(j.behind_by ?? 0) };
    },
    /** move a branch to a commit even when that drops commits (force: its old PR was merged or closed) */
    async resetRef(branch: string, sha: string): Promise<void> {
      await call(`${base}/git/refs/heads/${path(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha, force: true }) });
    },
    /** the PRs from a branch of this repo into the base branch, newest first (state open / all), at most `max` */
    async listPrs(branch: string, state: 'open' | 'all', max = 1): Promise<PullRequest[]> {
      const q = new URLSearchParams({ head: `${repo.owner}:${branch}`, base: REPO.branch, state, sort: 'created', direction: 'desc', per_page: String(max) });
      const j: unknown = await (await call(`${base}/pulls?${q}`, {}, undefined, 'pulls')).json();
      return Array.isArray(j) ? j.map(prOf) : [];
    },
    /** one PR: state, merged, merge commit, mergeable_state */
    async getPr(n: number): Promise<PullRequest> {
      return prOf(await (await call(`${base}/pulls/${n}`, {}, undefined, 'pulls')).json());
    },
    /** open a PR from `branch` into the base branch */
    async createPr(o: { branch: string; title: string; body: string }): Promise<PullRequest> {
      return prOf(await (await call(`${base}/pulls`, { method: 'POST', body: JSON.stringify({ title: o.title, body: o.body, head: o.branch, base: REPO.branch }) }, undefined, 'pulls')).json());
    },
    /**
     * Can the token open PRs? Reading the PRs of a public repo needs no permission, so this sends a create that cannot succeed
     * (head = a name no branch can have): 422 = allowed (GitHub checks the permission first), 403 = the Pull requests permission
     * is missing (throws the PR_FORBIDDEN error). Nothing is created either way
     */
    async canCreatePr(): Promise<void> {
      try {
        await call(`${base}/pulls`, { method: 'POST', body: JSON.stringify({ title: 'permission check', head: PROBE_BRANCH, base: REPO.branch }) }, undefined, 'pulls');
      } catch (e) {
        if (e instanceof GitHubError && e.status === 422) return;
        throw e;
      }
    },
  };
}
/** the head of the permission probe: '..' is never valid in a branch name, so no PR can ever be opened from it */
export const PROBE_BRANCH = 'editor-permission-check..none';

export interface PullRequest {
  number: number;
  html_url: string;
  state: 'open' | 'closed';
  merged: boolean;
  merge_commit_sha: string | null;
  merged_at: string | null;
  /** null / 'unknown' while GitHub computes it; 'dirty' = conflicts, 'behind' = main moved on */
  mergeable_state: string | null;
  /** the PR's head commit */
  head_sha: string;
}
const prOf = (v: unknown): PullRequest => {
  const j = (v ?? {}) as Partial<PullRequest> & { head?: { sha?: string } };
  return {
    number: Number(j.number), html_url: String(j.html_url ?? ''), state: j.state === 'open' ? 'open' : 'closed',
    // the list endpoint has no "merged" field: merged_at is set exactly when the PR was merged
    merged: j.merged === true || !!j.merged_at, merge_commit_sha: j.merge_commit_sha ?? null, merged_at: j.merged_at ?? null,
    mergeable_state: j.mergeable_state ?? null, head_sha: j.head?.sha ?? '',
  };
};
export type GitHubClient = ReturnType<typeof github>;
