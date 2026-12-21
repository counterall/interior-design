// #64: docs/design.md must not point at files that are gone. Every `backticked` text in it that looks like a repo path must exist.
// The matcher (repoPaths) is deliberately simple:
//   1. take every inline code span (`…`) of the Markdown;
//   2. skip spans with whitespace or a placeholder / pattern character (< > * { } [ ] ? = ( ) :), e.g. `projects/<id>/`,
//      `src/*.ts`, `npm run apply-edits <file>`, `editor/<projectId>`;
//   3. keep spans that contain a "/" or end in a file extension (.ts .tsx .mjs .js .json .md .html .yml);
//   4. keep only those whose first segment is an entry at the top of the repo (so `counterall.github.io` or a URL path is
//      not taken for a repo path). dist/ and node_modules/ are not repo files and never count.
// Paths the old plan named but that were never built (section 7, "Plan vs built") are listed in NOT_BUILT: they are
// skipped by the existence check and must stay absent (if one is built, update the doc and this list).
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const DOC = 'docs/design.md';
const NOT_BUILT = ['src/engine/', 'src/scene/', 'src/store/', 'src/storage/', 'src/soft/', 'scripts/', 'e2e/', 'assets/*.glb'];

const EXT = /\.(ts|tsx|mjs|js|json|md|html|yml)$/;
const SKIP = /[\s<>*{}[\]?=():]/;
const NOT_REPO = new Set(['dist', 'node_modules']);

function topLevel(dir: string): Set<string> {
  return new Set(fs.readdirSync(dir).filter((n) => !NOT_REPO.has(n)));
}

/** the backticked repo paths of a Markdown text (rules above) */
function repoPaths(md: string, top: Set<string>): string[] {
  const spans = [...md.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
  return spans.filter((s) => !SKIP.test(s) && (s.includes('/') || EXT.test(s)) && top.has(s.split('/')[0]));
}

describe('repoPaths matcher', () => {
  const top = new Set(['src', 'docs', 'README.md', 'package.json']);
  it('keeps path-like spans under a top-level entry and skips the rest', () => {
    const md = [
      'See `src/viewer.ts`, `docs/` and `package.json`; also `README.md`.',
      'Placeholders `projects/<id>/`, `src/*.ts`, `editor/<projectId>`; commands `npm run apply-edits <file>`;',
      'not repo paths: `counterall.github.io`, `viewer.frame()`, `useSyncExternalStore`, `vars.READ_ONLY`, `?soft`, `dist/version.json`.',
    ].join('\n');
    expect(repoPaths(md, top)).toEqual(['src/viewer.ts', 'docs/', 'package.json', 'README.md']);
  });

  it('a missing path is reported (the check can fail)', () => {
    const md = 'Old code in `src/nope/gone.ts`, kept `src/viewer.ts`.';
    const missing = repoPaths(md, topLevel(root)).filter((p) => !fs.existsSync(path.join(root, p)));
    expect(missing).toEqual(['src/nope/gone.ts']);
  });
});

describe(DOC, () => {
  const md = fs.readFileSync(path.join(root, DOC), 'utf8');
  const found = repoPaths(md, topLevel(root));

  it('names some repo paths (the matcher still works on the doc)', () => {
    expect(found.length).toBeGreaterThan(20);
    expect(found).toContain('src/viewer.ts');
  });

  it('every backticked repo path exists', () => {
    const missing = found.filter((p) => !NOT_BUILT.includes(p) && !fs.existsSync(path.join(root, p)));
    expect(missing).toEqual([]);
  });

  it('the planned-but-not-built paths are still absent', () => {
    const built = NOT_BUILT.filter((p) => !p.includes('*') && fs.existsSync(path.join(root, p)));
    expect(built).toEqual([]);
  });
});
