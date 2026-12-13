// 清单 overlay: the IKEA shopping list of the scene's furniture (editor edits included, live) with totals, the budget bar,
// CSV download and print. The rows come from src/shopping.ts; the items from the edit store (repo items minus deleted ones,
// moves / floor changes applied, then the added ones), so it follows every unsaved edit. 对比 (多方案): another scheme's list (its
// repo version, or its saved base after a save the site does not have yet: 仓库版本, no unsaved edits) against this one.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Catalog, ProjectFile } from '../project';
import type { Viewer } from '../viewer';
import { compareLists, currencySymbol, datesText, money, shoppingList, toCsv, usesText, type Row, type ShopItem } from '../shopping';

/** others: the project's other schemes (多方案) for 对比 */
export interface ShopData { catalog: Pick<Catalog, 'ikea'>; project: Pick<ProjectFile, 'id' | 'currency' | 'budget'>; others?: { sid: string; name: string; items: ShopItem[] }[] }
type Mode = 'product' | 'floor';

/** save text as a file through a temporary link (the browser's download) */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ShoppingList({ viewer, data, onClose }: { viewer: Viewer; data: ShopData; onClose: () => void }) {
  const store = viewer.store;
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [mode, setMode] = useState<Mode>('product');
  const [vs, setVs] = useState('');
  // a one-floor house has no floors to group by: the second view is 按物件 (the same rows, no floor headers)
  const twoFloors = viewer.built.levels === 2;
  // while the list is open, keys don't reach the plan / walk behind it (the viewer listens on window, bubble phase); Esc closes it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  // snap changes on every edit: recompute from the store's current items
  const list = useMemo(() => shoppingList(store.ids().map(id => store.item(id)!), data.catalog), [snap, store, data.catalog]);
  const sym = currencySymbol(data.project.currency), m = (v?: number) => (v === undefined ? '未定价' : money(v, sym));
  const { totals: t } = list, budget = data.project.budget;
  const over = budget !== undefined && t.buy > budget;
  const rows: Row[] = mode === 'product' ? list.byProduct : list.byFloor.flatMap(f => f.rows);
  const other = data.others?.find(o => o.sid === vs);
  const cmp = useMemo(() => (other ? compareLists(list, shoppingList(other.items, data.catalog), data.catalog) : null), [other, list, data.catalog]);
  const signed = (v: number) => (v > 0 ? '+' : '') + money(v, sym);
  // 按楼层 / 按物件: a row opens the 2D plan with its item selected (the #plan-f<level>-<id> URL preset; the query, e.g. ?p, stays)
  const pick = (r: Row) => {
    const u = r.uses[0], hash = `plan-f${u.level}-${u.id}`;
    history.replaceState(null, '', '#' + hash);
    onClose();
    viewer.applyUrl(hash);
  };
  const row = (r: Row) => (
    <tr key={r.key} className={(r.status === 'owned' ? 'owned' : '') + (mode === 'floor' ? ' pick' : '')} data-row={r.key}
      onClick={mode === 'floor' ? () => pick(r) : undefined}>
      <td className="prod">
        <div>{r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>{r.name}</a> : r.name}
          {r.size ? <span className="size"> {r.size}</span> : null}{r.status === 'owned' ? <span className="tag">已有</span> : null}</div>
        {r.note || r.priceNote ? <div className="muted">{[r.note, r.priceNote].filter(Boolean).join(' · ')}</div> : null}
        {mode === 'product' ? <div className="muted uses">{usesText(r, !twoFloors)}</div> : <div className="muted uses">{r.uses[0].name}</div>}
      </td>
      <td className="num">{r.qty}</td>
      <td className={'num' + (r.price === undefined ? ' nop' : '')}>{m(r.price)}</td>
      <td className={'num' + (r.subtotal === undefined ? ' nop' : '')}>{r.subtotal === undefined ? '—' : m(r.subtotal)}</td>
    </tr>
  );
  const head = <tr><th>商品</th><th className="num">数量</th><th className="num">单价</th><th className="num">小计</th></tr>;
  const pct = budget ? Math.min(100, (t.buy / budget) * 100) : 0;
  return (
    <div id="shoplist" role="dialog" aria-label="IKEA 清单">
      <div className="shead">
        <h2>IKEA 清单</h2>
        <div className="seg">
          <button className={mode === 'product' ? 'on' : undefined} data-shop-mode="product" onClick={() => setMode('product')}>按商品</button>
          <button className={mode === 'floor' ? 'on' : undefined} data-shop-mode="floor" onClick={() => setMode('floor')}>{twoFloors ? '按楼层' : '按物件'}</button>
        </div>
        <button id="shop-close" aria-label="关闭" onClick={onClose}>✕</button>
      </div>
      {snap.count > 0 && <div className="sedits">含未保存的改动（{snap.count} 处）</div>}
      {!!data.others?.length && (
        <div className="scmp">
          <label>对比 <select id="shop-compare" value={vs} onChange={e => setVs(e.currentTarget.value)}>
            <option value="">不对比</option>
            {data.others.map(o => <option key={o.sid} value={o.sid}>{o.name}（仓库版本）</option>)}
          </select></label>
          {cmp && other && (
            <div id="shop-compare-result">
              <div>「{other.name}」仓库版本 要买合计 <b id="shop-compare-total">{money(cmp.otherBuy, sym)}</b> · 当前方案{cmp.diff === 0 ? '一样' : cmp.diff > 0 ? '多' : '少'} <b id="shop-compare-diff">{cmp.diff === 0 ? money(0, sym) : signed(cmp.diff)}</b></div>
              {cmp.rows.length ? (
                <ul id="shop-compare-rows">{cmp.rows.map(r => <li key={r.key} data-cmp={r.key}>{r.name}{r.size ? ' ' + r.size : ''}{r.status === 'owned' ? '（已有）' : ''}：当前 {r.qty} · 「{other.name}」 {r.other}</li>)}</ul>
              ) : <div className="muted">两个方案买的东西数量一样</div>}
            </div>
          )}
        </div>
      )}
      <div className="sbody">
        <table>
          <thead>{head}</thead>
          {mode === 'product'
            ? <tbody>{rows.map(row)}</tbody>
            : list.byFloor.map(f => (
              <tbody key={f.level}>
                <tr className="floor"><td colSpan={4}>{twoFloors ? (f.level === 2 ? '2F' : '1F') + ' · ' : ''}<span className="muted">点一行在平面图里看</span></td></tr>
                {f.rows.map(row)}
              </tbody>
            ))}
        </table>
      </div>
      <div className="sfoot">
        <div className="totals">
          <span>要买合计 <b id="shop-total">{money(t.buy, sym)}</b></span>
          <span>已有 <b id="shop-owned">{money(t.owned, sym)}</b></span>
          {t.unpriced > 0 && <span className="nop" id="shop-unpriced">未定价 {t.unpriced} 件</span>}
          {t.dates && <span className="muted">{datesText(t.dates)}</span>}
        </div>
        {budget !== undefined && (
          <div className={'budget' + (over ? ' over' : '')} id="shop-budget">
            <div className="bar"><div style={{ width: pct + '%' }} /></div>
            <span>{money(t.buy, sym)} / 预算 {money(budget, sym)}{over ? `（超出 ${money(t.buy - budget, sym)}）` : `（剩 ${money(budget - t.buy, sym)}）`}</span>
          </div>
        )}
        <div className="sbtns">
          <button id="shop-csv" onClick={() => download(`${data.project.id}-清单.csv`, toCsv(rows, t, !twoFloors))}>下载 CSV</button>
          <button id="shop-print" onClick={() => window.print()}>打印</button>
        </div>
      </div>
    </div>
  );
}
