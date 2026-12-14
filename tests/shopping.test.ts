import { describe, expect, it } from 'vitest';
import { copyProject, files, catalog, root } from './loft';
import { shoppingList, toCsv, csvCell, money, datesText, usesText, CSV_HEADER, type ShopItem } from '../src/shopping';
import { IkeaCatalog, ProjectFile } from '../src/schema';
import { crossCheck } from '../src/validate';
import { EditStore, loadEdits, reconcile, storageKey, type StorageLike } from '../src/edit/store';
import { itemHash, migrateItem, toFile } from '../src/edit/edits';
import { applyEdits } from '../src/edit/apply';
import { itemComposer, type Catalog, type FurnitureItem, type ProjectFiles } from '../src/project';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
// a small priced catalog for exact numbers (the real one's prices change over time)
const cat = {
  ikea: {
    schemaVersion: 1, currency: 'CNY', products: [
      { id: 'chair', name: 'LISABO 椅', price: 399, priceDate: '2026-12-13' },
      { id: 'table', name: 'LISABO 桌', size: '88×78', price: 1299, priceDate: '2026-12-09', url: 'https://www.ikea.cn/cn/zh/p/x/' },
      { id: 'frame', name: 'SILVERHÖJDEN 框', size: '50×70', price: 99.9, priceDate: '2026-12-13', priceNote: '单个' },
      { id: 'led', name: '感应 LED' },
    ],
  },
} as unknown as Pick<Catalog, 'ikea'>;
const it_ = (id: string, level: number, buy: ShopItem['buy'], name = id): ShopItem => ({ id, name, level, buy });

describe('shoppingList', () => {
  const items = [
    it_('table-1', 1, [{ product: 'table' }, { product: 'chair', qty: 2, note: '收起' }], '餐桌'),
    it_('chair-1', 1, [{ product: 'chair' }], '椅 1'),
    it_('frames', 2, [{ product: 'frame', qty: 3 }]),
    it_('old-frame', 2, [{ product: 'frame', status: 'owned' }]),
    it_('cab', 2, [{ product: 'led', qty: 2 }]),
    it_('nothing', 1, undefined),
  ];
  const l = shoppingList(items, cat);
  it('by product: the same product + status merged, qty summed, with the items that use it; catalog order, owned last', () => {
    expect(l.byProduct.map(r => [r.product, r.status, r.qty, r.subtotal])).toEqual([
      ['chair', 'buy', 3, 1197], ['table', 'buy', 1, 1299], ['frame', 'buy', 3, 299.7], ['led', 'buy', 2, undefined], ['frame', 'owned', 1, 99.9],
    ]);
    expect(l.byProduct[0].uses.map(u => [u.id, u.qty])).toEqual([['table-1', 2], ['chair-1', 1]]);
    expect(usesText(l.byProduct[0])).toBe('1F 餐桌 ×2、1F 椅 1 ×1');
    expect(usesText(l.byProduct[1])).toBe('1F 餐桌');
  });
  it('by floor: one row per buy line, 1F then 2F, items in order', () => {
    expect(l.byFloor.map(f => [f.level, f.rows.map(r => `${r.uses[0].id}:${r.product}×${r.qty}`)])).toEqual([
      [1, ['table-1:table×1', 'table-1:chair×2', 'chair-1:chair×1']],
      [2, ['frames:frame×3', 'old-frame:frame×1', 'cab:led×2']],
    ]);
    expect(l.byFloor[0].rows[1].note).toBe('收起');
    expect(usesText(l.byFloor[0].rows[1])).toBe('1F · 餐桌');
    // a one-floor house: no floor names
    expect(usesText(l.byProduct[0], true)).toBe('餐桌 ×2、椅 1 ×1');
    expect(usesText(l.byFloor[0].rows[1], true)).toBe('餐桌');
    const csv1 = toCsv(l.byProduct, l.totals, true).slice(1).split('\r\n');
    expect(csv1[0]).toBe(CSV_HEADER.map(h => `"${h === '楼层/物件' ? '物件' : h}"`).join(','));
    expect(csv1[1]).toContain('"餐桌 ×2、椅 1 ×1"');
    const named = shoppingList([it_('c', 1, [{ product: 'led' }], '1F 窗帘')], cat);
    expect([usesText(named.byProduct[0]), usesText(named.byFloor[0].rows[0])]).toEqual(['1F 窗帘', '1F 窗帘']);
  });
  it('totals: 要买 (priced buy lines, exact in cents), 已有 (owned), 未定价 pieces, price date range', () => {
    expect(l.totals).toEqual({ buy: 1197 + 1299 + 299.7, owned: 99.9, unpriced: 2, dates: { from: '2026-12-09', to: '2026-12-13' } });
    expect(shoppingList([it_('a', 1, [{ product: 'frame', qty: 3 }])], cat).totals.buy).toBe(299.7); // not 299.70000000000005
    expect(shoppingList([], cat).totals).toEqual({ buy: 0, owned: 0, unpriced: 0, dates: null });
  });
  it('an unknown product is listed unpriced under its id', () => {
    const r = shoppingList([it_('a', 1, [{ product: 'gone' }])], cat).byProduct[0];
    expect([r.name, r.price, r.subtotal]).toEqual(['gone', undefined, undefined]);
  });
  it('money and dates text', () => {
    expect([money(0), money(1299), money(50000), money(418.96), money(1234567.5), money(-20)]).toEqual(['¥0', '¥1,299', '¥50,000', '¥418.96', '¥1,234,567.50', '-¥20']);
    expect(datesText(null)).toBe('');
    expect(datesText({ from: '2026-12-13', to: '2026-12-13' })).toBe('价格截至 2026-12-13');
    expect(datesText({ from: '2026-12-09', to: '2026-12-13' })).toBe('价格截至 2026-12-09 – 2026-12-13');
  });
});

