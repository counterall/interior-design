// Test data. The in-app editor commits furniture (projects/<id>/furniture.json, projects/<id>/schemes/) to a PR that Kan
// merges (#46), so tests must never depend on the live furniture or schemes (#45): an editor save that passes `npm run check`
// must not break `npm test`. Each project's furniture is frozen in tests/fixtures/projects/<id>/furniture.json (copied from a163577; update it
// by hand, see README "Tests and live data"); house.json, project.json and catalog/ stay live (only developer commits change them).
// readData()/dataPath() are the one redirect point for tests that read data files from disk.
import fs from 'fs';
import path from 'path';
import { catalog, projects } from '../src/projects';
import { composeLayout, type FurnitureFile, type ProjectFiles } from '../src/project';

export const root = path.resolve(import.meta.dirname, '..');
/** the projects whose furniture is frozen in tests/fixtures */
export const FIXTURE_PROJECTS = ['aoyuan-loft', 'demo-studio'] as const;
const FIXTURE_RE = new RegExp(`^projects/(${FIXTURE_PROJECTS.join('|')})/furniture\\.json$`);

/** absolute path of a repo-relative data file: projects/<fixture id>/furniture.json -> tests/fixtures/..., the rest live */
export const dataPath = (rel: string) => path.join(root, FIXTURE_RE.test(rel) ? `tests/fixtures/${rel}` : rel);
/** reads a repo-relative data file (text), with the furniture fixture redirect */
export const readData = (rel: string) => fs.readFileSync(dataPath(rel), 'utf8');

/** a project as the tests use it: live project/house, fixture furniture, no schemes */
export const fixtureProject = (id: (typeof FIXTURE_PROJECTS)[number]): ProjectFiles =>
  ({ ...projects[id], furniture: JSON.parse(readData(`projects/${id}/furniture.json`)) as FurnitureFile, schemes: {} });

/** the default project (aoyuan-loft) as the unit tests use it: its files, the shared catalog and the composed Layout */
export const files = fixtureProject('aoyuan-loft');
export const demoFiles = fixtureProject('demo-studio');
export { catalog };
export const layout = composeLayout(files, catalog);

/** copies a project into `dest` as the tests use it: live project.json + house.json, fixture furniture.json, no schemes/ */
export function copyProject(id: (typeof FIXTURE_PROJECTS)[number], dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const f of ['project.json', 'house.json', 'furniture.json']) fs.copyFileSync(dataPath(`projects/${id}/${f}`), path.join(dest, f));
}
