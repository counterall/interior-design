// 多方案: several furniture layouts ("schemes") of one house. projects/<id>/furniture.json is the main scheme ("main",
// default name 主方案); the others are projects/<id>/schemes/<sid>.json (same format + a required name). The page opens main
// unless ?s=<sid> asks for another one. Everything stored in the browser is keyed by a storage id: the project id for main
// (the keys from before schemes, no migration), "<projectId>~<sid>" for the others.
//
// A scheme created or deleted on this device is on the editor branch / in a PR before the bundle has it, so a small local index
// (interior-design:v2:<projectId>:schemes) remembers pending schemes (created here, not bundled yet: they open from their saved
// base) and tombstones (deleted here, maybe still bundled: hidden). Entries follow the saved base's rules (src/save/savedBase.ts
// fate): kept while their PR is open, gone once the bundle has the commit / the PR's merge commit, when the PR was closed
// unmerged, or after the TTL.
// Pure: no DOM besides the injected storage; erasable TS with .ts import extensions (check.ts and tools/ import it under node).
import type { BuildInfo } from './buildInfo.ts';
import type { FurnitureFile } from './project.ts';
import type { StorageLike } from './edit/store.ts';
import { fate, validPr, type PrStates } from './save/savedBase.ts';

export const MAIN = 'main';
export const MAIN_NAME = '主方案';
/** a scheme id: kebab-case like item ids (the app makes "s-<base36 ms>"); "main" is the main scheme, never a file */
export const SID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isSid = (s: string) => SID_RE.test(s) && s !== MAIN;
export const MAX_NAME = 30;

/** the repo path of a scheme's file */
export const schemePath = (projectId: string, sid: string) => (sid === MAIN ? `projects/${projectId}/furniture.json` : `projects/${projectId}/schemes/${sid}.json`);
/** the "$schema" a scheme's file must have (relative to its folder) */
export const schemaRef = (sid: string) => (sid === MAIN ? '../../schema/furniture.schema.json' : '../../../schema/scheme.schema.json');
/** the key part of everything stored for a scheme: the project id for main (unchanged keys), else "<projectId>~<sid>" */
export const storageId = (projectId: string, sid: string) => (sid === MAIN ? projectId : `${projectId}~${sid}`);
/** a scheme's display name: its "name", main defaults to 主方案 */
export const schemeName = (f: Pick<FurnitureFile, 'name'> | undefined, sid: string) => f?.name || (sid === MAIN ? MAIN_NAME : sid);

/** a new scheme id from the time (base36 ms), never one in `taken` (bundled, pending, deleted: a deleted sid never comes back,
 *  or other devices would pick up its old autosaved edits) */
export function newSid(now: number, taken: Iterable<string>): string {
  const all = new Set(taken);
  let t = Math.floor(now);
  while (all.has(`s-${t.toString(36)}`)) t++;
  return `s-${t.toString(36)}`;
}

/** a scheme file with this name and the "$schema" of `sid`'s folder (key order: $schema, schemaVersion, name, items) */
export function asScheme(f: FurnitureFile, sid: string, name: string): FurnitureFile {
  const { $schema: _s, schemaVersion, name: _n, items, ...rest } = f;
  return { $schema: schemaRef(sid), schemaVersion, name, ...rest, items } as FurnitureFile;
}
/** a name problem (empty, too long, taken by another scheme), else null */
export function nameProblem(name: string, taken: string[]): string | null {
  const n = name.trim();
  if (!n) return '请输入方案名';
  if (n.length > MAX_NAME) return `方案名最多 ${MAX_NAME} 个字`;
  if (taken.includes(n)) return `已经有叫「${n}」的方案了`;
  return null;
}

// ---- the local index ----
/** pr: the PR the commit is in (issue #46) */
export interface CommitInfo { commitSha: string; committerDate: string; savedAt: number; pr?: number }
export interface SchemeIndex {
  /** created on this device, maybe not bundled yet: opens from its saved base */
  pending: Record<string, CommitInfo & { name: string }>;
  /** deleted on this device, maybe still bundled: hidden (name: for the note when it is asked for again) */
  deleted: Record<string, CommitInfo & { name?: string }>;
}
export const indexKey = (projectId: string) => `interior-design:v2:${projectId}:schemes`;
export const emptyIndex = (): SchemeIndex => ({ pending: {}, deleted: {} });

