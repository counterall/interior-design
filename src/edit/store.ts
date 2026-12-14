// Edit state of the 2D furniture editor (pure: no DOM; storage is injected). Holds the unsaved Edits (src/edit/edits.ts:
// moves, added and deleted items) on top of the repo's furniture.json, the undo/redo history (snapshots of the whole Edits
// object) and the "copy changes" text. React reads it through subscribe()/getSnapshot() like the Viewer.
//
// Autosave: localStorage key `interior-design:v2:<projectId>:edits` = an Edits v2 JSON ({ version: 2, moves, added, deleted }).
// The phase-2a key `interior-design:v1:<projectId>:overrides` ({ [id]: { base: {pos, rotY}, value: {pos, rotY} } }) is
// migrated on load; main.tsx removes it once the v2 write has succeeded.
import { formatJson } from '../format.ts';
import type { FurnitureItem } from '../project.ts';
import { normRot, samePose, type Pose } from './geom.ts';
import {
  editCount, emptyEdits, isAddedItem, isPose, itemHash, itemPose, migrateItem, nextId, nextName, parseEdits, sameExceptPose, stableJson, toFile, withPose,
  type Added, type Edits, type Move,
} from './edits.ts';

export type { Edits } from './edits.ts';
export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export interface EditSnapshot { count: number; canUndo: boolean; canRedo: boolean; edits: Edits; warning: string | null }

export const MAX_HISTORY = 200;
/** rapid nudges of one item within this many ms merge into one undo step */
export const MERGE_MS = 800;
export const storageKey = (projectId: string) => `interior-design:v2:${projectId}:edits`;
/** the phase-2a autosave key (moves only), migrated on load */
export const legacyStorageKey = (projectId: string) => `interior-design:v1:${projectId}:overrides`;
const NO_STORAGE = '浏览器不允许本地存储：改动不会自动保存，关闭页面前请先「复制改动」';

const copyPose = (p: Pose): Pose => ({ pos: [p.pos[0], p.pos[1]], rotY: p.rotY, level: p.level ?? 1, elev: p.elev ?? 0 });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export interface ReconcileOpts {
  /** ids that are not furniture but taken (house items, the stairs) */
  reserved?: Iterable<string>;
  names?: Record<string, string>;
  /** extra check of an added item (e.g. it composes: known prefab / products); returns an error text or null */
  validate?: (item: FurnitureItem) => string | null;
}

/**
 * Saved edits vs the current repo (furniture.json items by id). The repo wins whenever it changed since the edit started:
 * - moves: equal to the repo now -> dropped silently (the copied change was committed); base differs -> dropped with a note;
 * - deletes: base hash differs from the repo item -> dropped with a note;
 * - moves of items no longer in the repo: dropped with a note; deletes of them: dropped silently (the delete was applied);
 * - added: an id now in the repo is dropped silently when the repo item equals the local one apart from pos / rotY / level
 *   (it was committed), otherwise renamed to the next free id, with a note. Old KALLAX buy lines are rewritten first (migrateItem).
 */
