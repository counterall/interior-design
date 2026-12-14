// #45: the tests do not depend on the live editor-saved data. tests/loft.ts redirects projects/<id>/furniture.json to the frozen
// fixture and drops schemes; tools/preview.mjs fixtureTree() (the E2E fixture site) lays the fixture furniture over a copy of
// the repo and removes every projects/*/schemes/; siteArgs() picks the fixture site unless a site is given.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { projects } from '../src/projects';
import { FIXTURE_PROJECTS, dataPath, fixtureProject, readData, root } from './loft';
// @ts-expect-error tools/preview.mjs is plain JS (no declarations)
import * as previewMjs from '../tools/preview.mjs';

const preview = previewMjs as {
  fixtureTree: (name?: string) => string;
  siteArgs: (args: string[], name?: string) => Promise<{ target: string; out?: string; dataRoot: string; fixture: boolean }>;
};
const fixtureFile = (id: string) => path.join(root, 'tests/fixtures/projects', id, 'furniture.json');

describe('tests/loft.ts redirect', () => {
  it('FIXTURE_PROJECTS = the projects with a fixture = every project folder', () => {
    const fixtures = fs.readdirSync(path.join(root, 'tests/fixtures/projects')).sort();
    expect([...FIXTURE_PROJECTS].sort()).toEqual(fixtures);
    expect(fs.readdirSync(path.join(root, 'projects')).sort()).toEqual(fixtures); // a new project needs a fixture too
  });

  it.each(FIXTURE_PROJECTS)('dataPath sends only %s furniture.json to the fixture', id => {
    expect(dataPath(`projects/${id}/furniture.json`)).toBe(fixtureFile(id));
    for (const f of ['house.json', 'project.json', 'schemes/x.json']) expect(dataPath(`projects/${id}/${f}`)).toBe(path.join(root, 'projects', id, f));
    expect(dataPath('catalog/ikea.json')).toBe(path.join(root, 'catalog/ikea.json'));
    expect(readData(`projects/${id}/furniture.json`)).toBe(fs.readFileSync(fixtureFile(id), 'utf8'));
  });

  it('dataPath does not redirect lookalike paths', () => {
    expect(dataPath('projects/other/furniture.json')).toBe(path.join(root, 'projects/other/furniture.json'));
    expect(dataPath('xprojects/aoyuan-loft/furniture.json')).toBe(path.join(root, 'xprojects/aoyuan-loft/furniture.json'));
    expect(dataPath('projects/aoyuan-loft/furniture.json.bak')).toBe(path.join(root, 'projects/aoyuan-loft/furniture.json.bak'));
  });

  it.each(FIXTURE_PROJECTS)('fixtureProject(%s): fixture furniture, no schemes, live house + project', id => {
    const p = fixtureProject(id);
    expect(p.furniture).toEqual(JSON.parse(fs.readFileSync(fixtureFile(id), 'utf8')));
    expect(p.schemes).toEqual({});
    expect(p.house).toBe(projects[id].house);
    expect(p.project).toBe(projects[id].project);
  });
});

describe('tools/preview.mjs fixtureTree', () => {
  let tree = '';
  const EDITED = { $schema: '../../schema/furniture.schema.json', schemaVersion: 1, items: [] };
  beforeAll(() => {
    // simulate an editor save in the copied live data (furniture edit + a scheme) before fixtureTree lays the fixtures over it
    const real = fs.cpSync;
    const spy = vi.spyOn(fs, 'cpSync').mockImplementation((src, dest, opts) => {
      real(src, dest, opts);
      for (const id of FIXTURE_PROJECTS) {
        fs.writeFileSync(path.join(String(dest), 'projects', id, 'furniture.json'), JSON.stringify(EDITED));
        fs.mkdirSync(path.join(String(dest), 'projects', id, 'schemes'), { recursive: true });
        fs.writeFileSync(path.join(String(dest), 'projects', id, 'schemes', 'b.json'), JSON.stringify(EDITED));
      }
    });
    try { tree = preview.fixtureTree('fixtures-test'); } finally { spy.mockRestore(); }
  });
  afterAll(() => { if (tree) fs.rmSync(tree, { recursive: true, force: true }); });

  it('is a temp copy without .git, dist*, shots, .github, .claude; node_modules symlinked', () => {
    expect(tree.startsWith(path.resolve(process.env.TMPDIR || os.tmpdir()))).toBe(true);
    for (const skip of ['.git', '.github', '.claude', 'shots', 'dist']) expect(fs.existsSync(path.join(tree, skip))).toBe(false);
    expect(fs.lstatSync(path.join(tree, 'node_modules')).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(tree, 'vite.config.ts'))).toBe(true);
  });

  it.each(FIXTURE_PROJECTS)('%s: fixture furniture over the edited live one, schemes/ removed, house + project live', id => {
    const dir = path.join(tree, 'projects', id);
    expect(fs.existsSync(path.join(dir, 'schemes'))).toBe(false);
    const text = fs.readFileSync(path.join(dir, 'furniture.json'), 'utf8');
    // same as the fixture except "$schema", which points from projects/<id>/ again (and resolves)
    expect(text).toBe(fs.readFileSync(fixtureFile(id), 'utf8').replace('"../../../../schema/', '"../../schema/'));
    const schema = (JSON.parse(text) as { $schema: string }).$schema;
    expect(schema).toBe('../../schema/furniture.schema.json');
    expect(fs.existsSync(path.resolve(dir, schema))).toBe(true);
    for (const f of ['house.json', 'project.json']) expect(fs.readFileSync(path.join(dir, f), 'utf8')).toBe(fs.readFileSync(path.join(root, 'projects', id, f), 'utf8'));
  });
});

describe('tools/preview.mjs siteArgs: an explicit site keeps the live data', () => {
  it('a URL', async () => {
    expect(await preview.siteArgs(['http://127.0.0.1:1/x/', 'shots'])).toEqual({ target: 'http://127.0.0.1:1/x/', out: 'shots', dataRoot: root, fixture: false });
  });
  it('a directory with an index.html', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
    try {
      fs.writeFileSync(path.join(d, 'index.html'), '<!doctype html>');
      expect(await preview.siteArgs([d])).toEqual({ target: d, out: undefined, dataRoot: root, fixture: false });
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
});
