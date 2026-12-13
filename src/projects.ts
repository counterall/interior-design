// Every house in the repo: projects/<id>/{project,house,furniture}.json + the shared catalog/, bundled eagerly by Vite (one
// import.meta.glob, so the project is chosen synchronously and main.tsx stays non-async). Adding a project = adding a folder
// (docs/new-house.md); check.ts validates every folder and requires exactly one project with "default": true.
// Also used by the unit tests (projects['aoyuan-loft']). pickProject() is pure: it never reads `location` itself.
import ikea from '../catalog/ikea.json';
import prefabs from '../catalog/prefabs.json';
import materials from '../catalog/materials.json';
import type { Catalog, ProjectFiles } from './project';

export const catalog = { ikea, prefabs, materials } as unknown as Catalog;

const FILES = import.meta.glob<unknown>('../projects/*/{project,house,furniture}.json', { eager: true, import: 'default' });

/** project id (= folder name) -> its files */
export const projects: Record<string, ProjectFiles> = {};
for (const [p, v] of Object.entries(FILES)) {
  const [, id, kind] = /projects\/([^/]+)\/(project|house|furniture)\.json$/.exec(p)!;
  ((projects[id] ??= {} as ProjectFiles) as unknown as Record<string, unknown>)[kind] = v;
}
// 多方案: the other furniture layouts, projects/<id>/schemes/<sid>.json (src/schemes.ts)
const SCHEMES = import.meta.glob<unknown>('../projects/*/schemes/*.json', { eager: true, import: 'default' });
for (const id of Object.keys(projects)) projects[id].schemes = {};
for (const [p, v] of Object.entries(SCHEMES)) {
  const [, id, sid] = /projects\/([^/]+)\/schemes\/([^/]+)\.json$/.exec(p)!;
  if (projects[id]) projects[id].schemes![sid] = v as ProjectFiles['furniture'];
}

export interface Picked { id: string; files: ProjectFiles; /** why the asked-for project was not opened */ note?: string }

/** the project the default URL opens: the one with "default": true (check.ts requires exactly one), else the first id */
export function defaultProjectId(all: Record<string, ProjectFiles>): string {
  const ids = Object.keys(all).sort();
  if (!ids.length) throw new Error('no projects');
  return ids.find(id => all[id].project.default) ?? ids[0];
}

/** chooses the project from the page's query string: ?p=<id> opens that project (hidden ones too); no ?p opens the default;
 *  an unknown id opens the default with a note. There is no "last used" memory, so a hidden example never becomes the default */
export function pickProject(search: string, all: Record<string, ProjectFiles>): Picked {
  const want = new URLSearchParams(search).get('p'), def = defaultProjectId(all);
  if (want && Object.hasOwn(all, want)) return { id: want, files: all[want] };
  const files = all[def];
  return want ? { id: def, files, note: `没有找到项目「${want}」，已打开「${files.project.name}」` } : { id: def, files };
}

/** projects the switcher lists: not hidden, the default first, then by name */
export function switcherProjects(all: Record<string, ProjectFiles>): { id: string; name: string }[] {
  return Object.entries(all).filter(([, f]) => !f.project.hidden)
    .sort(([a, fa], [b, fb]) => (fb.project.default ? 1 : 0) - (fa.project.default ? 1 : 0) || fa.project.name.localeCompare(fb.project.name) || a.localeCompare(b))
    .map(([id, f]) => ({ id, name: f.project.name }));
}

/** the URL of another project: same page and other query parameters (e.g. ?soft), ?p=<id>, no ?s (schemes belong to a project)
 *  and no hash (walk spots and item ids differ between projects) */
export function projectUrl(loc: { pathname: string; search: string }, id: string): string {
  const q = new URLSearchParams(loc.search);
  q.set('p', id);
  q.delete('s');
  return loc.pathname + '?' + q.toString();
}