export function reconcile(saved: unknown, repo: Record<string, FurnitureItem>, opts: ReconcileOpts = {}): { edits: Edits; notes: string[] } {
  const edits = emptyEdits(), notes: string[] = [], names = opts.names ?? {}, reserved = new Set(opts.reserved ?? []);
  const parsed = parseEdits(saved);
  if (!parsed) return { edits, notes };
  const nm = (id: string) => names[id] || repo[id]?.name || id;
  for (const [id, o] of Object.entries(parsed.deleted as Record<string, { base?: unknown }>)) {
    if (!repo[id]) continue; // already gone from the repo (the agent applied the delete): nothing to keep
    if (!o || typeof o.base !== 'string') { notes.push(`「${nm(id)}」的本地删除格式不对，已丢弃`); continue; }
    if (o.base !== itemHash(repo[id])) { notes.push(`「${nm(id)}」在仓库里已被修改，以仓库为准，没有删除它`); continue; }
    edits.deleted[id] = { base: o.base };
  }
  for (const [id, o] of Object.entries(parsed.moves as Record<string, Move>)) {
    if (edits.deleted[id]) continue; // a delete wins over a move of the same item
    if (!repo[id]) { notes.push(`「${id}」已不在家具清单里，丢弃了它的本地改动`); continue; }
    if (!o || !isPose(o.base) || !isPose(o.value)) { notes.push(`「${nm(id)}」的本地改动格式不对，已丢弃`); continue; }
    const now = itemPose(repo[id]), base = copyPose(o.base), value = copyPose(o.value);
    if (samePose(value, now)) continue; // already in the repo (e.g. the agent applied the copied change): nothing to keep
    if (!samePose(base, now)) { notes.push(`「${nm(id)}」在仓库里已被修改，以仓库为准，丢弃了本地改动`); continue; }
    edits.moves[id] = { base, value };
  }
  const taken = new Set([...reserved, ...Object.keys(repo), ...Object.keys(parsed.added), ...Object.keys(edits.deleted)]);
  for (const [id, a0] of Object.entries(parsed.added as Record<string, Added>)) {
    const a = isAddedItem(id, a0) ? { ...a0, item: migrateItem(a0.item) } : a0; // old KALLAX buy lines (phase 3)
    if (!isAddedItem(id, a)) { notes.push(`新增的「${(a as Added)?.item?.name || id}」本地数据格式不对，已丢弃`); continue; }
    const bad = opts.validate?.(a.item);
    if (bad) { notes.push(`新增的「${a.item.name}」无法显示（${bad}），已丢弃`); continue; }
    let item = clone(a.item);
    if (repo[id] || reserved.has(id)) {
      if (repo[id] && sameExceptPose(repo[id], item)) continue; // the agent committed this added item
      const nid = nextId(id, taken);
      taken.add(nid);
      notes.push(`仓库里已有「${id}」：本地新增的「${item.name}」改名为 ${nid}`);
      item = { ...item, id: nid };
    }
    edits.added[item.id] = { item, ...(a.from ? { from: a.from } : {}) };
  }
  return { edits, notes };
}

/** phase-2a autosave ({ [id]: { base: {pos, rotY}, value: {pos, rotY} } }) -> Edits v2. v1 poses have no level / elev: both
 *  base and value get the repo item's (moves never changed them), so the base check still matches */
export function migrateV1(saved: unknown, repo: Record<string, FurnitureItem>): unknown {
  const moves: Record<string, unknown> = {};
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [id, o] of Object.entries(saved as Record<string, { base?: Pose; value?: Pose }>)) {
      const r = repo[id], fill = (p?: Pose) => (p && typeof p === 'object' ? { ...p, level: r?.level ?? 1, elev: r?.elev ?? 0 } : p);
      moves[id] = { base: fill(o?.base), value: fill(o?.value) };
    }
  }
  return { version: 2, moves, added: {}, deleted: {} };
}

/** read + reconcile the autosaved edits (v2 key, else the v1 key migrated: `migrated` = remove the v1 key once v2 is written);
 *  storage errors (Safari private mode …) become a warning */
export function loadEdits(storage: StorageLike | null, projectId: string, repo: Record<string, FurnitureItem>, opts: ReconcileOpts = {}):
  { edits: Edits; notes: string[]; warning: string | null; migrated: boolean } {
  const none = (warning: string | null, notes: string[] = []) => ({ edits: emptyEdits(), notes, warning, migrated: false });
  if (!storage) return none(null);
  let raw: string | null, v1: string | null = null;
  try {
    raw = storage.getItem(storageKey(projectId));
    if (raw === null) v1 = storage.getItem(legacyStorageKey(projectId));
  } catch { return none(NO_STORAGE); }
  const migrated = raw === null && v1 !== null;
  const text = raw ?? v1;
  if (!text) return none(null);
  let saved: unknown;
  try { saved = JSON.parse(text); } catch { return { ...none(null, ['本地保存的改动无法读取，已丢弃']), migrated }; }
  const data = migrated ? migrateV1(saved, repo) : saved;
  if (!parseEdits(data)) return { ...none(null, ['本地保存的改动格式不对（不是 v2），已丢弃']), migrated };
  return { ...reconcile(data, repo, opts), warning: null, migrated };
}

