// After a GitHub save (phase 4a) the site still serves the old bundle until the change is built and deployed. The saved
// scheme file is kept in localStorage as a "saved base" (interior-design:v2:<storage id>:saved; the storage id is the project id
// for the main scheme, "<projectId>~<sid>" for the others, src/schemes.ts) that main.tsx uses instead of
// the bundled file while it is newer than the bundle; for an old save straight to main (before issue #46, no PR number)
// watchDeploy() polls dist/version.json until the new build is live.
// Since issue #46 saves go to a PR (src/save/pr.ts): a base with a PR number is kept while the PR is open (even when main has
// newer commits), dropped once the build has the PR's merge commit, and dropped with a note when the PR was closed unmerged.
// The PR states come from GitHub on load (main.tsx, only with a token); unknown (no token, network error) -> the date rule with
// the longer PR_TTL.
// No DOM besides the injected storage / fetch; erasable TS with .ts import extensions.
import type { BuildInfo } from '../buildInfo.ts';
import type { FurnitureFile } from '../project.ts';
import type { StorageLike } from '../edit/store.ts';
import type { FetchLike, PullRequest } from './github.ts';

export interface SavedBase {
  furniture: FurnitureFile;
  /** the commit the save made, and its committer date (GitHub's clock, from the PUT response) */
  commitSha: string;
  committerDate: string;
  /** when the save happened (this device's clock, ms) */
  savedAt: number;
  /** the PR the commit is in (issue #46); none for saves from before PRs, or when the PR could not be created */
  pr?: number;
  /** the editor branch the commit is on (issue #46): set for every PR-flow save, so a save whose PR could not be created is
   *  not mistaken for an old save straight to main (no deploy polling) */
  branch?: string;
}
export const savedKey = (projectId: string) => `interior-design:v2:${projectId}:saved`;
/** a saved base older than this is dropped even when the site never caught up (the change is in the repo anyway) */
export const SAVED_TTL = 24 * 3600 * 1000;
/** the same for a base in a PR whose state is unknown (no token, network error): a PR can stay open for days */
export const PR_TTL = 7 * 24 * 3600 * 1000;
/** how long to wait for the deploy before saying it may have failed */
export const DEPLOY_WAIT = 10 * 60 * 1000;
export const POLL_MS = 15 * 1000;

export function writeSavedBase(storage: StorageLike, projectId: string, b: SavedBase): boolean {
  try { storage.setItem(savedKey(projectId), JSON.stringify(b)); return true; } catch { return false; }
}

const isSaved = (v: unknown): v is SavedBase => {
  const o = v as SavedBase;
  return !!o && typeof o === 'object' && !!o.furniture && Array.isArray(o.furniture.items) && typeof o.commitSha === 'string'
    && typeof o.committerDate === 'string' && typeof o.savedAt === 'number' && Number.isFinite(o.savedAt) && validPr(o.pr) && (o.branch === undefined || typeof o.branch === 'string');
};
export const validPr = (pr: unknown) => pr === undefined || (typeof pr === 'number' && Number.isInteger(pr) && pr > 0);

/** a PR's state as the saved base / scheme index need it */
export type PrState =
  | { state: 'open'; url: string; mergeable: string | null }
  | { state: 'merged'; url: string; mergeSha: string; mergedAt: string }
  | { state: 'closed'; url: string };
/** the known PR states by number (missing = unknown) */
export type PrStates = Record<number, PrState>;
export function prState(p: PullRequest): PrState {
  if (p.merged) return { state: 'merged', url: p.html_url, mergeSha: p.merge_commit_sha ?? '', mergedAt: p.merged_at ?? '' };
  if (p.state === 'closed') return { state: 'closed', url: p.html_url };
  return { state: 'open', url: p.html_url, mergeable: p.mergeable_state };
}
/** the note when a PR was closed without merging (its saved version is no longer shown) */
export const closedNote = (n: number) => `PR #${n} 没有合并就关闭了：那次保存的版本不再显示，现在显示的是仓库 main 的版本。`;

/** what to do with a saved base or a scheme index entry: keep it, drop it silently (live: the build has it), drop it with a
 *  note (expired / closed) */
export type Fate = 'keep' | 'live' | 'expired' | 'closed';
export function fate(build: Partial<BuildInfo> | null | undefined, v: Pick<SavedBase, 'commitSha' | 'committerDate' | 'savedAt' | 'pr' | 'branch'>, prs: PrStates = {}, now = Date.now()): Fate {
  const s = v.pr === undefined ? undefined : prs[v.pr];
  if (s?.state === 'open') return 'keep';
  if (s?.state === 'closed') return 'closed';
  if (s?.state === 'merged') {
    if (isLive(build, { commitSha: s.mergeSha, committerDate: s.mergedAt })) return 'live';
    const merged = Date.parse(s.mergedAt);
    return now - Math.max(v.savedAt, Number.isFinite(merged) ? merged : 0) > SAVED_TTL ? 'expired' : 'keep';
  }
  if (isLive(build, v)) return 'live';
  return now - v.savedAt > (v.pr === undefined && v.branch === undefined ? SAVED_TTL : PR_TTL) ? 'expired' : 'keep';
}

