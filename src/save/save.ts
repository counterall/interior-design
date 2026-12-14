// 保存到 GitHub (phase 4a): the editor's unsaved Edits v2 -> one commit on a branch that changes the open scheme's file only
// (projects/<id>/furniture.json for the main scheme, projects/<id>/schemes/<sid>.json for the others, src/schemes.ts). The UI
// runs every action on the editor branch editor/<projectId> through src/save/pr.ts viaPr (issue #46: saves go to a PR, never
// straight to main); `branch` defaults to main only for tests and tools.
//   1. read the scheme's file at the branch (Contents API: text + blob sha)
//   2. applyEdits (src/edit/apply.ts, the same step as `npm run apply-edits`)
//   3. conflicts (the repo changed an edited item since the edit) -> returned for the dialog unless skipConflicts
//   4. validate the result against the remote catalog/ + project/house at the branch: zod (lazy import: zod stays out of the main
//      bundle) + crossCheck, like tools/apply-edits.ts; any error -> nothing is committed
//   5. formatJson; equal to the remote text -> nothing to commit
//   6. PUT with the blob sha; 409 (the file changed meanwhile) -> the whole flow once more (applyEdits reconciles per item)
// 另存为新方案 (createScheme) runs steps 1–4 on the open scheme too, then writes the result as a new schemes/<sid>.json (PUT without
// sha; 422 = taken -> another sid). 改名 (renameScheme) and 删除 (deleteScheme) change / remove one scheme file.
// Pure apart from the injected GitHub client; erasable TS with .ts import extensions.
import { applyEdits, type ConflictId } from '../edit/apply.ts';
import { editCount, type Edits } from '../edit/edits.ts';
import { changeLines } from '../edit/store.ts';
import { formatJson } from '../format.ts';
import type { Catalog, FurnitureFile, ProjectFiles } from '../project.ts';
import type { SCHEMAS as SchemasT } from '../schema.ts';
import { crossCheck } from '../validate.ts';
import { GitHubError, type GitHubClient, type RemoteFile } from './github.ts';
import { MAIN, asScheme, isSid, newSid, schemeName, schemePath } from '../schemes.ts';

export type Schemas = typeof SchemasT;
export const loadSchemas = (): Promise<Schemas> => import('../schema.ts').then(m => m.SCHEMAS);

export interface Conflict extends ConflictId { name: string; text: string }
export type SaveResult =
  /** sid: the scheme written (createScheme: the new one) */
  | { status: 'saved'; count: number; commitSha: string; committerDate: string; furniture: FurnitureFile; message: string; sid: string }
  /** dropped: every remaining entry was an accepted conflict (nothing left to save), else the repo already has the edits */
  | { status: 'nothing'; dropped?: true }
  | { status: 'conflicts'; conflicts: Conflict[] }
  | { status: 'invalid'; errors: string[] }
  | { status: 'error'; message: string; kind: GitHubError['kind'] | 'unknown' };