describe('shopping list from the edit store (unsaved edits)', () => {
  const real = (s: EditStore) => shoppingList(s.ids().map(id => s.item(id)!), catalog);
  const qty = (s: EditStore, product: string) => real(s).byProduct.filter(r => r.product === product && r.status === 'buy').reduce((n, r) => n + r.qty, 0);
  it('the repo furniture: every buy line of furniture.json is in the list', () => {
    const s = new EditStore(clone(files.furniture.items));
    const lines = files.furniture.items.flatMap(i => i.buy ?? []).reduce((n, b) => n + (b.qty ?? 1), 0);
    expect(real(s).byProduct.reduce((n, r) => n + r.qty, 0)).toBe(lines);
  });
  it('deleted items leave, added / duplicated ones join, a floor change moves the row; undo restores', () => {
    const s = new EditStore(clone(files.furniture.items));
    const n0 = qty(s, 'lisabo-chair');
    s.remove('dining-chair-1');
    expect(qty(s, 'lisabo-chair')).toBe(n0 - 1);
    s.undo();
    expect(qty(s, 'lisabo-chair')).toBe(n0);
    const { label: _l, ...chair } = s.item('dining-chair-1')!;
    s.add({ ...chair, id: s.newId('dining-chair-1'), name: s.newName(chair.name) }, 'dining-chair-1');
    expect(qty(s, 'lisabo-chair')).toBe(n0 + 1);
    const floorOf = (id: string) => real(s).byFloor.find(f => f.rows.some(r => r.uses[0].id === id))?.level;
    expect(floorOf('poang')).toBe(2);
    s.commit('poang', { ...s.pose('poang'), level: 1 });
    expect(floorOf('poang')).toBe(1);
  });
});