/** does the build (bundle or version.json) already contain the saved commit? Same sha, or built from a commit at least as new */
export function isLive(build: Partial<BuildInfo> | null | undefined, saved: Pick<SavedBase, 'commitSha' | 'committerDate'>): boolean {
  if (!build) return false;
  if (build.sha && build.sha === saved.commitSha) return true;
  const b = Date.parse(build.date ?? ''), s = Date.parse(saved.committerDate);
  return Number.isFinite(b) && Number.isFinite(s) && b >= s;
}

/**
 * The furniture.json to start from: the saved base while it is newer than the bundle, else null (use the bundled file).
 * Drops the stored base when the bundle caught up (fate 'live'), when it expired (with a note: the change is in the repo / PR),
 * when its PR was closed unmerged (with a note), when it is unreadable, or when `check` (crossCheck against the bundled catalog)
 * finds errors (with a note: the page must never go blank because of it). prs: the PR states fetched on load.
 */
export function pickBase(o: { storage: StorageLike | null; projectId: string; build: BuildInfo; now?: number; check?: (f: FurnitureFile) => string[]; prs?: PrStates }):
  { saved: SavedBase | null; notes: string[] } {
  const none = (notes: string[] = []) => ({ saved: null, notes });
  if (!o.storage) return none();
  const k = savedKey(o.projectId), drop = () => { try { o.storage!.removeItem(k); } catch { /* ignore */ } };
  let raw: string | null;
  try { raw = o.storage.getItem(k); } catch { return none(); }
  if (!raw) return none();
  let saved: unknown;
  try { saved = JSON.parse(raw); } catch { saved = null; }
  if (!isSaved(saved)) { drop(); return none(); }
  const f = fate(o.build, saved, o.prs, o.now ?? Date.now());
  if (f === 'live') { drop(); return none(); }
  if (f === 'closed') { drop(); return none([closedNote(saved.pr!)]); }
  if (f === 'expired') {
    drop();
    return none([saved.pr === undefined && saved.branch === undefined
      ? '网站超过 24 小时还没更新到你上次保存的版本（可能部署失败），现在显示的是网站自带的版本；你保存的改动已经在 GitHub 仓库里了。'
      : `你保存到 ${saved.pr === undefined ? `分支 ${saved.branch}` : `PR #${saved.pr}`} 的版本放了太久（没能确认 PR 的状态，或合并后网站一直没更新），现在显示的是网站自带的版本；改动还在 GitHub 上，不会丢。`]);
  }
  const errs = o.check?.(saved.furniture) ?? [];
  if (errs.length) {
    drop();
    return none([`上次保存的家具数据和网站当前的家具目录对不上（${errs[0]}），暂时显示网站自带的版本；你保存的改动已经在 GitHub 上了。`]);
  }
  return { saved, notes: [] };
}

export type DeployState = 'pending' | 'live' | 'failed';
/**
 * Poll version.json (cache-busting query + cache: 'no-store': Pages sends max-age=600) every POLL_MS until it shows the saved
 * commit ('live') or DEPLOY_WAIT after the save has passed ('failed'). Calls onState on every change; returns stop().
 * A fetch error just waits for the next poll.
 */
export function watchDeploy(saved: SavedBase, o: { url: string; fetchFn?: FetchLike; onState: (s: DeployState) => void; now?: () => number; interval?: number; wait?: number }): () => void {
  const now = o.now ?? (() => Date.now()), fetchFn = o.fetchFn ?? ((u, i) => fetch(u, i));
  const interval = o.interval ?? POLL_MS, wait = o.wait ?? DEPLOY_WAIT;
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined;
  o.onState('pending');
  const tick = async () => {
    if (stopped) return;
    let info: Partial<BuildInfo> | null = null;
    try {
      const res = await fetchFn(`${o.url}${o.url.includes('?') ? '&' : '?'}t=${now()}`, { cache: 'no-store' });
      if (res.ok) info = await res.json() as Partial<BuildInfo>;
    } catch { /* offline: try again */ }
    if (stopped) return;
    if (isLive(info, saved)) { stopped = true; o.onState('live'); return; }
    if (now() - saved.savedAt >= wait) { stopped = true; o.onState('failed'); return; }
    timer = setTimeout(tick, interval);
  };
  void tick();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

/** the stored saved base of a storage id, whatever its fate (main.tsx collects the PR numbers to ask GitHub about) */
export function readSaved(storage: StorageLike | null, id: string): SavedBase | null {
  let raw: string | null = null;
  try { raw = storage?.getItem(savedKey(id)) ?? null; } catch { return null; }
  if (!raw) return null;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  return isSaved(v) ? v : null;
}
/** the stored saved base of a storage id while pickBase would keep it, without dropping or checking it (the scheme list's names
 *  and the 清单 对比 of the other schemes; pickBase decides for the open one) */
export function peekSaved(storage: StorageLike | null, id: string, build: BuildInfo, now = Date.now(), prs: PrStates = {}): SavedBase | null {
  const v = readSaved(storage, id);
  return v && fate(build, v, prs, now) === 'keep' ? v : null;
}