/** one undo step. group: a 多选 step (commitMany / removeMany): undo / redo select the group again */
type Step = { before: Edits; after: Edits; ids: string[]; merge?: string; t: number; group?: true };
/** what undo() / redo() did: the ids of the step and whether it was a group step */
export interface StepResult { ids: string[]; group: boolean }
const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
/** everything the edits say about one id (merge check: a merged step that ends where it started is dropped) */
const entryOf = (e: Edits, id: string) => stableJson([e.moves[id] ?? null, e.added[id] ?? null, e.deleted[id] ?? null]);

export class EditStore {
  /** furniture.json items by id (the repo state the edits apply to) */
  readonly repo: Record<string, FurnitureItem>;
  private readonly order: string[];
  private readonly reserved: Set<string>;
  private ed: Edits;
  private past: Step[] = [];
  private future: Step[] = [];
  private listeners = new Set<() => void>();
  private snap: EditSnapshot;
  private warning: string | null;
  private storage: StorageLike | null;
  private key: string;
  private now: () => number;

  constructor(repo: FurnitureItem[] | Record<string, FurnitureItem>, opts: { edits?: Edits; storage?: StorageLike | null; key?: string; warning?: string | null; now?: () => number; reserved?: Iterable<string> } = {}) {
    const list = Array.isArray(repo) ? repo : Object.values(repo);
    this.repo = Object.fromEntries(list.map(i => [i.id, i]));
    this.order = list.map(i => i.id);
    this.reserved = new Set(opts.reserved ?? []);
    const e = opts.edits ?? emptyEdits();
    this.ed = { moves: { ...e.moves }, added: { ...e.added }, deleted: { ...e.deleted } };
    this.storage = opts.storage ?? null; this.key = opts.key ?? 'edits';
    this.warning = opts.warning ?? null;
    this.now = opts.now ?? (() => Date.now());
    this.snap = this.makeSnapshot();
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;
  private makeSnapshot(): EditSnapshot {
    return { count: editCount(this.ed), canUndo: this.past.length > 0, canRedo: this.future.length > 0, edits: this.ed, warning: this.warning };
  }
  private changed() {
    this.persist();
    this.snap = this.makeSnapshot();
    for (const fn of this.listeners) fn();
  }
  /** write the edits to storage (removes the key when there are none); a failure becomes the warning. Returns success */
  persist(): boolean {
    if (!this.storage) return false;
    try {
      if (editCount(this.ed)) this.storage.setItem(this.key, JSON.stringify(toFile(this.ed))); else this.storage.removeItem(this.key);
      return true;
    } catch { this.warning = NO_STORAGE; return false; }
  }

  get edits(): Edits { return this.ed; }
  /** is the item in the scene (a repo item not deleted, or an added one)? */
  has(id: string): boolean { return (!!this.repo[id] && !this.ed.deleted[id]) || !!this.ed.added[id]; }
  isAdded(id: string): boolean { return !!this.ed.added[id]; }
  /** ids in the scene: repo order without the deleted ones, then the added ones */
  ids(): string[] { return [...this.order.filter(id => !this.ed.deleted[id]), ...Object.keys(this.ed.added)]; }
  /** current pose of an item: its move, the added item's own pose, else the repo value */
  pose(id: string): Pose {
    const m = this.ed.moves[id], a = this.ed.added[id];
    if (m) return copyPose(m.value);
    if (a) return itemPose(a.item);
    if (!this.repo[id]) throw new Error(`edit: unknown item "${id}"`);
    return itemPose(this.repo[id]);
  }
  /** the item as it should be in the scene now (repo item + move, or the added item); null when deleted / unknown */
  item(id: string): FurnitureItem | null {
    if (this.ed.added[id]) return this.ed.added[id].item;
    if (!this.repo[id] || this.ed.deleted[id]) return null;
    return this.ed.moves[id] ? withPose(this.repo[id], this.ed.moves[id].value) : this.repo[id];
  }
  /** every id in use or reserved (house, repo furniture, added, deleted) */
  takenIds(): string[] { return [...this.reserved, ...this.order, ...Object.keys(this.ed.added)]; }
  /** names of the items in the scene */
  names(): string[] { return this.ids().map(id => this.item(id)!.name); }
  newId(src: string) { return nextId(src, this.takenIds()); }
  newName(name: string) { return nextName(name, this.names()); }

  /** set an item's pose as one undo step; returns false (no step) when nothing changes. Missing level / elev keep the current
   *  ones. `merge`: a key that merges rapid repeated steps of the same item (nudge presses) into one */
  commit(id: string, pose: Pose, merge?: string): boolean {
    if (!this.has(id)) throw new Error(`edit: unknown item "${id}"`);
    const after = this.copy();
    if (!this.setPose(after, id, pose)) return false;
    this.apply(after, [id], merge);
    return true;
  }
  /** 多选: set the poses of a group of items as one undo step (a group step: undo / redo report it as one). Every id is checked
   *  before anything changes; members whose pose does not change are skipped, but the step records the whole group. Returns
   *  false (no step) when no member changes. `merge` as in commit(), over the same id set */
  commitMany(poses: Record<string, Pose>, merge?: string): boolean {
    const ids = Object.keys(poses);
    for (const id of ids) if (!this.has(id)) throw new Error(`edit: unknown item "${id}"`);
    const after = this.copy();
    let changed = false;
    for (const id of ids) changed = this.setPose(after, id, poses[id]) || changed;
    if (!changed) return false;
    this.apply(after, ids, merge, true);
    return true;
  }
  /** write the pose of `id` into `after` (missing level / elev keep the current ones); false when it equals the current pose */
  private setPose(after: Edits, id: string, pose: Pose): boolean {
    const cur = this.pose(id);
    const value: Pose = { pos: [pose.pos[0], pose.pos[1]], rotY: normRot(pose.rotY), level: pose.level ?? cur.level, elev: pose.elev ?? cur.elev };
    if (samePose(value, cur)) return false;
    const a = this.ed.added[id];
    if (a) after.added[id] = { ...a, item: withPose(a.item, value) };
    else {
      const base = itemPose(this.repo[id]);
      if (samePose(value, base)) delete after.moves[id]; else after.moves[id] = { base, value };
    }
    return true;
  }
  /** 复原这件: a moved repo item back to the repo pose (one step) */
  revert(id: string): boolean { return this.ed.moves[id] ? this.commit(id, itemPose(this.repo[id])) : false; }
  /** add an item (复制一件 / 添加) as one step; `from` = source id or "prefab:<name>". The id must be free */
  add(item: FurnitureItem, from?: string): void {
    if (this.has(item.id) || this.takenIds().includes(item.id)) throw new Error(`edit: id "${item.id}" is taken`);
    const after = this.copy();
    after.added[item.id] = { item: clone(item), ...(from ? { from } : {}) };
    this.apply(after, [item.id]);
  }
  /** 删除: an added item disappears, a repo item becomes a tombstone (its move goes with it); one step */
  remove(id: string): boolean {
    if (!this.has(id)) return false;
    const after = this.copy();
    this.drop(after, id);
    this.apply(after, [id]);
    return true;
  }
  /** 多选 删除: every item of the group that is in the scene, as one group step; false when none is */
  removeMany(ids: string[]): boolean {
    const gone = [...new Set(ids)].filter(id => this.has(id));
    if (!gone.length) return false;
    const after = this.copy();
    for (const id of gone) this.drop(after, id);
    this.apply(after, gone, undefined, true);
    return true;
  }
  private drop(after: Edits, id: string) {
    if (after.added[id]) delete after.added[id];
    else { delete after.moves[id]; after.deleted[id] = { base: itemHash(this.repo[id]) }; }
  }
  /** 全部丢弃: drop every edit (one step); returns the ids it touched */
  discardAll(): string[] {
    const ids = [...new Set([...Object.keys(this.ed.moves), ...Object.keys(this.ed.added), ...Object.keys(this.ed.deleted)])];
    if (ids.length) this.apply(emptyEdits(), ids);
    return ids;
  }
  private copy(): Edits { return { moves: { ...this.ed.moves }, added: { ...this.ed.added }, deleted: { ...this.ed.deleted } }; }
  private apply(after: Edits, ids: string[], merge?: string, group = false) {
    const before = this.ed, t = this.now(), last = this.past[this.past.length - 1];
    if (merge && last && last.merge === merge && !!last.group === group && sameIds(last.ids, ids) && t - last.t < MERGE_MS) {
      last.after = after; last.t = t;
      if (ids.every(id => entryOf(last.after, id) === entryOf(last.before, id))) this.past.pop(); // ◀ then ▶: no step
    } else {
      this.past.push({ before, after, ids, merge, t, ...(group ? { group: true } : {}) });
      if (this.past.length > MAX_HISTORY) this.past.shift();
    }
    this.future = [];
    this.ed = after;
    this.changed();
  }
  /** undo the last step; returns the ids it touched (empty: nothing to undo) and whether it was a group step (多选) */
  undo(): StepResult {
    const s = this.past.pop();
    if (!s) return { ids: [], group: false };
    this.future.push(s); this.ed = s.before; this.changed();
    return { ids: s.ids, group: !!s.group };
  }
  redo(): StepResult {
    const s = this.future.pop();
    if (!s) return { ids: [], group: false };
    this.past.push(s); this.ed = s.after; this.changed();
    return { ids: s.ids, group: !!s.group };
  }
  dismissWarning() { if (this.warning) { this.warning = null; this.snap = this.makeSnapshot(); for (const fn of this.listeners) fn(); } }
}

const mm = (v: number) => Math.round(v * 1000);
/** one pose as text; elev (origin height, wall items) when it is not 0 or `elev` asks for it (it changed in this move) */
const poseText = (p: Pose, elev = false) => `${p.level === 2 ? '2F' : '1F'} (${mm(p.pos[0])}, ${mm(p.pos[1])}) mm, ${normRot(p.rotY)}°${elev || p.elev ? `, elev ${mm(p.elev ?? 0)} mm` : ''}`;
/** one line per moved / added / deleted item (复制改动 text, the GitHub save's commit message) */
export function changeLines(e: Edits, names: Record<string, string>): string[] {
  const nm = (id: string) => names[id] || id;
  return [
    ...Object.keys(e.moves).sort().map(id => { const { base, value } = e.moves[id], el = (base.elev ?? 0) !== (value.elev ?? 0); return `移动 ${nm(id)}（${id}）：${poseText(base, el)} → ${poseText(value, el)}`; }),
    ...Object.keys(e.added).map(id => {
      const a = e.added[id], from = a.from?.startsWith('prefab:') ? `添加自 ${a.from.slice(7)}` : a.from ? `复制自 ${nm(a.from)}（${a.from}）` : '新增';
      return `新增 ${a.item.name}（${id}，${from}）：${poseText(itemPose(a.item))}`;
    }),
    ...Object.keys(e.deleted).sort().map(id => `删除 ${nm(id)}（${id}）`),
  ];
}

/** 复制改动 text: one line per moved / added / deleted item, then the Edits v2 JSON for the agent (npm run apply-edits);
 *  scheme: the scheme id the JSON is for (多方案; a scheme name, when given, heads the text) */
export function changesText(e: Edits, names: Record<string, string>, scheme?: { id: string; name: string }): string {
  const lines = changeLines(e, names);
  return [`家具改动 ${lines.length} 处${scheme ? `（方案「${scheme.name}」）` : ''}（x = 离左墙，z = 离窗墙，原点 pos；elev = 原点抬高）：`, ...lines, '', formatJson(toFile(e, scheme?.id)).trimEnd()].join('\n');
}
