// Phase 5 (多项目): choosing the project (?p, default, hidden, unknown), the switcher list and URL, ?soft parsing, check.ts's
// default rule, one-floor houses (crossCheck / checkLevels, the builder), and the new-project scaffold (tools/new-project.ts).
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as THREE from 'three';
import { catalog, defaultProjectId, pickProject, projectUrl, projects, switcherProjects } from '../src/projects';
import { composeLayout, type ProjectFiles } from '../src/project';
import { SCHEMAS } from '../src/schema';
import { checkLevels, crossCheck } from '../src/validate';
import { buildLayout } from '../src/three/builder';
import { ProjectSwitcher, spotButtons, wantSoft } from '../src/ui/App';
import { floorInfo, floorProblem } from '../src/edit/model';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { ID_RE, newProject, scaffold } from '../tools/new-project';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const makeLabel = () => { const s = new THREE.Sprite(); s.userData.base = s.scale.clone(); return s; };
const proj = (id: string, over: Partial<ProjectFiles['project']> = {}): ProjectFiles => ({ ...clone(projects['demo-studio']), project: { ...projects['demo-studio'].project, id, name: id, hidden: undefined, ...over } });
/** a repo-like temp folder: the real catalog + the given projects */
const tempRoot = (name: string, ps: Record<string, ProjectFiles['project']>) => {
  const r = path.join(tmp, name);
  fs.cpSync(path.join(root, 'catalog'), path.join(r, 'catalog'), { recursive: true });
  for (const [id, p] of Object.entries(ps)) {
    const d = path.join(r, 'projects', id);
    fs.mkdirSync(d, { recursive: true });
    for (const k of ['house', 'furniture']) fs.copyFileSync(path.join(root, 'projects/demo-studio', `${k}.json`), path.join(d, `${k}.json`));
    fs.writeFileSync(path.join(d, 'project.json'), JSON.stringify(p));
  }
  return r;
};
const check = (r: string) => { const x = spawnSync(process.execPath, ['check.ts', '--root', r], { cwd: root, encoding: 'utf8' }); return { code: x.status, out: x.stdout + x.stderr }; };

describe('the bundled projects (src/projects.ts)', () => {
  it('every projects/<id>/ folder is loaded with its three files, keyed by its id', () => {
    const dirs = fs.readdirSync(path.join(root, 'projects')).sort();
    expect(Object.keys(projects).sort()).toEqual(dirs);
    for (const [id, f] of Object.entries(projects)) {
      expect(f.project.id).toBe(id);
      expect(Array.isArray(f.house.items) && Array.isArray(f.furniture.items)).toBe(true);
    }
  });
  it('aoyuan-loft is the default; demo-studio is hidden and one-floor', () => {
    expect(defaultProjectId(projects)).toBe('aoyuan-loft');
    expect(projects['demo-studio'].project.hidden).toBe(true);
    expect(projects['demo-studio'].house.levels).toBe(1);
  });
});

describe('pickProject', () => {
  const all = { a: proj('a', { default: true }), b: proj('b'), h: proj('h', { hidden: true }) };
  it('no ?p: the default project, no note', () => {
    expect(pickProject('', all)).toMatchObject({ id: 'a' });
    expect(pickProject('', all).note).toBeUndefined();
    expect(pickProject('?soft', all).id).toBe('a');
  });
  it('?p=<id> opens that project, hidden ones too', () => {
    expect(pickProject('?p=b', all).id).toBe('b');
    expect(pickProject('?soft&p=h', all)).toMatchObject({ id: 'h', files: all.h });
  });
  it('an unknown id opens the default project with a note naming the id', () => {
    const r = pickProject('?p=nope', all);
    expect(r.id).toBe('a');
    expect(r.note).toContain('nope');
    expect(pickProject('?p=constructor', all).id).toBe('a'); // not an inherited property
  });
  it('an empty ?p= is no ?p: the default project, no note', () => {
    expect(pickProject('?p=', all)).toMatchObject({ id: 'a' });
    expect(pickProject('?p=', all).note).toBeUndefined();
  });
  it('ids are exact: ?p=B does not open b', () => {
    expect(pickProject('?p=B', all)).toMatchObject({ id: 'a', note: expect.stringContaining('B') });
  });
  it('without a default project (check.ts rejects that), the first id', () => {
    expect(pickProject('', { y: proj('y'), x: proj('x') }).id).toBe('x');
  });
});

