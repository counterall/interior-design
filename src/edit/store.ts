// Edit state of the 2D furniture editor (pure: no DOM; storage is injected). Holds the unsaved overrides of furniture
// poses (pos + rotY) on top of the repo's furniture.json, the undo/redo history (snapshots of the overrides map) and the
// "copy changes" text. React reads it through subscribe()/getSnapshot() like the Viewer.
//
// Autosave format (localStorage key `interior-design:v1:<projectId>:overrides`):
//   { [itemId]: { base: {pos, rotY}, value: {pos, rotY} } }   base = the repo values when the edit started
import { formatJson } from '../format.ts';
import { normRot, samePose, type Pose } from './geom.ts';

export type Override = { base: Pose; value: Pose };
export type Overrides = Record<string, Override>;
export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export interface EditSnapshot { count: number; canUndo: boolean; canRedo: boolean; overrides: Overrides; warning: string | null }

export const MAX_HISTORY = 200;
/** rapid nudges of one item within this many ms merge into one undo step */
export const MERGE_MS = 800;
export const storageKey = (projectId: string) => `interior-design:v1:${projectId}:overrides`;

const copyPose = (p: Pose): Pose => ({ pos: [p.pos[0], p.pos[1]], rotY: p.rotY });
const isPose = (p: unknown): p is Pose => {
  const o = p as Pose;
  return !!o && Array.isArray(o.pos) && o.pos.length === 2 && o.pos.every(n => typeof n === 'number' && Number.isFinite(n)) && typeof o.rotY === 'number' && Number.isFinite(o.rotY);
};

/**
 * Saved overrides vs the current repo values: drop overrides equal to the repo value (silently), overrides whose base
 * differs from the repo value (the agent changed the item since: the repo wins) and unknown ids, with a note for each.
 */
export function reconcile(saved: unknown, repo: Record<string, Pose>, names: Record<string, string> = {}): { overrides: Overrides; notes: string[] } {
  const overrides: Overrides = {}, notes: string[] = [];
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { overrides, notes };
  for (const [id, o] of Object.entries(saved as Record<string, Override>)) {
    if (!repo[id]) { notes.push(`「${id}」已不在家具清单里，丢弃了它的本地改动`); continue; }
    if (!o || !isPose(o.base) || !isPose(o.value)) { notes.push(`「${names[id] || id}」的本地改动格式不对，已丢弃`); continue; }
    if (samePose(o.value, repo[id])) continue; // already in the repo (e.g. the agent committed the copied change): nothing to keep
    if (!samePose(o.base, repo[id])) { notes.push(`「${names[id] || id}」在仓库里已被修改，以仓库为准，丢弃了本地改动`); continue; }
    overrides[id] = { base: copyPose(o.base), value: copyPose(o.value) };
  }
  return { overrides, notes };
}

/** read + reconcile the autosaved overrides; storage errors (Safari private mode …) become a warning */
export function loadOverrides(storage: StorageLike | null, key: string, repo: Record<string, Pose>, names?: Record<string, string>): { overrides: Overrides; notes: string[]; warning: string | null } {
  if (!storage) return { overrides: {}, notes: [], warning: null };
  let raw: string | null;
  try { raw = storage.getItem(key); } catch { return { overrides: {}, notes: [], warning: '浏览器不允许本地存储：改动不会自动保存，关闭页面前请先「复制改动」' }; }
  if (!raw) return { overrides: {}, notes: [], warning: null };
  let saved: unknown;
  try { saved = JSON.parse(raw); } catch { return { overrides: {}, notes: ['本地保存的改动无法读取，已丢弃'], warning: null }; }
  return { ...reconcile(saved, repo, names), warning: null };
}

type Step = { before: Overrides; after: Overrides; ids: string[]; merge?: string; t: number };

export class EditStore {
  readonly repo: Record<string, Pose>;
  private ov: Overrides;
  private past: Step[] = [];
  private future: Step[] = [];
  private listeners = new Set<() => void>();
  private snap: EditSnapshot;
  private warning: string | null;
  private storage: StorageLike | null;
  private key: string;
  private now: () => number;