describe('CSV', () => {
  it('cells: always quoted, quotes doubled, formula starts made safe, numbers as they are', () => {
    expect(csvCell('KALLAX')).toBe('"KALLAX"');
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    for (const c of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) expect(csvCell(c)).toBe(`"'${c}"`);
    expect(csvCell(1299)).toBe('"1299"');
    expect(csvCell(undefined)).toBe('""');
  });
  it('BOM, CRLF, header, one row per list row, then the totals', () => {
    const l = shoppingList([it_('a', 1, [{ product: 'table' }, { product: 'led' }], '=evil'), it_('b', 2, [{ product: 'chair', status: 'owned' }])], cat);
    const csv = toCsv(l.byProduct, l.totals);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines).toHaveLength(l.byProduct.length + 4); // header + rows + 2 totals + trailing ''
    expect(lines[0]).toBe(CSV_HEADER.map(h => `"${h}"`).join(','));
    expect(lines[1]).toBe('"LISABO 桌","88×78","1","1299","1299","要买","1F =evil","https://www.ikea.cn/cn/zh/p/x/"');
    expect(lines[2]).toBe('"感应 LED","","1","","","要买 · 未定价","1F =evil",""');
    expect(lines[3]).toBe('"LISABO 椅","","1","399","399","已有","2F b",""');
    expect(lines[4]).toBe('"要买合计","","","","1299","","",""');
    expect(lines[5]).toBe('"已有","","","","399","","",""');
    // a name starting with "=" is made safe in the 楼层/物件 column when it leads the cell
    const byFloor = toCsv(l.byFloor[0].rows, l.totals).slice(1).split('\r\n');
    expect(byFloor[1]).toContain('"1F · =evil"');
    expect(csvCell('=evil')).toBe('"\'=evil"');
    const withNote = shoppingList([it_('f', 2, [{ product: 'frame', qty: 2, note: '走廊' }])], cat);
    expect(toCsv(withNote.byFloor[0].rows, withNote.totals).split('\r\n')[1]).toBe('"SILVERHÖJDEN 框（走廊） [单个]","50×70","2","99.9","199.8","要买","2F · f",""');
  });
});

describe('price schema + checks', () => {
  const ikea = (p: Record<string, unknown>) => IkeaCatalog.safeParse({ schemaVersion: 1, currency: 'CNY', products: [{ id: 'a', name: 'A', ...p }] });
  it('price / priceDate / url / priceNote', () => {
    expect(ikea({ price: 99.5, priceDate: '2026-12-13', url: 'https://www.ikea.cn/cn/zh/p/a/', priceNote: '一对' }).success).toBe(true);
    expect(ikea({}).success).toBe(true);
    expect(ikea({ price: 10 }).success).toBe(false);                         // price without priceDate
    expect(ikea({ priceDate: '2026-12-13' }).success).toBe(false);           // priceDate without price
    expect(ikea({ price: -1, priceDate: '2026-12-13' }).success).toBe(false);
    expect(ikea({ price: 1, priceDate: '2026-13-01' }).success).toBe(false);
    expect(ikea({ price: 1, priceDate: '13.12.2026' }).success).toBe(false);
    expect(ikea({ url: 'http://www.ikea.cn/x' }).success).toBe(false);
    expect(ikea({ url: 'not a url' }).success).toBe(false);
    expect(IkeaCatalog.safeParse({ schemaVersion: 1, currency: 'cny', products: [] }).success).toBe(false);
  });
  it('project budget is optional and ≥ 0', () => {
    const p = { schemaVersion: 1, id: 'p', name: 'P', currency: 'CNY' };
    expect(ProjectFile.safeParse(p).success).toBe(true);
    expect(ProjectFile.safeParse({ ...p, budget: 50000 }).success).toBe(true);
    expect(ProjectFile.safeParse({ ...p, budget: -1 }).success).toBe(false);
    expect(files.project.budget).toBe(50000);
    expect(catalog.ikea.currency).toBe('CNY');
  });
  it('crossCheck warns once about unpriced products in buy lines, and about a currency mismatch', () => {
    const run = (proj: ProjectFiles, c: Catalog) => { const e: string[] = [], w: string[] = []; crossCheck(proj, c, 'p', m => e.push(m), m => w.push(m)); return { e, w }; };
    const c = clone(catalog);
    for (const p of c.ikea.products) Object.assign(p, { price: 1, priceDate: '2026-12-13' });
    expect(run(files, c)).toEqual({ e: [], w: [] });
    delete c.ikea.products.find(p => p.id === 'lisabo-chair')!.price;
    delete c.ikea.products.find(p => p.id === 'malm-bed-180x200')!.price;
    expect(run(files, c).w).toEqual(['p: 2 products in buy lines without a price (未定价): lisabo-chair, malm-bed-180x200']);
    const usd = { ...files, project: { ...files.project, currency: 'USD' } };
    expect(run(usd, c).w[0]).toMatch(/catalog\/ikea.json prices are in CNY, the project uses USD/);
  });
});

