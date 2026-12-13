// Scaffold a new house: projects/<id>/{project,house,furniture}.json that `npm run check` accepts at once (docs/new-house.md).
//   npm run new-project -- <id> [--name "…"] [--floors 1|2] [--size <W>x<D>] [--root <dir>]
//   (the "--" matters: without it npm takes --name / --floors / --size / --root as its own options)
// The house is a placeholder box: a floor slab per level, 4 shell walls (an entry door gap in the z = D wall), views all / f1
// (+ f2), a walk spot "entry" with a label and an empty plan2d. Replace it from the floor plan by hand. The id must be kebab-case
// (the schema's rule) and the folder must not exist; both are checked before anything is written. The first project in a root
// becomes the default one. --root: a repo-like folder (default this repo), used by the unit test.
import fs from 'fs';
import path from 'path';
import { formatJson } from '../src/format.ts';

export const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/; // = Id in src/schema.ts (a unit test compares them)

export interface NewProjectOpts { id: string; name?: string; floors?: 1 | 2; W?: number; D?: number }

const r2 = (v: number) => Math.round(v * 1000) / 1000;

/** the three files of a new project (as values; the caller formats them) */
export function scaffold({ id, name = id, floors = 2, W = 6, D = 5 }: NewProjectOpts, isDefault: boolean) {
  const two = floors === 2, F2 = 2.9, H1 = two ? F2 : 2.8, H2 = 2.7, t = 0.12;
  const doorX: [number, number] = [r2(Math.max(0.2, W / 2 - 0.45)), r2(Math.min(W - 0.2, W / 2 + 0.45))], doorH = 2.1;
  const shell = (h: number, door: boolean) => [
    { t: 'wall', x: [-t, 0], y: [0, h], z: [0, D], n: [-1, 0, 0] },
    { t: 'wall', x: [W, r2(W + t)], y: [0, h], z: [0, D], n: [1, 0, 0] },
    { t: 'wall', x: [-t, r2(W + t)], y: [0, h], z: [-t, 0], n: [0, 0, -1] },
    ...(door
      ? [
        { t: 'wall', x: [-t, doorX[0]], y: [0, h], z: [D, r2(D + t)], n: [0, 0, 1] },
        { t: 'wall', x: [doorX[1], r2(W + t)], y: [0, h], z: [D, r2(D + t)], n: [0, 0, 1] },
        { t: 'wall', x: doorX, y: [doorH, h], z: [D, r2(D + t)], n: [0, 0, 1] },
      ]
      : [{ t: 'wall', x: [-t, r2(W + t)], y: [0, h], z: [D, r2(D + t)], n: [0, 0, 1] }]),
  ];
  const slab = (lv: 1 | 2) => ({
    id: `floor-${lv}f`, name: `${lv}F 地面`, level: lv, pick: false,
    parts: [{ t: 'box', x: [0, W], y: [lv === 1 ? -0.1 : -0.15, 0], z: [0, D], mat: 'woodFloor', cast: false }],
  });
  const view = (y: number) => ({ p: [r2(W / 2 + W + 4), r2(y + 6 + D / 2), r2(D + 6)], t: [r2(W / 2), r2(y + 0.6), r2(D / 2)] });
  const project = { $schema: '../../schema/project.schema.json', schemaVersion: 1, id, name, currency: 'CNY', ...(isDefault ? { default: true } : {}) };
  const house = {
    $schema: '../../schema/house.schema.json', schemaVersion: 1,
    meta: { title: `${name} · 3D 方案`, description: '新项目：外墙、门和视角都是占位，请按平面图修改 house.json（见 docs/new-house.md）。', units: 'metres' },
    levels: floors,
    dims: two ? { W, D, F2, CEIL1: r2(F2 - 0.15), CEIL2: H2, TOP: r2(F2 + H2) } : { W, D, CEIL1: H1, TOP: H1 },
    views: two ? { all: view(F2 / 2), f1: view(0), f2: view(F2) } : { all: view(0), f1: view(0) },
    plan2d: {},
    walkSpots: { entry: { x: r2((doorX[0] + doorX[1]) / 2), z: r2(Math.max(0.3, D - 0.6)), level: 1, yaw: 0, pitch: -0.05, label: '入户' } },
    items: [
      slab(1),
      { id: 'shell-1f', name: '1F 外墙 + 入户门洞', level: 1, pick: false, parts: shell(H1, true) },
      ...(two ? [slab(2), { id: 'shell-2f', name: '2F 外墙', level: 2, pick: false, parts: shell(H2, false) }] : []),
    ],
  };
  const furniture = { $schema: '../../schema/furniture.schema.json', schemaVersion: 1, items: [] };
  return { project, house, furniture };
}

