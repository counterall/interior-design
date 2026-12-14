// 保存到 GitHub UI (phase 4a): the edit bar's 保存 / 下载改动 / ⚙ buttons with their dialogs (token settings, conflicts, errors),
// and the status banner shown after the reload that follows a save: 已提交到 PR #n (issue #46: saves go to the editor branch
// and a PR, src/save/pr.ts), or for an old save without a PR the deploy status. The dialogs are portalled to <body>: the edit bar
// has a transform, which would make their position: fixed relative to the bar. Logic lives in src/save/ (github.ts, save.ts,
// savedBase.ts, device.ts); this file only wires it to the viewer and the DOM. Buttons are at least 44 px (touch).
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Viewer } from '../viewer';
import { storageKey, type StorageLike } from '../edit/store';
import { ACTIONS_URL, REPO, github, type FetchLike } from '../save/github';
import { saveEdits, splitEdits, type Conflict } from '../save/save';
import { editorBranch, prUrl, viaPr } from '../save/pr';
import { MAIN, storageId } from '../schemes';
import { watchDeploy, writeSavedBase, type DeployState, type SavedBase } from '../save/savedBase';
import { downloadEdits, forgetToken, getToken, setToken } from '../save/device';
import type { Edits } from '../edit/edits';

/** what the save UI needs from the page (main.tsx); tests leave it out (no save buttons then) */
export interface SaveEnv {
  projectId: string;
  /** the project's name, for the PR title (编辑器保存：<name>) */
  projectName: string;
  /** the open scheme (多方案, default main): 保存 writes its file, 下载改动 names it; its storage id keys the autosave / saved base */
  schemeId?: string;
  schemeName?: string;
  storage: StorageLike | null;
  /** the saved base main.tsx loaded (a save happened and the site is not updated yet), for the deploy banner */
  saved: SavedBase | null;
  /** URL of the site's version.json */
  versionUrl: string;
  /** the open PR this device's last saves went to (main.tsx, from the saved base / scheme index and the PR states): the banner */
  pr?: OpenPr;
  fetchFn?: FetchLike;
  reload?: () => void;
}

export const DOCS_URL = `https://github.com/${REPO.owner}/${REPO.repo}/blob/main/docs/editor.md`;

export function Btn({ onClick, children, disabled, id, title }: { onClick: () => void; children: ReactNode; disabled?: boolean; id?: string; title?: string }) {
  return <button type="button" id={id} disabled={disabled} title={title} onClick={e => { onClick(); e.currentTarget.blur(); }}>{children}</button>;
}

/** mergeable: GitHub's mergeable_state when known ('dirty' / 'behind' -> the Update branch hint) */
export interface OpenPr { number: number; url?: string; mergeable?: string | null }

type Box =
  | { t: 'settings'; msg?: string; ok?: boolean }
  | { t: 'conflicts'; conflicts: Conflict[] }
  | { t: 'message'; title: string; lines?: string[]; bad?: boolean; link?: OpenPr; after?: () => void };

/** 「PR #n」 linking to the PR */
export function PrLink({ pr }: { pr: OpenPr }) {
  return <a className="prlink" href={pr.url || prUrl(pr.number)} target="_blank" rel="noreferrer">PR #{pr.number}</a>;
}