export interface SaveOpts {
  client: GitHubClient;
  projectId: string;
  /** the open scheme (default main): its file is read, and written by saveEdits */
  schemeId?: string;
  /** its display name, for the commit message */
  schemeName?: string;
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
/** 编辑器保存（方案「X」）：N 处改动, then one line per change (changeLines), at most `max` lines plus 「…另 N 处」 */
export function commitMessage(edits: Edits, names: Record<string, string>, max = MAX_MESSAGE_LINES, scheme?: string): string {
  const lines = changeLines(edits, names);
  const body = lines.length > max ? [...lines.slice(0, max), `…另 ${lines.length - max} 处`] : lines;
  return [`编辑器保存${scheme ? `（方案「${scheme}」）` : ''}：${lines.length} 处改动`, '', ...body].join('\n');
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

const fileKind = (sid: string) => (sid === MAIN ? 'furniture' : 'scheme') as 'furniture' | 'scheme';

/** run fn; on a 409 (the file changed meanwhile) once more; GitHubError / other errors -> an 'error' result */
async function withRetry<T>(file: string, fn: () => Promise<T>): Promise<T | Extract<SaveResult, { status: 'error' }>> {
  try {
    try { return await fn(); } catch (e) {
      if (!(e instanceof GitHubError) || e.kind !== 'conflict') throw e;
      try { return await fn(); } catch (e2) {
        if (e2 instanceof GitHubError && e2.kind === 'conflict') return { status: 'error', kind: 'conflict', message: `${file} 在保存时连续被别人改动，没有保存：请稍后再试` };
        throw e2;
      }
    }
  } catch (e) {
    if (e instanceof GitHubError) return { status: 'error', kind: e.kind, message: e.message };
    return { status: 'error', kind: 'unknown', message: `保存失败：${(e as Error)?.message ?? e}` };
  }
}

export async function saveEdits(o: SaveOpts): Promise<SaveResult> {
  const sid = o.schemeId ?? MAIN, path = schemePath(o.projectId, sid);
  return withRetry(path, async () => {
    const b = await build(o);
    if (!('furniture' in b)) return b;
    const { remote, furniture, conflictIds } = b;
    // 5. nothing to commit
    const text = formatJson(furniture);
    if (text === remote.text) return conflictIds.length && editCount(splitEdits(o.edits, conflictIds).keep) === 0 ? { status: 'nothing', dropped: true } : { status: 'nothing' };
    // 6. commit
    const saved = conflictIds.length ? splitEdits(o.edits, conflictIds).keep : o.edits;
    const message = commitMessage(saved, o.names, MAX_MESSAGE_LINES, o.schemeName);
    const put = await o.client.putFile(path, { text, sha: remote.sha, message, branch: o.branch ?? 'main' });
    return { status: 'saved', count: editCount(saved), ...put, furniture, message, sid };
  });
}

type Built = { remote: RemoteFile; furniture: FurnitureFile; conflictIds: ConflictId[] };
/**
 * Steps 1–4, shared by 保存 and 另存为: read the open scheme's file at the branch, apply the edits, report conflicts the user has
 * not accepted, then validate the result (transformed by `as`, e.g. into a new scheme file) against the remote catalog and the
 * project's house. Returns the result to commit, or the 'conflicts' / 'invalid' outcome. GitHub errors throw.
 */
export async function build(o: SaveOpts, as?: { sid: string; transform: (f: FurnitureFile) => FurnitureFile }): Promise<Built | Extract<SaveResult, { status: 'conflicts' | 'invalid' }>> {
  const branch = o.branch ?? 'main', dir = `projects/${o.projectId}`, path = schemePath(o.projectId, o.schemeId ?? MAIN);
  // 1. the remote file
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
  const furniture = as ? as.transform(r.furniture) : r.furniture;
  const target = as ? as.sid : o.schemeId ?? MAIN, targetPath = schemePath(o.projectId, target);
  // 4. validate against the remote catalog + house at the same branch
  const errors = await validate(o, branch, dir, { kind: fileKind(target), file: targetPath, value: furniture });
  if (errors.length) return { status: 'invalid', errors };
  return { remote, furniture, conflictIds: r.conflictIds };
}

/** zod (catalog, project, house and the scheme file) + crossCheck, everything read from the branch; the error texts */
async function validate(o: Pick<SaveOpts, 'client' | 'schemas'>, branch: string, dir: string, f: { kind: 'furniture' | 'scheme'; file: string; value: unknown }): Promise<string[]> {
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
    project: parse('project', `${dir}/project.json`, project.text), house: parse('house', `${dir}/house.json`, house.text), furniture: parse(f.kind, f.file, f.value),
  };
  if (!errors.length) {
    crossCheck({ project: files.project, house: files.house, furniture: files.furniture } as ProjectFiles,
      { ikea: files.ikea, prefabs: files.prefabs, materials: files.materials } as Catalog, dir, m => errors.push(m));
  }
  return errors;
}

/**
 * 另存为新方案: the open scheme at the branch + the unsaved edits (the same conflict step and validation as 保存) as a new scheme
 * projects/<id>/schemes/<sid>.json named `name` ("$schema" rewritten for the folder). The file is created with a PUT without sha;
 * 422 (the sid is taken in the repo) -> another sid, at most 5 times. Always a commit, even without edits (a plain copy).
 */
export async function createScheme(o: SaveOpts & { name: string; /** sids that must not be used (bundled, pending, deleted) */ taken: string[]; now?: () => number }): Promise<SaveResult> {
  const from = schemePath(o.projectId, o.schemeId ?? MAIN), taken = [...o.taken], now = o.now ?? (() => Date.now());
  return withRetry(from, async () => {
    let sid = newSid(now(), taken);
    const b = await build(o, { sid, transform: f => asScheme(f, sid, o.name.trim()) });
    if (!('furniture' in b)) return b;
    if ((await repoNames(o.client, o.projectId, o.branch ?? 'main')).includes(o.name.trim())) return nameTaken(o.name.trim());
    const saved = b.conflictIds.length ? splitEdits(o.edits, b.conflictIds).keep : o.edits, count = editCount(saved);
    const src = o.schemeName ?? (o.schemeId ?? MAIN);
    const head = `新方案「${o.name.trim()}」：复制自「${src}」${count ? `，含 ${count} 处未保存改动` : ''}`;
    const message = count ? [head, '', ...commitMessage(saved, o.names).split('\n').slice(2)].join('\n') : head;
    for (let tries = 0; ; tries++) {
      const furniture = asScheme(b.furniture, sid, o.name.trim());
      try {
        const put = await o.client.putFile(schemePath(o.projectId, sid), { text: formatJson(furniture), message, branch: o.branch ?? 'main' });
        return { status: 'saved', count, ...put, furniture, message, sid };
      } catch (e) {
        if (!(e instanceof GitHubError) || e.kind !== 'exists' || tries >= 4) throw e;
        taken.push(sid);
        sid = newSid(now(), taken);
      }
    }
  });
}

/**
 * The scheme names in the repo at the branch (main's furniture.json + every schemes/*.json), except `except`'s: 另存为 and 改名
 * refuse a name another scheme already has there, because check.ts rejects duplicates and would then block every deploy (this
 * device's list may be stale: another device can have created a scheme the bundle does not have yet)
 */
export async function repoNames(client: GitHubClient, projectId: string, branch: string, except?: string): Promise<string[]> {
  const sids = (await client.listDir(`projects/${projectId}/schemes`, branch)).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(isSid);
  const all = [MAIN, ...sids].filter(s => s !== except);
  const files = await Promise.all(all.map(s => client.getFile(schemePath(projectId, s), branch).then(f => f.text, e => { if (e instanceof GitHubError && e.kind === 'notfound') return null; throw e; })));
  return files.flatMap((t, i) => { try { return t === null ? [] : [schemeName(JSON.parse(t), all[i])]; } catch { return []; } });
}
const nameTaken = (n: string) => ({ status: 'invalid' as const, errors: [`仓库里已经有叫「${n}」的方案了（可能是别的设备刚建的），请换一个名字`] });

/** message: the commit's message (none when nothing was committed: a scheme that was already deleted) */
export type FileResult = { status: 'done'; commitSha: string; committerDate: string; furniture?: FurnitureFile; message?: string } | Extract<SaveResult, { status: 'invalid' | 'error' }>;

/** 改名: the scheme's file at the branch with a new "name" (zod-checked), PUT with its sha (409 -> once more) */
export async function renameScheme(o: { client: GitHubClient; projectId: string; schemeId: string; name: string; branch?: string; schemas?: () => Promise<Schemas> }): Promise<FileResult> {
  const branch = o.branch ?? 'main', path = schemePath(o.projectId, o.schemeId), name = o.name.trim();
  return withRetry(path, async (): Promise<FileResult> => {
    const remote = await o.client.getFile(path, branch);
    let json: FurnitureFile;
    try { json = JSON.parse(remote.text); } catch (e) { return { status: 'invalid', errors: [`仓库里的 ${path} 不是有效的 JSON：${(e as Error).message}`] }; }
    const furniture = asScheme(json, o.schemeId, name), schemas = await (o.schemas ?? loadSchemas)();
    const res = schemas[fileKind(o.schemeId)].safeParse(furniture);
    if (!res.success) return { status: 'invalid', errors: res.error.issues.slice(0, 20).map(i => `${path}: ${i.path.join('.') || '(root)'}: ${i.message}`) };
    if ((await repoNames(o.client, o.projectId, branch, o.schemeId)).includes(name)) return nameTaken(name);
    const old = schemeName(json, o.schemeId);
    const message = `方案改名：「${old}」→「${name}」`;
    const put = await o.client.putFile(path, { text: formatJson(furniture), sha: remote.sha, message, branch });
    return { status: 'done', ...put, furniture, message };
  });
}

/** 删除方案 (never main): DELETE with the file's blob sha (409 -> once more). A file that is already gone (404) counts as done,
 *  with this device's time as the commit date (the tombstone then waits for a newer build or its TTL; a device clock behind
 *  GitHub's may drop it a little early, until the next deploy). A 404 is only trusted when the repo itself is readable */
export async function deleteScheme(o: { client: GitHubClient; projectId: string; schemeId: string; name: string; branch?: string; now?: () => number }): Promise<FileResult> {
  if (o.schemeId === MAIN) return { status: 'error', kind: 'unknown', message: '主方案不能删除' };
  const branch = o.branch ?? 'main', path = schemePath(o.projectId, o.schemeId);
  return withRetry(path, async (): Promise<FileResult> => {
    let sha: string;
    try { sha = (await o.client.getFile(path, branch)).sha; } catch (e) {
      if (!(e instanceof GitHubError) || e.kind !== 'notfound') throw e;
      await o.client.verify(); // throws when the token cannot see the repo at all
      return { status: 'done', commitSha: '', committerDate: new Date((o.now ?? Date.now)()).toISOString() };
    }
    const message = `删除方案「${o.name}」`;
    const del = await o.client.deleteFile(path, { sha, message, branch });
    return { status: 'done', ...del, message };
  });
}
