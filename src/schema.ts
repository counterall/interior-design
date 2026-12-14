// zod (v4) schemas for the data files: catalog/{ikea,prefabs,materials}.json and projects/<id>/{project,house,furniture}.json.
// Used only by check.ts, the unit tests and `npm run schema` (tools/schema.ts writes schema/*.schema.json from them);
// the browser bundle never imports this file (src/project.ts only takes its types, which are erased).
// Parts stay loosely typed: a known part type "t" plus whatever fields that builder reads (see README "Part types").
import { z } from 'zod';

const num = z.number();
const Range = z.tuple([num, num]);
const XZ = z.tuple([num, num]);
const V3 = z.tuple([num, num, num]);
const Id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'ids are kebab-case: lower-case letters, digits and "-"');
const Level = z.union([z.literal(1), z.literal(2)]);
const SchemaVersion = z.literal(1);
const SchemaRef = z.string().optional(); // "$schema": editor hint only

/** part types the builder knows (keep in sync with PARTS in src/three/builder.ts; a unit test compares them) */
export const PART_TYPES = ['box', 'seams', 'wall', 'rbox', 'cyl', 'sphere', 'rod', 'light', 'collider', 'glassPanel', 'slopedRail', 'rail', 'panelXY', 'shapeWall', 'archWindow', 'poster', 'spiralChandelier'] as const;
export const Part = z.looseObject({ t: z.enum(PART_TYPES), note: z.string().optional() });

export const Label = z.strictObject({ text: z.string(), sub: z.string().optional(), at: V3, always: z.boolean().optional(), level: Level.optional() });

export const BuyLine = z.strictObject({
  product: Id,                                         // id in catalog/ikea.json
  qty: z.int().positive().optional(),                  // default 1
  status: z.enum(['buy', 'owned']).optional(),         // default "buy"
  note: z.string().optional(),                         // shown after the product, e.g. "收在梯下柜"
});

const itemFields = {
  id: Id,
  name: z.string().optional(),
  level: Level.optional(),
  pos: XZ.optional(),        // item origin (x, z); parts and label.at are local to it
  elev: num.optional(),      // origin height above the floor (wall-mounted things)
  rotY: num.optional(),      // degrees about +y
  prefab: Id.optional(),     // parts from catalog/prefabs.json
  vars: z.record(z.string(), z.string()).optional(), // fills "$name" materials in prefab parts
  label: z.union([Label, z.array(Label)]).optional(),
  parts: z.array(Part).optional(),
  buy: z.array(BuyLine).optional(),
  note: z.string().optional(),
  pick: z.boolean().optional(),   // false: cannot be clicked in the 2D plan
};

/** fixed part of the house (shell, rooms, built-ins): absolute coordinates allowed, never draggable */
export const HouseItem = z.strictObject({ ...itemFields, group: z.enum(['f1', 'f2', 'stair', 'roof']).optional() });

/** wall-hung furniture: the local direction its face points (into the room); the 2D editor slides it along that wall only */
export const Mount = z.enum(['+x', '-x', '+z', '-z']);

/** movable furniture: always has an origin and a level. A locked item may be a label + buy lines only (entry: TJUSIG hooks) */
export const FurnitureItem = z.strictObject({ ...itemFields, name: z.string(), level: Level, pos: XZ, mount: Mount.optional(), locked: z.boolean().optional() })
  .refine(i => i.prefab || i.parts?.length || (i.locked && i.label), { message: 'a furniture item needs a prefab or parts (a locked one may have just a label)' })
  .refine(i => !(i.mount && i.locked), { message: 'a wall item (mount) cannot be locked' });

export const Material = z.looseObject({ color: z.string(), emissive: z.string().optional(), side: z.literal('double').optional(), roughness: num.optional(), metalness: num.optional() });

const Currency = z.string().regex(/^[A-Z]{3}$/);
/** a calendar date YYYY-MM-DD (priceDate) */
const IsoDate = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'dates are YYYY-MM-DD');

/** one IKEA product. price: per unit as sold, in the catalog currency (a set's price covers what priceNote says);
 *  priceDate: when the price was read (required with price); url: the product page (ikea.cn) */
export const Product = z.strictObject({
  id: Id,
  name: z.string(),
  size: z.string().optional(),
  note: z.string().optional(),
  price: z.number().nonnegative().optional(),
  priceDate: IsoDate.optional(),
  url: z.url({ protocol: /^https$/ }).optional(),
  priceNote: z.string().optional(),
}).refine(p => p.price === undefined || p.priceDate !== undefined, { message: 'a price needs its priceDate', path: ['priceDate'] })
  .refine(p => p.priceDate === undefined || p.price !== undefined, { message: 'priceDate is set but there is no price', path: ['price'] });

