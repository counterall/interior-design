// React UI around the 3D viewer: control panel, walk pad, hint line, 2D plan SVG, and the react-three-fiber <Canvas>.
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { SoftRenderer } from '../three/soft';
import { PlanSvg, type PlanSel } from './Plan2D';
import { EditBar, EditNotes } from './EditBar';
import { ShoppingList, type ShopData } from './ShoppingList';
import { DeployStatus, type SaveEnv } from './SaveDialog';
import { OrphanEdits, SchemeMenu, SchemeSwitch, type Orphan, type SchemeEnv } from './SchemeMenu';
import type { AnyRenderer, Mode, Viewer } from '../viewer';
import type { Layout } from '../layout';

/** the title dropdown (more than one listed project): choosing one loads the page for it (main.tsx) */
export interface Switcher { current: string; projects: { id: string; name: string }[]; go: (id: string) => void }

/** the project dropdown: the listed (not hidden) projects by name. A hidden project that is open (?p=demo-studio) is never
 *  listed: the select then shows an unlisted placeholder as its value */
export function ProjectSwitcher({ s }: { s: Switcher }) {
  const listed = s.projects.some(p => p.id === s.current);
  return (
    <select id="project" aria-label="切换项目" value={s.current} onChange={e => s.go(e.currentTarget.value)}>
      {!listed && <option value={s.current} disabled hidden>示例 / 隐藏项目</option>}
      {s.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}

/** walk start buttons: the house's walk spots that have a label, in file order (other spots still work via #walk-<name>) */
export const spotButtons = (walkSpots: Layout['walkSpots']): [string, string][] =>
  Object.entries(walkSpots).filter(([, s]) => s.label).map(([k, s]) => [k, s.label!]);
// floor buttons: two-floor houses only
const MODES: [Mode, string][] = [['all', '两层'], ['f1', '只看 1F'], ['f2', '只看 2F']];

/** ?soft forces the software renderer (a parameter of its own: ?p=soft-loft does not) */
export const wantSoft = (search = location.search) => new URLSearchParams(search).has('soft');
/** can this browser make a WebGL2 context (what three r170 needs)? Probed on a throwaway canvas, so a failed attempt
 *  never leaves R3F's canvas bound to a WebGL context the soft renderer could not draw on */
function canWebGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2', { antialias: true, stencil: false }); // the attributes three asks for
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch { return false; }
}
let softChoice: boolean | null = null;
/** software renderer: with ?soft, or when WebGL is not available (decided once per page) */
export const softMode = () => (softChoice ??= wantSoft() || !canWebGL());
const isSoft = (gl: unknown): gl is SoftRenderer => !!(gl as SoftRenderer).isSoftRenderer;

function makeRenderer({ canvas }: { canvas: unknown }) {
  const el = canvas as HTMLCanvasElement;
  if (!softMode()) {
    try { return new THREE.WebGLRenderer({ canvas: el, antialias: true }); } catch { /* the probe passed but three failed: try soft on the same canvas */ }
  }
  return new SoftRenderer(el) as unknown as THREE.WebGLRenderer;
}

/** lives inside <Canvas>: hands the renderer to the viewer and drives its frames */
function Driver({ viewer }: { viewer: Viewer }) {
  const gl = useThree(s => s.gl) as unknown as AnyRenderer;
  const width = useThree(s => s.size.width), height = useThree(s => s.size.height), dpr = useThree(s => s.viewport.dpr);
  const setFrameloop = useThree(s => s.setFrameloop);
  const first = useRef(true);
  // layout effect, declared before useFrame: the viewer is attached before the first animation frame can run
  useLayoutEffect(() => {
    const soft = isSoft(gl);
    if (soft) setFrameloop('never'); // only needed when WebGLRenderer threw after a good probe
    viewer.attach(gl, soft);
    // the soft renderer draws on demand (frameloop "never"): one frame now, then on every change, like the old build
    if (soft) viewer.frame(0);
    return () => viewer.detach();
  }, [gl, viewer, setFrameloop]);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    viewer.resize();
  }, [width, height, dpr, viewer]); // a DPR change also resizes (and clears) the canvas
  // priority 1: the viewer renders itself (R3F skips its own render when a frame callback has a priority)
  useFrame((_, delta) => { if (!isSoft(gl)) viewer.frame(delta); }, 1);
  return null;
}

type BtnProps = { on?: boolean; onClick: () => void; children?: ReactNode; id?: string; style?: CSSProperties; disabled?: boolean; [data: `data-${string}`]: string };
function Btn({ on, onClick, children, ...rest }: BtnProps) {
  // blur after a click so the arrow keys / WASD keep driving the walk instead of the focused button
  return <button className={on ? 'on' : undefined} onClick={(e: MouseEvent<HTMLButtonElement>) => { onClick(); e.currentTarget.blur(); }} {...rest}>{children}</button>;
}

const mm = (v: number) => Math.round(v * 1000);
/** the selected item's size card in the 3D view (the 2D plan draws its own in the SVG): name, plan size, IKEA lines, 离左墙 /
 *  离窗墙 (the same bounds as the 2D card: PlanSel x1..z2), 离地 for wall items, the warning when it overlaps or stands off its floor */
