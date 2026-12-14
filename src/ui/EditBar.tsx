// Edit toolbar at the bottom of the 2D plan and the 3D orbit view (添加 and 多选 only in 2D): 编辑 toggle, undo / redo, 添加, 多选, unsaved-changes badge, 复制改动, 全部丢弃, 保存 /
// 下载改动 / ⚙ (src/ui/SaveDialog.tsx, when the page passes a SaveEnv), and for
// the selected item the nudge pad, step toggle, ±90°, angle and wall-distance inputs, 复原这件; for a 多选 group (2 or more items)
// only the nudge pad, step, ±90°, the group's wall distances and 删除. Buttons are at least 44 px (touch).
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { ADD_PREFABS, type Viewer } from '../viewer';
import type { GroupSel, PlanSel } from './Plan2D';
import { SaveButtons, type SaveEnv } from './SaveDialog';

const mm = (v: number) => Math.round(v * 1000);

function Btn({ onClick, children, on, disabled, title, ...rest }: { onClick: () => void; children: ReactNode; on?: boolean; disabled?: boolean; title?: string; id?: string; [data: `data-${string}`]: string }) {
  return <button type="button" className={on ? 'on' : undefined} disabled={disabled} title={title} aria-label={title}
    onClick={e => { onClick(); e.currentTarget.blur(); }} {...rest}>{children}</button>;
}

/** number input that commits on Enter / blur (one undo step) and follows the value while it is not being edited */
function NumInput({ value, onCommit, label, id, unit, item }: { value: number; onCommit: (v: number, item: string) => void; label: string; id: string; unit: string; item: string }) {
  const [text, setText] = useState(String(value));
  const editing = useRef(false);
  const forItem = useRef(item); // the item selected when typing started: a commit after the selection changed is ignored
  useEffect(() => { if (!editing.current) setText(String(value)); }, [value]);
  useEffect(() => { if (forItem.current !== item) { editing.current = false; forItem.current = item; setText(String(value)); } }, [item, value]);
  const commit = () => {
    if (!editing.current) return;
    editing.current = false;
    const v = Number(text.trim());
    if (text.trim() !== '' && Number.isFinite(v) && v !== value) onCommit(v, forItem.current); else setText(String(value));
  };
  return (
    <label className="num">{label}
      <input id={id} type="text" inputMode="decimal" value={text} size={5}
        onFocus={e => { editing.current = true; forItem.current = item; e.currentTarget.select(); }}
        onChange={e => { editing.current = true; setText(e.target.value); }}
        onBlur={commit}
        onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { editing.current = false; setText(String(value)); e.currentTarget.blur(); } }} />{unit}
    </label>
  );
}

