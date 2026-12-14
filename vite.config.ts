/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'child_process';
import { parseReadOnly } from './src/buildInfo.ts';

// Build info (phase 4a): the bundle knows the commit it was built from, so after a GitHub save the page can tell whether the
// site already has the saved furniture.json (src/save/savedBase.ts) and poll dist/version.json until the deploy is live.
// GITHUB_SHA in Actions (a depth-1 checkout is enough for both), else git; empty when there is no git (the saved base then
// counts as newer than the bundle until it expires).
const git = (...args: string[]) => { try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
// READ_ONLY (issue #43): a view-only build. From the shell or CI env only (not .env files); Pages gets it from the repo-level
// Actions variable vars.READ_ONLY (.github/workflows/pages.yml)
// (never under vitest: the unit tests cover the editable code even with READ_ONLY exported in the shell)
const READ_ONLY = parseReadOnly(process.env.READ_ONLY);
const BUILD = { sha: process.env.GITHUB_SHA || git('rev-parse', 'HEAD'), date: git('log', '-1', '--format=%cI'), readOnly: READ_ONLY };

/** emits dist/version.json = { sha, date, readOnly } (polled with cache: 'no-store' after a save) */
const versionJson = (): Plugin => ({
  name: 'version-json',
  apply: 'build',
  buildStart() { console.log(`READ_ONLY: ${READ_ONLY ? 'read-only build (view only)' : 'editable build'}`); },
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(BUILD) + '\n' }); },
});

// GitHub Pages serves the site from https://<user>.github.io/interior-design/
export default defineConfig({
  base: '/interior-design/',
  plugins: [react(), versionJson()],
  define: { __BUILD_SHA__: JSON.stringify(BUILD.sha), __BUILD_DATE__: JSON.stringify(BUILD.date), __READ_ONLY__: JSON.stringify(READ_ONLY && !process.env.VITEST) },
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
  test: { include: ['tests/**/*.test.{ts,tsx}'], environment: 'node' },
});
