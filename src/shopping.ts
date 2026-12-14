// 清单与预算: the IKEA shopping list of a set of furniture items (the scene's, editor edits included) priced from
// catalog/ikea.json, as rows by product (same product merged) or by floor (one row per buy line), totals, the price date
// range and the CSV export. Pure: no DOM, no zod (only types from schema.ts via project.ts), so the browser UI
// (src/ui/ShoppingList.tsx), check.ts and the tests share it. Erasable TS with .ts import extensions (runs under plain node).
import type { BuyLine, Catalog, Product } from './project.ts';

/** what the list needs of an item (a FurnitureItem fits) */
export interface ShopItem { id: string; name: string; level: number; buy?: BuyLine[] }
export type Status = 'buy' | 'owned';

/** one item's use of a product */
export interface Use { id: string; name: string; level: 1 | 2; qty: number; note?: string }

/** one row: a product (by product: every item's lines with the same status merged; by floor: one item's buy line) */
export interface Row {
  key: string;
  product: string;
  name: string;
  size?: string;
  url?: string;
  priceNote?: string;
  /** buy-line note (by floor only) */
  note?: string;
  status: Status;
  qty: number;
  /** per unit; undefined = 未定价 */
  price?: number;
  /** price × qty; undefined when unpriced */
  subtotal?: number;
  uses: Use[];
  /** by floor: the floor of this row */
  level?: 1 | 2;
}

export interface Totals {
  /** 要买合计: priced rows with status buy */
  buy: number;
  /** 已有: priced rows with status owned */
  owned: number;
  /** 未定价 N 件: pieces (summed qty) without a price, either status */
  unpriced: number;
  /** oldest / newest priceDate of the priced products in the list (YYYY-MM-DD) */
  dates: { from: string; to: string } | null;
}

export interface ShoppingList {
  byProduct: Row[];
  byFloor: { level: 1 | 2; rows: Row[] }[];
  totals: Totals;
}

const lv = (n: number): 1 | 2 => (n === 2 ? 2 : 1);
/** sums in cents (prices like 418.96 must add up exactly) */
const cents = (v: number) => Math.round(v * 100);
const sub = (price: number | undefined, qty: number) => (price === undefined ? undefined : (cents(price) * qty) / 100);

/** the list of these items' buy lines (catalog order by product; items in the given order by floor) */
export function shoppingList(items: ShopItem[], catalog: Pick<Catalog, 'ikea'>): ShoppingList {
  const products = new Map(catalog.ikea.products.map(p => [p.id, p]));
  const order = new Map(catalog.ikea.products.map((p, i) => [p.id, i]));
  const info = (id: string): Pick<Row, 'product' | 'name' | 'size' | 'url' | 'priceNote' | 'price'> => {
    const p: Product | undefined = products.get(id);
    return { product: id, name: p?.name ?? id, size: p?.size, url: p?.url, priceNote: p?.priceNote, price: p?.price };
  };
  const merged = new Map<string, Row>();
  const floors: Record<1 | 2, Row[]> = { 1: [], 2: [] };
  for (const it of items) {
    (it.buy ?? []).forEach((b, i) => {
      const qty = b.qty ?? 1, status: Status = b.status ?? 'buy', level = lv(it.level);
      const use: Use = { id: it.id, name: it.name, level, qty, ...(b.note ? { note: b.note } : {}) };
      const key = `${b.product}|${status}`;
      const m = merged.get(key) ?? merged.set(key, { key, ...info(b.product), status, qty: 0, uses: [] }).get(key)!;
      m.qty += qty; m.uses.push(use);
      floors[level].push({ key: `${it.id}|${i}`, ...info(b.product), ...(b.note ? { note: b.note } : {}), status, qty, subtotal: sub(products.get(b.product)?.price, qty), uses: [use], level });
    });
  }
  const byProduct = [...merged.values()]
    .map(r => ({ ...r, subtotal: sub(r.price, r.qty) }))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'buy' ? -1 : 1) || (order.get(a.product) ?? 1e9) - (order.get(b.product) ?? 1e9));
  let buy = 0, owned = 0, unpriced = 0;
  const dates: string[] = [];
  for (const r of byProduct) {
    if (r.price === undefined) { unpriced += r.qty; continue; }
    if (r.status === 'buy') buy += cents(r.subtotal!); else owned += cents(r.subtotal!);
    const d = products.get(r.product)?.priceDate;
    if (d) dates.push(d);
  }
  dates.sort();
  return {
    byProduct,
    byFloor: ([1, 2] as const).filter(l => floors[l].length).map(level => ({ level, rows: floors[level] })),
    totals: { buy: buy / 100, owned: owned / 100, unpriced, dates: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null },
  };
}

/** ¥1,299 / ¥418.96: whole amounts without decimals, thousands separated */
export function money(v: number, symbol = '¥'): string {
  const c = cents(v), whole = c % 100 === 0;
  const s = (whole ? String(Math.abs(c) / 100) : (Math.abs(c) / 100).toFixed(2)).replace(/^\d+/, d => d.replace(/\B(?=(\d{3})+$)/g, ','));
  return (c < 0 ? '-' : '') + symbol + s;
}