export function EditBar({ viewer, edit, dragging, step, sel, multi = false, group = null, note = null, save, is3d = false }:
  { viewer: Viewer; edit: boolean; dragging: boolean; step: number; sel: PlanSel | null; multi?: boolean; group?: GroupSel | null; note?: string | null; save?: SaveEnv; is3d?: boolean }) {
  const st = useSyncExternalStore(viewer.store.subscribe, viewer.store.getSnapshot);
  const [copyText, setCopyText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [picker, setPicker] = useState(false);
  useEffect(() => { if (!edit || dragging || is3d) setPicker(false); }, [edit, dragging, is3d]);
  const ref = useRef<HTMLDivElement>(null);
  // tell the viewer how much room the bar takes, so the size card stays above it
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const upd = () => viewer.setInset(edit ? el.getBoundingClientRect().height + 16 : 0);
    upd();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(upd); ro.observe(el);
    return () => ro.disconnect();
  }, [viewer, edit]);

  const copy = async () => {
    const text = viewer.changesText();
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    } catch { setCopyText(text); } // http / iOS without clipboard access: show the text to select by hand
  };
  const discard = () => { if (confirm(`丢弃全部 ${st.count} 处未保存的改动？（可以撤销）`)) viewer.discardAll(); };
  const badge = st.count > 0 && <span className="badge" id="edit-count">有 {st.count} 处未保存改动</span>;
  const nudge = (k: string, dx: number, dz: number, label: string, title: string, disabled?: boolean) => <Btn data-nudge={k} title={title} disabled={disabled} onClick={() => viewer.nudge(dx, dz)}>{label}</Btn>;
  // wall items slide along their wall only: the arrows across it are disabled
  const wallAxis = sel?.wall?.slide, across = (axis: 'x' | 'z') => !!wallAxis && wallAxis !== axis;

  return (
    <>
      <div id="editbar" ref={ref} className={edit ? 'open' : undefined}>
        <div className="erow">
          <Btn id="edit" on={edit} disabled={dragging} onClick={() => viewer.setEdit(!edit)}>编辑</Btn>
          {edit && <>
            <Btn id="undo" title="撤销" disabled={!st.canUndo || dragging} onClick={() => viewer.undo()}>↶ 撤销</Btn>
            <Btn id="redo" title="重做" disabled={!st.canRedo || dragging} onClick={() => viewer.redo()}>↷ 重做</Btn>
            {!is3d && <>
              <Btn id="add" title="添加家具" on={picker} disabled={dragging} onClick={() => setPicker(p => !p)}>＋ 添加</Btn>
              <Btn id="multi" title="多选：点家具加入或移出，一起移动" on={multi} disabled={dragging} onClick={() => viewer.setMulti(!multi)}>{group ? `多选 ${group.ids.length}` : '多选'}</Btn>
            </>}
          </>}
          {edit && note && <b className="warn" id="multi-note">{note}</b>}
          {badge}
          {st.count > 0 && <>
            <Btn id="copy-changes" disabled={dragging} onClick={copy}>{copied ? '已复制' : '复制改动'}</Btn>
            {edit && <Btn id="discard-all" disabled={dragging} onClick={discard}>全部丢弃</Btn>}
          </>}
          {save && <SaveButtons viewer={viewer} env={save} edit={edit} dragging={dragging} />}
        </div>
        {edit && picker && !is3d && (
          <div className="erow" id="add-picker">
            <span className="muted">添加到{viewer.built.levels === 1 ? '' : viewer.lv2() === 2 ? ' 2F' : ' 1F'}视图中央：</span>
            {ADD_PREFABS.map(a => <Btn key={a.prefab} data-prefab={a.prefab} disabled={dragging} onClick={() => { setPicker(false); viewer.addPrefab(a.prefab); }}>{a.label}</Btn>)}
          </div>
        )}
        {edit && group && (
          <div className="erow sel" id="group-row">
            <span className="selname">已选 {group.ids.length} 件{group.members.some(m => m.bad) ? <b className="warn"> · 有家具重叠或超出楼板</b> : null}</span>
            <span className="pad">
              {nudge('l', -1, 0, '◀', '左移')}{nudge('u', 0, -1, '▲', '往窗户方向')}{nudge('d', 0, 1, '▼', '往入户方向')}{nudge('r', 1, 0, '▶', '右移')}
            </span>
            <Btn id="step" title="微调步长" onClick={() => viewer.setStep(step === 0.01 ? 0.05 : 0.01)}>{step === 0.01 ? '1 cm' : '5 cm'}</Btn>
            <Btn id="rot-ccw" title="逆时针转 90°" onClick={() => viewer.rotateBy(90)}>⟲90°</Btn>
            <Btn id="rot-cw" title="顺时针转 90°" onClick={() => viewer.rotateBy(-90)}>⟳90°</Btn>
            <NumInput id="dist-x" label="离左墙" unit="mm" item={group.key} value={mm(group.x1)} onCommit={(v, id) => viewer.setDistance('x', v, id)} />
            <NumInput id="dist-z" label="离窗墙" unit="mm" item={group.key} value={mm(group.z1)} onCommit={(v, id) => viewer.setDistance('z', v, id)} />
            <Btn id="delete" title="删除全部所选（可以撤销）" onClick={() => viewer.deleteSel()}>删除</Btn>
          </div>
        )}
        {edit && sel && !group && (
          <div className="erow sel">
            <span className="selname">{sel.name}{sel.added ? <span className="muted">（新增）</span> : null}{sel.height !== undefined ? <span className="muted" id="sel-height"> · 离地 {mm(sel.height)} mm</span> : null}{sel.floorWarn ? <b className="warn" id="floor-warn"> · {sel.floorWarn}</b> : null}{sel.collides ? <b className="warn"> · 与其他物体重叠</b> : null}</span>
            {sel.movable ? <>
              <span className="pad">
                {nudge('l', -1, 0, '◀', '左移', across('x'))}{nudge('u', 0, -1, '▲', '往窗户方向', across('z'))}{nudge('d', 0, 1, '▼', '往入户方向', across('z'))}{nudge('r', 1, 0, '▶', '右移', across('x'))}
              </span>
              <Btn id="step" title="微调步长" onClick={() => viewer.setStep(step === 0.01 ? 0.05 : 0.01)}>{step === 0.01 ? '1 cm' : '5 cm'}</Btn>
              {!wallAxis && <>
                <Btn id="rot-ccw" title="逆时针转 90°" onClick={() => viewer.rotateBy(90)}>⟲90°</Btn>
                <Btn id="rot-cw" title="顺时针转 90°" onClick={() => viewer.rotateBy(-90)}>⟳90°</Btn>
                <NumInput id="rot" label="角度" unit="°" item={sel.id} value={sel.rotY ?? 0} onCommit={(v, id) => viewer.setRotation(v, id)} />
              </>}
              {wallAxis !== 'z' && <NumInput id="dist-x" label="离左墙" unit="mm" item={sel.id} value={mm(sel.x1)} onCommit={(v, id) => viewer.setDistance('x', v, id)} />}
              {wallAxis !== 'x' && <NumInput id="dist-z" label="离窗墙" unit="mm" item={sel.id} value={mm(sel.z1)} onCommit={(v, id) => viewer.setDistance('z', v, id)} />}
              {wallAxis && sel.height !== undefined && <>
                <NumInput id="elev" label="离地" unit="mm" item={sel.id} value={mm(sel.height)} onCommit={(v, id) => viewer.setHeight(v, id)} />
                <Btn id="elev-up" title="升高" onClick={() => viewer.nudgeHeight(1)}>升 ▲</Btn>
                <Btn id="elev-down" title="降低" onClick={() => viewer.nudgeHeight(-1)}>降 ▼</Btn>
              </>}
              {sel.moved && <Btn id="revert" onClick={() => viewer.revertSel()}>复原这件</Btn>}
              <Btn id="duplicate" title="复制一件" onClick={() => viewer.duplicateSel()}>复制一件</Btn>
              {!wallAxis && viewer.built.levels === 2 && (() => {
                const to = viewer.store.pose(sel.id).level === 2 ? 1 : 2, label = `移到 ${to}F`; // the item's own floor (3D 两层 shows both)
                return <Btn id="move-level" title={label} onClick={() => viewer.moveSelToLevel(to)}>{label}</Btn>;
              })()}
              <Btn id="delete" title="删除（可以撤销）" onClick={() => viewer.deleteSel()}>删除</Btn>
            </> : <span className="muted">固定物件，不能移动</span>}
          </div>
        )}
      </div>
      {copyText !== null && (
        <div id="copybox" role="dialog">
          <div>无法直接写入剪贴板：请全选下面的文字复制，发给设计师。</div>
          <textarea readOnly value={copyText} onFocus={e => e.currentTarget.select()} rows={10} />
          <Btn onClick={() => setCopyText(null)}>关闭</Btn>
        </div>
      )}
    </>
  );
}

/** notes from loading the autosave (dropped overrides) and storage warnings, dismissible */
/** extra: more content above 知道了 (the 下载改动 offer for a scheme that could not be opened) */
export function EditNotes({ viewer, notes, extra }: { viewer: Viewer; notes: string[]; extra?: ReactNode }) {
  const st = useSyncExternalStore(viewer.store.subscribe, viewer.store.getSnapshot);
  const [shown, setShown] = useState(notes);
  const all = [...shown, ...(st.warning ? [st.warning] : [])];
  if (!all.length) return null;
  return (
    <div id="editnotes">
      {all.map((n, i) => <div key={i}>{n}</div>)}
      {extra}
      <Btn onClick={() => { setShown([]); viewer.store.dismissWarning(); }}>知道了</Btn>
    </div>
  );
}
