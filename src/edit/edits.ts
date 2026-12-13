// Edits v2: the 2D editor's unsaved changes on top of the repo's furniture.json (phase 2b). Pure data helpers shared by the
// edit store (src/edit/store.ts), the apply step (src/edit/apply.ts, also used by tools/apply-edits.ts) and the tests.
// No DOM, no zod; erasable TS with .ts import extensions (runs under plain `node`).
//
//   moves:   { [repoId]: { base: Pose, value: Pose } }      base = the repo pose when the edit started (pos, rotY, level, elev)
//   added:   { [newId]: { item: FurnitureItem, from? } }    from = the source item id (复制一件) or "prefab:<name>" (添加)
//   deleted: { [repoId]: { base: string } }                 base = itemHash() of the whole repo item when it was deleted
import type { FurnitureItem } from '../project.ts';
import type { Pose } from './geom.ts';

export type Move = { base: Pose; value: Pose };
export type Added = { item: FurnitureItem; from?: string };
export type Deleted = { base: string };
export interface Edits { moves: Record<string, Move>; added: Record<string, Added>; deleted: Record<string, Deleted> }
/** the serialized form (localStorage, 复制改动 JSON, apply-edits input). scheme: the scheme the edits are for (多方案, src/schemes.ts),
 *  written in 下载改动 / 复制改动 ("main" for the main scheme; absent = main, e.g. files from before schemes) */
export type EditsFile = { version: 2; scheme?: string } & Edits;

export const emptyEdits = (): Edits => ({ moves: {}, added: {}, deleted: {} });
export const editCount = (e: Edits) => Object.keys(e.moves).length + Object.keys(e.added).length + Object.keys(e.deleted).length;
export const toFile = (e: Edits, scheme?: string): EditsFile => ({ version: 2, ...(scheme ? { scheme } : {}), moves: e.moves, added: e.added, deleted: e.deleted });

/** an item's pose fields (level 1 / elev 0 when missing) */
export const itemPose = (it: { pos?: [number, number]; rotY?: number; level?: number; elev?: number }): Pose =>
  ({ pos: [it.pos?.[0] ?? 0, it.pos?.[1] ?? 0], rotY: it.rotY ?? 0, level: it.level === 2 ? 2 : 1, elev: it.elev ?? 0 });

/** item with a new pose: pos / rotY / level replaced (new arrays); elev written when it is not 0 (an elev of 0 is left out); key order kept */
export function withPose<T extends { pos?: [number, number]; rotY?: number; level?: number; elev?: number }>(it: T, p: Pose): T {
  const out = { ...it, pos: [p.pos[0], p.pos[1]] as [number, number], level: p.level ?? 1 } as T;
  if (p.rotY || it.rotY !== undefined) out.rotY = p.rotY; // no "rotY": 0 on items that never had one
  if (p.elev) out.elev = p.elev; else delete out.elev;
  return out;
}

/** JSON with sorted object keys (key order in the file must not change a hash) */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stableJson).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => (v as Record<string, unknown>)[k] !== undefined).map(k => JSON.stringify(k) + ':' + stableJson((v as Record<string, unknown>)[k])).join(',') + '}';
  return JSON.stringify(v);
}

