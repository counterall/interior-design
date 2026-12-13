// A project = one house: projects/<id>/{project,house,furniture}.json plus the shared catalog/{ikea,prefabs,materials}.json.
// composeLayout() merges them into the in-memory Layout that builder.ts, viewer.ts and Plan2D read (house items first, then furniture).
// No zod here (the browser bundle imports this file); validation lives in src/schema.ts, used by check.ts and the tests.
// Erasable TS with .ts import extensions: runs under plain `node` (check.ts, tools/).
import type { z } from 'zod';
import type * as S from './schema.ts';
import type { Item, Layout } from './layout.ts';

export type ProjectFile = z.infer<typeof S.ProjectFile>;
export type HouseFile = z.infer<typeof S.HouseFile>;
export type FurnitureFile = z.infer<typeof S.FurnitureFile>;
export type HouseItem = z.infer<typeof S.HouseItem>;
export type FurnitureItem = z.infer<typeof S.FurnitureItem>;
export type BuyLine = z.infer<typeof S.BuyLine>;
export type Product = z.infer<typeof S.Product>;
export interface Catalog {
  ikea: z.infer<typeof S.IkeaCatalog>;
  prefabs: z.infer<typeof S.PrefabCatalog>;
  materials: z.infer<typeof S.MaterialCatalog>;
}
/** schemes: the other furniture layouts by scheme id (projects/<id>/schemes/<sid>.json, 多方案); furniture is the main one */
export interface ProjectFiles { project: ProjectFile; house: HouseFile; furniture: FurnitureFile; schemes?: Record<string, FurnitureFile> }

/** one shopping-list line as display text: name + size, " ×qty" when qty > 1, buy-line note in （） */
export function buyText(b: BuyLine, p: Product): string {
  return p.name + (p.size ? ' ' + p.size : '') + ((b.qty ?? 1) > 1 ? ' ×' + b.qty : '') + (b.note ? '（' + b.note + '）' : '');
}

/** turns file items into Layout items: regenerates each item's `ikea` strings from `buy` (size card, check.ts list) and tags
 *  it with the file it came from (`source`: only furniture can be moved in the editor). Shared by composeLayout and the 2D
 *  editor, which composes added / re-added items the same way (src/viewer.ts) */
export function itemComposer(catalog: Catalog) {
  const products = new Map(catalog.ikea.products.map(p => [p.id, p]));
  // shallow copies: pos / parts stay the imported arrays, so never mutate them (the editor replaces pos, never edits it)
  const item = (it: HouseItem | FurnitureItem, source: Item['source']): Item => {
    const out: Item = { ...it, source } as Item;
    if (it.buy?.length) out.ikea = it.buy.map(b => {
      const p = products.get(b.product);
      if (!p) throw new Error(`item ${it.id}: unknown product "${b.product}"`);
      return buyText(b, p);
    });
    return out;
  };
  return { item, productName: (id: string) => products.get(id)?.name };
}
export type ItemComposer = ReturnType<typeof itemComposer>;

/** project files + catalog -> Layout (house items first, then furniture), see itemComposer */
export function composeLayout({ house, furniture }: ProjectFiles, catalog: Catalog): Layout {
  const { item } = itemComposer(catalog);
  const { $schema: _s, schemaVersion: _v, items, materials, ...rest } = house;
  return {
    ...rest,
    materials: { ...catalog.materials.materials, ...materials },
    prefabs: catalog.prefabs.prefabs,
    items: [...items.map(it => item(it, 'house')), ...furniture.items.map(it => item(it, 'furniture'))],
  } as Layout;
}
