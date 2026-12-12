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
