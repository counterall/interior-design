// applyEdits(): writes an Edits v2 object (2D editor 复制改动, src/edit/edits.ts) into a furniture.json value. Pure and
// browser-safe (no zod, no fs): tools/apply-edits.ts uses it now, phase 4's GitHub save will reuse it. The result is checked
// by the caller (zod + crossCheck, see tools/apply-edits.ts).
// Erasable TS with .ts import extensions (runs under plain `node`).
import type { FurnitureFile, FurnitureItem } from '../project.ts';
import { samePose } from './geom.ts';
import { isAddedItem, isPose, itemHash, itemPose, migrateItem, sameExceptPose, withPose, type Edits } from './edits.ts';

export interface ApplyResult {
  furniture: FurnitureFile;
  /** what was applied, one line each */
  applied: string[];
  /** entries that were NOT applied because the repo changed since the edit (or the entry is malformed) */
  conflicts: string[];
  /** the same conflicts as entries (kind + item id), in the same order: the save dialog names them and can download them */
  conflictIds: ConflictId[];
}
export type ConflictId = { kind: 'move' | 'add' | 'delete'; id: string };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/**
 * furniture + edits -> new furniture (the input is not mutated). Per entry, like the editor's reconcile on load:
 * - deleted: removed when the item's hash still equals the delete's base, else a conflict;
 * - moves: pos / rotY / level (/ elev) set when the item's pose still equals the move's base; already at the value = nothing to do;
 * - added: inserted after its source item (or at the end); an id already in the file is skipped when that item equals the added
 *   one apart from its pose (applied before), else a conflict. Old KALLAX buy lines in added items are rewritten (migrateItem).
 */
export function applyEdits(furniture: FurnitureFile, edits: Edits): ApplyResult {
  const out = clone(furniture), applied: string[] = [], conflicts: string[] = [], conflictIds: ConflictId[] = [];
  const conflict = (kind: ConflictId['kind'], id: string, why: string) => { conflicts.push(`${kind} ${id}: ${why}`); conflictIds.push({ kind, id }); };
  const at = (id: string) => out.items.findIndex(i => i.id === id);
  for (const [id, d] of Object.entries(edits.deleted)) {
    const i = at(id);
    if (i < 0) { applied.push(`delete ${id}: already gone`); continue; }
    if (d?.base !== itemHash(out.items[i])) { conflict('delete', id, 'the item changed in the repo since it was deleted'); continue; }
    out.items.splice(i, 1); applied.push(`delete ${id}`);
  }
  for (const [id, m] of Object.entries(edits.moves)) {
    const i = at(id);
    if (i < 0) { conflict('move', id, 'no such item'); continue; }
    if (!m || !isPose(m.base) || !isPose(m.value)) { conflict('move', id, 'malformed'); continue; }
    const now = itemPose(out.items[i]), value = { ...m.value, level: m.value.level ?? now.level, elev: m.value.elev ?? now.elev };
    if (samePose(value, now)) { applied.push(`move ${id}: already there`); continue; }
    if (!samePose({ ...m.base, level: m.base.level ?? now.level, elev: m.base.elev ?? now.elev }, now)) { conflict('move', id, 'the item moved in the repo since the edit'); continue; }
    out.items[i] = withPose(out.items[i], value); applied.push(`move ${id}`);
  }
  for (const [id, a0] of Object.entries(edits.added)) {
    if (!isAddedItem(id, a0)) { conflict('add', id, 'malformed'); continue; }
    const a = { ...a0, item: migrateItem(a0.item) }; // old KALLAX buy lines (phase 3)
    const i = at(id);
    if (i >= 0) {
      if (sameExceptPose(out.items[i], a.item)) applied.push(`add ${id}: already there`);
      else conflict('add', id, 'the repo already has a different item with this id');
      continue;
    }
    const src = a.from && !a.from.startsWith('prefab:') ? at(a.from) : -1;
    let j = src < 0 ? out.items.length : src + 1;
    while (src >= 0 && j < out.items.length && edits.added[out.items[j].id]) j++; // after earlier copies of the same source
    out.items.splice(j, 0, clone(a.item) as FurnitureItem); applied.push(`add ${id}${a.from ? ` (from ${a.from})` : ''}`);
  }
  return { furniture: out, applied, conflicts, conflictIds };
}