const isInfo = (v: unknown): v is CommitInfo => {
  const o = v as CommitInfo;
  return !!o && typeof o === 'object' && typeof o.commitSha === 'string' && typeof o.committerDate === 'string' && typeof o.savedAt === 'number' && Number.isFinite(o.savedAt) && validPr(o.pr);
};
/** the stored index (unreadable entries dropped; never throws) */
export function readIndex(storage: StorageLike | null, projectId: string): SchemeIndex {
  const idx = emptyIndex();
  let raw: string | null = null;
  try { raw = storage?.getItem(indexKey(projectId)) ?? null; } catch { /* blocked */ }
  if (!raw) return idx;
  let o: Partial<SchemeIndex> | null = null;
  try { o = JSON.parse(raw); } catch { return idx; }
  for (const [sid, v] of Object.entries(o?.pending ?? {})) if (isSid(sid) && isInfo(v) && typeof v.name === 'string' && v.name) idx.pending[sid] = v;
  for (const [sid, v] of Object.entries(o?.deleted ?? {})) if (isSid(sid) && isInfo(v)) {
    const name = (v as { name?: unknown }).name;
    idx.deleted[sid] = { commitSha: v.commitSha, committerDate: v.committerDate, savedAt: v.savedAt, ...(v.pr !== undefined ? { pr: v.pr } : {}), ...(typeof name === 'string' && name ? { name } : {}) };
  }
  return idx;
}
export function writeIndex(storage: StorageLike | null, projectId: string, idx: SchemeIndex): boolean {
  if (!storage) return false;
  try {
    if (Object.keys(idx.pending).length || Object.keys(idx.deleted).length) storage.setItem(indexKey(projectId), JSON.stringify(idx));
    else storage.removeItem(indexKey(projectId));
    return true;
  } catch { return false; }
}
/** keep only the entries savedBase's fate keeps: drop those the bundle caught up with, whose PR was closed unmerged, or that
 *  expired; an entry whose PR is open stays even when main has newer commits. A pending scheme the bundle already has is
 *  dropped too. prs: the PR states fetched on load. Returns a new index */
export function pruneIndex(idx: SchemeIndex, o: { bundled: Iterable<string>; build: BuildInfo; now?: number; prs?: PrStates }): SchemeIndex {
  const now = o.now ?? Date.now(), bundled = new Set(o.bundled), out = emptyIndex();
  const keep = (v: CommitInfo) => fate(o.build, v, o.prs, now) === 'keep';
  for (const [sid, v] of Object.entries(idx.pending)) if (!bundled.has(sid) && keep(v) && !Object.hasOwn(idx.deleted, sid)) out.pending[sid] = v;
  for (const [sid, v] of Object.entries(idx.deleted)) if (keep(v)) out.deleted[sid] = v;
  return out;
}

// ---- choosing and listing ----
export interface SchemeChoice {
  sid: string;
  /** opens from its saved base (created on this device, the deploy does not have it yet) */
  pending?: true;
  /** the ?s= that could not be opened (deleted or unknown): main opened instead */
  missing?: string;
  /** its name, when known */
  name?: string;
  note?: string;
}
/** the scheme from the page's query string: ?s=<sid> opens it (bundled or pending, not deleted on this device); no ?s (or
 *  ?s=main) opens main; a deleted or unknown sid opens main with a note. Like pickProject there is no "last used" memory */
export function pickScheme(search: string, schemes: Record<string, FurnitureFile>, idx: SchemeIndex): SchemeChoice {
  const want = new URLSearchParams(search).get('s');
  if (!want || want === MAIN) return { sid: MAIN };
  const bundled = Object.hasOwn(schemes, want) ? schemes[want] : undefined;
  if (Object.hasOwn(idx.deleted, want)) {
    const name = idx.deleted[want].name ?? bundled?.name;
    return { sid: MAIN, missing: want, ...(name ? { name } : {}), note: `方案「${name ?? want}」已删除，已打开主方案` };
  }
  if (bundled) return { sid: want };
  if (Object.hasOwn(idx.pending, want)) return { sid: want, pending: true };
  return { sid: MAIN, missing: want, note: `没有找到方案「${want}」（可能已被删除），已打开主方案` };
}

export interface ListedScheme { sid: string; name: string; pending?: true }
/** the dropdown: main first, then the other schemes (bundled + pending, minus deleted) by name. names: a newer name than the
 *  bundled one (a saved base after 改名), by sid */
export function listSchemes(main: FurnitureFile, schemes: Record<string, FurnitureFile>, idx: SchemeIndex, names: Record<string, string> = {}): ListedScheme[] {
  const rest: ListedScheme[] = [];
  const gone = (sid: string) => Object.hasOwn(idx.deleted, sid), name = (sid: string) => (Object.hasOwn(names, sid) ? names[sid] : '');
  for (const [sid, f] of Object.entries(schemes)) if (!gone(sid)) rest.push({ sid, name: name(sid) || schemeName(f, sid) });
  for (const [sid, p] of Object.entries(idx.pending)) if (!gone(sid) && !Object.hasOwn(schemes, sid)) rest.push({ sid, name: name(sid) || p.name, pending: true });
  rest.sort((a, b) => a.name.localeCompare(b.name, 'zh') || a.sid.localeCompare(b.sid));
  return [{ sid: MAIN, name: name(MAIN) || schemeName(main, MAIN) }, ...rest];
}

/** the URL of another scheme of the same project: ?s=<sid> (main: no ?s), other query parameters (?p, ?soft) and the hash kept
 *  (views and walk spots are the same house; an item-specific hash may not resolve) */
export function schemeUrl(loc: { pathname: string; search: string; hash: string }, sid: string): string {
  const q = new URLSearchParams(loc.search);
  if (sid === MAIN) q.delete('s'); else q.set('s', sid);
  const s = q.toString();
  return loc.pathname + (s ? '?' + s : '') + loc.hash;
}