/** writes projects/<id>/ under root; throws (nothing written) on a bad id, bad options or an existing folder */
export function newProject(root: string, o: NewProjectOpts): string {
  if (!ID_RE.test(o.id)) throw new Error(`"${o.id}" is not a valid id: use kebab-case (lower-case letters, digits and "-"), e.g. "helsinki-flat"`);
  if (o.floors !== undefined && o.floors !== 1 && o.floors !== 2) throw new Error('--floors must be 1 or 2');
  for (const v of [o.W, o.D]) if (v !== undefined && !(v > 1 && v < 100)) throw new Error('--size must be like 6x5 (metres, each between 1 and 100)');
  const projects = path.join(root, 'projects'), dir = path.join(projects, o.id);
  if (fs.existsSync(dir)) throw new Error(`${path.relative(root, dir)} already exists`);
  const first = !fs.existsSync(projects) || !fs.readdirSync(projects).some(d => fs.existsSync(path.join(projects, d, 'project.json')));
  const files = scaffold(o, first);
  fs.mkdirSync(dir, { recursive: true });
  for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, `${k}.json`), formatJson(v));
  return dir;
}

// run as a script (not when the unit test imports it); import.meta.main needs Node 24, engines allows 22.18
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2), opt = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
  const OPTS = ['--name', '--floors', '--size', '--root'];
  const usage = 'usage: npm run new-project -- <id> [--name "…"] [--floors 1|2] [--size <W>x<D>] [--root <dir>]';
  try {
    // npm without "--" takes these flags as its own config (npm_config_<flag>); --name even takes its value with it
    const swallowed = ['name', 'floors', 'size', 'root'].filter(k => process.env[`npm_config_${k}`] !== undefined);
    if (swallowed.length) throw new Error(`npm took --${swallowed.join(', --')} as its own option: run it as "npm run new-project -- <id> …"\n${usage}`);
    const unknown = args.filter(a => a.startsWith('--') && !OPTS.includes(a));
    if (unknown.length) throw new Error(`unknown option ${unknown.join(' ')}\n${usage}`);
    for (const o of OPTS) { const i = args.indexOf(o); if (i >= 0 && (i + 1 >= args.length || args[i + 1].startsWith('--'))) throw new Error(`${o} needs a value\n${usage}`); }
    // one positional argument: a stray value (npm swallowed its --flag: run as "npm run new-project -- …") is an error, never ignored
    const pos = args.filter((a, i) => !a.startsWith('--') && !OPTS.includes(args[i - 1]));
    if (pos.length !== 1) throw new Error(pos.length ? `expected one id, got: ${pos.join(' ')} (with npm, put "--" before the arguments)\n${usage}` : usage);
    const id = pos[0];
    const size = opt('--size'), m = size === undefined ? null : /^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(size);
    if (size !== undefined && !m) throw new Error('--size must be like 6x5 (metres)');
    const floors = opt('--floors') === undefined ? undefined : Number(opt('--floors')) as 1 | 2;
    const root = path.resolve(opt('--root') ?? path.join(import.meta.dirname, '..'));
    const dir = newProject(root, { id, name: opt('--name'), floors, ...(m ? { W: +m[1], D: +m[2] } : {}) });
    console.log(`wrote ${path.relative(root, dir)}/{project,house,furniture}.json; next: npm run check, then edit house.json (docs/new-house.md)`);
  } catch (e) {
    console.error('new-project: ' + (e as Error).message);
    process.exit(1);
  }
}
