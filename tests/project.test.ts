import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { SCHEMAS, PART_TYPES, jsonSchemas, FurnitureFile, HouseFile, IkeaCatalog } from '../src/schema';
import { buyText, composeLayout, type Catalog, type ProjectFiles } from '../src/project';
import { crossCheck, BUILDER_MATERIALS } from '../src/validate';
import { formatJson } from '../src/format';
import { FIXTURE_PROJECTS, files, catalog, fixtureProject, layout } from './loft';
import { projects } from '../src/projects';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const json = (dir: string) => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.json')).map(f => `${dir}/${f}`);
const DATA_FILES = [...json('catalog'), ...fs.readdirSync(path.join(root, 'projects'), { withFileTypes: true }).filter(d => d.isDirectory()).flatMap(d => json(`projects/${d.name}`)),
  ...FIXTURE_PROJECTS.map(id => `tests/fixtures/projects/${id}/furniture.json`)]; // the frozen test furniture (#45) too
const KIND: Record<string, keyof typeof SCHEMAS> = { 'ikea.json': 'ikea', 'prefabs.json': 'prefabs', 'materials.json': 'materials', 'project.json': 'project', 'house.json': 'house', 'furniture.json': 'furniture' };

const HOUSE_IDS = ['floor-1f', 'slab-2f', 'roof', 'shell-1f', 'shell-2f', 'ac-room-1f', 'ac-room-2f', 'kitchen', 'bathroom', 'shaft-1f', 'shaft-2f', 'ac-1f', 'ac-2f',
  'stair-extras', 'void-railing-2f', 'chandelier', 'bedroom-wall', 'bedroom-pier', 'radiator-1f', 'radiator-bedroom', 'radiator-2f', 'bedroom-beam',
  'corridor-pillar', 'corridor-beam-2f', 'storage-beam-2f', 'recess'];

describe('schemas (zod)', () => {
  it('accept every committed data file', () => {
    for (const rel of DATA_FILES) {
      const r = SCHEMAS[KIND[path.basename(rel)]].safeParse(JSON.parse(read(rel)));
      expect(r.success, `${rel}: ${r.error?.issues.map(i => i.path.join('.') + ' ' + i.message).join('; ')}`).toBe(true);
    }
  });
  const furn = (item: Record<string, unknown>) => FurnitureFile.safeParse({ schemaVersion: 1, items: [{ id: 'x', name: 'X', level: 1, pos: [0, 0], parts: [{ t: 'box' }], ...item }] });
  it('furniture: a valid minimal item passes, "$schema" is allowed', () => {
    expect(furn({}).success).toBe(true);
    expect(FurnitureFile.safeParse({ $schema: '../../schema/furniture.schema.json', schemaVersion: 1, items: [] }).success).toBe(true);
  });
  it.each([
    ['no pos', { pos: undefined }],
    ['no level', { level: undefined }],
    ['level 3', { level: 3 }],
    ['unknown part type', { parts: [{ t: 'blob' }] }],
    ['neither prefab nor parts', { parts: undefined }],
    ['non-kebab id', { id: 'Big Sofa' }],
    ['a typo field', { rotZ: 90 }],
    ['a house-only group', { group: 'stair' }],
    ['buy qty 0', { buy: [{ product: 'p', qty: 0 }] }],
    ['buy qty 1.5', { buy: [{ product: 'p', qty: 1.5 }] }],
    ['unknown buy status', { buy: [{ product: 'p', status: 'maybe' }] }],
    ['a pos with 3 numbers', { pos: [0, 0, 0] }],
    ['a label without at', { label: { text: 'A' } }],
  ])('furniture rejects %s', (_, item) => expect(furn(item).success).toBe(false));
  it('rejects another schemaVersion and unknown top-level keys', () => {
    expect(FurnitureFile.safeParse({ schemaVersion: 2, items: [] }).success).toBe(false);
    expect(IkeaCatalog.safeParse({ schemaVersion: 1, products: [], prices: {} }).success).toBe(false);
    expect(IkeaCatalog.safeParse({ schemaVersion: 1, products: [{ id: 'a', name: 'A', price: 9 }] }).success).toBe(false);
  });
  it('house: items may omit pos; walk spots and dims are checked', () => {
    const h = clone(files.house) as Record<string, any>;
    h.items = [{ id: 'wall-x', parts: [{ t: 'box' }] }];
    expect(HouseFile.safeParse(h).success).toBe(true);
    expect(HouseFile.safeParse({ ...h, dims: { W: 3.4 } }).success).toBe(false);
    expect(HouseFile.safeParse({ ...h, walkSpots: { a: { x: 1, z: 1, level: 1, yaw: 0 } } }).success).toBe(false);
  });
  it('PART_TYPES matches the part builders in builder.ts', () => {
    const src = read('src/three/builder.ts');
    const body = src.slice(src.indexOf('const PARTS'), src.indexOf('function addParts'));
    const names = [...body.matchAll(/^ {4}(\w+)\(ctx, p\)/gm)].map(m => m[1]);
    expect([...names].sort()).toEqual([...PART_TYPES].sort());
  });
  it('schema/*.schema.json are current (npm run schema)', () => {
    for (const [kind, s] of Object.entries(jsonSchemas())) expect(read(`schema/${kind}.schema.json`), kind).toBe(formatJson(s));
  });
});

