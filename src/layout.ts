// Types for the in-memory Layout that builder.ts, viewer.ts and Plan2D read. Since phase 1b it is not a file:
// composeLayout() in src/project.ts builds it from projects/<id>/{house,furniture}.json + catalog/ (house items first),
// regenerating `ikea` display strings from each item's `buy` lines. The file schemas are in src/schema.ts.
// Part fields differ per part type ("t"), so parts stay loosely typed here.

export type Range = [number, number];
export type XZ = [number, number];
export type V3 = [number, number, number];

/** One part of an item: `t` picks the builder in builder.ts; the other fields depend on `t`. */
export type Part = { t: string; [field: string]: any };

export interface LabelDef { text: string; sub?: string; at: V3; always?: boolean; level?: number }

export interface Item {
  id: string;
  name?: string;
  /** display strings, generated from `buy` + catalog/ikea.json by composeLayout */
  ikea?: string[];
  buy?: { product: string; qty?: number; status?: 'buy' | 'owned'; note?: string }[];
  /** false: cannot be clicked in the 2D plan */
  pick?: boolean;
  /** furniture only: fixed in the 2D editor (curtains, things that belong to other furniture) */
  locked?: boolean;
  /** furniture only: hangs on a wall facing this local direction (into the room); the 2D editor slides it along the wall */
  mount?: '+x' | '-x' | '+z' | '-z';
  /** which project file the item came from (set by composeLayout); only furniture can be moved */
  source?: 'house' | 'furniture';
  note?: string;
  level?: number;
  group?: string;
  pos?: XZ;
  elev?: number;
  rotY?: number;
  prefab?: string;
  vars?: Record<string, string>;
  label?: LabelDef | LabelDef[];
  parts?: Part[];
  [field: string]: unknown;
}

export interface MaterialDef { color: string; emissive?: string; side?: string; [field: string]: unknown }

export interface StairStep { poly: XZ[]; riser: number; under?: number; x?: Range }

export interface Stairs {
  id?: string;
  kind: 'dogleg' | 'steps';
  risers: number;
  materials?: { body?: string; tread?: string };
  steps?: StairStep[];
  // dogleg only
  lower?: { x: Range; zStart: number; treads: number; tread: number };
  winder?: { zEnd: number; steps: { x: Range; riser: number }[] };
  upper?: { x: Range; zEnd: number; treads: number };
  [field: string]: unknown;
}

export interface View { p: V3; t: V3 }

/** label: text of the spot's 漫游起点 button (spots without one have no button) */
export interface WalkSpot { x: number; z: number; level: number; yaw: number; pitch: number; eye?: number; label?: string }

export interface PlanChain { axis: 'x' | 'z'; at: number; side?: number; ticks: number[]; color?: string }
export interface PlanDoor { hinge: XZ; closed: XZ; open: XZ }
export interface PlanNote { at: XZ; text: string; color?: string }
export interface PlanLevel { chains?: PlanChain[]; doors?: PlanDoor[]; notes?: PlanNote[] }

export interface Layout {
  meta?: { title?: string; description?: string; [field: string]: unknown };
  /** number of floors (default 2); a one-floor house has no F2 and no level-2 content (src/validate.ts) */
  levels?: 1 | 2;
  dims: { W: number; D: number; D1?: number; F2?: number; CEIL1?: number; CEIL2?: number; TOP?: number };
  materials: Record<string, MaterialDef>;
  floors?: Record<string, { holes?: { x: Range; z: Range }[]; raised?: { x: Range; z: Range; h: number }[] }>;
  stairs?: Stairs;
  /** catalog/prefabs.json: parts, and the shopping-list lines an item added from the prefab gets (2D editor 添加) */
  prefabs?: Record<string, { parts: Part[]; buy?: NonNullable<Item['buy']>; note?: string }>;
  items: Item[];
  views: Record<string, View>;
  plan2d?: Record<string, PlanLevel>;
  walkSpots: Record<string, WalkSpot>;
}