/** 「价格截至 …」 text: one date, or the range oldest – newest */
export const datesText = (d: Totals['dates']) => (!d ? '' : d.from === d.to ? `价格截至 ${d.to}` : `价格截至 ${d.from} – ${d.to}`);

/** the currency symbol shown before amounts (unknown codes: the code and a space) */
export const currencySymbol = (code?: string) => (!code || code === 'CNY' ? '¥' : code === 'EUR' ? '€' : code === 'USD' ? '$' : code + ' ');

export const STATUS_TEXT: Record<Status, string> = { buy: '要买', owned: '已有' };
const floorName = (l: number) => (l === 2 ? '2F' : '1F');
/** "1F 窗帘", but a name that already starts with its floor ("1F 窗帘") is not prefixed again */
const onFloor = (l: number, name: string, sep: string) => (name.startsWith(floorName(l)) ? name : floorName(l) + sep + name);
/** 楼层/物件 text of a row: "1F 书架 1 ×1、…" by product (qty per item when there are several), "1F · 书架 1" by floor;
 *  oneFloor (a one-floor house): the item names without the floor */
export function usesText(r: Row, oneFloor = false): string {
  const at = (l: number, name: string, sep: string) => (oneFloor ? name : onFloor(l, name, sep));
  if (r.level) return at(r.level, r.uses[0].name, ' · ');
  return r.uses.map(u => `${at(u.level, u.name, ' ')}${r.uses.length > 1 || u.qty > 1 ? ` ×${u.qty}` : ''}`).join('、');
}

/**
 * A spreadsheet cell: always quoted, inner quotes doubled; text that a spreadsheet would run as a formula (starting with
 * = + - @, or a tab / CR) gets a leading apostrophe. Numbers are written as they are.
 */
export function csvCell(v: string | number | undefined): string {
  if (v === undefined) return '""';
  let s = typeof v === 'number' ? String(v) : v;
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

export const CSV_HEADER = ['商品', '尺寸', '数量', '单价', '小计', '状态', '楼层/物件', '链接'];
/** CSV of the rows (商品 = name, the buy line's note in （） and the priceNote in [ ]; UTF-8 with BOM so Excel reads the Chinese, CRLF line ends), then the 要买合计 / 已有 lines.
 *  oneFloor: the 物件 column has no floor names (header 物件) */
export function toCsv(rows: Row[], totals: Totals, oneFloor = false): string {
  const line = (cells: (string | number | undefined)[]) => cells.map(csvCell).join(',');
  const body = rows.map(r => line([r.name + (r.note ? `（${r.note}）` : '') + (r.priceNote ? ` [${r.priceNote}]` : ''), r.size, r.qty, r.price, r.subtotal, r.price === undefined ? `${STATUS_TEXT[r.status]} · 未定价` : STATUS_TEXT[r.status], usesText(r, oneFloor), r.url]));
  return '﻿' + [line(oneFloor ? CSV_HEADER.map(h => (h === '楼层/物件' ? '物件' : h)) : CSV_HEADER), ...body, line(['要买合计', '', '', '', totals.buy, '', '', '']), line(['已有', '', '', '', totals.owned, '', '', ''])].join('\r\n') + '\r\n';
}

/** one product whose quantity differs between two lists (per status: 要买 and 已有 lines are separate) */
export interface DiffRow { key: string; product: string; name: string; size?: string; status: Status; /** this scheme */ qty: number; /** the other scheme */ other: number; price?: number }
export interface Compare {
  /** the other scheme's 要买合计 */
  otherBuy: number;
  /** this scheme's 要买合计 minus the other's (positive: this one costs more) */
  diff: number;
  /** products whose quantity differs, in catalog order (要买 first) */
  rows: DiffRow[];
}
/** 对比 (多方案): this scheme's list against another scheme's */
export function compareLists(cur: ShoppingList, other: ShoppingList, catalog: Pick<Catalog, 'ikea'>): Compare {
  const order = new Map(catalog.ikea.products.map((p, i) => [p.id, i]));
  const a = new Map(cur.byProduct.map(r => [r.key, r])), b = new Map(other.byProduct.map(r => [r.key, r]));
  const keys = [...new Set([...cur.byProduct.map(r => r.key), ...other.byProduct.map(r => r.key)])];
  const rows: DiffRow[] = [];
  for (const k of keys) {
    const x = a.get(k), y = b.get(k), r = (x ?? y)!;
    const qty = x?.qty ?? 0, o = y?.qty ?? 0;
    if (qty !== o) rows.push({ key: k, product: r.product, name: r.name, ...(r.size ? { size: r.size } : {}), status: r.status, qty, other: o, ...(r.price !== undefined ? { price: r.price } : {}) });
  }
  rows.sort((p, q) => (p.status === q.status ? 0 : p.status === 'buy' ? -1 : 1) || (order.get(p.product) ?? 1e9) - (order.get(q.product) ?? 1e9));
  return { otherBuy: other.totals.buy, diff: (cents(cur.totals.buy) - cents(other.totals.buy)) / 100, rows };
}