describe('switcher', () => {
  const all = { z: proj('z', { name: 'Z 房' }), a: proj('a', { name: 'Y 房' }), d: proj('d', { name: 'X 房', default: true }), h: proj('h', { hidden: true }) };
  it('lists the projects that are not hidden: the default first, then by name', () => {
    expect(switcherProjects(all)).toEqual([{ id: 'd', name: 'X 房' }, { id: 'a', name: 'Y 房' }, { id: 'z', name: 'Z 房' }]);
  });
  it('the repo today lists one project (demo-studio is hidden), so there is no dropdown', () => {
    expect(switcherProjects(projects).map(p => p.id)).toEqual(['aoyuan-loft']);
  });
  it('the dropdown lists the projects by name with the open one selected', () => {
    const html = renderToStaticMarkup(createElement(ProjectSwitcher, { s: { current: 'b', projects: [{ id: 'a', name: 'A 房' }, { id: 'b', name: 'B 房' }], go: () => {} } }));
    expect(html).toContain('id="project"');
    expect(html).toMatch(/<option value="a">A 房<\/option><option value="b" selected="">B 房<\/option>/);
    expect(html).not.toContain('隐藏');
  });
  it('a hidden open project is not listed: an unlisted placeholder is the value', () => {
    const html = renderToStaticMarkup(createElement(ProjectSwitcher, { s: { current: 'demo-studio', projects: [{ id: 'a', name: 'A 房' }, { id: 'b', name: 'B 房' }], go: () => {} } }));
    expect(html).toMatch(/<option value="demo-studio" disabled="" hidden="" selected="">示例 \/ 隐藏项目<\/option>/);
    expect(html.match(/<option/g)).toHaveLength(3);
  });
  it('choosing a project calls go with its id', () => {
    const go: string[] = [];
    const el = ProjectSwitcher({ s: { current: 'a', projects: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], go: id => go.push(id) } }) as unknown as { props: { onChange: (e: unknown) => void } };
    el.props.onChange({ currentTarget: { value: 'b' } });
    expect(go).toEqual(['b']);
  });
  it('projectUrl: same path, other parameters kept, ?p replaced, no hash', () => {
    expect(projectUrl({ pathname: '/interior-design/', search: '?soft&p=a' }, 'b')).toBe('/interior-design/?soft=&p=b');
    expect(projectUrl({ pathname: '/x/', search: '' }, 'demo-studio')).toBe('/x/?p=demo-studio');
  });
});

describe('loft-specific UI comes from the data', () => {
  it('walk buttons: the labelled spots in file order; the loft keeps its 14 buttons of before', () => {
    expect(spotButtons({ b: { x: 0, z: 0, level: 1, yaw: 0, pitch: 0, label: 'B' }, a: { x: 0, z: 0, level: 1, yaw: 0, pitch: 0 }, c: { x: 0, z: 0, level: 1, yaw: 0, pitch: 0, label: 'C' } }))
      .toEqual([['b', 'B'], ['c', 'C']]);
    expect(spotButtons(projects['aoyuan-loft'].house.walkSpots)).toEqual([
      ['entry', '入户'], ['living', '餐厅看客厅'], ['corridor', '2F 走廊'], ['nook', '读书角'], ['seat', '坐在 POÄNG 上'], ['bedroom', '卧室'],
      ['sofawall', '看沙发墙'], ['bedview', '床上看对面墙'], ['dining', '看餐桌'], ['mirror', '看穿衣镜'], ['bedwindow', '卧室窗角暖气片'],
      ['pillar', '走廊柱 + 画墙'], ['shoes', '看鞋柜 + 入户'], ['wardrobe', '衣帽区'],
    ]);
    expect(spotButtons(projects['demo-studio'].house.walkSpots).map(([k]) => k)).toEqual(['entry', 'window']);
  });
  it('the description is in house.json meta; the static <title> in index.html names no house', () => {
    expect(projects['aoyuan-loft'].house.meta?.description).toContain('IKEA');
    expect(projects['demo-studio'].house.meta?.description).toBeTruthy();
    const title = /<title>([^<]*)<\/title>/.exec(fs.readFileSync(path.join(root, 'index.html'), 'utf8'))![1];
    expect(title).not.toMatch(/Kan|Loft|西安/);
  });
});

