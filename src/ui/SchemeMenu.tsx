// 多方案 UI: the scheme dropdown beside the project title (always shown) with 另存为新方案… / 改名… / 删除方案, their dialogs, and
// the note for autosaved edits of a scheme that could not be opened (deleted / unknown). Switching a scheme loads the page again
// with ?s=<sid> (main.tsx). The actions commit to GitHub (src/save/save.ts createScheme / renameScheme / deleteScheme) and need
// the token from ⚙ 设置; without one only switching and 下载改动 work. Like 保存 they commit to the editor branch and its PR
// (src/save/pr.ts viaPr, issue #46). Because the site only has a new or deleted scheme once the PR is merged and deployed, the
// local index (src/schemes.ts) remembers it meanwhile, with the PR number. Dialogs are portalled to <body> like SaveDialog's.
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Viewer } from '../viewer';
import { storageKey } from '../edit/store';
import { editCount, type Edits } from '../edit/edits';
import { github } from '../save/github';
import { createScheme, deleteScheme, renameScheme, splitEdits, type Conflict } from '../save/save';
import { editorBranch, viaPr } from '../save/pr';
import { savedKey, writeSavedBase } from '../save/savedBase';
import { downloadEdits, getToken } from '../save/device';
import { MAIN, nameProblem, storageId, writeIndex, type ListedScheme, type SchemeIndex } from '../schemes';
import { Btn, ConflictBox, PrLink, type OpenPr, type SaveEnv } from './SaveDialog';

/** what the scheme UI needs from the page (main.tsx) */
export interface SchemeEnv {
  current: string;
  /** the dropdown: main first (src/schemes.ts listSchemes) */
  list: ListedScheme[];
  /** the pruned local index (pending + tombstones) */
  index: SchemeIndex;
  /** sids a new scheme must not use */
  taken: string[];
  /** open another scheme (loads the page) */
  go: (sid: string) => void;
}
/** autosaved edits of a ?s= that could not be opened */
export interface Orphan { sid: string; name?: string; edits: Edits; discard: () => void }

type Box =
  | { t: 'name'; mode: 'create' | 'rename'; error?: string }
  | { t: 'delete' }
  | { t: 'conflicts'; name: string; conflicts: Conflict[] }
  | { t: 'message'; title: string; lines?: string[]; bad?: boolean; link?: OpenPr; after?: () => void };

const ACTIONS = { create: '另存为新方案…', rename: '改名…', delete: '删除方案' } as const;

