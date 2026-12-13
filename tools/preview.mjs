// Serve a built dist/ with `vite preview` in this process and run fn(url) against it, so the server and the browser
// test share one command (in a sandbox every command has its own network). A target that is already an http(s) URL is used as is.
// url ends with the Vite base, e.g. http://127.0.0.1:4317/interior-design/
import { preview } from 'vite';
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