describe('?soft', () => {
  it('is its own parameter: an id containing "soft" does not force the software renderer', () => {
    expect(wantSoft('?p=soft-x')).toBe(false);
    expect(wantSoft('?p=x-soft')).toBe(false);
    expect(wantSoft('?soft')).toBe(true);
    expect(wantSoft('?soft&p=demo-studio')).toBe(true);
    expect(wantSoft('?p=demo-studio&soft=1')).toBe(true);
  });
});

describe('check.ts: the default project', () => {
  const p = (id: string, extra: object = {}) => ({ schemaVersion: 1 as const, id, name: id, currency: 'CNY', ...extra });
  it('exactly one default passes', () => {
    const r = check(tempRoot('one', { a: p('a', { default: true }), b: p('b', { hidden: true }) }));
    expect(r.out).not.toContain('error:');
    expect(r.code).toBe(0);
  });
  it('no default is rejected', () => {
    const r = check(tempRoot('none', { a: p('a'), b: p('b') }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('exactly one project.json needs "default": true');
    expect(r.out).toContain('found none');
  });
  it('two defaults are rejected', () => {
    const r = check(tempRoot('two', { a: p('a', { default: true }), b: p('b', { default: true }) }));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/found projects\/a, projects\/b/);
  });
  it('a hidden default is rejected', () => {
    const r = check(tempRoot('hiddendef', { a: p('a', { default: true, hidden: true }) }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('the default project cannot be hidden');
  });
  it('the project id must equal its folder name', () => {
    const r = check(tempRoot('mismatch', { a: p('a', { default: true }), b: p('c') }));
    expect(r.code).toBe(1);
    expect(r.out).toContain('does not match the folder name');
  });
});

describe('one-floor houses', () => {
  const demo = () => clone(projects['demo-studio']);
  const errs = (f: ProjectFiles) => { const e: string[] = []; crossCheck(f, catalog, 'demo', m => e.push(m)); return e; };
  it('demo-studio passes', () => {
    expect(errs(demo())).toEqual([]);
    expect(SCHEMAS.house.safeParse(projects['demo-studio'].house).success).toBe(true);
  });
  it('rejects 2F dims (F2, CEIL2, D1)', () => {
    const f = demo();
    Object.assign(f.house.dims, { F2: 2.8, CEIL2: 2.4, D1: 4 });
    const e = errs(f).join('\n');
    for (const k of ['F2', 'CEIL2', 'D1']) expect(e).toContain(`has dims.${k}`);
  });
  it('rejects level-2 furniture, house items, labels, walk spots, floors["2"], stairs and views.f2', () => {
    const f = demo();
    f.furniture.items[0].level = 2;
    f.house.items[0].level = 2;
    f.house.items[1].label = { text: 'x', at: [1, 1, 1], level: 2 };
    f.house.walkSpots.up = { x: 1, z: 1, level: 2, yaw: 0, pitch: 0 };
    f.house.floors = { '2': { holes: [] } };
    f.house.stairs = { kind: 'steps', risers: 3 };
    f.house.views.f2 = f.house.views.f1;
    const e = errs(f).join('\n');
    for (const s of [`level-2 item "${f.furniture.items[0].id}"`, `level-2 item "${f.house.items[0].id}"`, 'level-2 label', 'level-2 walk spot "up"', 'floors["2"]', 'has stairs', 'has views.f2']) expect(e).toContain(s);
  });
  it('requires views.all and views.f1 (and f2 in a two-floor house)', () => {
    const f = demo();
    delete (f.house.views as Record<string, unknown>).all;
    expect(errs(f).join('\n')).toContain('views.all is missing');
    const g = demo();
    delete (g.house.views as Record<string, unknown>).f1;
    expect(errs(g).join('\n')).toContain('views.f1 is missing');
    const loft = clone(projects['aoyuan-loft']);
    delete (loft.house.views as Record<string, unknown>).f2;
    const e: string[] = []; checkLevels(loft, 'loft', m => e.push(m));
    expect(e.join('\n')).toContain('views.f2 is missing');
  });
  it('the schema: a two-floor house (levels 2 or none) needs dims.F2; a one-floor one does not', () => {
    const h = clone(projects['demo-studio'].house);
    expect(SCHEMAS.house.safeParse({ ...h, levels: 2 }).success).toBe(false);
    expect(SCHEMAS.house.safeParse({ ...h, levels: undefined }).success).toBe(false);
    expect(SCHEMAS.house.safeParse({ ...h, levels: 2, dims: { ...h.dims, F2: 2.8 } }).success).toBe(true);
  });
  it('the editor\'s off-floor note is generic: 超出楼板范围 (no 1F, no entry wall) in a one-floor house', () => {
    const r = buildLayout(composeLayout(demo(), catalog), new THREE.Scene(), { makeLabel }), f = floorInfo(r, demo().house.floors);
    expect(f.levels).toBe(1);
    const rec = r.records['sofa'];
    expect(floorProblem(rec, { pos: [3, 5.3], rotY: 0, level: 1 }, f)).toBe('超出楼板范围');
    expect(floorProblem(rec, { pos: [3, 2.5], rotY: 0, level: 1 }, f)).toBeNull();
    const loft = buildLayout(clone(composeLayout(projects['aoyuan-loft'], catalog)), new THREE.Scene(), { makeLabel });
    const fl = floorInfo(loft, projects['aoyuan-loft'].house.floors);
    const msgs = [floorProblem(loft.records['coffee-table'], { pos: [1.7, 9.2], rotY: 0, level: 1 }, fl), floorProblem(loft.records['coffee-table'], { pos: [2.4, 5.0], rotY: 0, level: 2 }, fl)];
    expect(msgs).toEqual(['超出 1F 楼板范围', '落在楼梯井 / 楼板开洞上方（这里没有楼板）']);
    expect(msgs.join()).not.toMatch(/入户墙|2F 才有/);
  });
  it('builds with levels 1; the walker never climbs to a 2F', () => {
    const r = buildLayout(composeLayout(demo(), catalog), new THREE.Scene(), { makeLabel });
    expect(r.levels).toBe(1);
    expect(r.F2).toBe(0);
    expect(r.G.f2.children).toHaveLength(0);
    expect(r.heightAt(3, 2.5, 5)).toBe(0);
    expect(r.upstairs).toBe(Infinity);
    expect(buildLayout(clone(composeLayout(projects['aoyuan-loft'], catalog)), new THREE.Scene(), { makeLabel }).upstairs).toBe(2); // the loft: 2F floor 2.8 − 0.8, as before
  });
});

describe('npm run new-project (tools/new-project.ts)', () => {
  it('the id rule is the schema\'s', () => {
    for (const id of ['a', 'a-1', 'helsinki-flat', 'A', 'a_b', '-a', 'a--b', 'a-', '']) {
      expect(ID_RE.test(id)).toBe(SCHEMAS.project.safeParse({ schemaVersion: 1, id, name: 'x', currency: 'CNY' }).success);
    }
  });
  it('writes a one-floor and a two-floor project that check.ts accepts; the first one becomes the default', () => {
    const r = path.join(tmp, 'scaffold');
    fs.cpSync(path.join(root, 'catalog'), path.join(r, 'catalog'), { recursive: true });
    newProject(r, { id: 'first-flat', name: '第一套', floors: 1 });
    newProject(r, { id: 'two-floors', floors: 2, W: 4.5, D: 9 });
    const p1 = JSON.parse(fs.readFileSync(path.join(r, 'projects/first-flat/project.json'), 'utf8'));
    const p2 = JSON.parse(fs.readFileSync(path.join(r, 'projects/two-floors/project.json'), 'utf8'));
    expect(p1).toMatchObject({ id: 'first-flat', name: '第一套', default: true });
    expect(p2.default).toBeUndefined();
    const res = check(r);
    expect(res.out).not.toContain('error:');
    expect(res.code).toBe(0);
    expect(res.out).toContain('projects/first-flat: 2 house + 0 furniture items');
    expect(res.out).toContain('projects/two-floors: 4 house + 0 furniture items');
  });
  it('the files are formatted by formatJson and the house has entry with a label, the views and an empty plan2d', () => {
    const { house } = scaffold({ id: 'x', floors: 1 }, false);
    expect(house.walkSpots.entry.label).toBeTruthy();
    expect(Object.keys(house.views).sort()).toEqual(['all', 'f1']);
    expect(Object.keys(scaffold({ id: 'x' }, false).house.views).sort()).toEqual(['all', 'f1', 'f2']);
    expect(house.plan2d).toEqual({});
    const text = fs.readFileSync(path.join(tmp, 'scaffold/projects/first-flat/house.json'), 'utf8');
    expect(text.endsWith('\n') && text.includes('\n  "items": [')).toBe(true);
  });
  it('refuses a bad id or an existing folder before writing anything', () => {
    const r = path.join(tmp, 'scaffold');
    const before = fs.readdirSync(path.join(r, 'projects')).sort();
    expect(() => newProject(r, { id: 'Bad_Id' })).toThrow(/kebab-case/);
    expect(() => newProject(r, { id: 'first-flat' })).toThrow(/already exists/);
    expect(() => newProject(r, { id: 'ok', floors: 3 as 1 })).toThrow(/--floors/);
    expect(fs.readdirSync(path.join(r, 'projects')).sort()).toEqual(before);
  });
  it('the CLI refuses stray values (npm without "--" swallows the flags), unknown options and missing values', () => {
    const r = path.join(tmp, 'scaffold');
    const run = (...a: string[]) => spawnSync(process.execPath, ['tools/new-project.ts', ...a, '--root', r], { cwd: root, encoding: 'utf8' });
    const stray = run('stray-flat', '1', '7.2x9.5');
    expect(stray.status).toBe(1);
    expect(stray.stderr).toContain('expected one id');
    expect(run('x-flat', '--floor', '1').stderr).toContain('unknown option --floor');
    expect(run('y-flat', '--name').stderr).toContain('--name needs a value');
    const npm = spawnSync(process.execPath, ['tools/new-project.ts', 'z-flat', '--root', r], { cwd: root, encoding: 'utf8', env: { ...process.env, npm_config_name: 'X Y' } });
    expect(npm.status).toBe(1);
    expect(npm.stderr).toContain('npm took --name');
    for (const id of ['stray-flat', 'x-flat', 'y-flat', 'z-flat']) expect(fs.existsSync(path.join(r, 'projects', id))).toBe(false);
  });
  it('the CLI: exit 1 with a message on a bad id, nothing written', () => {
    const r = path.join(tmp, 'scaffold');
    const x = spawnSync(process.execPath, ['tools/new-project.ts', 'Nope', '--root', r], { cwd: root, encoding: 'utf8' });
    expect(x.status).toBe(1);
    expect(x.stderr).toContain('kebab-case');
    expect(fs.existsSync(path.join(r, 'projects/Nope'))).toBe(false);
    const ok = spawnSync(process.execPath, ['tools/new-project.ts', 'cli-flat', '--floors', '1', '--size', '4x3.5', '--name', 'CLI 房', '--root', r], { cwd: root, encoding: 'utf8' });
    expect(ok.status).toBe(0);
    const h = JSON.parse(fs.readFileSync(path.join(r, 'projects/cli-flat/house.json'), 'utf8'));
    expect(h).toMatchObject({ levels: 1, dims: { W: 4, D: 3.5 } });
  });
});
