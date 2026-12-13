// 保存到 GitHub (phase 4a): the editor's unsaved Edits v2 -> one commit on main that changes projects/<id>/furniture.json only.
//   1. read furniture.json at main (Contents API: text + blob sha)
//   2. applyEdits (src/edit/apply.ts, the same step as `npm run apply-edits`)
//   3. conflicts (the repo changed an edited item since the edit) -> returned for the dialog unless skipConflicts
//   4. validate the result against the remote catalog/ + project/house at main: zod (lazy import: zod stays out of the main
//      bundle) + crossCheck, like tools/apply-edits.ts; any error -> nothing is committed
//   5. formatJson; equal to the remote text -> nothing to commit
//   6. PUT with the blob sha; 409 (furniture.json changed meanwhile) -> the whole flow once more (applyEdits reconciles per item)
// Pure apart from the injected GitHub client; erasable TS with .ts import extensions.
import { applyEdits, type ConflictId } from '../edit/apply.ts';
import { editCount, type Edits } from '../edit/edits.ts';
import { changeLines } from '../edit/store.ts';
import { formatJson } from '../format.ts';
import type { Catalog, FurnitureFile, ProjectFiles } from '../project.ts';
import type { SCHEMAS as SchemasT } from '../schema.ts';
import { crossCheck } from '../validate.ts';
import { GitHubError, type GitHubClient } from './github.ts';

export type Schemas = typeof SchemasT;
export const loadSchemas = (): Promise<Schemas> => import('../schema.ts').then(m => m.SCHEMAS);

export interface Conflict extends ConflictId { name: string; text: string }
export type SaveResult =
  | { status: 'saved'; count: number; commitSha: string; committerDate: string; furniture: FurnitureFile; message: string }
  /** dropped: every remaining entry was an accepted conflict (nothing left to save), else the repo already has the edits */
  | { status: 'nothing'; dropped?: true }
  | { status: 'conflicts'; conflicts: Conflict[] }
  | { status: 'invalid'; errors: string[] }
  | { status: 'error'; message: string; kind: GitHubError['kind'] | 'unknown' };

export interface SaveOpts {
  client: GitHubClient;
  projectId: string;
  edits: Edits;
  /** item names by id (repo + added items), for the commit message and the conflict list */
  names: Record<string, string>;
  /** the conflicts the user saw and chose to drop (只保存其余): the rest is saved. A conflict not in this list (the repo changed
   *  again meanwhile) returns 'conflicts' again, so nothing is dropped unseen */
  skipConflicts?: ConflictId[];
  branch?: string;
  schemas?: () => Promise<Schemas>;
}

export const MAX_MESSAGE_LINES = 60;
/** 编辑器保存：N 处改动, then one line per change (changeLines), at most `max` lines plus 「…另 N 处」 */
export function commitMessage(edits: Edits, names: Record<string, string>, max = MAX_MESSAGE_LINES): string {
  const lines = changeLines(edits, names);
  const body = lines.length > max ? [...lines.slice(0, max), `…另 ${lines.length - max} 处`] : lines;
  return [`编辑器保存：${lines.length} 处改动`, '', ...body].join('\n');
}

const key = (c: ConflictId) => `${c.kind}:${c.id}`;
/** split edits by the conflicting entries: `keep` = the rest (what a partial save commits), `only` = the conflicting ones (下载改动) */
export function splitEdits(e: Edits, conflicts: ConflictId[]): { keep: Edits; only: Edits } {
  const bad = new Set(conflicts.map(key));
  const keep: Edits = { moves: {}, added: {}, deleted: {} }, only: Edits = { moves: {}, added: {}, deleted: {} };
  for (const [kind, field] of [['move', 'moves'], ['add', 'added'], ['delete', 'deleted']] as const) {
    for (const [id, v] of Object.entries(e[field])) ((bad.has(`${kind}:${id}`) ? only : keep)[field] as Record<string, unknown>)[id] = v;
  }
  return { keep, only };
}

const KIND_TEXT = { move: '移动', add: '新增', delete: '删除' } as const;
const WHY: Record<ConflictId['kind'], string> = { move: '仓库里这件已被移动或删除', add: '仓库里已有同名编号的另一件家具', delete: '仓库里这件已被修改' };