export function SchemeMenu({ viewer, env, s }: { viewer: Viewer; env: SaveEnv; s: SchemeEnv }) {
  const [box, setBox] = useState<Box | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const token = getToken(env.storage); // read on every render: ⚙ 设置 may have added or removed it (the select re-renders on focus)
  const cur = s.list.find(x => x.sid === s.current) ?? { sid: s.current, name: s.current };
  const names = (except?: string) => s.list.filter(x => x.sid !== except).map(x => x.name);
  const reload = env.reload ?? (() => location.reload());
  // while an action runs the page is covered and keys are swallowed (an edit made meanwhile would not be in the commit)
  useEffect(() => {
    if (!busy) return;
    const stop = (e: KeyboardEvent) => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('keydown', stop, true);
    return () => window.removeEventListener('keydown', stop, true);
  }, [busy]);

  const fail = (title: string, lines: string[]) => setBox({ t: 'message', bad: true, title, lines: [...lines.slice(0, 10), ...(lines.length > 10 ? [`…另 ${lines.length - 10} 条`] : [])] });
  const saveIndex = (idx: SchemeIndex) => writeIndex(env.storage, env.projectId, idx);
  // every action goes through the editor branch and its PR; committed: the commit message (the PR body) when it made a commit
  const pr = <R extends { status: string }>(run: (branch: string, client: ReturnType<typeof github>) => Promise<R>, committed: (r: R) => string | null) => {
    const client = github(token!, env.fetchFn);
    return viaPr({ client, projectId: env.projectId, projectName: env.projectName }, b => run(b, client), committed);
  };
  // committed, but the PR could not be created: say so, then go on (`next`) when the box closes
  const prFailed = (prError: string, next: () => void) => setBox({ t: 'message', bad: true, title: `已提交到分支 ${editorBranch(env.projectId)}，但没有 PR`, lines: [prError], after: next });

  // 另存为新方案: the open scheme at main + the unsaved edits -> schemes/<sid>.json; then the source's edits are cleared and the
  // new scheme opens (from its saved base until the deploy has it)
  const create = async (name: string, skipConflicts?: Conflict[]) => {
    if (!token) return;
    setBusy('正在另存为新方案…'); setBox(null);
    const before = viewer.store.edits;
    const res = await pr((branch, client) => createScheme({ client, projectId: env.projectId, schemeId: s.current, schemeName: cur.name, edits: before, names: viewer.nameMap(), skipConflicts, name, taken: s.taken, branch }),
      r => (r.status === 'saved' ? r.message : null));
    setBusy(null);
    if (res.status === 'saved') {
      const info = { commitSha: res.commitSha, committerDate: res.committerDate, savedAt: Date.now(), ...(res.pr ? { pr: res.pr.number } : {}) };
      const ok = env.storage && writeSavedBase(env.storage, storageId(env.projectId, res.sid), { furniture: res.furniture, ...info, branch: editorBranch(env.projectId) })
        && saveIndex({ ...s.index, pending: { ...s.index.pending, [res.sid]: { name: res.furniture.name ?? name, ...info } } });
      // the edits are in the new scheme: the source goes back to its saved version (unless it was edited during the save)
      if (viewer.store.edits === before) try { env.storage?.removeItem(storageKey(storageId(env.projectId, s.current))); } catch { /* kept */ }
      if (ok) { if (res.prError) prFailed(res.prError, () => s.go(res.sid)); else s.go(res.sid); return; }
      // no local storage: the new scheme cannot open before the deploy; the copied edits leave this one (like 保存 does)
      try { env.storage?.removeItem(savedKey(storageId(env.projectId, res.sid))); } catch { /* ignore */ }
      if (viewer.store.edits === before) viewer.discardAll();
      setBox({ t: 'message', title: `已创建方案「${name}」`, link: res.pr ? { number: res.pr.number, url: res.pr.html_url } : undefined,
        lines: [...(res.prError ? [res.prError] : []), '这个浏览器不能本地存储：PR 合并、网站更新后刷新页面，就能在方案列表里切换过去。'] });
    } else if (res.status === 'conflicts') setBox({ t: 'conflicts', name, conflicts: res.conflicts });
    else if (res.status === 'invalid') fail('新方案没有通过检查，没有创建：', res.errors);
    else fail('没有创建新方案', ['message' in res ? res.message : '没有可保存的内容']);
  };

  // 改名: one commit on the scheme's file; the saved base gets the new name so the dropdown shows it before the deploy
  const rename = async (name: string) => {
    if (!token) return;
    setBusy('正在改名…'); setBox(null);
    const res = await pr((branch, client) => renameScheme({ client, projectId: env.projectId, schemeId: s.current, name, branch }), r => (r.status === 'done' ? r.message ?? null : null));
    setBusy(null);
    if (res.status === 'done') {
      const info = { commitSha: res.commitSha, committerDate: res.committerDate, savedAt: Date.now(), ...(res.pr ? { pr: res.pr.number } : {}) };
      const ok = env.storage && writeSavedBase(env.storage, storageId(env.projectId, s.current), { furniture: res.furniture!, ...info, branch: editorBranch(env.projectId) });
      if (s.index.pending[s.current]) saveIndex({ ...s.index, pending: { ...s.index.pending, [s.current]: { ...s.index.pending[s.current], name: name.trim() } } });
      if (ok) { if (res.prError) prFailed(res.prError, reload); else reload(); return; }
      setBox({ t: 'message', title: `已改名为「${name.trim()}」`, link: res.pr ? { number: res.pr.number, url: res.pr.html_url } : undefined,
        lines: [...(res.prError ? [res.prError] : []), 'PR 合并、网站更新后刷新页面就能看到新名字。'] });
    } else if (res.status === 'invalid') fail('没有改名：', res.errors);
    else fail('没有改名', [res.message]);
  };

  // 删除方案 (not main): the file goes in one commit; this device forgets the scheme's edits and saved base, a tombstone hides
  // it until the bundle no longer has it, and the page goes to main
  const remove = async () => {
    if (!token || s.current === MAIN) return;
    setBusy('正在删除方案…'); setBox(null);
    const res = await pr((branch, client) => deleteScheme({ client, projectId: env.projectId, schemeId: s.current, name: cur.name, branch }), r => (r.status === 'done' ? r.message ?? null : null));
    setBusy(null);
    if (res.status === 'done') {
      const id = storageId(env.projectId, s.current);
      for (const k of [storageKey(id), savedKey(id)]) try { env.storage?.removeItem(k); } catch { /* ignore */ }
      const { [s.current]: _gone, ...pending } = s.index.pending;
      saveIndex({ pending, deleted: { ...s.index.deleted, [s.current]: { commitSha: res.commitSha, committerDate: res.committerDate, savedAt: Date.now(), name: cur.name, ...(res.pr ? { pr: res.pr.number } : {}) } } });
      if (res.prError) prFailed(res.prError, () => s.go(MAIN)); else s.go(MAIN);
    } else fail('没有删除方案', [res.status === 'invalid' ? res.errors[0] : res.message]);
  };

  const pick = (v: string) => {
    if (v === 'create' || v === 'rename') setBox({ t: 'name', mode: v });
    else if (v === 'delete') setBox({ t: 'delete' });
    else if (v !== s.current) s.go(v);
  };
  const count = editCount(viewer.store.edits);
  return (
    <>
      <select id="scheme" aria-label="切换方案" value={s.current} onFocus={() => redraw(n => n + 1)} onPointerDown={() => redraw(n => n + 1)}
        onChange={e => { const v = e.currentTarget.value; e.currentTarget.value = s.current; pick(v); }}>
        {s.list.map(x => <option key={x.sid} value={x.sid}>{x.name}{x.pending ? '（PR 待合并）' : ''}</option>)}
        <optgroup label={token ? '方案操作' : '方案操作（需要 GitHub token：编辑 → ⚙ 设置）'}>
          <option value="create" disabled={!token}>{ACTIONS.create}</option>
          <option value="rename" disabled={!token}>{ACTIONS.rename}</option>
          {s.current !== MAIN && <option value="delete" disabled={!token}>{ACTIONS.delete}</option>}
        </optgroup>
      </select>
      {busy && createPortal(<div id="save-busy" className="savebusy" role="status">{busy}</div>, document.body)}
      {box && createPortal(<>
        {box.t === 'name' && <NameBox key={box.mode} mode={box.mode} initial={box.mode === 'rename' ? cur.name : ''} count={count} current={cur.name}
          check={n => nameProblem(n, names(box.mode === 'rename' ? s.current : undefined))}
          onOk={n => void (box.mode === 'create' ? create(n) : rename(n))} onCancel={() => setBox(null)} />}
        {box.t === 'delete' && (
          <div id="schemebox" className="savebox" role="dialog" aria-label="删除方案">
            <b>删除方案「{cur.name}」？</b>
            <ul>
              <li>会在 GitHub 上提交删除这个方案的文件（进 PR，合并后生效；主方案和其他方案不受影响）。</li>
              {count > 0 && <li id="scheme-delete-edits">这台设备上这个方案的 {count} 处未保存改动也会丢失。</li>}
            </ul>
            <div className="sbtns">
              <Btn id="scheme-delete-ok" onClick={() => void remove()}>删除</Btn>
              <Btn id="scheme-cancel" onClick={() => setBox(null)}>取消</Btn>
            </div>
          </div>
        )}
        {box.t === 'conflicts' && <ConflictBox conflicts={box.conflicts} onDownload={() => void downloadEdits(splitEdits(viewer.store.edits, box.conflicts).only, env.projectId, s.current)}
          onSaveRest={() => void create(box.name, box.conflicts)} onCancel={() => setBox(null)} />}
        {box.t === 'message' && (
          <div id="schemebox" className={'savebox' + (box.bad ? ' bad' : '')} role="dialog" aria-label={box.title}>
            <b id="scheme-msg">{box.title}</b>
            {box.link && <div id="scheme-pr">已提交到 <PrLink pr={box.link} />，合并后生效</div>}
            {box.lines?.length ? <ul>{box.lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : null}
            <div className="sbtns"><Btn id="schemebox-close" onClick={() => { setBox(null); box.after?.(); }}>知道了</Btn></div>
          </div>
        )}
      </>, document.body)}
    </>
  );
}

/** the READ_ONLY build's scheme dropdown: switching only (no 方案操作, no token read) */
export function SchemeSwitch({ s }: { s: SchemeEnv }) {
  return (
    <select id="scheme" aria-label="切换方案" value={s.current} onChange={e => { const v = e.currentTarget.value; e.currentTarget.value = s.current; if (v !== s.current) s.go(v); }}>
      {s.list.map(x => <option key={x.sid} value={x.sid}>{x.name}</option>)}
    </select>
  );
}

/** the name dialog of 另存为新方案 / 改名 */
function NameBox({ mode, initial, count, current, check, onOk, onCancel }: { mode: 'create' | 'rename'; initial: string; count: number; current: string; check: (n: string) => string | null; onOk: (n: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const ok = () => { const p = check(name); if (p) setErr(p); else onOk(name.trim()); };
  const info: ReactNode = mode === 'create'
    ? <div className="muted">复制「{current}」{count ? <>和它的 <b>{count}</b> 处未保存改动</> : null}，在 GitHub 上存成一个新方案（提交到 PR，合并后生效），然后打开它。{count ? <>「{current}」恢复到已保存的版本。</> : null}</div>
    : <div className="muted">新名字会提交到 GitHub 的 PR，合并后生效。</div>;
  return (
    <div id="schemebox" className="savebox" role="dialog" aria-label={mode === 'create' ? '另存为新方案' : '方案改名'}>
      <b>{mode === 'create' ? '另存为新方案' : `给「${current}」改名`}</b>
      {info}
      <input id="scheme-name" type="text" autoFocus maxLength={60} placeholder="方案名，例如：沙发靠窗" value={name}
        onChange={e => { setName(e.target.value); setErr(null); }} onKeyDown={e => { if (e.key === 'Enter') ok(); }} />
      {err && <div id="scheme-name-error" className="warn">{err}</div>}
      <div className="sbtns">
        <Btn id="scheme-ok" onClick={ok}>{mode === 'create' ? '创建' : '改名'}</Btn>
        <Btn id="scheme-cancel" onClick={onCancel}>取消</Btn>
      </div>
    </div>
  );
}

/** in the notes box: the autosaved edits of a scheme that could not be opened, with 下载改动 and 丢弃 */
export function OrphanEdits({ o, projectId }: { o: Orphan; projectId: string }) {
  const [gone, setGone] = useState(false);
  if (gone) return null;
  return (
    <div id="orphan-edits">
      这台设备上还有方案「{o.name ?? o.sid}」的 {editCount(o.edits)} 处未保存改动。可以下载下来发给设计师，或者丢弃。
      <div className="sbtns">
        <Btn id="orphan-download" onClick={() => void downloadEdits(o.edits, projectId, o.sid)}>下载改动</Btn>
        <Btn id="orphan-discard" onClick={() => { o.discard(); setGone(true); }}>丢弃</Btn>
      </div>
    </div>
  );
}