  constructor(repo: Record<string, Pose>, opts: { overrides?: Overrides; storage?: StorageLike | null; key?: string; warning?: string | null; now?: () => number } = {}) {
    this.repo = Object.fromEntries(Object.entries(repo).map(([k, p]) => [k, copyPose(p)]));
    this.ov = { ...(opts.overrides || {}) };
    this.storage = opts.storage ?? null; this.key = opts.key ?? 'overrides';
    this.warning = opts.warning ?? null;
    this.now = opts.now ?? (() => Date.now());
    this.snap = this.makeSnapshot();
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;
  private makeSnapshot(): EditSnapshot {
    return { count: Object.keys(this.ov).length, canUndo: this.past.length > 0, canRedo: this.future.length > 0, overrides: this.ov, warning: this.warning };
  }
  private changed() {
    this.persist();
    this.snap = this.makeSnapshot();
    for (const fn of this.listeners) fn();
  }
  /** write the overrides to storage (removes the key when there are none); a failure becomes the warning */
  persist() {
    if (!this.storage) return;
    try {
      if (Object.keys(this.ov).length) this.storage.setItem(this.key, JSON.stringify(this.ov)); else this.storage.removeItem(this.key);
    } catch { this.warning = '浏览器不允许本地存储：改动不会自动保存，关闭页面前请先「复制改动」'; }
  }

  /** current pose of an item: its override, else the repo value */
  pose(id: string): Pose { return copyPose(this.ov[id]?.value ?? this.repo[id]); }
  get overrides(): Overrides { return this.ov; }

  /** set an item's pose as one undo step; returns false (no step) when nothing changes. `merge`: a key that merges
   *  rapid repeated steps of the same item (nudge presses) into one */
  commit(id: string, pose: Pose, merge?: string): boolean {
    if (!this.repo[id]) throw new Error(`edit: unknown item "${id}"`);
    const value: Pose = { pos: [pose.pos[0], pose.pos[1]], rotY: normRot(pose.rotY) };
    if (samePose(value, this.pose(id))) return false;
    const before = this.ov, after = { ...before };
    if (samePose(value, this.repo[id])) delete after[id];
    else after[id] = { base: copyPose(this.repo[id]), value };
    this.apply(before, after, [id], merge);
    return true;
  }
  /** 复原这件: back to the repo value (one step) */
  revert(id: string): boolean { return this.ov[id] ? this.commit(id, this.repo[id]) : false; }
  /** 全部丢弃: drop every override (one step) */
  discardAll(): string[] {
    const ids = Object.keys(this.ov);
    if (ids.length) this.apply(this.ov, {}, ids);
    return ids;
  }
  private apply(before: Overrides, after: Overrides, ids: string[], merge?: string) {
    const t = this.now(), last = this.past[this.past.length - 1];
    if (merge && last && last.merge === merge && last.ids.length === 1 && last.ids[0] === ids[0] && t - last.t < MERGE_MS) {
      last.after = after; last.t = t;
      if (JSON.stringify(last.after[ids[0]] ?? null) === JSON.stringify(last.before[ids[0]] ?? null)) this.past.pop(); // ◀ then ▶: no step
    } else {
      this.past.push({ before, after, ids, merge, t });
      if (this.past.length > MAX_HISTORY) this.past.shift();
    }
    this.future = [];
    this.ov = after;
    this.changed();
  }
  /** undo the last step; returns the ids whose pose changed (empty: nothing to undo) */
  undo(): string[] {
    const s = this.past.pop();
    if (!s) return [];
    this.future.push(s); this.ov = s.before; this.changed();
    return s.ids;
  }
  redo(): string[] {
    const s = this.future.pop();
    if (!s) return [];
    this.past.push(s); this.ov = s.after; this.changed();
    return s.ids;
  }
  dismissWarning() { if (this.warning) { this.warning = null; this.snap = this.makeSnapshot(); for (const fn of this.listeners) fn(); } }
}

const mm = (v: number) => Math.round(v * 1000);
const poseText = (p: Pose) => `(${mm(p.pos[0])}, ${mm(p.pos[1])}) mm, ${normRot(p.rotY)}°`;
/** 复制改动 text: one line per item (name, from -> to in mm / degrees), then the overrides as JSON for the agent */
export function changesText(ov: Overrides, names: Record<string, string>): string {
  const ids = Object.keys(ov).sort();
  const lines = ids.map(id => `${names[id] || id}（${id}）：${poseText(ov[id].base)} → ${poseText(ov[id].value)}`);
  return [`家具位置改动 ${ids.length} 处（x = 离左墙，z = 离窗墙，原点 pos）：`, ...lines, '', formatJson(ov).trimEnd()].join('\n');
}
