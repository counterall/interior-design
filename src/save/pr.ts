// Issue #46: the editor never writes to main. 保存 and the scheme actions (另存为 / 改名 / 删除) commit to one fixed branch per
// project, editor/<projectId>, and open a PR into main when none is open; Kan merges it on GitHub once CI is green.
//   prepareBranch (before the first commit):
//     - an open PR from the branch -> commit on top of it (same PR)
//     - else check the token may open PRs (canCreatePr: 403 -> the Pull requests permission message), then
//       - no branch -> create it at main's head
//       - the branch has no commits of its own (compare: ahead_by 0, e.g. created by a save that then failed validation, or its
//         PR was merged with a merge commit) -> move it to main's head (so it never reads an old main)
//       - the branch head is still the head of its newest PR, and that PR was merged or closed -> reset it to main's head
//         (force; the old commits are in main or were thrown away)
//       - else (commits came after the last PR, or no PR was ever opened: an earlier PR creation failed) -> reuse as it is
//   finishPr (after the commit): no open PR -> create one (title 编辑器保存：<project>, body = the commit message). A failure here
//   does not undo the commit: the result carries prError and the next action retries (the branch is reused, see above).
// Pure apart from the injected GitHub client; erasable TS with .ts import extensions.
import { GitHubError, REPO, type GitHubClient, type PullRequest } from './github.ts';
import { prState, type PrStates } from './savedBase.ts';

export const editorBranch = (projectId: string) => `editor/${projectId}`;
export const prTitle = (projectName: string) => `编辑器保存：${projectName}`;
export const prUrl = (n: number) => `https://github.com/${REPO.owner}/${REPO.repo}/pull/${n}`;

export interface Prepared {
  branch: string;
  /** the open PR the commit will join */
  pr: PullRequest | null;
  /** the reused branch already differs from main (commits from a failed PR creation): open a PR even when nothing new is committed */
  ahead: boolean;
}

export async function prepareBranch(client: GitHubClient, projectId: string): Promise<Prepared> {
  const branch = editorBranch(projectId);
  const [open] = await client.listPrs(branch, 'open');
  if (open) return { branch, pr: open, ahead: true };
  await client.canCreatePr();
  const main = await client.getRef(REPO.branch);
  if (!main) throw new GitHubError('notfound', 404, `找不到 ${REPO.branch} 分支`);
  const head = await client.getRef(branch);
  if (head === null) {
    await client.createRef(branch, main);
    return { branch, pr: null, ahead: false };
  }
  if (head === main) return { branch, pr: null, ahead: false };
  const reset = async () => { await client.resetRef(branch, main); return { branch, pr: null, ahead: false }; };
  if ((await client.compare(REPO.branch, branch)).ahead_by === 0) return reset();
  const [last] = await client.listPrs(branch, 'all');
  if (last && last.head_sha === head) return reset();
  return { branch, pr: null, ahead: true };
}

export interface PrOutcome {
  /** the PR the commit is in (the open one, or the one just created) */
  pr?: PullRequest;
  /** committed to the branch, but the PR could not be created (the next action retries) */
  prError?: string;
}

/** after the commit: the open PR, or a new one when the branch has something to merge. committed: this action made a commit */
export async function finishPr(client: GitHubClient, prep: Prepared, o: { committed: boolean; title: string; body: string }): Promise<PrOutcome> {
  if (prep.pr) return { pr: prep.pr };
  if (!o.committed && !prep.ahead) return {};
  try {
    return { pr: await client.createPr({ branch: prep.branch, title: o.title, body: o.body }) };
  } catch (e) {
    // nothing committed and nothing between the branch and main (422 "No commits between"): no PR needed
    if (!o.committed && e instanceof GitHubError && e.status === 422) return {};
    const why = e instanceof GitHubError ? e.message : String((e as Error)?.message ?? e);
    return { prError: `改动已经提交到分支 ${prep.branch}，但 PR 没有创建成功（${why}）。下次保存或方案操作时会再试，也可以在 GitHub 上手动从这个分支开 PR。` };
  }
}

type ErrorResult = { status: 'error'; message: string; kind: GitHubError['kind'] | 'unknown' };
export const errorResult = (e: unknown): ErrorResult => e instanceof GitHubError
  ? { status: 'error', kind: e.kind, message: e.message }
  : { status: 'error', kind: 'unknown', message: `保存失败：${(e as Error)?.message ?? e}` };

/**
 * One editor action through the PR flow: prepare the branch, run the action on it, then make sure the PR exists. `committed`
 * says whether the action's result made a commit, and with which message (the PR body). Errors before the commit (including
 * the PR permission check) come back as an 'error' result; nothing is committed then.
 */
export async function viaPr<R extends { status: string }>(
  o: { client: GitHubClient; projectId: string; projectName: string },
  run: (branch: string) => Promise<R>,
  committed: (r: R) => string | null,
): Promise<(R & PrOutcome) | ErrorResult> {
  let prep: Prepared;
  try { prep = await prepareBranch(o.client, o.projectId); } catch (e) { return errorResult(e); }
  const r = await run(prep.branch);
  if (r.status !== 'saved' && r.status !== 'done' && r.status !== 'nothing') return r;
  const message = committed(r);
  const out = await finishPr(o.client, prep, { committed: message !== null, title: prTitle(o.projectName), body: message ?? `分支 ${prep.branch} 上的编辑器保存` });
  return { ...r, ...out };
}

/** the states of these PRs (on load, main.tsx): one GET each, all together; a PR that fails or does not answer within `ms` is
 *  left out (unknown: savedBase falls back to the date rule) */
export async function fetchPrStates(client: GitHubClient, nums: Iterable<number>, ms = 5000): Promise<PrStates> {
  const out: PrStates = {};
  const list = [...new Set(nums)];
  if (!list.length) return out;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>(res => { timer = setTimeout(res, ms); });
  await Promise.race([
    Promise.all(list.map(n => client.getPr(n).then(p => { out[n] = prState(p); }, () => { /* unknown */ }))),
    timeout,
  ]);
  clearTimeout(timer);
  return { ...out };
}