export async function saveEdits(o: SaveOpts): Promise<SaveResult> {
  try {
    try { return await attempt(o); } catch (e) {
      if (!(e instanceof GitHubError) || e.kind !== 'conflict') throw e;
      try { return await attempt(o); } catch (e2) {
        if (e2 instanceof GitHubError && e2.kind === 'conflict') return { status: 'error', kind: 'conflict', message: 'furniture.json 在保存时连续被别人改动，没有保存：请稍后再试' };
        throw e2;
      }
    }
  } catch (e) {
    if (e instanceof GitHubError) return { status: 'error', kind: e.kind, message: e.message };
    return { status: 'error', kind: 'unknown', message: `保存失败：${(e as Error)?.message ?? e}` };
  }
}

async function attempt(o: SaveOpts): Promise<SaveResult> {
  const branch = o.branch ?? 'main', dir = `projects/${o.projectId}`, path = `${dir}/furniture.json`;
  // 1. the remote furniture.json
  const remote = await o.client.getFile(path, branch);
  let remoteJson: FurnitureFile;
  try { remoteJson = JSON.parse(remote.text); } catch (e) { return { status: 'invalid', errors: [`仓库里的 ${path} 不是有效的 JSON：${(e as Error).message}`] }; }
  // 2. apply
  const r = applyEdits(remoteJson, o.edits);
  // 3. conflicts
  const accepted = new Set((o.skipConflicts ?? []).map(key));
  if (r.conflictIds.some(c => !accepted.has(key(c)))) {
    return { status: 'conflicts', conflicts: r.conflictIds.map(c => ({ ...c, name: o.names[c.id] || c.id, text: `${KIND_TEXT[c.kind]}「${o.names[c.id] || c.id}」：${WHY[c.kind]}` })) };
  }
  // 4. validate against the remote catalog + house at the same branch
  const [schemas, ikea, prefabs, materials, project, house] = await Promise.all([
    (o.schemas ?? loadSchemas)(),
    ...['catalog/ikea.json', 'catalog/prefabs.json', 'catalog/materials.json', `${dir}/project.json`, `${dir}/house.json`].map(p => o.client.getFile(p, branch)),
  ] as const);
  const errors: string[] = [];
  const parse = <K extends keyof Schemas>(kind: K, file: string, text: string | unknown) => {
    let raw: unknown = text;
    if (typeof text === 'string') { try { raw = JSON.parse(text); } catch (e) { errors.push(`${file}: ${(e as Error).message}`); return null; } }
    const res = schemas[kind].safeParse(raw);
    if (!res.success) { for (const i of res.error.issues.slice(0, 20)) errors.push(`${file}: ${i.path.join('.') || '(root)'}: ${i.message}`); return null; }
    return res.data;
  };
  const files = {
    ikea: parse('ikea', 'catalog/ikea.json', ikea.text), prefabs: parse('prefabs', 'catalog/prefabs.json', prefabs.text), materials: parse('materials', 'catalog/materials.json', materials.text),
    project: parse('project', `${dir}/project.json`, project.text), house: parse('house', `${dir}/house.json`, house.text), furniture: parse('furniture', path, r.furniture),
  };
  if (!errors.length) {
    crossCheck({ project: files.project, house: files.house, furniture: files.furniture } as ProjectFiles,
      { ikea: files.ikea, prefabs: files.prefabs, materials: files.materials } as Catalog, dir, m => errors.push(m));
  }
  if (errors.length) return { status: 'invalid', errors };
  // 5. nothing to commit
  const text = formatJson(r.furniture);
  if (text === remote.text) return r.conflictIds.length && editCount(splitEdits(o.edits, r.conflictIds).keep) === 0 ? { status: 'nothing', dropped: true } : { status: 'nothing' };
  // 6. commit
  const saved = r.conflictIds.length ? splitEdits(o.edits, r.conflictIds).keep : o.edits;
  const message = commitMessage(saved, o.names);
  const put = await o.client.putFile(path, { text, sha: remote.sha, message, branch });
  return { status: 'saved', count: editCount(saved), ...put, furniture: r.furniture, message };
}
