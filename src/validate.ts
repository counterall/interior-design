// Cross-file checks for a project + catalog that the zod schemas cannot express (check.ts and the tests).
// No zod here; erasable TS with .ts import extensions (runs under plain node).
import type { Catalog, ProjectFiles } from './project.ts';
import type { Part } from './layout.ts';

/** material names the builder uses directly or as defaults (builder.ts: glassPanel/rail glass + brass, archWindow window + white,
 *  spiralChandelier bulb, wall/shapeWall default wall, panelXY + stair body default white, stair tread default oak) */
export const BUILDER_MATERIALS = ['glass', 'brass', 'white', 'window', 'bulb', 'wall', 'oak'];

/** floors: the views each level needs (views.all + views.f<level>), and nothing on a 2F that a one-floor house does not have
 *  (items, labels, walk spots, house groups, 2F floor holes, stairs) */
export function checkLevels({ house, furniture }: Pick<ProjectFiles, 'house' | 'furniture'>, where: string, err: (m: string) => void) {
  const levels = house.levels === 1 ? 1 : 2;
  for (const v of ['all', 'f1', ...(levels === 2 ? ['f2'] : [])]) if (!house.views[v]) err(`${where}: views.${v} is missing (needed: all${levels === 2 ? ', f1 and f2' : ' and f1'})`);
  if (levels === 2) return;
  const one = `${where}: a one-floor house (levels 1)`;
  for (const it of [...house.items, ...furniture.items]) {
    if (it.level === 2) err(`${one} has a level-2 item "${it.id}"`);
    if ('group' in it && it.group === 'f2') err(`${one} has item "${it.id}" in group f2`);
    for (const l of [it.label ?? []].flat()) if (l.level === 2) err(`${one} has a level-2 label on "${it.id}"`);
  }
  for (const [k, s] of Object.entries(house.walkSpots)) if (s.level === 2) err(`${one} has a level-2 walk spot "${k}"`);
  if (house.floors?.['2']) err(`${one} has floors["2"]`);
  if (house.stairs) err(`${one} has stairs`);
  if (house.views.f2) err(`${one} has views.f2`);
  for (const k of ['F2', 'CEIL2', 'D1'] as const) if (house.dims[k] !== undefined) err(`${one} has dims.${k}`);
}

/** cross-file checks that zod cannot do; returns the material / product / prefab names used. warn: things that do not stop the
 *  build (the catalog currency differs from the project's; products in buy lines without a price, as one line) */
export function crossCheck(proj: ProjectFiles, catalog: Catalog, where: string, err: (m: string) => void, warn: (m: string) => void = () => {}) {
  const used = { materials: new Set(BUILDER_MATERIALS), products: new Set<string>(), prefabs: new Set<string>() };
  const mats = { ...catalog.materials.materials, ...proj.house.materials };
  const products = new Set(catalog.ikea.products.map(p => p.id));
  const items = [...proj.house.items, ...proj.furniture.items];
  const seen = new Set<string>();
  for (const it of items) {
    if (seen.has(it.id)) err(`${where}: duplicate item id "${it.id}"`);
    seen.add(it.id);
    for (const b of it.buy || []) { used.products.add(b.product); if (!products.has(b.product)) err(`${where}: item ${it.id}: unknown product "${b.product}"`); }
    let parts: Part[] = it.parts || [];
    if (it.prefab) {
      used.prefabs.add(it.prefab);
      const pf = catalog.prefabs.prefabs[it.prefab];
      if (!pf) err(`${where}: item ${it.id}: unknown prefab "${it.prefab}"`); else parts = [...pf.parts, ...parts];
    }
    const names = Object.values(it.vars || {});
    for (const p of parts) for (const f of ['mat', 'frame'] as const) {
      const v = p[f];
      if (typeof v !== 'string') continue;
      if (v.startsWith('$')) { if (!it.vars?.[v.slice(1)]) err(`${where}: item ${it.id}: material "${v}" has no vars entry`); }
      else names.push(v);
    }
    for (const n of names) { used.materials.add(n); if (!mats[n]) err(`${where}: item ${it.id}: unknown material "${n}"`); }
  }
  for (const [name, pf] of Object.entries(catalog.prefabs.prefabs)) for (const b of pf.buy || []) if (!products.has(b.product)) err(`catalog/prefabs.json: ${name}: unknown product "${b.product}"`);
  for (const n of Object.values(proj.house.stairs?.materials || {})) if (n) { used.materials.add(n); if (!mats[n]) err(`${where}: stairs: unknown material "${n}"`); }
  const cur = catalog.ikea.currency;
  if (cur && cur !== proj.project.currency) warn(`${where}: catalog/ikea.json prices are in ${cur}, the project uses ${proj.project.currency} (the 清单 shows the catalog prices as they are)`);
  const byId = new Map(catalog.ikea.products.map(p => [p.id, p]));
  const unpriced = [...used.products].filter(id => byId.has(id) && byId.get(id)!.price === undefined).sort();
  if (unpriced.length) warn(`${where}: ${unpriced.length} product${unpriced.length > 1 ? 's' : ''} in buy lines without a price (未定价): ${unpriced.join(', ')}`);
  for (const n of BUILDER_MATERIALS) if (!mats[n]) err(`${where}: material "${n}" is used by the builder but missing from the catalog`);
  checkLevels(proj, where, err);
  return used;
}