/** 保存 (edit mode, unsaved edits) · 下载改动 (unsaved edits) · ⚙ (edit mode), inside the edit bar's first row */
export function SaveButtons({ viewer, env, edit, dragging }: { viewer: Viewer; env: SaveEnv; edit: boolean; dragging: boolean }) {
  const st = useSyncExternalStore(viewer.store.subscribe, viewer.store.getSnapshot);
  const [box, setBox] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);

  const sid = env.schemeId ?? MAIN, sto = storageId(env.projectId, sid);
  const download = (e: Edits = viewer.store.edits) => { void downloadEdits(e, env.projectId, sid); };
  // while a save runs, the page is covered (no drags, taps, undo or leaving the editor) and keys are swallowed: an edit made
  // meanwhile would not be in the commit and the reload would wipe it
  useEffect(() => {
    if (!busy) return;
    const stop = (e: KeyboardEvent) => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('keydown', stop, true);
    return () => window.removeEventListener('keydown', stop, true);
  }, [busy]);
  const save = async (skipConflicts?: Conflict[]) => {
    const token = getToken(env.storage);
    if (!token) { setBox({ t: 'settings', msg: '先设置 GitHub token，才能保存到仓库（没有 token 可以用「下载改动」发给设计师）' }); return; }
    setBusy(true); setBox(null);
    const before = viewer.store.edits;
    const client = github(token, env.fetchFn);
    const res = await viaPr({ client, projectId: env.projectId, projectName: env.projectName },
      branch => saveEdits({ client, projectId: env.projectId, schemeId: sid, schemeName: env.schemeName, edits: before, names: viewer.nameMap(), skipConflicts, branch }),
      r => (r.status === 'saved' ? r.message : null));
    const changed = viewer.store.edits !== before; // edited during the save anyway (should not happen: the page is covered)
    setBusy(false);
    const reload = env.reload ?? (() => location.reload());
    if (res.status === 'saved') {
      const pr = res.pr ? { pr: res.pr.number } : {};
      const ok = env.storage && writeSavedBase(env.storage, sto, { furniture: res.furniture, commitSha: res.commitSha, committerDate: res.committerDate, savedAt: Date.now(), branch: editorBranch(env.projectId), ...pr });
      if (ok) {
        // the edits are in the commit: clear them and load the page again from the saved base (same code path as a normal load).
        // Edits made during the save stay: reconcile keeps those that still fit the saved base and notes the rest
        if (!changed) try { env.storage!.removeItem(storageKey(sto)); } catch { /* reconcile drops them on load anyway */ }
        // committed, but the PR is missing: say so first, reload when the box closes
        if (res.prError) { setBox({ t: 'message', bad: true, title: `已提交到分支 ${editorBranch(env.projectId)}，但没有 PR`, lines: [res.prError], after: reload }); return; }
        reload();
        return;
      }
      if (!changed) viewer.discardAll();
      setBox({ t: 'message', title: `已提交（${res.count} 处改动）`, link: res.pr ? { number: res.pr.number, url: res.pr.html_url } : undefined,
        lines: [...(res.prError ? [res.prError] : []), '这个浏览器不能本地存储：PR 合并、网站更新后刷新页面就能看到。'] });
    } else if (res.status === 'nothing' && res.dropped) {
      if (!changed) viewer.discardAll();
      setBox({ t: 'message', title: '没有保存', lines: ['冲突的改动已按你的选择丢弃，没有其他可保存的改动。'] });
    } else if (res.status === 'nothing') {
      // the repo already has them (e.g. saved before, deploy pending): keep them so the plan does not jump back; once the site
      // has the commit they are dropped silently on load
      setBox({ t: 'message', title: res.pr ? '这些改动已经在 PR 里了' : '仓库里已经有这些改动了', link: res.pr ? { number: res.pr.number, url: res.pr.html_url } : undefined,
        lines: [...(res.prError ? [res.prError] : []), '不需要再保存。PR 合并、网站更新后刷新页面，这些未保存改动会自动消失。'] });
    } else if (res.status === 'conflicts') setBox({ t: 'conflicts', conflicts: res.conflicts });
    else if (res.status === 'invalid') setBox({ t: 'message', bad: true, title: '改动没有通过检查，没有保存：', lines: [...res.errors.slice(0, 10), ...(res.errors.length > 10 ? [`…另 ${res.errors.length - 10} 条`] : [])] });
    else if (res.kind === 'token') setBox({ t: 'settings', msg: res.message, ok: false });
    else setBox({ t: 'message', bad: true, title: '没有保存', lines: [res.message] });
  };

  return (
    <>
      {edit && st.count > 0 && <Btn id="save" disabled={dragging || busy} title="保存到 GitHub" onClick={() => void save()}>{busy ? '保存中…' : '保存'}</Btn>}
      {st.count > 0 && <Btn id="download-changes" disabled={dragging} title="下载改动文件，发给设计师" onClick={() => download()}>下载改动</Btn>}
      {edit && <Btn id="save-settings" disabled={busy} title="保存设置" onClick={() => setBox({ t: 'settings' })}>⚙ 设置</Btn>}
      {busy && createPortal(<div id="save-busy" className="savebusy" role="status">正在保存到 GitHub…</div>, document.body)}
      {box && createPortal(<>
      {box?.t === 'settings' && <SettingsBox env={env} msg={box.msg} ok={box.ok} onClose={() => setBox(null)} />}
      {box?.t === 'conflicts' && <ConflictBox conflicts={box.conflicts} onDownload={() => download(splitEdits(viewer.store.edits, box.conflicts).only)}
        onSaveRest={() => void save(box.conflicts)} onCancel={() => setBox(null)} />}
      {box?.t === 'message' && (
        <div id="savebox" className={'savebox' + (box.bad ? ' bad' : '')} role="dialog" aria-label={box.title}>
          <b id="save-msg">{box.title}</b>
          {box.link && <div id="save-pr">已提交到 <PrLink pr={box.link} />，合并后生效</div>}
          {box.lines?.length ? <ul>{box.lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : null}
          <div className="sbtns"><Btn id="savebox-close" onClick={() => { setBox(null); box.after?.(); }}>知道了</Btn></div>
        </div>
      )}
      </>, document.body)}
    </>
  );
}

