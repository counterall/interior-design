// The commit this bundle was built from (vite.config.ts `define`; also written to dist/version.json). Empty strings when the
// build had no git (then a saved base always counts as newer than the bundle until it expires, src/save/savedBase.ts).
declare const __BUILD_SHA__: string;
declare const __BUILD_DATE__: string;

export interface BuildInfo { sha: string; date: string }
export const BUILD: BuildInfo = {
  sha: typeof __BUILD_SHA__ === 'string' ? __BUILD_SHA__ : '',
  date: typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '',
};