describe('project files (aoyuan-loft)', () => {
  it('live data: house holds exactly the 26 fixed items; every live furniture item has an origin (no furniture count: the editor saves change it)', () => {
    const live = projects['aoyuan-loft'];
    expect(live.house.items.map(i => i.id).sort()).toEqual([...HOUSE_IDS].sort());
    for (const it of live.furniture.items) expect(it.pos, it.id).toHaveLength(2);
    for (const s of Object.values(live.schemes ?? {})) for (const it of s.items) expect(it.pos, it.id).toHaveLength(2);
  });
  it('fixture furniture (tests/fixtures, frozen at a163577): 37 items, every one with an origin', () => {
    expect(files.furniture.items).toHaveLength(37); // 2c: entry-mirror split out of entry
    for (const it of files.furniture.items) expect(it.pos, it.id).toHaveLength(2);
    expect(files.furniture.items.find(i => i.id === 'recess-mirror')).toMatchObject({ level: 2, buy: [{ product: 'nissedal-mirror-black-40x150' }] });
    expect(files.house.items.find(i => i.id === 'recess')?.buy).toBeUndefined();
  });
  it('pick:false on exactly the items the old PICK_SKIP regex matched (incl. bedroom-wall-lamps)', () => {
    const OLD = /^(floor-1f|slab|shell|roof|ac-room|void-railing|stair-extras|chandelier|bedroom-wall|bathroom$|shaft|recess$|nook-wall)/;
    for (const it of layout.items) expect(it.pick === false, it.id).toBe(OLD.test(it.id)); // recess-mirror is new and pickable (recess$ never matched it)
    expect(layout.items.find(i => i.id === 'bedroom-wall-lamps')?.pick).toBe(false);
    expect(layout.items.find(i => i.id === 'kitchen')?.pick).toBeUndefined();
  });
  it.each(FIXTURE_PROJECTS)('the %s furniture fixture passes the cross-file checks against the live house + catalog', id => {
    const errs: string[] = [];
    crossCheck(fixtureProject(id), catalog, `tests/fixtures/projects/${id}`, e => errs.push(e));
    expect(errs, `${errs.join('; ')}\nThe frozen test furniture no longer matches the live catalog/house (a product, prefab or material was removed or renamed?). Update tests/fixtures/projects/${id}/furniture.json by hand (README "Tests and live data").`).toEqual([]);
  });
});

describe('composeLayout', () => {
  it('house items first, then furniture; catalog materials + prefabs; no file metadata', () => {
    expect(layout.items.map(i => i.id)).toEqual([...files.house.items, ...files.furniture.items].map(i => i.id));
    expect(Object.keys(layout.materials)).toHaveLength(62);  // +4 for the #49 kitchen (stainless, silverGrey, chrome, washerGlass), +1 rugLightGrey (#51), +1 hydrangeaLilac (#54), +2 rugWarmGrey + rugGreyDark (#60), +4 cushionOchre + cushionOrange + beddingButter + vaseGrey (#62), +2 sofaCharcoal + beddingCharcoal (#66 深色版)
    expect(Object.keys(layout.prefabs!)).toEqual(['lisabo-chair', 'kallax-2x2-doors', 'pax-100', 'ac-split', 'silverhojden-50x70', 'pugg-clock']);
    expect(layout).not.toHaveProperty('schemaVersion');
    expect(layout).not.toHaveProperty('$schema');
    expect(layout.walkSpots).toBe(files.house.walkSpots);
  });
  it('regenerates the ikea display strings from buy + catalog', () => {
    const ikea = (id: string) => layout.items.find(i => i.id === id)?.ikea;
    expect(ikea('kallax-1')).toEqual(['KALLAX 搁架 带门 77×77']);
    expect(ikea('dining-table')).toEqual(['LISABO 桌 88×78', 'FRÖSVI 折叠椅 ×2（收在梯下柜）']);
    expect(ikea('storage')).toContain('IVAR 搁架组合 83+42×179×50（侧板 ×3）');
    expect(ikea('music')).toBeUndefined();
  });
  it('buyText: name, size, ×qty only above 1, note in （）', () => {
    expect(buyText({ product: 'a' }, { id: 'a', name: 'LACK 茶几' })).toBe('LACK 茶几');
    expect(buyText({ product: 'a', qty: 1 }, { id: 'a', name: 'MALM 床', size: '180×200' })).toBe('MALM 床 180×200');
    expect(buyText({ product: 'a', qty: 3, note: '备用' }, { id: 'a', name: 'SAMLA', size: '22 L' })).toBe('SAMLA 22 L ×3（备用）');
  });
  it('house materials override the catalog; an unknown product fails', () => {
    const house = { ...clone(files.house), materials: { oak: { color: '#000000' }, extra: { color: '#ffffff' } } };
    const l = composeLayout({ ...files, house }, catalog);
    expect(l.materials.oak.color).toBe('#000000');
    expect(l.materials.extra.color).toBe('#ffffff');
    expect(catalog.materials.materials.oak.color).not.toBe('#000000');
    const furniture = { ...files.furniture, items: [{ ...files.furniture.items[0], buy: [{ product: 'nope' }] }] };
    expect(() => composeLayout({ ...files, furniture }, catalog)).toThrow(/item entry: unknown product "nope"/);
  });
});

