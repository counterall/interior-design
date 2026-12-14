// Per-device bits of the GitHub save (phase 4a): the token in localStorage, and 下载改动 (the Edits v2 JSON as a file, for people
// without a GitHub token; the agent applies it with `npm run apply-edits <file>`).
import type { StorageLike } from '../edit/store.ts';
import { toFile, type Edits } from '../edit/edits.ts';
import { formatJson } from '../format.ts';

/** one token per device and site (not per project: it is for the repo) */
export const TOKEN_KEY = 'interior-design:github-token';
export function getToken(s: StorageLike | null): string | null { try { return s?.getItem(TOKEN_KEY) || null; } catch { return null; } }
export function setToken(s: StorageLike | null, token: string): boolean { try { if (!s) return false; s.setItem(TOKEN_KEY, token); return true; } catch { return false; } }
export function forgetToken(s: StorageLike | null): void { try { s?.removeItem(TOKEN_KEY); } catch { /* ignore */ } }

const p2 = (n: number) => String(n).padStart(2, '0');
/** <projectId>[-<sid>]-改动-YYYYMMDD-HHmm.json (local time; the main scheme has no sid part) */
export function editsFileName(projectId: string, d: Date, scheme = 'main'): string {
  return `${projectId}${scheme === 'main' ? '' : '-' + scheme}-改动-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.json`;
}
/** the file's text: the Edits v2 JSON with the scheme id (what 复制改动 ends with, and what apply-edits reads) */
export const editsFileText = (e: Edits, scheme = 'main') => formatJson(toFile(e, scheme));

/** 下载改动: the share sheet where it can share files (iOS: save to Files / send in a chat), else an <a download> */
export async function downloadEdits(e: Edits, projectId: string, scheme = 'main', now = new Date()): Promise<void> {
  const name = editsFileName(projectId, now, scheme), text = editsFileText(e, scheme);
  const file = typeof File === 'function' ? new File([text], name, { type: 'application/json' }) : null;
  if (file && typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] }) && navigator.share) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (err) {
      if ((err as Error)?.name === 'AbortError') return; // the user closed the share sheet
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
