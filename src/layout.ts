// Types for layout.json (phase 1a: the file format is unchanged; see README "layout.json").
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
  ikea?: string[];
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

export interface WalkSpot { x: number; z: number; level: number; yaw: number; pitch: number; eye?: number }

export interface PlanChain { axis: 'x' | 'z'; at: number; side?: number; ticks: number[]; color?: string }
export interface PlanDoor { hinge: XZ; closed: XZ; open: XZ }
export interface PlanNote { at: XZ; text: string; color?: string }
export interface PlanLevel { chains?: PlanChain[]; doors?: PlanDoor[]; notes?: PlanNote[] }

export interface Layout {
  meta?: { title?: string; [field: string]: unknown };
  dims: { W: number; D: number; D1?: number; F2: number; CEIL1?: number; TOP?: number };
  materials: Record<string, MaterialDef>;
  floors?: Record<string, { holes?: { x: Range; z: Range }[]; raised?: { x: Range; z: Range; h: number }[] }>;
  stairs?: Stairs;
  prefabs?: Record<string, { parts: Part[] }>;
  items: Item[];
  views: Record<string, View>;
  plan2d?: Record<string, PlanLevel>;
  walkSpots: Record<string, WalkSpot>;
}
