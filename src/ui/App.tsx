// React UI around the 3D viewer: control panel, walk pad, hint line, 2D plan SVG, and the react-three-fiber <Canvas>.
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { SoftRenderer } from '../three/soft';
import { PlanSvg } from './Plan2D';
import { EditBar, EditNotes } from './EditBar';
import { ShoppingList, type ShopData } from './ShoppingList';
import { DeployStatus, type SaveEnv } from './SaveDialog';
import type { AnyRenderer, Mode, Viewer } from '../viewer';

// walk start buttons (the key must exist in layout.walkSpots; other spots still work via #walk-<name>)
export const SPOT_BUTTONS: [string, string][] = [
  ['entry', '入户'], ['living', '餐厅看客厅'], ['corridor', '2F 走廊'], ['nook', '读书角'], ['seat', '坐在 POÄNG 上'], ['bedroom', '卧室'],
  ['sofawall', '看沙发墙'], ['bedview', '床上看对面墙'], ['dining', '看餐桌'], ['mirror', '看穿衣镜'], ['bedwindow', '卧室窗角暖气片'],
  ['pillar', '走廊柱 + 画墙'], ['shoes', '看鞋柜 + 入户'], ['wardrobe', '衣帽区'],
];
const MODES: [Mode, string][] = [['all', '两层'], ['f1', '只看 1F'], ['f2', '只看 2F']];

/** ?soft forces the software renderer */
export const wantSoft = () => location.search.includes('soft');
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

/** shop: catalog + project for the 清单 (no 清单 button without it); save: the GitHub save (no 保存 / 下载改动 without it) */
export function App({ viewer, notes = [], shop, save }: { viewer: Viewer; notes?: string[]; shop?: ShopData; save?: SaveEnv }) {
  const s = useSyncExternalStore(viewer.subscribe, viewer.getSnapshot);
  const [folded, setFolded] = useState(() => innerWidth < 600);
  const [shopOpen, setShopOpen] = useState(false);
  const closeShop = useCallback(() => setShopOpen(false), []);
  const is2d = s.view === '2d' && !s.walk;
  const hint = is2d && s.edit && s.multi
    ? '多选：点家具加入或移出 · 拖动任一件一起移动（5 cm 一格，整体离墙 10 cm 内贴墙）· ' + (s.touch ? '拖空白处平移' : '方向键微调 · Esc 清空')
    : is2d && s.edit
    ? (s.touch ? '点家具选中 · 按住选中的家具拖动（5 cm 一格，离墙 10 cm 内自动贴墙）· 再点一下选下面那件 · 拖空白处平移 · 双指缩放'
      : '点家具选中 · 拖动选中的家具（5 cm 一格，离墙 10 cm 内贴墙，按住 Shift 不吸附）· 方向键微调（Shift = 5 cm）· Ctrl+Z 撤销 · 再点一下选下面那件')
    : is2d
    ? (s.touch ? '单指拖动平移 · 双指缩放 · 点家具看尺寸（单位 mm）' : '拖动平移 · 滚轮缩放 · 点家具看尺寸和离墙距离（单位 mm）')
    : s.soft ? '未检测到 WebGL：请在浏览器设置里开启硬件加速后刷新'
    : s.walk ? (s.touch ? '单指拖动看四周 · 右下方向键前后走、转身 · 楼梯可以走上去' : 'W/S 或 ↑↓ 前后 · A/D 侧移 · ←→ 转身 · 按住鼠标拖动看四周 · 楼梯可以走上去 · Esc 退出')
    : (s.touch ? '单指旋转 · 双指缩放/平移' : '拖动旋转 · 滚轮缩放 · 右键拖动平移');
  const modeOn = (m: Mode) => (is2d ? m === (s.mode === 'f2' ? 'f2' : 'f1') : !s.walk && s.mode === m);
  const padBtn = (k: string, label: string) => (
    <button data-pad={k} onPointerDown={e => { viewer.setPad(k, true); e.preventDefault(); }}
      onPointerUp={() => viewer.setPad(k, false)} onPointerLeave={() => viewer.setPad(k, false)} onPointerCancel={() => viewer.setPad(k, false)}>{label}</button>
  );
  const title = viewer.layout.meta?.title || 'Loft 3D';
  return (
    <>
      <Scene3D viewer={viewer} />
      <PlanSvg input={s.plan} />
      <div className={'panel' + (folded ? ' folded' : '')}>
        <h1><span>{title}</span><span className="hbtns">{shop && <Btn id="shop" on={shopOpen} onClick={() => setShopOpen(o => !o)}>清单</Btn>}<Btn id="fold" onClick={() => setFolded(f => !f)} /></span></h1>
        <p>按平面图和 v9 方案搭的示意模型。家具按 IKEA 真实尺寸做成简化体块；楼梯位置、走廊宽度、读书角大小等是估算，待实测。</p>
        <div className="row">
          <Btn data-view="3d" on={s.view === '3d'} onClick={() => viewer.setView('3d')}>3D</Btn>
          <Btn data-view="2d" on={s.view === '2d'} onClick={() => viewer.setView('2d')}>2D 平面图</Btn>
        </div>
        <div className="row">
          {MODES.map(([m, label]) => <Btn key={m} data-mode={m} on={modeOn(m)} disabled={s.dragging} onClick={() => viewer.setMode(m)} style={is2d && m === 'all' ? { display: 'none' } : undefined}>{label}</Btn>)}
          <Btn id="labels" on={s.labels} onClick={() => viewer.toggleLabels()}>标签</Btn>
        </div>
        <div className="row"><Btn id="walk" on={s.walk} disabled={s.dragging} onClick={() => viewer.toggleWalk()}>第一人称漫游</Btn></div>
        <div className="sub">漫游起点：</div>
        <div className="row">
          {SPOT_BUTTONS.map(([k, label]) => <Btn key={k} data-spot={k} on={s.walk && s.spot === k} disabled={s.dragging} onClick={() => viewer.enterWalk(k)}>{label}</Btn>)}
        </div>
      </div>
      <div id="walkpad" style={{ display: s.walk ? 'grid' : 'none' }}>
        <span />{padBtn('f', '▲')}<span />{padBtn('l', '◀')}{padBtn('b', '▼')}{padBtn('r', '▶')}
      </div>
      {is2d && <EditBar viewer={viewer} edit={s.edit} dragging={s.dragging} step={s.step} sel={s.plan?.sel ?? null} multi={s.multi} group={s.plan?.group ?? null} note={s.note} save={save} />}
      <EditNotes viewer={viewer} notes={notes} />
      {save && <DeployStatus env={save} />}
      {shop && shopOpen && <ShoppingList viewer={viewer} data={shop} onClose={closeShop} />}
      <div id="hint" style={is2d && s.edit ? { bottom: viewer.inset + 4 } : undefined}>{hint}</div>
    </>
  );
}