/** short content hash of a whole item (cyrb53 of its stable JSON, hex): the base of a delete */
export function itemHash(item: unknown): string {
  const s = stableJson(item);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** does a local added item equal a repo item apart from where it stands (pos / rotY / level / elev)? */
export function sameExceptPose(a: object, b: object): boolean {
  const strip = (o: object) => { const { pos: _p, rotY: _r, level: _l, elev: _e, ...rest } = o as Record<string, unknown>; return stableJson(rest); };
  return strip(a) === strip(b);
}

/**
 * Next free id for a copy of `src`: strip a trailing "-N", then base-(highest N + 1); the bare base counts as N = 1
 * (dining-chair-1 with dining-chair-2 taken -> dining-chair-3; sofa -> sofa-2). `taken` = every id in use or reserved
 * (house, repo furniture, added and deleted ids).
 */
export function nextId(src: string, taken: Iterable<string>): string {
  const base = src.replace(/-\d+$/, ''), all = new Set(taken);
  let max = 0;
  for (const id of all) {
    if (id === base) max = Math.max(max, 1);
    else if (id.startsWith(base + '-') && /^\d+$/.test(id.slice(base.length + 1))) max = Math.max(max, Number(id.slice(base.length + 1)));
  }
  let n = Math.max(max + 1, 2);
  while (all.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** name for a copy: the name without a trailing " N", plus " 2" (or the next number not used by `names`) */
export function nextName(name: string, names: Iterable<string>): string {
  const base = name.replace(/ \d+$/, ''), all = new Set(names);
  let n = 2;
  while (all.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

const isNum = (n: unknown) => typeof n === 'number' && Number.isFinite(n);
/** a well-formed pose (level / elev optional) */
export const isPose = (p: unknown): p is Pose => {
  const o = p as Pose;
  return !!o && Array.isArray(o.pos) && o.pos.length === 2 && o.pos.every(isNum) && isNum(o.rotY)
    && (o.level === undefined || o.level === 1 || o.level === 2) && (o.elev === undefined || isNum(o.elev));
};
/** the minimum an added item needs to be built (the full check is zod in check.ts) */
export const isAddedItem = (id: string, a: unknown): a is Added => {
  const it = (a as Added)?.item as unknown as Record<string, unknown> | undefined;
  return !!it && typeof it === 'object' && it.id === id && typeof it.name === 'string' && (it.level === 1 || it.level === 2)
    && Array.isArray(it.pos) && it.pos.length === 2 && (it.pos as unknown[]).every(isNum)
    && (typeof it.prefab === 'string' || (Array.isArray(it.parts) && it.parts.length > 0));
};

/** products that left the catalog, by the phase-3 KALLAX fix: ikea.cn sells the 77×77 KALLAX with doors as one product, so
 *  `kallax-77x77` ×n becomes `kallax-77x77-doors` ×n and the separate `kallax-door-insert` lines go */
const KALLAX_OLD = 'kallax-77x77', KALLAX_DOOR = 'kallax-door-insert', KALLAX_NEW = 'kallax-77x77-doors';
/**
 * An added item from an older draft with the old KALLAX buy lines rewritten (see above); other items are returned as they are.
 * Used when a saved draft is loaded (reconcile) and when edits are applied (applyEdits), so added or duplicated KALLAX items
 * still compose with the current catalog.
 */
export function migrateItem<T extends { buy?: { product: string; qty?: number }[] }>(item: T): T {
  const buy = item?.buy;
  if (!Array.isArray(buy) || !buy.some(b => b?.product === KALLAX_OLD || b?.product === KALLAX_DOOR)) return item;
  const out = buy.filter(b => b?.product !== KALLAX_DOOR).map(b => (b?.product === KALLAX_OLD ? { ...b, product: KALLAX_NEW } : b));
  return { ...item, buy: out };
}

/** the scheme a serialized Edits v2 object is for: its "scheme" ("main" when absent); null when the field is not a string */
export function editsScheme(raw: unknown): string | null {
  const s = (raw as EditsFile | null)?.scheme;
  return s === undefined ? 'main' : typeof s === 'string' && s ? s : null;
}

/** parse a serialized Edits v2 object (no validation of the entries: see reconcile / applyEdits); null when it is not one.
 *  A "scheme" field is accepted (editsScheme reads it) */
export function parseEdits(raw: unknown): Edits | null {
  const o = raw as EditsFile;
  if (!o || typeof o !== 'object' || o.version !== 2) return null;
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, never> : {});
  return { moves: obj(o.moves), added: obj(o.added), deleted: obj(o.deleted) };
}