/** the conflict dialog of 保存 and 另存为新方案: the conflicting entries, 下载冲突的改动, 只保存其余 (the rest is saved, these are dropped) */
export function ConflictBox({ conflicts, onDownload, onSaveRest, onCancel }: { conflicts: Conflict[]; onDownload: () => void; onSaveRest: () => void; onCancel: () => void }) {
  return (
    <div id="savebox" className="savebox" role="dialog" aria-label="保存冲突">
      <b>有 {conflicts.length} 处改动和仓库里的新版本冲突：</b>
      <ul id="conflict-list">{conflicts.map(c => <li key={c.kind + c.id}>{c.text}</li>)}</ul>
      <div className="muted">只保存其余的改动后，这些冲突的改动会被丢弃。需要的话先「下载冲突的改动」发给设计师。</div>
      <div className="sbtns">
        <Btn id="conflict-download" onClick={onDownload}>下载冲突的改动</Btn>
        <Btn id="conflict-save-rest" onClick={onSaveRest}>只保存其余</Btn>
        <Btn id="conflict-cancel" onClick={onCancel}>取消</Btn>
      </div>
    </div>
  );
}

/** ⚙ 保存设置: paste a fine-grained token (checked with GET /repos/{o}/{r}), stored on this device; 忘记 token */
function SettingsBox({ env, msg, ok, onClose }: { env: SaveEnv; msg?: string; ok?: boolean; onClose: () => void }) {
  const [has, setHas] = useState(() => !!getToken(env.storage));
  const [text, setText] = useState('');
  const [status, setStatus] = useState<{ msg: string; ok?: boolean } | null>(msg ? { msg, ok } : null);
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    const token = text.trim();
    if (!token) { setStatus({ msg: '请先粘贴 token', ok: false }); return; }
    setBusy(true); setStatus({ msg: '检查 token…' });
    try {
      await github(token, env.fetchFn).verify();
      if (!setToken(env.storage, token)) { setStatus({ msg: '浏览器不允许本地存储，token 存不下来', ok: false }); return; }
      setHas(true); setText(''); setStatus({ msg: '✓ token 有效，已保存在这台设备上（写权限和 PR 权限在第一次保存时检查）', ok: true });
    } catch (e) { setStatus({ msg: (e as Error).message, ok: false }); } finally { setBusy(false); }
  };
  return (
    <div id="save-settings-box" className="savebox" role="dialog" aria-label="保存设置">
      <b>保存设置</b>
      <div className="muted">「保存」会把改动提交到 GitHub 仓库 {REPO.owner}/{REPO.repo} 的分支 {editorBranch(env.projectId)}，并开一个合并到 {REPO.branch} 的 PR；在 GitHub 上合并 PR 后才生效。需要一个只授权这个仓库的 fine-grained token（Contents 和 Pull requests 都选 Read and write，设好有效期）。<a href={DOCS_URL} target="_blank" rel="noreferrer">怎么创建 token</a></div>
      <div id="token-state">{has ? '这台设备已保存 token。' : '这台设备还没有 token。'}</div>
      <input id="token-input" type="password" autoComplete="off" spellCheck={false} placeholder="粘贴 github_pat_…" value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') void verify(); }} />
      {status && <div id="token-status" className={status.ok === false ? 'warn' : status.ok ? 'good' : undefined}>{status.msg}</div>}
      <div className="sbtns">
        <Btn id="token-save" disabled={busy} onClick={() => void verify()}>{busy ? '检查中…' : '保存 token'}</Btn>
        {has && <Btn id="token-forget" disabled={busy} onClick={() => { forgetToken(env.storage); setHas(false); setStatus({ msg: '已从这台设备删除 token' }); }}>忘记 token</Btn>}
        <Btn id="settings-close" onClick={onClose}>关闭</Btn>
      </div>
    </div>
  );
}

