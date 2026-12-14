// Serve a built dist/ with `vite preview` in this process and run fn(url) against it, so the server and the browser
// test share one command (in a sandbox every command has its own network). A target that is already an http(s) URL is used as is.
// url ends with the Vite base, e.g. http://127.0.0.1:4317/interior-design/
import { build, preview } from 'vite';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // repo root: vite.config.ts (base path) lives there

export async function withSite(target, fn) {
  if (/^https?:\/\//.test(target)) return fn(target.endsWith('/') ? target : target + '/');
  const outDir = path.resolve(target || 'dist');
  const server = await preview({
    root, configFile: path.join(root, 'vite.config.ts'),
    logLevel: 'warn',
    build: { outDir },
    preview: { host: '127.0.0.1', port: 4300 + Math.floor(Math.random() * 600), strictPort: false, open: false },
  });
  try {
    const url = server.resolvedUrls?.local?.[0];
    if (!url) throw new Error('vite preview: no local URL');
    return await fn(url);
  } finally {
    await server.close();
  }
}

/** the E2E tools' --project <id> option (also accepts projects/<id>; default aoyuan-loft, the default project): returns the id,
 *  the other arguments, and the page query for it ("?soft&p=<id>": the software renderer, that project) */
export function projectArg(argv) {
  const i = argv.indexOf('--project');
  const id = (i >= 0 ? argv[i + 1] : 'aoyuan-loft')?.replace(/^projects\//, '').replace(/\/$/, '');
  if (!id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) { console.error('--project needs a project id, e.g. --project demo-studio'); process.exit(2); }
  return { project: id, args: i >= 0 ? argv.filter((_, j) => j !== i && j !== i + 1) : argv, query: `?soft&p=${id}` };
}

// ---- the fixture site (#45) ----
// Editor saves reach main through a PR (editor/<id>, #46) that Kan merges, so the E2E tools must not depend on the live projects/*/furniture.json
// or schemes/ (their checks use fixed ids and positions). By default they build the site from a temp copy of this repo with
// the frozen test furniture (tests/fixtures/projects/<id>/furniture.json) laid over projects/<id>/ and every projects/*/schemes/
// removed; house, project and catalog stay as they are (the same split as the unit tests, tests/loft.ts).

/** a temp copy of the repo (no .git, dist*, shots, node_modules: symlinked) with the fixture furniture and no schemes; returns
 *  its path. It is removed when the process exits */
export function fixtureTree(name = 'e2e') {
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), `${name}-`));
  process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  process.once('SIGINT', () => process.exit(130)); // Ctrl-C: still run the exit cleanup
  const SKIP = new Set(['node_modules', '.git', '.github', '.claude', 'shots']);
  fs.cpSync(root, tmp, { recursive: true, filter: src => { const top = path.relative(root, src).split(path.sep)[0]; return !SKIP.has(top) && !top.startsWith('dist'); } });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
  const fixtures = path.join(root, 'tests/fixtures/projects');
  for (const id of fs.readdirSync(path.join(tmp, 'projects'))) {
    fs.rmSync(path.join(tmp, 'projects', id, 'schemes'), { recursive: true, force: true });
    const fx = path.join(fixtures, id, 'furniture.json');
    // "$schema" back to the projects/<id>/ relative path (the fixture's points from tests/fixtures/projects/<id>/)
    if (fs.existsSync(fx)) fs.writeFileSync(path.join(tmp, 'projects', id, 'furniture.json'), fs.readFileSync(fx, 'utf8').replace('"../../../../schema/', '"../../schema/'));
  }
  return tmp;
}

/** builds a site (editable: READ_ONLY unset) from `tree` (a repo-like folder, e.g. fixtureTree()) into <tree>/dist */
export async function buildTree(tree, env = {}) {
  const keys = ['READ_ONLY', ...Object.keys(env)], prev = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  delete process.env.READ_ONLY;
  Object.assign(process.env, env);
  const outDir = path.join(tree, 'dist');
  try { await build({ root: tree, configFile: path.join(tree, 'vite.config.ts'), logLevel: 'warn', build: { outDir, emptyOutDir: true } }); }
  finally { for (const k of keys) if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  return outDir;
}

/** fixtureTree() + buildTree(): returns { tree, dist } */
export async function buildFixtureSite(name) {
  const tree = fixtureTree(name);
  return { tree, dist: await buildTree(tree) };
}

/** the E2E tools' positional arguments [<dist dir | site URL>] [screenshot dir]. An explicit site (a URL, or a directory with an
 *  index.html) keeps the old behaviour: that site, data files read from this repo (live). Anything else (no argument, or just a
 *  screenshot dir) builds the fixture site; then `dataRoot` is the fixture tree, where the tools read the data files the site was
 *  built from. Returns { target, out, dataRoot, fixture } */
export async function siteArgs(args, name = 'e2e') {
  const [first, ...rest] = args;
  const explicit = first !== undefined && (/^https?:\/\//.test(first) || fs.existsSync(path.join(path.resolve(first), 'index.html')));
  if (explicit) return { target: first, out: rest[0], dataRoot: root, fixture: false };
  if (first !== undefined && /^dist/.test(path.basename(path.resolve(first)))) {
    console.error(`${first}: no index.html (build it first, or leave the dist argument out to test the fixture site)`); process.exit(2);
  }
  console.log('building the fixture site (tests/fixtures furniture, no schemes; pass a dist dir or URL to test that site instead)');
  const { tree, dist } = await buildFixtureSite(name);
  return { target: dist, out: first, dataRoot: tree, fixture: true };
}