export function SizeCard({ sel, bottom }: { sel: PlanSel; bottom: number }) {
  return (
    <div id="selcard" style={{ bottom }} data-id={sel.id}>
      <div className="t">{sel.name} · {mm(sel.x2 - sel.x1)} × {mm(sel.z2 - sel.z1)} mm</div>
      {sel.sub && <div className="s">{sel.sub}</div>}
      <div className="d" id="selcard-dist">离左墙 {mm(sel.x1)} mm · 离窗墙 {mm(sel.z1)} mm{sel.height !== undefined ? ` · 离地 ${mm(sel.height)} mm` : ''}</div>
      {sel.floorWarn ? <div className="w">{sel.floorWarn}</div> : sel.collides ? <div className="w">与其他物体重叠</div> : null}
    </div>
  );
}

/** memoised: viewer state changes re-render the panel, not the R3F root */
const Scene3D = memo(function Scene3D({ viewer }: { viewer: Viewer }) {
  return (
    <div id="app">
      <Canvas gl={makeRenderer} frameloop={softMode() ? 'never' : 'always'} camera={viewer.camera} scene={viewer.scene} shadows="soft">
        <Driver viewer={viewer} />
      </Canvas>
    </div>
  );
});

/** shop: catalog + project for the 清单 (no 清单 button without it); save: the GitHub save (no 保存 / 下载改动 without it);
 *  name: the project name (title when house.json has no meta.title); switcher: the project dropdown (none: a plain title);
 *  schemes: the scheme dropdown beside the title (多方案; its 方案操作 need save); orphan: autosaved edits of a scheme that could
 *  not be opened; readOnly: the READ_ONLY build (src/buildInfo.ts): no 编辑 / toolbar, no save, no 下载改动, switch-only schemes */