describe('KALLAX: one product with doors (old drafts migrated)', () => {
  const OLD = [{ product: 'kallax-77x77' }, { product: 'kallax-door-insert', qty: 4 }];
  it('the data uses kallax-77x77-doors; the old products are gone', () => {
    const ids = catalog.ikea.products.map(p => p.id);
    expect(ids).toContain('kallax-77x77-doors');
    expect(ids).not.toContain('kallax-77x77');
    expect(ids).not.toContain('kallax-door-insert');
    for (const id of ['kallax-1', 'kallax-2']) expect(files.furniture.items.find(i => i.id === id)!.buy).toEqual([{ product: 'kallax-77x77-doors' }]);
    expect(catalog.prefabs.prefabs['kallax-2x2-doors'].buy).toEqual([{ product: 'kallax-77x77-doors' }]);
  });
  it('migrateItem: shelf ×n -> doors ×n, door inserts dropped, other lines kept; other items untouched', () => {
    expect(migrateItem({ buy: [...OLD, { product: 'samla-box-39x28x28', qty: 2 }] }).buy).toEqual([{ product: 'kallax-77x77-doors' }, { product: 'samla-box-39x28x28', qty: 2 }]);
    expect(migrateItem({ buy: [{ product: 'kallax-77x77', qty: 2, note: 'x' }, { product: 'kallax-door-insert', qty: 8 }] }).buy).toEqual([{ product: 'kallax-77x77-doors', qty: 2, note: 'x' }]);
    const other = { buy: [{ product: 'lisabo-chair' }] };
    expect(migrateItem(other)).toBe(other);
  });
  const repo = Object.fromEntries(files.furniture.items.map(i => [i.id, i]));
  const k1 = files.furniture.items.find(i => i.id === 'kallax-1')!;
  const oldAdded = { ...clone(k1), id: 'kallax-3', name: 'KALLAX 搁架 2', pos: [1, 1] as [number, number], buy: OLD } as unknown as FurnitureItem;
  const mem = (v: unknown): StorageLike => { const m = new Map([[storageKey('aoyuan-loft'), JSON.stringify(v)]]); return { getItem: k => m.get(k) ?? null, setItem: (k, x) => void m.set(k, x), removeItem: k => void m.delete(k) }; };
  it('an old draft with an added / duplicated KALLAX loads (it composes with the current catalog), migrated', () => {
    const compose = itemComposer(catalog);
    const validate = (i: FurnitureItem) => { try { compose.item(i, 'furniture'); return null; } catch (e) { return (e as Error).message; } };
    const saved = { version: 2, moves: {}, added: { 'kallax-3': { item: oldAdded, from: 'kallax-1' } }, deleted: {} };
    const r = loadEdits(mem(saved), 'aoyuan-loft', repo, { validate });
    expect(r.notes).toEqual([]);
    expect(r.edits.added['kallax-3'].item.buy).toEqual([{ product: 'kallax-77x77-doors' }]);
    const s = new EditStore(repo, { edits: r.edits });
    expect(shoppingList(s.ids().map(id => s.item(id)!), catalog).byProduct.find(x => x.product === 'kallax-77x77-doors')!.qty).toBe(3);
  });
  it('applyEdits migrates the old lines of an added KALLAX too', () => {
    const s = new EditStore(clone(files.furniture.items));
    const edits = { ...toFile(s.edits), added: { 'kallax-3': { item: oldAdded, from: 'kallax-1' } } };
    const r = applyEdits(clone(files.furniture), edits);
    expect(r.conflicts).toEqual([]);
    expect(r.furniture.items.find(i => i.id === 'kallax-3')!.buy).toEqual([{ product: 'kallax-77x77-doors' }]);
  });
});