export const IkeaCatalog = z.strictObject({ $schema: SchemaRef, schemaVersion: SchemaVersion, currency: Currency.optional(), products: z.array(Product) });
export const PrefabCatalog = z.strictObject({ $schema: SchemaRef, schemaVersion: SchemaVersion, prefabs: z.record(Id, z.strictObject({ note: z.string().optional(), buy: z.array(BuyLine).optional(), parts: z.array(Part) })) });
export const MaterialCatalog = z.strictObject({ $schema: SchemaRef, schemaVersion: SchemaVersion, materials: z.record(z.string(), Material) });

/** budget: what the IKEA list may cost, in the project currency (the 清单 budget bar). default: the project the site opens without
 *  ?p= (check.ts requires exactly one). hidden: never listed in the project switcher, opened only via ?p=<id> (examples) */
export const ProjectFile = z.strictObject({
  $schema: SchemaRef, schemaVersion: SchemaVersion, id: Id, name: z.string(), currency: Currency, budget: z.number().nonnegative().optional(),
  default: z.boolean().optional(), hidden: z.boolean().optional(),
});

const Area = z.strictObject({ x: Range, z: Range, note: z.string().optional() });
export const HouseFile = z.strictObject({
  $schema: SchemaRef,
  schemaVersion: SchemaVersion,
  // title: page + panel title (default: the project name); description: the panel's paragraph under the title
  meta: z.looseObject({ title: z.string().optional(), description: z.string().optional() }).optional(),
  levels: Level.optional(), // number of floors (default 2); a one-floor house has no dims.F2, no level-2 content, no floor buttons
  // F2: height of the 2F floor (two-floor houses); CEIL1 / CEIL2: ceiling height above each floor (2D editor 离地 clamp)
  dims: z.strictObject({ W: num, D: num, D1: num.optional(), F2: num.optional(), CEIL1: num.optional(), CEIL2: num.optional(), TOP: num.optional() }),
  materials: z.record(z.string(), Material).optional(), // overrides / additions to catalog/materials.json
  floors: z.record(z.string(), z.strictObject({ holes: z.array(Area).optional(), raised: z.array(Area.extend({ h: num })).optional() })).optional(),
  stairs: z.looseObject({ id: Id.optional(), kind: z.enum(['dogleg', 'steps']), risers: z.int().positive(), materials: z.strictObject({ body: z.string().optional(), tread: z.string().optional() }).optional() }).optional(),
  views: z.record(z.string(), z.strictObject({ p: V3, t: V3 })),
  plan2d: z.record(z.string(), z.unknown()).optional(),
  // label: the spot gets a 漫游起点 button (buttons in file order); spots without one still work via #walk-<name>
  walkSpots: z.record(z.string(), z.strictObject({ x: num, z: num, level: Level, yaw: num, pitch: num, eye: num.optional(), label: z.string().optional() })),
  items: z.array(HouseItem),
}).refine(h => h.levels === 1 || h.dims.F2 !== undefined, { message: 'a two-floor house (levels 2, the default) needs dims.F2', path: ['dims', 'F2'] });

/** a furniture layout: the main scheme (projects/<id>/furniture.json, name optional, default "主方案") */
export const FurnitureFile = z.strictObject({ $schema: SchemaRef, schemaVersion: SchemaVersion, name: z.string().trim().min(1).optional(), items: z.array(FurnitureItem) });
/** another furniture layout of the same house (多方案): projects/<id>/schemes/<sid>.json, the same as furniture.json with a required name */
export const SchemeFile = FurnitureFile.extend({ name: z.string().trim().min(1) });

/** file kind -> schema; also the names of schema/<kind>.schema.json */
export const SCHEMAS = { ikea: IkeaCatalog, prefabs: PrefabCatalog, materials: MaterialCatalog, project: ProjectFile, house: HouseFile, furniture: FurnitureFile, scheme: SchemeFile } as const;
export type FileKind = keyof typeof SCHEMAS;

/** JSON Schema for every file kind (written to schema/<kind>.schema.json by `npm run schema`; a test checks they are current) */
export function jsonSchemas(): Record<FileKind, object> {
  return Object.fromEntries(Object.entries(SCHEMAS).map(([k, s]) => [k, { ...z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }), title: `${k}.json (schemaVersion 1)` }])) as Record<FileKind, object>;
}
