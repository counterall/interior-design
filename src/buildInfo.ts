// The commit this bundle was built from (vite.config.ts `define`; also written to dist/version.json). Empty strings when the
// build had no git (then a saved base always counts as newer than the bundle until it expires, src/save/savedBase.ts).
declare const __BUILD_SHA__: string;
declare const __BUILD_DATE__: string;
declare const __READ_ONLY__: boolean;

export interface BuildInfo { sha: string; date: string }
export const BUILD: BuildInfo = {
  sha: typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : '',
  date: typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '',
};

/** the READ_ONLY build switch (environment variable at build time, e.g. the repo-level Actions variable for GitHub Pages):
 *  `true` or `1` (any case, surrounding spaces ignored) → read-only; anything else or unset → editable */
export const parseReadOnly = (v: string | undefined | null): boolean => /^(true|1)$/i.test((v ?? '').trim());

/** a view-only build (README "GitHub Pages"): no editor, no saving, no export of changes, no localStorage. Only hides UI:
 *  the real protection against saving is the per-device GitHub token. false in Node (no define) and under vitest (vite.config.ts) */
export const READ_ONLY: boolean = typeof __READ_ONLY__ === 'boolean' ? __READ_ONLY__ : false;
