// After a GitHub save (phase 4a) the site still serves the old bundle until the Pages deploy finishes (~1–2 min). The saved
// scheme file is kept in localStorage as a "saved base" (interior-design:v2:<storage id>:saved; the storage id is the project id
// for the main scheme, "<projectId>~<sid>" for the others, src/schemes.ts) that main.tsx uses instead of
// the bundled file while it is newer than the bundle; watchDeploy() polls dist/version.json until the new build is live.
// No DOM besides the injected storage / fetch; erasable TS with .ts import extensions.
import type { BuildInfo } from '../buildInfo.ts';
import type { FurnitureFile } from '../project.ts';
import type { StorageLike } from '../edit/store.ts';
import type { FetchLike } from './github.ts';

export interface SavedBase {
  furniture: FurnitureFile;
  /** the commit the save made, and its committer date (GitHub's clock, from the PUT response) */
  commitSha: string;
  committerDate: string;
  /** when the save happened (this device's clock, ms) */
  savedAt: number;
}
export const savedKey = (projectId: string) => `interior-design:v2:${projectId}:saved`;
/** a saved base older than this is dropped even when the site never caught up (the change is in the repo anyway) */
export const SAVED_TTL = 24 * 3600 * 1000;
/** how long to wait for the deploy before saying it may have failed */
export const DEPLOY_WAIT = 10 * 60 * 1000;
export const POLL_MS = 15 * 1000;

export function writeSavedBase(storage: StorageLike, projectId: string, b: SavedBase): boolean {
  try { storage.setItem(savedKey(projectId), JSON.stringify(b)); return true; } catch { return false; }
}

const isSaved = (v: unknown): v is SavedBase => {
  const o = v as SavedBase;
  return !!o && typeof o === 'object' && !!o.furniture && Array.isArray(o.furniture.items) && typeof o.commitSha === 'string'
    && typeof o.committerDate === 'string' && typeof o.savedAt === 'number' && Number.isFinite(o.savedAt);
};

/** does the build (bundle or version.json) already contain the saved commit? Same sha, or built from a commit at least as new */
export function isLive(build: Partial<BuildInfo> | null | undefined, saved: Pick<SavedBase, 'commitSha' | 'committerDate'>): boolean {
  if (!build) return false;
  if (build.sha && build.sha === saved.commitSha) return true;
  const b = Date.parse(build.date ?? ''), s = Date.parse(saved.committerDate);
  return Number.isFinite(b) && Number.isFinite(s) && b >= s;
}

/**
 * The furniture.json to start from: the saved base while it is newer than the bundle, else null (use the bundled file).
 * Drops the stored base when the bundle caught up (same sha or newer commit date), after SAVED_TTL (with a note: the site did not
 * update but the change is in the repo), when it is unreadable, or when `check` (crossCheck against the bundled catalog) finds
 * errors (with a note: the page must never go blank because of it).
 */
export function pickBase(o: { storage: StorageLike | null; projectId: string; build: BuildInfo; now?: number; check?: (f: FurnitureFile) => string[] }):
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
  if (isLive(o.build, saved)) { drop(); return none(); }
  if ((o.now ?? Date.now()) - saved.savedAt > SAVED_TTL) {
    drop();
    return none(['网站超过 24 小时还没更新到你上次保存的版本（可能部署失败），现在显示的是网站自带的版本；你保存的改动已经在 GitHub 仓库里了。']);
  }
  const errs = o.check?.(saved.furniture) ?? [];
  if (errs.length) {
    drop();
    return none([`上次保存的家具数据和网站当前的家具目录对不上（${errs[0]}），暂时显示网站自带的版本；你保存的改动已经在 GitHub 仓库里了。`]);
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

/** the stored saved base of a storage id while it is newer than the build and not expired, without dropping or checking it
 *  (the scheme list's names and the 清单 对比 of the other schemes; pickBase decides for the open one) */
export function peekSaved(storage: StorageLike | null, id: string, build: BuildInfo, now = Date.now()): SavedBase | null {
  let raw: string | null = null;
  try { raw = storage?.getItem(savedKey(id)) ?? null; } catch { return null; }
  if (!raw) return null;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  return isSaved(v) && !isLive(build, v) && now - v.savedAt <= SAVED_TTL ? v : null;
}