const DEPLOY_TEXT: Record<DeployState, string> = { pending: '已保存 · 网站更新中…', live: '已上线 ✓', failed: '网站还没更新，可能部署失败' };
/** the banner: 已提交到 PR #n while this device's saves wait in an open PR (PrStatus), else for an old save without a PR (from
 *  before issue #46): 已保存 · 网站更新中… -> 已上线 ✓ (version.json shows the commit), or after 10 min a failure note */
export function DeployStatus({ env }: { env: SaveEnv }) {
  if (env.pr) return <PrStatus env={env} pr={env.pr} />;
  if (env.saved?.branch !== undefined) return <BranchStatus branch={env.saved.branch} />;
  return <OldDeployStatus env={env} />;
}

/** a save committed to the editor branch whose PR could not be created: no deploy polling (the commit is not on main) */
function BranchStatus({ branch }: { branch: string }) {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <div id="deploy-status" className="pr">
      <span>已提交到分支 {branch}，还没有 PR（下次保存时会再试创建）</span>
      <button type="button" aria-label="关闭" onClick={() => setHidden(true)}>✕</button>
    </div>
  );
}

/** mergeable_state values that need GitHub's Update branch (dirty: conflicts, behind: main moved on) */
export const needsUpdate = (m: string | null | undefined) => m === 'dirty' || m === 'behind';
/** 已提交到 PR #n · 合并后生效, with a hint when the PR must be updated first. GitHub computes mergeable_state lazily: when it is
 *  not known yet the PR is asked for again (at most 3 times, 3 s apart; needs the token). A PR found merged or closed meanwhile
 *  hides the banner (the next load sorts the saved version out) */
export function PrStatus({ env, pr, retryMs = 3000 }: { env: SaveEnv; pr: OpenPr; retryMs?: number }) {
  const [mergeable, setMergeable] = useState(pr.mergeable ?? null);
  const [tries, setTries] = useState(0);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (hidden || (mergeable && mergeable !== 'unknown')) return;
    const token = getToken(env.storage);
    if (!token || tries >= 3) return;
    const t = setTimeout(() => {
      github(token, env.fetchFn).getPr(pr.number).then(p => {
        if (p.state !== 'open') setHidden(true);
        else setMergeable(p.mergeable_state ?? 'unknown');
      }, () => { /* try again */ }).finally(() => setTries(n => n + 1));
    }, retryMs);
    return () => clearTimeout(t);
  }, [mergeable, tries, hidden, env, pr.number, retryMs]);
  if (hidden) return null;
  return (
    <div id="deploy-status" className="pr">
      <span>已提交到 <PrLink pr={pr} /> · 合并后生效</span>
      {needsUpdate(mergeable) && <span id="pr-update" className="warn">main 有了新的提交：请在 PR 页面点「Update branch」（有冲突时按 GitHub 的提示解决）</span>}
      <button type="button" aria-label="关闭" onClick={() => setHidden(true)}>✕</button>
    </div>
  );
}

function OldDeployStatus({ env }: { env: SaveEnv }) {
  const [state, setState] = useState<DeployState | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!env.saved || env.saved.pr !== undefined || env.saved.branch !== undefined) return;
    return watchDeploy(env.saved, { url: env.versionUrl, fetchFn: env.fetchFn, onState: setState });
  }, [env]);
  useEffect(() => { if (state === 'live') { const t = setTimeout(() => setHidden(true), 8000); return () => clearTimeout(t); } }, [state]);
  if (!state || hidden) return null;
  return (
    <div id="deploy-status" className={state}>
      <span>{DEPLOY_TEXT[state]}</span>
      {state === 'failed' && <a href={ACTIONS_URL} target="_blank" rel="noreferrer">查看 GitHub Actions</a>}
      <button type="button" aria-label="关闭" onClick={() => setHidden(true)}>✕</button>
    </div>
  );
}