export function App({ viewer, notes = [], shop, save, name, switcher, schemes, orphan, readOnly = false }: { viewer: Viewer; notes?: string[]; shop?: ShopData; save?: SaveEnv; name?: string; switcher?: Switcher; schemes?: SchemeEnv; orphan?: Orphan; readOnly?: boolean }) {
  const editable = !readOnly;
  const s = useSyncExternalStore(viewer.subscribe, viewer.getSnapshot);
  const [folded, setFolded] = useState(() => innerWidth < 600);
  // narrow (phone) screens: a tap on the 3D/2D view folds the open panel. Capture phase, never stopped, so the same tap still
  // rotates / pans / selects. Only taps inside #app (the canvas; #plan2d has pointer-events:none) count: the panel, toolbar,
  // 清单, dialogs and walk pad are outside it (the size card #selcard lets taps through to the view, so those fold too, like
  // any view tap). Wide screens keep the panel open (#54).
  useEffect(() => {
    if (folded) return;
    const onDown = (e: PointerEvent) => {
      if (innerWidth < 600 && e.target instanceof Element && e.target.closest('#app')) setFolded(true);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [folded]);
  const [shopOpen, setShopOpen] = useState(false);
  const closeShop = useCallback(() => setShopOpen(false), []);
  // the 3D size card sits just above the hint line, which wraps to several lines on narrow screens
  const hintRef = useRef<HTMLDivElement>(null);
  const [cardBottom, setCardBottom] = useState(44);
  const placeCard = useCallback(() => {
    const el = hintRef.current;
    if (el) { const b = Math.round(innerHeight - el.getBoundingClientRect().top + 6); setCardBottom(c => (c === b ? c : b)); }
  }, []);
  useLayoutEffect(placeCard); // after every render (the hint text and its offset change with the view and the toolbar)
  useEffect(() => {
    const el = hintRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(placeCard); ro.observe(el);
    addEventListener('resize', placeCard); // the hint also moves without changing size (the 600 px breakpoint)
    return () => { ro.disconnect(); removeEventListener('resize', placeCard); };
  }, [placeCard]);
  const is2d = s.view === '2d' && !s.walk, is3d = s.view === '3d' && !s.walk;
  const { layout } = viewer, twoFloors = viewer.built.levels === 2, stairs = layout.stairs ? ' · 楼梯可以走上去' : '';
  const hint = is2d && s.edit && s.multi
    ? '多选：点家具加入或移出 · 拖动任一件一起移动（5 cm 一格，整体离墙 10 cm 内贴墙）· ' + (s.touch ? '拖空白处平移' : '方向键微调 · Esc 清空')
    : is2d && s.edit
    ? (s.touch ? '点家具选中 · 按住选中的家具拖动（5 cm 一格，离墙 10 cm 内自动贴墙）· 再点一下选下面那件 · 拖空白处平移 · 双指缩放'
      : '点家具选中 · 拖动选中的家具（5 cm 一格，离墙 10 cm 内贴墙，按住 Shift 不吸附）· 方向键微调（Shift = 5 cm）· Ctrl+Z 撤销 · 再点一下选下面那件')
    : is2d
    ? (s.touch ? '单指拖动平移 · 双指缩放 · 点家具看尺寸（单位 mm）' : '拖动平移 · 滚轮缩放 · 点家具看尺寸和离墙距离（单位 mm）')
    : is3d && s.edit
    ? (s.touch ? '点家具选中 · 按住选中的家具拖动（5 cm 一格，离墙 10 cm 内贴墙）· 挂墙的上下拖动改离地 · 再点一下选后面那件 · 拖空白处转视角 · 1F 家具请切到「只看 1F」'
      : '点家具选中 · 拖动选中的家具（5 cm 一格，离墙 10 cm 内贴墙，按住 Shift 不吸附）· 挂墙的上下拖动改离地 · Esc 取消拖动 · 方向键微调 · Ctrl+Z 撤销 · 拖空白处转视角 · 1F 家具请切到「只看 1F」')
    : s.soft ? '未检测到 WebGL：请在浏览器设置里开启硬件加速后刷新'
    : s.walk ? (s.touch ? '单指拖动看四周 · 右下方向键前后走、转身' + stairs : 'W/S 或 ↑↓ 前后 · A/D 侧移 · ←→ 转身 · 按住鼠标拖动看四周' + stairs + ' · Esc 退出')
    : (s.touch ? '单指旋转 · 双指缩放/平移 · 点家具看尺寸' : '拖动旋转 · 滚轮缩放 · 右键拖动平移 · 点家具看尺寸');
  const modeOn = (m: Mode) => (is2d ? m === (s.mode === 'f2' ? 'f2' : 'f1') : !s.walk && s.mode === m);
  const padBtn = (k: string, label: string) => (
    <button data-pad={k} onPointerDown={e => { viewer.setPad(k, true); e.preventDefault(); }}
      onPointerUp={() => viewer.setPad(k, false)} onPointerLeave={() => viewer.setPad(k, false)} onPointerCancel={() => viewer.setPad(k, false)}>{label}</button>
  );
  const title = layout.meta?.title || name || '3D 方案', desc = layout.meta?.description;
  return (
    <>
      <Scene3D viewer={viewer} />
      <PlanSvg input={s.plan} />
      <div className={'panel' + (folded ? ' folded' : '')}>
        <h1><span className="titles">{switcher ? <ProjectSwitcher s={switcher} /> : <span>{title}</span>}{schemes && (editable && save ? <SchemeMenu viewer={viewer} env={save} s={schemes} /> : readOnly ? <SchemeSwitch s={schemes} /> : null)}</span><span className="hbtns">{shop && <Btn id="shop" on={shopOpen} onClick={() => setShopOpen(o => !o)}>清单</Btn>}<Btn id="fold" onClick={() => setFolded(f => !f)} /></span></h1>
        {desc && <p>{desc}</p>}
        <div className="row">
          <Btn data-view="3d" on={s.view === '3d'} onClick={() => viewer.setView('3d')}>3D</Btn>
          <Btn data-view="2d" on={s.view === '2d'} onClick={() => viewer.setView('2d')}>2D 平面图</Btn>
        </div>
        <div className="row">
          {twoFloors && MODES.map(([m, label]) => <Btn key={m} data-mode={m} on={modeOn(m)} disabled={s.dragging} onClick={() => viewer.setMode(m)} style={is2d && m === 'all' ? { display: 'none' } : undefined}>{label}</Btn>)}
          <Btn id="labels" on={s.labels} onClick={() => viewer.toggleLabels()}>标签</Btn>
        </div>
        <div className="row"><Btn id="walk" on={s.walk} disabled={s.dragging} onClick={() => viewer.toggleWalk()}>第一人称漫游</Btn></div>
        <div className="sub">漫游起点：</div>
        <div className="row">
          {spotButtons(layout.walkSpots).map(([k, label]) => <Btn key={k} data-spot={k} on={s.walk && s.spot === k} disabled={s.dragging} onClick={() => viewer.enterWalk(k)}>{label}</Btn>)}
        </div>
      </div>
      <div id="walkpad" style={{ display: s.walk ? 'grid' : 'none' }}>
        <span />{padBtn('f', '▲')}<span />{padBtn('l', '◀')}{padBtn('b', '▼')}{padBtn('r', '▶')}
      </div>
      {editable && !s.walk && <EditBar viewer={viewer} edit={s.edit} dragging={s.dragging} step={s.step} sel={s.sel} multi={s.multi} group={s.plan?.group ?? null} note={s.note} save={save} is3d={is3d} />}
      {is3d && s.sel && <SizeCard sel={s.sel} bottom={cardBottom} />}
      <EditNotes viewer={viewer} notes={notes} extra={editable && orphan && save ? <OrphanEdits o={orphan} projectId={save.projectId} /> : undefined} />
      {editable && save && <DeployStatus env={save} />}
      {shop && shopOpen && <ShoppingList viewer={viewer} data={shop} onClose={closeShop} />}
      <div id="hint" ref={hintRef} style={!s.walk && s.edit ? { bottom: viewer.inset + 4 } : undefined}>{hint}</div>
    </>
  );
}