describe('test audit (issue #33): edge cases', () => {
  it('未定价 counts pieces of both statuses; an owned priced product adds to 已有 and to the price date range', () => {
    const l = shoppingList([
      it_('a', 1, [{ product: 'led', qty: 3 }, { product: 'led', status: 'owned', qty: 2 }]),
      it_('b', 2, [{ product: 'table', status: 'owned' }, { product: 'chair', qty: 2 }]),
    ], cat);
    expect(l.totals).toEqual({ buy: 798, owned: 1299, unpriced: 5, dates: { from: '2026-12-09', to: '2026-12-13' } });
    // owned rows stay separate from the buy row of the same product and come last
    expect(l.byProduct.map(r => `${r.product}|${r.status}`)).toEqual(['chair|buy', 'led|buy', 'table|owned', 'led|owned']);
  });
  it('an item level other than 2 is listed on 1F; a floor with no buy lines has no group', () => {
    const l = shoppingList([it_('x', 0, [{ product: 'chair' }]), it_('y', 2, [])], cat);
    expect(l.byFloor.map(f => f.level)).toEqual([1]);
  });
  it('by floor rows carry subtotals per line, which add up to the by-product totals', () => {
    const items = [it_('a', 1, [{ product: 'frame', qty: 3 }]), it_('b', 2, [{ product: 'frame', qty: 7 }, { product: 'chair' }])];
    const l = shoppingList(items, cat);
    const floorSum = l.byFloor.flatMap(f => f.rows).reduce((n, r) => n + Math.round((r.subtotal ?? 0) * 100), 0) / 100;
    expect(floorSum).toBe(l.totals.buy);
    expect(l.totals.buy).toBe(999 + 399);
  });
  it('CSV in 按楼层 view: one line per buy line with the floor in 楼层/物件, owned shown as 已有', () => {
    const l = shoppingList([it_('a', 1, [{ product: 'chair', status: 'owned' }], '旧椅'), it_('b', 2, [{ product: 'table' }], '桌')], cat);
    const lines = toCsv(l.byFloor.flatMap(f => f.rows), l.totals).slice(1).split('\r\n');
    expect(lines.slice(1, 3)).toEqual([
      '"LISABO 椅","","1","399","399","已有","1F · 旧椅",""',
      '"LISABO 桌","88×78","1","1299","1299","要买","2F · 桌","https://www.ikea.cn/cn/zh/p/x/"',
    ]);
    expect(lines[3]).toBe('"要买合计","","","","1299","","",""');
    expect(lines[4]).toBe('"已有","","","","399","","",""');
  });
  it('csvCell: negative numbers stay numbers; inner CR/LF and "-" in the middle are left alone', () => {
    expect(csvCell(-5)).toBe('"-5"');
    expect(csvCell('a-b')).toBe('"a-b"');
    expect(csvCell('a\nb')).toBe('"a\nb"');
    expect(csvCell(' =x')).toBe('" =x"');
  });
  it('crossCheck: one unpriced product is worded in the singular', () => {
    const c = clone(catalog);
    for (const p of c.ikea.products) Object.assign(p, { price: 1, priceDate: '2026-12-13' });
    delete c.ikea.products.find(p => p.id === 'lisabo-chair')!.price;
    const w: string[] = [];
    crossCheck(files, c, 'p', () => {}, m => w.push(m));
    expect(w).toEqual(['p: 1 product in buy lines without a price (未定价): lisabo-chair']);
  });
  it('the real catalog: every product with a price has a priceDate and an ikea.cn url; the sets have their priceNote', () => {
    for (const p of catalog.ikea.products) if (p.price !== undefined) {
      expect(p.priceDate, p.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(p.url, p.id).toMatch(/^https:\/\/www\.ikea\.cn\//);
    }
    for (const id of ['ivar-83-42', 'pax-wardrobe-100x58x201', 'lill-net-curtain', 'majgull-blackout-curtain'])
      expect(catalog.ikea.products.find(p => p.id === id)?.priceNote, id).toBeTruthy();
    expect(catalog.ikea.products.find(p => p.id === 'ivar-83-42')!.priceNote).toContain('侧板 ×3');
  });
  it('check.ts prints the 清单 totals line computed by shoppingList', async () => {
    const { execFileSync } = await import('child_process');
    // on a temp repo-like root with the fixture furniture, so an editor save to the live furniture cannot change the totals (#45)
    const fs = await import('fs'), os = await import('os'), path = await import('path');
    const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shopping-check-'));
    try {
      fs.cpSync(path.join(root, 'catalog'), path.join(r, 'catalog'), { recursive: true });
      copyProject('aoyuan-loft', path.join(r, 'projects/aoyuan-loft'));
      const out = execFileSync(process.execPath, ['check.ts', '--root', r], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      const t = shoppingList(files.furniture.items, catalog).totals;
      expect(out).toContain(`清单: 要买 ${money(t.buy)} / 预算 ${money(50000)} · 已有 ${money(t.owned)} · 未定价 ${t.unpriced} 件`);
    } finally { fs.rmSync(r, { recursive: true, force: true }); }
  }, 60000);
});

describe('test audit (issue #33): KALLAX migration edge cases', () => {
  const k1 = files.furniture.items.find(i => i.id === 'kallax-1')!;
  const repo = Object.fromEntries(files.furniture.items.map(i => [i.id, i]));
  it('migrateItem: door inserts alone are dropped (empty buy); an item without buy is returned as it is', () => {
    expect(migrateItem({ buy: [{ product: 'kallax-door-insert', qty: 4 }] }).buy).toEqual([]);
    const none = { name: 'x' } as { name: string; buy?: { product: string }[] };
    expect(migrateItem(none)).toBe(none);
  });
  it('an old pending delete of kallax-1 (hash over the old buy lines) is dropped with the usual note; the new hash keeps it', () => {
    const oldK1 = { ...clone(k1), buy: [{ product: 'kallax-77x77' }, { product: 'kallax-door-insert', qty: 4 }] };
    const r = reconcile({ version: 2, moves: {}, added: {}, deleted: { 'kallax-1': { base: itemHash(oldK1) } } }, repo);
    expect(r.edits.deleted).toEqual({});
    expect(r.notes).toEqual([`「${k1.name}」在仓库里已被修改，以仓库为准，没有删除它`]);
    const ok = reconcile({ version: 2, moves: {}, added: {}, deleted: { 'kallax-1': { base: itemHash(k1) } } }, repo);
    expect(Object.keys(ok.edits.deleted)).toEqual(['kallax-1']);
  });
  it('an old added KALLAX that was since committed under the same id is dropped silently (the migrated item equals the repo one)', () => {
    const committed = { ...clone(k1), buy: [{ product: 'kallax-77x77' }, { product: 'kallax-door-insert', qty: 4 }] };
    const r = reconcile({ version: 2, moves: {}, added: { 'kallax-1': { item: committed, from: 'kallax-1' } }, deleted: {} }, repo);
    expect([r.edits.added, r.notes]).toEqual([{}, []]);
  });
});