describe('crossCheck', () => {
  const run = (proj: ProjectFiles, cat: Catalog = catalog) => { const e: string[] = []; crossCheck(proj, cat, 'p', m => e.push(m)); return e; };
  const withItem = (it: Record<string, unknown>) => ({ ...files, furniture: { ...files.furniture, items: [...files.furniture.items, { id: 'x', name: 'X', level: 1, pos: [0, 0], ...it }] } }) as ProjectFiles;
  it('finds unknown products, prefabs and materials (mat, poster frame, vars, stairs)', () => {
    expect(run(withItem({ buy: [{ product: 'nope' }], parts: [{ t: 'box', mat: 'oak' }] }))).toEqual(['p: item x: unknown product "nope"']);
    expect(run(withItem({ prefab: 'nope' }))).toEqual(['p: item x: unknown prefab "nope"']);
    expect(run(withItem({ parts: [{ t: 'box', mat: 'nope' }] }))).toEqual(['p: item x: unknown material "nope"']);
    expect(run(withItem({ parts: [{ t: 'poster', frame: 'gold' }] }))).toEqual(['p: item x: unknown material "gold"']);
    expect(run(withItem({ parts: [{ t: 'box', mat: '$wood' }] }))).toEqual(['p: item x: material "$wood" has no vars entry']);
    expect(run(withItem({ vars: { wood: 'teak' }, parts: [{ t: 'box', mat: '$wood' }] }))).toEqual(['p: item x: unknown material "teak"']);
    const house = clone(files.house); house.stairs!.materials = { tread: 'marble' };
    expect(run({ ...files, house })).toEqual(['p: stairs: unknown material "marble"']);
  });
  it('finds duplicate ids across house and furniture', () => {
    expect(run(withItem({ id: 'kitchen', parts: [{ t: 'box', mat: 'oak' }] }))).toEqual(['p: duplicate item id "kitchen"']);
  });
  it('requires the materials the builder uses by name, and counts them as used', () => {
    const cat = clone(catalog); delete cat.materials.materials.bulb;
    expect(run(files, cat)).toContain('p: material "bulb" is used by the builder but missing from the catalog');
    const used = crossCheck(files, catalog, 'p', () => {});
    for (const m of BUILDER_MATERIALS) expect(used.materials.has(m)).toBe(true);
    expect(used.materials.has('stone')).toBe(true); // stairs.materials.tread
    expect(used.materials.has('black')).toBe(true); // poster frame / mat
    expect(used.materials.size).toBe(49);           // door, ac, lampShade are unused today (check.ts warns)
  });
});

describe('formatJson', () => {
  it('keeps short objects/arrays on one line and breaks long ones with 2-space indent', () => {
    expect(formatJson({ a: [1, 2], b: { c: 'x' } })).toBe('{"a": [1, 2], "b": {"c": "x"}}\n');
    const long = { items: Array.from({ length: 30 }, (_, i) => i * 1000) };
    const out = formatJson(long);
    expect(out.startsWith('{\n  "items": [\n    0,\n')).toBe(true);
    expect(formatJson({ s: 'x'.repeat(200) })).toBe(`{\n  "s": "${'x'.repeat(200)}"\n}\n`);
  });
  it('writes -0 as 0, keeps key order, skips undefined, rejects non-finite numbers', () => {
    expect(formatJson({ b: -0, a: undefined, c: [1.45, 0.1 + 0.2] })).toBe('{"b": 0, "c": [1.45, 0.30000000000000004]}\n');
    expect(() => formatJson({ a: NaN })).toThrow(/non-finite/);
  });
  it('is idempotent and stable on every data and schema file (package.json and tsconfig excluded)', () => {
    const rels = [...DATA_FILES, ...fs.readdirSync(path.join(root, 'schema')).map(f => `schema/${f}`)];
    for (const rel of rels) {
      const txt = read(rel);
      expect(formatJson(JSON.parse(txt)), rel).toBe(txt);
      expect(formatJson(JSON.parse(formatJson(JSON.parse(txt)))), rel).toBe(txt);
    }
  });
});
