// The 3D viewer: scene, lights, cameras, orbit / 2D plan controls, walk mode, URL presets.
// Imperative on purpose: per-frame camera and walk updates stay out of React state. React (App.tsx) reads a small
// UI snapshot through subscribe()/getSnapshot() and calls the action methods; react-three-fiber hosts the renderer.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildLayout, type Built } from './three/builder';
import { makeLabel, makePoster } from './three/canvasArt';
import { stepPlayer, viewDir, type Player, type WalkWorld } from './three/walk';
import type { SoftRenderer } from './three/soft';
import { pickHits, type Pick3D } from './three/pick3d';
import { SelFrame } from './three/highlight';
import type { GroupSel, PlanInput, PlanSel } from './ui/Plan2D';
import type { Item, Layout } from './layout';
import type { FurnitureItem, ItemComposer } from './project';
import { EditStore, changesText } from './edit/store';
import { withPose } from './edit/edits';
import { READ_ONLY } from './buildInfo';
import {
  clampElev, collides, constrainWall, dragPose, elevFor, floorInfo, floorProblem, footprint, groupDragPoses, groupRect, groupRotate, heightInfo, houseObstacles, isWallItem, itemHeight, movable,
  nearestWallPose, previewPlace, wallCollides, wallDragPose, wallDupPose, wallObstacles, wallRects, wallSegment, type FloorInfo, type HeightInfo,
} from './edit/model';
import { distToPoly, grabDelta, normRot, roundPos, rotateAbout, type GrabPlane, type Obb, type Pose, type Rect, type V3, type XZ } from './edit/geom';

export type Mode = 'all' | 'f1' | 'f2';
export type ViewKind = '3d' | '2d';
export type AnyRenderer = THREE.WebGLRenderer | SoftRenderer;
export interface UiState {
  mode: Mode; walk: boolean; labels: boolean; spot: string | null; view: ViewKind; sel: PlanSel | null;
  /** edit mode (编辑), in the 2D plan and the 3D orbit view */
  edit: boolean;
  /** a furniture drag is in progress */
  dragging: boolean;
  /** nudge step in metres (1 cm / 5 cm) */
  step: number;
  /** 多选 on: a tap adds / removes the topmost item under it */
  multi: boolean;
  /** 多选 group with 2 or more members (ui.sel is then its primary, the last tapped member); a new object on every change */
  group: GroupSel | null;
  /** short note for the edit bar (e.g. why an item cannot join the group); cleared after a few seconds */
  note: string | null;
}
/** sel: the selection in either view (3D: the size card and the edit bar); plan: the 2D overlay's input (2D only) */
export interface Snapshot extends Readonly<Omit<UiState, 'group'>> { soft: boolean; touch: boolean; plan: PlanInput | null }

/** hit slop around the selected item's outline for starting a drag, in screen px */
export const DRAG_SLOP = 24;
/** pointer travel (px) before a press counts as a drag (or a pan) rather than a tap */
const TAP_PX = 6;

// meshes hidden in 2D because they hang above the plan cut (wall cabinets, ACs, chandelier, curtain rails …)
const PLAN_HIDE_ABOVE = 1.4;
/** can the item be clicked in the 2D plan? Items with `pick: false` (shell, rooms, fixed parts) cannot */
export const pickable = (item: { pick?: boolean }) => item.pick !== false;

/** prefabs the 2D editor can add (添加). idBase: the new item's id is the next free idBase-N; the name is the prefab's first
 *  product name. wall: a wall item (mount = the prefab's face direction, parts = the item's own extra parts, e.g. the picture),
 *  placed on the wall face nearest the view centre */
export const ADD_PREFABS: { prefab: string; idBase: string; label: string; wall?: { mount: NonNullable<Item['mount']>; parts: NonNullable<FurnitureItem['parts']> } }[] = [
  { prefab: 'lisabo-chair', idBase: 'dining-chair', label: 'LISABO 椅' },
  { prefab: 'kallax-2x2-doors', idBase: 'kallax', label: 'KALLAX 2×2 带门' },
  { prefab: 'pax-100', idBase: 'pax', label: 'PAX 衣柜 100' },
  { prefab: 'silverhojden-50x70', idBase: 'frame', label: 'SILVERHÖJDEN 50×70 画框',
    wall: { mount: '+x', parts: [{ t: 'poster', at: [0.038, 1.4, 0.25], size: [0.44, 0.64], face: '+x', style: 'landscape', scene: 'fells-dawn' }] } },
];
/** a wall item's touch / click strip in the 2D plan: at least this many px, over the wall side of its face */
export const WALL_HIT_PX = 44;
/** how long a 多选 note stays (ms) */
const NOTE_MS = 3000;
/** how far 复制一件 puts the copy from the original (m) */
export const DUP_OFFSET = 0.3;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export class Viewer {
  readonly layout: Layout;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  readonly built: Built;
  readonly ui: UiState = { mode: 'all', walk: false, labels: false, spot: null, view: '3d', sel: null, edit: false, dragging: false, step: 0.01, multi: false, group: null, note: null };
  /** unsaved furniture poses + undo history (src/edit/store.ts) */
  readonly store: EditStore;
  readonly touch: boolean;
  readonly keys: Record<string, boolean> = {};
  readonly pad: Record<string, boolean> = {};
  readonly player: Player;
  private presets: Record<string, Player>;
  /** where 第一人称漫游 starts (and unknown #walk- spots): "entry" if the house has it, else its first labelled spot */
  readonly startSpot: string;
  private highMeshes: { o: THREE.Object3D; minY: number; vis: boolean }[] = [];
  private world: WalkWorld;
  private listeners = new Set<() => void>();
  private snap: Snapshot;
  renderer: AnyRenderer | null = null;
  soft = false;
  controls!: OrbitControls;
  controls2!: OrbitControls;
  private cleanup: (() => void)[] = [];
  private down2: { x: number; y: number } | null = null;
  /** a drag in progress: one item, or every member of the 多选 group (ids; primary = the selection), start / current poses by id */
  private drag2: {
    primary: string; ids: string[]; pointerId: number; start: Record<string, Pose>; cur: Record<string, Pose>; sx: number; sy: number; moved: boolean;
    /** the view it started in: 2D (p0 = the plan point pressed) or 3D (grab = the plane through the first hit point) */
    view: ViewKind; p0: XZ; grab?: GrabPlane;
  } | null = null;
  /** the latest pointer position of a drag, applied once per animation frame (applyMove) */
  private pendingMove: { x: number; y: number; free: boolean } | null = null;
  private moveRaf = 0;
  /** the selected item's frame in the 3D view */
  private frame3 = new SelFrame();
  /** lowest world y of every item mesh at build (the 2D plan cut, also for the size card's bounds in 3D) */
  private meshMinY = new WeakMap<THREE.Object3D, number>();
  /** 多选 members (with 多选 on; 0, 1 or more), in tap order */
  private gids: string[] = [];
  private noteTimer: ReturnType<typeof setTimeout> | null = null;
  private houseObs: Record<number, Obb[]> = {};
  private wallObs: Record<number, Obb[]> = {};
  private floor: FloorInfo;
  private heights: HeightInfo;
  private composer: Pick<ItemComposer, 'item' | 'productName'>;
  /** the open scheme (多方案): named in the 复制改动 text and its JSON; none = the main scheme, unnamed */
  readonly scheme?: { id: string; name: string };

  /** store: the edit store (main.tsx passes one with the repo items and the autosave); default = the layout's furniture, no storage.
   *  composer: turns a furniture.json item into a layout item (src/project.ts itemComposer; main.tsx passes the catalog's) */
  constructor(layout: Layout, store?: EditStore, opts: { composer?: Pick<ItemComposer, 'item' | 'productName'>; scheme?: { id: string; name: string } } = {}) {
    this.scheme = opts.scheme;
    this.layout = layout;
    this.store = store ?? new EditStore(layout.items.filter(i => i.source === 'furniture').map(({ source: _s, ikea: _i, ...it }) => it as FurnitureItem),
      { reserved: layout.items.filter(i => i.source !== 'furniture').map(i => i.id) });
    this.composer = opts.composer ?? { item: (it, source) => ({ ...it, source }) as Item, productName: () => undefined };
    this.camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 200);
    this.touch = matchMedia('(pointer:coarse)').matches;
    const scene = this.scene;
    scene.background = new THREE.Color(0xe9edf1);
    // ---------- lights ----------
    scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b0a4, 1.6));
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.6);
    sun.position.set(-4, 12, -8);
    sun.target.position.set(1.7, 0, 5.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 });
    sun.shadow.bias = -0.0005;
    scene.add(sun, sun.target);
    // ---------- scene from the composed project (src/project.ts) ----------
    this.built = buildLayout(layout, scene, { makeLabel, makePoster });
    const { G, colliders, heightAt, upstairs, bounds: { W, D, D1 } } = this.built;
    this.world = { W, D, D1, colliders, heightAt, upstairs };
    this.ortho.up.set(0, 0, -1); // window end (z = 0) at the top of the screen, kitchen wall (x = 0) on the left, like the plan
    {
      const bb = new THREE.Box3();
      scene.updateMatrixWorld(true);
      for (const gk of ['f1', 'f2', 'stair'] as const) G[gk].traverse(o => {
        if (!(o as THREE.Mesh).isMesh) return;
        bb.setFromObject(o);
        this.highMeshes.push({ o, minY: bb.min.y, vis: o.visible }); this.meshMinY.set(o, bb.min.y);
      });
    }
    scene.add(this.frame3.group);
    this.floor = floorInfo(this.built, layout.floors);
    this.heights = heightInfo(layout.dims, layout.floors);
    // ---- first-person walk presets ----
    const F2 = this.built.F2;
    this.presets = Object.fromEntries(Object.entries(layout.walkSpots).map(([k, s]) => [k, { x: s.x, z: s.z, h: s.level === 2 ? F2 : 0, yaw: s.yaw, pitch: s.pitch, ...(s.eye ? { eye: s.eye } : {}) }]));
    this.startSpot = 'entry' in this.presets ? 'entry' : (Object.keys(layout.walkSpots).find(k => layout.walkSpots[k].label) ?? Object.keys(this.presets)[0]);
    if (!this.startSpot) throw new Error('house.json: walkSpots is empty');
    this.player = { ...this.presets[this.startSpot] };
    this.snap = this.makeSnapshot();
  }

  // ---------- React bridge ----------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;
  private emit() { this.snap = this.makeSnapshot(); for (const fn of this.listeners) fn(); }
  private makeSnapshot(): Snapshot {
    const { group: _group, ...ui } = this.ui;
    return { ...ui, soft: this.soft, touch: this.touch, plan: this.ui.view === '2d' && !this.ui.walk ? this.planInput() : null };
  }

  // ---------- renderer ----------
  /** called once react-three-fiber has created the renderer (WebGL or SoftRenderer) and its canvas */
  attach(renderer: AnyRenderer, soft: boolean) {
    this.renderer = renderer; this.soft = soft;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const el = renderer.domElement, camera = this.camera;
    const controls = this.controls = new OrbitControls(camera, el);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 1;
    controls.maxDistance = 40;
    const controls2 = this.controls2 = new OrbitControls(this.ortho, el);
    Object.assign(controls2, { enableRotate: false, screenSpacePanning: true, enabled: false, minZoom: 0.6, maxZoom: 10, zoomToCursor: true });
    controls2.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    controls2.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    if (soft) controls.addEventListener('change', () => this.renderNow(camera));
    controls2.addEventListener('change', () => { if (this.ui.view === '2d') { this.emit(); if (this.soft) this.renderNow(this.ortho); } });

    const on = <K extends keyof WindowEventMap>(t: EventTarget, type: K, fn: (e: WindowEventMap[K]) => void) => {
      t.addEventListener(type, fn as EventListener); this.cleanup.push(() => t.removeEventListener(type, fn as EventListener));
    };
    on(window, 'blur', () => { for (const k in this.keys) this.keys[k] = false; });
    on(window, 'keydown', e => {
      this.keys[e.code] = true;
      if (e.code === 'Escape' && this.drag2) { e.preventDefault(); this.endDrag(false); return; } // Escape cancels a drag (both views)
      if (e.code === 'Escape') this.exitWalk();
      this.editKey(e);
    });
    on(window, 'keyup', e => { this.keys[e.code] = false; });
    // edit mode: dragging the selected item (2D plan and 3D orbit view). Capture-phase listeners on window run before
    // OrbitControls' and the viewer's own listeners on the canvas, so a press that starts a drag never reaches them (no pan /
    // orbit, no tap).
    const cap = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(type, fn as EventListener, true); this.cleanup.push(() => window.removeEventListener(type, fn as EventListener, true));
    };
    const swallow = (e: Event) => { e.stopImmediatePropagation(); e.preventDefault(); };
    cap('pointerdown', e => {
      if (this.drag2) { swallow(e); if (this.drag2.moved) this.applyMove(); this.endDrag(true); return; } // a second finger ends the drag (with its last move)
      if (e.target !== el) return;
      const hit = this.dragStart(e);
      if (!hit) return;
      swallow(e);
      (document.activeElement as HTMLElement | null)?.blur?.(); // commit a focused toolbar input now, for the item it was typed for
      const view = this.ui.view, primary = this.ui.sel!.id, ids = this.ui.group && view === '2d' ? [...this.ui.group.ids] : [primary]; // groups: 2D only
      const start = Object.fromEntries(ids.map(id => [id, this.store.pose(id)]));
      this.drag2 = { primary, ids, pointerId: e.pointerId, start, cur: { ...start }, sx: e.clientX, sy: e.clientY, moved: false,
        view, p0: view === '2d' ? this.planPoint(e.clientX, e.clientY) : [0, 0], grab: hit.grab };
      // OrbitControls stay still during a drag (frame() skips their update too, or damping would drift the camera)
      this.down2 = null; this.controls2.enabled = false; this.controls.enabled = false; this.ui.dragging = true;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events / old browsers */ }
      this.emit();
    });
    cap('pointermove', e => {
      const d = this.drag2;
      if (!d || e.pointerId !== d.pointerId) return;
      swallow(e);
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) <= TAP_PX) return;
      d.moved = true;
      // one update per animation frame: the selection refresh runs collision tests and soft mode redraws everything
      this.pendingMove = { x: e.clientX, y: e.clientY, free: e.shiftKey };
      if (!this.moveRaf) this.moveRaf = requestAnimationFrame(() => { this.moveRaf = 0; this.applyMove(); });
    });
    const up = (e: PointerEvent) => {
      const d = this.drag2;
      if (!d || e.pointerId !== d.pointerId) return;
      swallow(e);
      try { el.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      if (e.type === 'pointercancel') this.endDrag(false);
      else if (d.moved) { this.applyMove(); this.endDrag(true); } // the last pointer position first
      else { this.endDrag(false); this.tapEdit(e.clientX, e.clientY, this.ui.view === '2d' && (e.shiftKey || e.metaKey)); } // press + release on the selection: cycle (多选: toggle)
    };
    cap('pointerup', up); cap('pointercancel', up);

    // pick furniture in the 2D plan or the 3D orbit view (not in walk mode): a tap/click without dragging
    const pointers2 = new Set<number>();
    on(el, 'pointerdown', e => { pointers2.add(e.pointerId); this.down2 = !this.ui.walk && e.isPrimary && pointers2.size === 1 && (e.pointerType !== 'mouse' || e.button === 0) ? { x: e.clientX, y: e.clientY } : null; }); // right / middle button: pan, never a tap
    on(window, 'pointerup', e => pointers2.delete(e.pointerId)); on(window, 'pointercancel', e => pointers2.delete(e.pointerId));
    on(el, 'pointerup', e => {
      const down2 = this.down2;
      this.down2 = null;
      if (this.ui.walk || !down2 || Math.hypot(e.clientX - down2.x, e.clientY - down2.y) > TAP_PX) return;
      if (this.ui.edit) { this.tapEdit(e.clientX, e.clientY, this.ui.view === '2d' && (e.shiftKey || e.metaKey)); return; }
      const g = this.itemAt(e.clientX, e.clientY);
      if (g && this.ui.sel?.id === g.userData.item.id) { this.ui.sel = null; this.emit(); } else this.selectItem(g);
      this.renderActive();
    });
    // walk mode: drag to look around
    let drag: { x: number; y: number } | null = null;
    on(el, 'pointerdown', e => { if (this.ui.walk) drag = { x: e.clientX, y: e.clientY }; });
    on(window, 'pointerup', () => (drag = null));
    on(window, 'pointermove', e => {
      if (!this.ui.walk || !drag) return;
      const p = this.player;
      p.yaw -= (e.clientX - drag.x) * 0.004; p.pitch = Math.max(-1.2, Math.min(1.2, p.pitch - (e.clientY - drag.y) * 0.004));
      drag = { x: e.clientX, y: e.clientY };
    });

    this.applyUrl(location.hash.slice(1));
    window.__ready = true;
    window.__dbg = { layout: this.layout, itemGroups: this.built.itemGroups, player: this.player, keys: this.keys, stepWalk: this.stepWalk, render: () => { this.updateWalls(); this.updateLabels(); this.renderNow(this.activeCam()); }, viewer: this };
  }
  detach() { this.endDrag(false); if (this.moveRaf) cancelAnimationFrame(this.moveRaf); this.moveRaf = 0; if (this.noteTimer) clearTimeout(this.noteTimer); for (const fn of this.cleanup.splice(0)) fn(); this.controls?.dispose(); this.controls2?.dispose(); this.renderer = null; }

  /** viewport resized (R3F has already resized the renderer) */
  resize() {
    this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
    if (this.ui.view === '2d') { this.fit2D(true); this.emit(); }
    if (this.soft) this.renderNow(this.activeCam());
  }

  /** one animation frame: walk / controls update, fading walls, label sizes, render */
  frame = (delta: number) => {
    if (!this.renderer) return; // not attached yet
    const dt = Math.min(delta, 0.05);
    if (this.ui.walk) this.stepWalk(dt); else if (this.ui.view === '2d') this.controls2.update(); else if (!this.drag2) this.controls.update();
    this.updateWalls(); this.updateLabels();
    this.renderNow(this.activeCam());
    window.__rendered = true; // first frame drawn (the old build set it only in soft mode, where it drew one frame)
  };
  renderNow(cam: THREE.Camera) {
    if (!this.renderer) return;
    this.updateFrame3();
    this.renderer.render(this.scene, cam);
  }
  activeCam() { return this.ui.view === '2d' && !this.ui.walk ? this.ortho : this.camera; }

  /** a floor mode this house has: a one-floor house shows f2 as f1 */
  private clampMode(m: Mode): Mode { return m === 'f2' && this.built.levels === 1 ? 'f1' : m; }
  // ---------- URL hash presets: #all #f1 #f2 #plan-f1 #plan-f2-<itemId> #walk-<spot> (f2 = f1 in a one-floor house) ----------
  applyUrl(hsh: string) {
    const views = this.layout.views;
    if (hsh.startsWith('walk-')) { this.applyVisibility(); this.enterWalk(hsh.slice(5)); }
    else if (hsh.startsWith('plan-')) { const [, f, ...rest] = hsh.split('-'), sel = rest.join('-'); this.ui.mode = this.clampMode(f === 'f2' ? 'f2' : 'f1'); this.setView('2d'); if (sel) this.selectItem(sel); }
    else { const m = this.clampMode(hsh as Mode); this.ui.mode = views[m] ? m : 'all'; this.applyVisibility(); this.flyTo(views[this.ui.mode]); }
  }

  // ---------- actions (UI buttons) ----------
  setMode(mode: Mode) {
    if (!this.renderer) return; // UI clicks before the renderer exists
    this.endDrag(false); this.exitWalk(); this.ui.mode = this.clampMode(mode);
    if (this.ui.view === '2d') { this.ui.sel = null; this.clearGroup(true); this.fit2D(); }
    else if (this.ui.sel && !this.showsLevel(this.levelOf(this.ui.sel.id))) this.ui.sel = null; // 3D: its floor is hidden now
    this.applyVisibility();
    if (this.ui.view === '3d') this.flyTo(this.layout.views[this.ui.mode]);
  }
  setView(v: ViewKind) {
    if (!this.renderer) return;
    this.endDrag(false);
    if (v === '2d' && this.ui.walk) this.exitWalk();
    // the selection stays when its item is on the shown floor (3D 两层 -> 2D: the plan of the selected item's floor)
    const keep = this.ui.sel?.id ?? null;
    this.ui.view = v; this.ui.sel = null; this.clearGroup(false); this.setNote(null);
    if (v === '2d') { if (this.ui.mode === 'all') this.ui.mode = keep && this.levelOf(keep) === 2 ? 'f2' : 'f1'; this.fit2D(); }
    this.applyVisibility();
    if (v === '3d') this.flyTo(this.layout.views[this.ui.mode]);
    if (keep && this.built.records[keep] && this.showsLevel(this.levelOf(keep))) this.selectItem(keep);
    this.renderActive();
  }
  /** the floor an item is on (1 when unknown) */
  private levelOf(id: string): 1 | 2 { return this.built.records[id]?.level === 2 ? 2 : 1; }
  /** is this floor shown now (2D: the plan's floor; 3D: 两层 shows both)? */
  private showsLevel(lv: 1 | 2): boolean {
    if (this.ui.view === '2d' && !this.ui.walk) return lv === this.lv2();
    return this.ui.walk || this.ui.mode === 'all' || lv === (this.ui.mode === 'f2' ? 2 : 1);
  }
  toggleLabels() {
    if (!this.renderer) return;
    this.ui.labels = !this.ui.labels; this.applyVisibility();
  }
  toggleWalk() { if (this.ui.walk) this.exitWalk(); else this.enterWalk(this.startSpot); }
  enterWalk(spot: string) {
    if (!this.renderer || this.drag2) return; // walk is off during a drag
    if (this.ui.view === '2d') this.setView('3d');
    const preset = this.presets[spot];
    Object.assign(this.player, { eye: 1.6 }, preset || this.presets[this.startSpot]); this.ui.spot = preset ? spot : this.startSpot;
    this.ui.walk = true; this.controls.enabled = false; this.camera.fov = 70; this.camera.updateProjectionMatrix(); this.applyVisibility();
  }
  exitWalk() {
    if (!this.ui.walk) return;
    this.ui.walk = false; this.controls.enabled = true; this.camera.fov = 45; this.camera.updateProjectionMatrix(); this.applyVisibility(); this.flyTo(this.layout.views[this.ui.mode]);
  }
  setPad(k: string, down: boolean) { this.pad[k] = down; }

  // ---------- visibility ----------
  private applyVisibility() {
    const { ui } = this, { G } = this.built;
    if (ui.view === '2d' && !ui.walk) return this.apply2D();
    this.restore3D();
    const show1 = ui.mode !== 'f2' || ui.walk, show2 = ui.mode !== 'f1' || ui.walk;
    // the two-floor overview (两层) hides the 1F labels under the 2F ones; a one-floor house always shows them
    G.f1.visible = show1; G.labels1.visible = show1 && ui.labels && (ui.mode !== 'all' || ui.walk || this.built.levels === 1);
    G.f2.visible = show2; G.labels2.visible = show2 && ui.labels;
    G.roof.visible = ui.walk;
    this.emit();
    if (this.soft) this.renderNow(this.camera);
  }
  private restore3D() {
    for (const h of this.highMeshes) h.o.visible = h.vis;
    this.controls2.enabled = false; this.controls.enabled = !this.ui.walk; (this.scene.background as THREE.Color).set(0xe9edf1);
  }
  private apply2D() {
    const { G, F2 } = this.built, lv = this.lv2(), base = lv === 2 ? F2 : 0;
    G.f1.visible = lv === 1; G.f2.visible = lv === 2; G.stair.visible = true; G.roof.visible = false;
    G.labels1.visible = false; G.labels2.visible = false; // 2D draws the label texts in the SVG overlay
    for (const h of this.highMeshes) h.o.visible = h.vis && h.minY <= base + PLAN_HIDE_ABOVE;
    this.controls.enabled = false; this.controls2.enabled = true;
    (this.scene.background as THREE.Color).set(0xf4f5f7);
    this.emit();
    if (this.soft) this.renderNow(this.ortho);
  }
  private flyTo(v: { p: number[]; t: number[] }) {
    const t = new THREE.Vector3(...v.t), off = new THREE.Vector3(...v.p).sub(t);
    if (this.camera.aspect < 1) off.multiplyScalar(Math.min(2.2, 1 / this.camera.aspect));
    this.camera.position.copy(t).add(off); this.controls.target.copy(t); this.controls.update();
  }

  // ---------- 2D plan: top-down orthographic view of one floor + SVG overlay ----------
  lv2(): 1 | 2 { return this.ui.mode === 'f2' ? 2 : 1; }
  /** the editor took an item to the other floor (移到 2F/1F, undo / redo across floors): show that floor, keeping pan and zoom */
  private followFloor() {
    const base = this.lv2() === 2 ? this.built.F2 : 0, dy = base - this.controls2.target.y;
    this.ortho.position.y += dy; this.controls2.target.y += dy;
    this.fit2D(true);
  }
  private fit2D(keep?: boolean) {
    const { bounds: { W, D, D1 }, F2 } = this.built, ortho = this.ortho;
    const lv = this.lv2(), Dl = Math.max(D, D1) + 0.6, base = lv === 2 ? F2 : 0, m = 1.5; // both floors at the same scale; +0.6 m for the scale bar / hint
    const a = innerWidth / innerHeight;
    const panelW = innerWidth < 600 ? 0 : 350; // keep the plan clear of the UI panel on wide screens
    const usableA = (innerWidth - panelW) / innerHeight;
    const halfH = Math.max((Dl + 2 * m) / 2, (W + 2 * m) / 2 / usableA);
    Object.assign(ortho, { top: halfH, bottom: -halfH, left: -halfH * a, right: halfH * a });
    if (!keep) {
      const shift = panelW / innerHeight * halfH; // centre the plan in the area right of the panel
      ortho.zoom = 1; ortho.position.set(W / 2 - shift, base + 30, Dl / 2); this.controls2.target.set(W / 2 - shift, base, Dl / 2);
    }
    ortho.updateProjectionMatrix(); this.controls2.update();
  }
  private pv = new THREE.Vector3();
  /** plan point on the current floor -> screen px */
  P = (x: number, z: number): [number, number] => {
    this.pv.set(x, this.lv2() === 2 ? this.built.F2 : 0, z).project(this.ortho);
    return [(this.pv.x + 1) / 2 * innerWidth, (1 - this.pv.y) / 2 * innerHeight];
  };
  private planInput(): PlanInput {
    const lv = this.lv2(), { plan, labelSprites, bounds: { W, D, D1 } } = this.built;
    return {
      lv, W, D, D1, vw: innerWidth, vh: innerHeight, P: this.P, plan: plan[lv],
      stairSteps: this.layout.stairs?.steps, level: this.layout.plan2d?.[lv],
      labels: this.ui.labels ? labelSprites.filter(sp => sp.userData.level === lv && sp.userData.text).map(sp => ({ x: sp.position.x, z: sp.position.z, text: String(sp.userData.text) })) : [],
      sel: this.ui.sel, group: this.ui.edit ? this.ui.group : null, edit: this.ui.edit, inset: this.ui.edit ? this.inset : 0,
      wallItems: this.ui.edit ? this.wallBars().map(b => ({ id: b.id, a: b.a, b: b.b, sel: b.id === this.ui.sel?.id })) : undefined,
    };
  }
  /** wall items on the shown floor as bars along their wall face (plan points a -> b), with their hit strips (plan rects) */
  private wallBars(): { id: string; a: XZ; b: XZ; hit: Rect }[] {
    const lv = this.lv2(), out: { id: string; a: XZ; b: XZ; hit: Rect }[] = [];
    const [ax] = this.P(0, 0), [bx] = this.P(1, 0), pxPerM = Math.abs(bx - ax) || 1, deep = WALL_HIT_PX / pxPerM;
    for (const rec of Object.values(this.built.records)) {
      if (rec.level !== lv || rec.item.source !== 'furniture' || !isWallItem(rec.item) || !pickable(rec.item) || !rec.boxes.length) continue;
      const id = rec.item.id, pose = this.livePose(id), w = wallSegment(this.built, rec, pose);
      if (!w) continue;
      const r = footprint(rec, pose).rect, s = w.n[0] || w.n[1];
      const [t1, t2] = w.axis === 'x' ? [r.z1, r.z2] : [r.x1, r.x2], [n1, n2] = w.axis === 'x' ? [r.x1, r.x2] : [r.z1, r.z2];
      const pad = Math.max(0, (deep - (t2 - t1)) / 2); // narrow items: the strip is still WALL_HIT_PX long
      const h1 = s > 0 ? w.face - deep : Math.min(w.face, n1), h2 = s > 0 ? Math.max(w.face, n2) : w.face + deep;
      const pt = (n: number, t: number): XZ => (w.axis === 'x' ? [n, t] : [t, n]);
      const hit: Rect = w.axis === 'x' ? { x1: h1, x2: h2, z1: t1 - pad, z2: t2 + pad } : { x1: t1 - pad, x2: t2 + pad, z1: h1, z2: h2 };
      out.push({ id, a: pt(w.face, t1), b: pt(w.face, t2), hit });
    }
    return out;
  }
  private ray = new THREE.Raycaster();
  /** every pickable item under a screen point, nearest first (each once); 3D: see pick3D */
  itemsAt(clientX: number, clientY: number): THREE.Object3D[] {
    if (this.ui.view === '3d' && !this.ui.walk) return this.pick3D(clientX, clientY).items;
    const { G } = this.built, out: THREE.Object3D[] = [];
    this.ray.setFromCamera(new THREE.Vector2(clientX / innerWidth * 2 - 1, -(clientY / innerHeight) * 2 + 1), this.ortho);
    for (const h of this.ray.intersectObjects([this.lv2() === 2 ? G.f2 : G.f1], true)) {
      if (!h.object.visible) continue;
      let o: THREE.Object3D | null = h.object; while (o && !o.userData.item) o = o.parent;
      if (o && pickable(o.userData.item) && !out.includes(o)) out.push(o);
    }
    // edit mode: wall items whose strip is under the point, after the raycast hits (a tap again on the spot cycles to them;
    // the raycast misses frames hidden above the plan cut and flat pictures)
    if (this.ui.edit && this.ui.view === '2d' && !this.ui.walk) {
      const [x, z] = this.planPoint(clientX, clientY);
      for (const b of this.wallBars()) {
        const g = this.built.itemGroups[b.id];
        if (g && x >= b.hit.x1 && x <= b.hit.x2 && z >= b.hit.z1 && z <= b.hit.z2 && !out.includes(g)) out.push(g);
      }
    }
    return out;
  }
  itemAt(clientX: number, clientY: number): THREE.Object3D | null { return this.itemsAt(clientX, clientY)[0] ?? null; }
  private ndc(clientX: number, clientY: number) { return new THREE.Vector2(clientX / innerWidth * 2 - 1, -(clientY / innerHeight) * 2 + 1); }
  /** 3D orbit view: the perspective camera's ray against the shown floors and the stairs (src/three/pick3d.ts: hidden and
   *  see-through meshes are skipped, an opaque wall / slab ends the list) */
  pick3D(clientX: number, clientY: number): Pick3D {
    const { G } = this.built;
    this.ray.setFromCamera(this.ndc(clientX, clientY), this.camera);
    return pickHits(this.ray.intersectObjects([G.f1, G.f2, G.stair], true), pickable);
  }
  /** select an item (or nothing) in either view: the size card / edit bar data from its meshes and its footprint */
  selectItem(id: string | THREE.Object3D | null, quiet = false) {
    const g = typeof id === 'string' ? this.built.itemGroups[id] : id;
    if (!g) { this.ui.sel = null; this.emit(); return; }
    const it = g.userData.item, bb = new THREE.Box3(), W = this.built.bounds.W;
    // bounds of the meshes the 2D plan shows (under the plan cut on the item's floor), in both views, so the size and 离左墙 /
    // 离窗墙 agree between 2D and 3D; an item with nothing under the cut (seen in 3D only): all its visible meshes
    const lv = this.built.records[it.id]?.level, cut = (lv === 2 ? this.built.F2 : 0) + PLAN_HIDE_ABOVE;
    g.traverse(o => { if ((o as THREE.Mesh).isMesh && o.visible && !((this.meshMinY.get(o) ?? -Infinity) > cut)) bb.expandByObject(o); });
    if (bb.isEmpty()) g.traverse(o => { if ((o as THREE.Mesh).isMesh && o.visible) bb.expandByObject(o); });
    this.ui.sel = { id: it.id, name: it.name || it.id, sub: (it.ikea || []).join(' · '), x1: Math.max(0, bb.min.x), x2: Math.min(W, bb.max.x), z1: bb.min.z, z2: bb.max.z };
    const rec = this.built.records[it.id];
    if (it.source === 'furniture' && rec?.boxes.length) {
      const pose = this.livePose(it.id), fp = footprint(rec, pose), wall = isWallItem(it);
      Object.assign(this.ui.sel, {
        movable: movable(it), rotY: normRot(pose.rotY), poly: fp.poly,
        collides: wall
          ? wallCollides(this.built, it.id, pose, id => this.livePose(id), this.wallObs[rec.level] ??= wallObstacles(this.built, rec.level))
          : collides(this.built, it.id, pose, id => this.livePose(id), this.houseObs[rec.level] ??= houseObstacles(this.built, rec.level)),
        floorWarn: wall ? null : floorProblem(rec, pose, this.floor), added: this.store.isAdded(it.id), moved: !!this.store.edits.moves[it.id],
      });
      if (wall) { // bounds from the footprint: frames hidden above the plan cut have no visible meshes
        const w = wallSegment(this.built, rec, pose), h = itemHeight(rec, pose, this.heights);
        Object.assign(this.ui.sel, { ...fp.rect, wall: { slide: w?.axis === 'z' ? 'x' : 'z' }, height: h.bottom, top: h.top }); // slides across its normal axis
      }
    }
    if (!quiet) this.emit();
  }

  /** an item's pose now: the drag's current pose while it is dragged (not committed yet), else the store's */
  private livePose(id: string): Pose { return this.drag2?.cur[id] ?? this.store.pose(id); }

  // ---------- 多选: a group of furniture items moved together (phase 2d) ----------
  /** can this item join a 多选 group? null = yes, else the note why not (wall items, locked / house items) */
  private joinProblem(id: string): string | null {
    const rec = this.built.records[id];
    if (!rec || rec.item.source !== 'furniture' || !movable(rec.item)) return '固定物件不能多选';
    if (isWallItem(rec.item)) return '挂墙物件不能多选';
    return null;
  }
  /** 多选 on / off. On: the selected item (if it can join) becomes the first member. Off: back to single selection (the last tapped member) */
  setMulti(on: boolean) {
    if (!this.renderer || this.ui.multi === on || this.drag2 || (on && this.ui.view !== '2d')) return; // 多选 is 2D only
    this.ui.multi = on;
    const sel = this.ui.sel?.id;
    if (on) {
      this.gids = sel && !this.joinProblem(sel) ? [sel] : [];
      if (sel && !this.gids.length) this.ui.sel = null;
    } else this.gids = [];
    this.setNote(null);
    this.applyGroup(on ? undefined : sel);
    this.renderActive();
  }
  /** leave the group (Escape, floor switch, leaving 2D or edit mode); keepMulti: 多选 stays on with no members */
  private clearGroup(keepMulti: boolean) {
    this.gids = []; this.ui.group = null;
    if (!keepMulti) this.ui.multi = false;
  }
  private setNote(text: string | null) {
    if (this.noteTimer) { clearTimeout(this.noteTimer); this.noteTimer = null; }
    this.ui.note = text;
    if (text) this.noteTimer = setTimeout(() => { this.noteTimer = null; this.ui.note = null; this.emit(); }, NOTE_MS);
  }
  /** 多选 tap: the topmost item under the point joins or leaves the group (no cycling); empty floor does nothing */
  private toggleAt(clientX: number, clientY: number) {
    const g = this.itemAt(clientX, clientY);
    if (!g) return;
    const id: string = g.userData.item.id, bad = this.joinProblem(id);
    if (bad) { this.setNote(bad); this.emit(); return; }
    this.setNote(null);
    const i = this.gids.indexOf(id);
    if (i >= 0) this.gids = this.gids.filter(x => x !== id); else this.gids = [...this.gids, id];
    this.applyGroup(i >= 0 ? undefined : id);
    this.renderActive();
  }
  /** select according to gids: none -> nothing, one -> that item alone, more -> the group (primary: `primary` if a member, else
   *  the current selection if a member, else the last one) */
  private applyGroup(primary?: string) {
    const ids = this.gids;
    if (!ids.length) { this.ui.group = null; if (this.ui.multi) this.ui.sel = null; this.emit(); return; }
    const p = primary && ids.includes(primary) ? primary : this.ui.sel && ids.includes(this.ui.sel.id) ? this.ui.sel.id : ids[ids.length - 1];
    if (ids.length === 1) { this.ui.group = null; this.selectItem(p); return; }
    this.selectItem(p, true);
    this.ui.group = this.groupSel(ids);
    this.emit();
  }
  /** the group's drawing / card data from the live poses: members don't collide with each other */
  private groupSel(ids: string[]): GroupSel {
    const skip = new Set(ids), members: GroupSel['members'] = [], poses = Object.fromEntries(ids.map(id => [id, this.livePose(id)]));
    for (const id of ids) {
      const rec = this.built.records[id], pose = this.livePose(id), fp = footprint(rec, pose);
      const col = collides(this.built, id, pose, i => this.livePose(i), this.houseObs[rec.level] ??= houseObstacles(this.built, rec.level), skip);
      const fw = floorProblem(rec, pose, this.floor);
      members.push({ id, poly: fp.poly, bad: fw ? 'offfloor' : col ? 'collides' : null, note: fw ?? (col ? '与其他物体重叠' : null) });
    }
    return { ids: [...ids], key: [...ids].sort().join(','), ...groupRect(this.built.records, poses), members };
  }
  /** after a change of the poses: the selection (and the group) drawn again from them */
  private refreshSel() {
    if (this.ui.group) this.applyGroup(this.ui.sel?.id);
    else if (this.ui.sel) this.selectItem(this.ui.sel.id);
    else this.emit();
  }
  /** set the group's poses (f: the current poses -> the new ones) as one undo step */
  private commitGroup(f: (poses: Record<string, Pose>) => Record<string, Pose>, merge?: string) {
    const g = this.ui.group;
    if (!g || this.drag2) return;
    const cur = Object.fromEntries(g.ids.map(id => [id, this.store.pose(id)]));
    const next = f(cur);
    for (const p of Object.values(next)) p.pos = [roundPos(p.pos[0]), roundPos(p.pos[1])];
    if (!this.store.commitMany(next, merge)) return;
    this.syncScene(g.ids); this.applyGroup(); this.renderActive();
  }

  // ---------- 2D editor (src/edit/): drag, nudge, rotate, distances, undo/redo, revert, discard ----------
  setEdit(on: boolean) {
    if (!this.renderer || this.ui.edit === on || (on && READ_ONLY)) return; // READ_ONLY build: never (guards window.__dbg)
    this.endDrag(false);
    this.ui.edit = on;
    if (!on) { this.clearGroup(false); this.setNote(null); }
    if (this.ui.sel) this.selectItem(this.ui.sel.id); else this.emit();
    this.renderActive();
  }
  setStep(step: number) { this.ui.step = step; this.emit(); }
  /** px the edit toolbar takes at the bottom of the screen (measured by App): the size card stays above it */
  inset = 0;
  setInset(px: number) { if (px !== this.inset) { this.inset = px; this.emit(); } }
  /** soft mode draws on demand: redraw the active view after an edit / selection change (WebGL draws every frame anyway) */
  private renderActive() { if (this.soft) this.renderNow(this.activeCam()); }
  /** the selection frame in the 3D orbit view: around the selected item's visible meshes, edges thicker farther away; hidden in 2D / walk */
  private updateFrame3() {
    const sel = this.ui.sel, g = sel && this.ui.view === '3d' && !this.ui.walk ? this.built.itemGroups[sel.id] : undefined;
    const bb = new THREE.Box3();
    g?.traverse(o => { if ((o as THREE.Mesh).isMesh && o.visible) bb.expandByObject(o); });
    if (!g || bb.isEmpty()) { this.frame3.hide(); return; }
    const t = Math.max(0.01, Math.min(0.08, bb.distanceToPoint(this.camera.position) * 0.0035));
    this.frame3.set(bb.expandByScalar(t / 2), !!sel!.collides || !!sel!.floorWarn, t); // edges just outside the item's faces
  }
  /** plan point (x, z) under a screen point (orthographic top view: unproject and drop y) */
  planPoint(clientX: number, clientY: number): XZ {
    const v = new THREE.Vector3(clientX / innerWidth * 2 - 1, -(clientY / innerHeight) * 2 + 1, 0).unproject(this.ortho);
    return [v.x, v.z];
  }
  /** does a press start dragging the selected item (edit mode, a movable item, primary pointer, left button)? 2D: see dragHit;
   *  3D: see dragHit3D (and its grab plane) */
  private dragStart(e: PointerEvent): { grab?: GrabPlane } | null {
    if (this.ui.walk || !this.ui.edit || !this.ui.sel?.movable || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return null;
    if (this.ui.view === '2d') return this.dragHit(e) ? {} : null;
    const grab = this.dragHit3D(e.clientX, e.clientY);
    return grab ? { grab } : null;
  }
  /** 2D: within DRAG_SLOP px of the selection's outline or on any of its meshes under the point (多选: see below) */
  private dragHit(e: PointerEvent): boolean {
    const sel = this.ui.sel;
    if (!sel?.poly) return false;
    const [ax] = this.P(0, 0), [bx] = this.P(1, 0), pxPerM = Math.abs(bx - ax) || 1;
    if (this.ui.multi) {
      // 多选: the topmost item under the point decides (a member: drag the group; another item: a tap toggles it); on empty
      // floor, a press within DRAG_SLOP of a member's outline drags the group
      const polys = this.ui.group ? this.ui.group.members.map(m => m.poly) : [sel.poly];
      const ids = this.ui.group ? this.ui.group.ids : [sel.id], top = this.itemAt(e.clientX, e.clientY);
      if (top) return ids.includes(top.userData.item.id);
      const p = this.planPoint(e.clientX, e.clientY);
      return polys.some(poly => distToPoly(p, poly) * pxPerM <= DRAG_SLOP);
    }
    if (distToPoly(this.planPoint(e.clientX, e.clientY), sel.poly) * pxPerM <= DRAG_SLOP) return true;
    return this.itemsAt(e.clientX, e.clientY).some(g => g.userData.item.id === sel.id);
  }
  /**
   * 3D: the press must land on the selected item: the nearest hit that blocks the ray (not see-through) is one of its meshes;
   * the grab plane goes through that hit point. For small items, a press within DRAG_SLOP px of the item's projected bounding
   * box also grabs it (on the plane through its box centre), unless another item or something opaque in front of it is hit
   * first. Floor items move on the horizontal plane, wall items on the plane of their wall face. null: no drag (orbit / tap).
   */
  private dragHit3D(clientX: number, clientY: number): GrabPlane | null {
    const sel = this.ui.sel, rec = sel && this.built.records[sel.id], g = sel && this.built.itemGroups[sel.id];
    if (!sel || !rec || !g) return null;
    const pose = this.store.pose(sel.id), w = isWallItem(rec.item) ? wallSegment(this.built, rec, pose) : null;
    const n: V3 = w ? [w.n[0], 0, w.n[1]] : [0, 1, 0];
    const { block } = this.pick3D(clientX, clientY);
    if (block?.id === sel.id) return { p: block.point, n };
    if (block?.id) return null; // another item in front
    const bb = new THREE.Box3();
    g.traverse(o => { if ((o as THREE.Mesh).isMesh && o.visible) bb.expandByObject(o); });
    if (bb.isEmpty()) return null;
    // projected bounding box in screen px (corners behind the camera: no slop)
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
    for (let i = 0; i < 8; i++) {
      const v = new THREE.Vector3(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
      if (v.clone().sub(this.camera.position).dot(this.camera.getWorldDirection(new THREE.Vector3())) <= 0) return null;
      v.project(this.camera);
      const sx = (v.x + 1) / 2 * innerWidth, sy = (1 - v.y) / 2 * innerHeight;
      x1 = Math.min(x1, sx); x2 = Math.max(x2, sx); y1 = Math.min(y1, sy); y2 = Math.max(y2, sy);
    }
    if (clientX < x1 - DRAG_SLOP || clientX > x2 + DRAG_SLOP || clientY < y1 - DRAG_SLOP || clientY > y2 + DRAG_SLOP) return null;
    const c = bb.getCenter(new THREE.Vector3()), p: V3 = [c.x, c.y, c.z];
    if (w) { if (w.axis === 'x') p[0] = w.face; else p[2] = w.face; }
    const { origin: o, direction: d } = this.ray.ray, del = grabDelta([o.x, o.y, o.z], [d.x, d.y, d.z], { p, n });
    if (!del) return null;
    const q: V3 = [p[0] + del[0], p[1] + del[1], p[2] + del[2]];
    if (block && block.distance < Math.hypot(q[0] - o.x, q[1] - o.y, q[2] - o.z) - 0.05) return null; // a wall / slab in front
    return { p: q, n };
  }
  /** apply the latest pointer position of the drag (once per animation frame, and on release): the new poses, placed live */
  private applyMove() {
    if (this.moveRaf) { cancelAnimationFrame(this.moveRaf); this.moveRaf = 0; }
    const d = this.drag2, m = this.pendingMove;
    this.pendingMove = null;
    if (!d || !m) return;
    const rec = this.built.records[d.primary], wall = isWallItem(rec.item), walls = wallRects(this.built, rec.level);
    if (d.view === '3d') {
      this.ray.setFromCamera(this.ndc(m.x, m.y), this.camera);
      const { origin: o, direction: dir } = this.ray.ray;
      const del = grabDelta([o.x, o.y, o.z], [dir.x, dir.y, dir.z], d.grab!);
      if (!del) return; // grazing, behind the camera or too far: the item keeps its last pose
      const delta: XZ = [del[0], del[2]];
      d.cur = { [d.primary]: wall ? wallDragPose(this.built, rec, d.start[d.primary], delta, del[1], this.heights, m.free) : dragPose(rec, d.start[d.primary], delta, walls, m.free) };
    } else {
      const p = this.planPoint(m.x, m.y), delta: XZ = [p[0] - d.p0[0], p[1] - d.p0[1]];
      if (d.ids.length > 1) d.cur = groupDragPoses(this.built.records, d.start, delta, walls, m.free);
      else d.cur = { [d.primary]: wall ? wallDragPose(this.built, rec, d.start[d.primary], delta, 0, this.heights, m.free) : dragPose(rec, d.start[d.primary], delta, walls, m.free) };
    }
    for (const id of d.ids) previewPlace(this.built, id, d.cur[id]);
    this.refreshSel(); this.renderActive();
  }
  /** finish (commit: one undo step if it moved) or cancel (back to the start pose) a drag */
  endDrag(commit: boolean) {
    const d = this.drag2;
    if (!d) return;
    if (this.moveRaf) { cancelAnimationFrame(this.moveRaf); this.moveRaf = 0; }
    this.pendingMove = null;
    this.drag2 = null; this.ui.dragging = false;
    if (this.controls2) this.controls2.enabled = this.ui.view === '2d' && !this.ui.walk;
    if (this.controls) this.controls.enabled = this.ui.view === '3d' && !this.ui.walk;
    const wasSel = this.ui.sel?.id === d.primary;
    // a wall item's drag may also change its elev (lifted onto the 2F step): syncScene rebuilds it then (the preview only moved it)
    if (commit && d.moved) {
      const ok = d.ids.length > 1 ? this.store.commitMany(d.cur) : this.store.commit(d.primary, d.cur[d.primary]);
      if (ok) this.syncScene(d.ids);
    } else if (d.moved) for (const id of d.ids) this.place(id, d.start[id]); // also puts a lifted wall item back at rec.base
    if (this.ui.group) this.applyGroup(d.primary);
    else if (wasSel) this.selectItem(d.primary); else this.emit(); // a rebuild (syncScene) clears the selection: select it again
    this.renderActive();
  }
  /** edit-mode tap: the selected item again -> the next item stacked under the point; empty floor -> deselect.
   *  多选 on (or Shift / ⌘ held: turns 多选 on): the topmost item joins or leaves the group */
  private tapEdit(clientX: number, clientY: number, mod = false) {
    if (mod && !this.ui.multi) { if (!this.itemAt(clientX, clientY)) return; this.setMulti(true); } // a stray Shift+click on empty floor changes nothing
    if (this.ui.multi) { this.toggleAt(clientX, clientY); return; }
    const hits = this.itemsAt(clientX, clientY), cur = this.ui.sel?.id;
    const i = hits.findIndex(g => g.userData.item.id === cur);
    this.selectItem(hits.length ? hits[(i + 1) % hits.length] : null);
    this.renderActive();
  }
  /** move an item's group, colliders, labels and keep the layout item in step (new arrays: never mutate the imported pos) */
  private place(id: string, pose: Pose) {
    this.built.placeItem(id, pose);
    const it = this.built.records[id].item;
    it.pos = [pose.pos[0], pose.pos[1]]; it.rotY = pose.rotY;
  }
  /** set the selected item's pose as one undo step (merge: key merging rapid repeats, e.g. nudges) */
  private commitSel(f: (p: Pose, id: string) => Pose, merge?: string) {
    const sel = this.ui.sel;
    if (!sel?.movable || this.drag2) return;
    const cur = this.store.pose(sel.id), rec = this.built.records[sel.id];
    let pose = f(cur, sel.id);
    pose.pos = [roundPos(pose.pos[0]), roundPos(pose.pos[1])];
    if (rec && isWallItem(rec.item)) pose = clampElev(rec, constrainWall(this.built, rec, cur, pose), this.heights); // on their wall line and stretch, above the floor under them
    if (!this.store.commit(sel.id, pose, merge)) return;
    this.syncScene([sel.id]); this.selectItem(sel.id); this.renderActive();
  }
  nudge(dx: number, dz: number) {
    if (this.ui.group) { const d = this.ui.step; this.commitGroup(ps => Object.fromEntries(Object.entries(ps).map(([id, p]) => [id, { ...p, pos: [p.pos[0] + dx * d, p.pos[1] + dz * d] as XZ }])), 'nudge'); return; }
    this.commitSel(p => ({ ...p, pos: [p.pos[0] + dx * this.ui.step, p.pos[1] + dz * this.ui.step] }), 'nudge'); }
  /** rotate to rotY degrees about the footprint centre */
  setRotation(deg: number, id?: string) {
    if (!Number.isFinite(deg) || (id && this.ui.sel?.id !== id) || this.selWall() || this.ui.group) return;
    this.commitSel((p, id) => rotateAbout(p, footprint(this.built.records[id], p).centre, deg));
  }
  /** ±90° buttons: the selection about its footprint centre; a 多选 group as one piece about its union footprint's centre */
  rotateBy(deg: number) {
    if (this.ui.group) { this.commitGroup(ps => groupRotate(this.built.records, ps, deg)); return; }
    const sel = this.ui.sel; if (sel) this.setRotation(this.store.pose(sel.id).rotY + deg);
  }
  /** is the selection a wall item (slides along its wall, has a height; no rotation, no floor change)? */
  private selWall(): boolean { const rec = this.ui.sel && this.built.records[this.ui.sel.id]; return !!rec && isWallItem(rec.item); }
  /** 离地: the selected wall item's bottom (mm) above the floor under it, clamped to the floor and the ceiling */
  setHeight(mm: number, id?: string) {
    const sel = this.ui.sel;
    if (!sel || !Number.isFinite(mm) || (id && sel.id !== id) || !this.selWall() || this.ui.group) return;
    this.commitSel((p, id) => ({ ...p, elev: elevFor(this.built.records[id], p, mm / 1000, this.heights) }));
  }
  /** 离地 ▲ / ▼: one step (1 cm / 5 cm) up or down; rapid presses merge into one undo step */
  nudgeHeight(dir: 1 | -1) {
    if (!this.selWall() || this.ui.group) return;
    this.commitSel((p, id) => {
      const rec = this.built.records[id];
      return { ...p, elev: elevFor(rec, p, itemHeight(rec, p, this.heights).bottom + dir * this.ui.step, this.heights) };
    }, 'elev');
  }
  /** set the footprint's distance (mm) to the x = 0 wall (axis x, 离左墙) or the z = 0 window wall (axis z, 离窗墙); a 多选 group:
   *  its union footprint's (id = the group's key) */
  setDistance(axis: 'x' | 'z', mm: number, id?: string) {
    const g = this.ui.group;
    if (g) {
      if (!Number.isFinite(mm) || (id && id !== g.key)) return;
      const d = mm / 1000 - (axis === 'x' ? g.x1 : g.z1);
      this.commitGroup(ps => Object.fromEntries(Object.entries(ps).map(([i, p]) => [i, { ...p, pos: (axis === 'x' ? [p.pos[0] + d, p.pos[1]] : [p.pos[0], p.pos[1] + d]) as XZ }])));
      return;
    }
    const sel = this.ui.sel;
    if (!sel || !Number.isFinite(mm) || (id && sel.id !== id)) return; // typed for another item (selection changed before blur)
    const d = mm / 1000 - (axis === 'x' ? sel.x1 : sel.z1);
    this.commitSel(p => ({ ...p, pos: axis === 'x' ? [p.pos[0] + d, p.pos[1]] : [p.pos[0], p.pos[1] + d] }));
  }
  /**
   * Bring the scene in step with the store for these ids: an item the store no longer has is removed, a new one is built, one
   * that changed floor is rebuilt there, any other is moved (place). Undo, redo, revert, discard and the add / duplicate /
   * delete / floor actions all go through here. Keeps highMeshes and layout.items (window.__dbg) in step.
   */
  private syncScene(ids: string[]) {
    for (const id of ids) {
      const rec = this.built.records[id];
      if (rec && rec.item.source !== 'furniture') continue;
      const want = this.store.item(id), lv = want?.level === 2 ? 2 : 1;
      // a floor change or a height change (elev is fixed into the build: the group's base and the plan cut) rebuilds the item
      if (rec && (!want || rec.level !== lv || Math.abs(rec.base - ((lv === 2 ? this.built.F2 : 0) + (want.elev ?? 0))) > 1e-9)) this.dropItem(id);
      if (!want) continue;
      if (!this.built.records[id]) this.buildItem(want); else this.place(id, this.store.pose(id));
    }
  }
  private dropItem(id: string) {
    const g = this.built.itemGroups[id];
    this.highMeshes = this.highMeshes.filter(h => h.o.parent !== g);
    this.built.removeItem(id);
    const i = this.layout.items.findIndex(it => it.id === id);
    if (i >= 0) this.layout.items.splice(i, 1);
    if (this.ui.sel?.id === id) this.ui.sel = null;
    if (this.gids.includes(id)) this.gids = this.gids.filter(x => x !== id);
  }
  private buildItem(fi: FurnitureItem) {
    const it = this.composer.item(fi, 'furniture'), rec = this.built.addItem(it), bb = new THREE.Box3();
    this.layout.items.push(it);
    const in2D = this.ui.view === '2d' && !this.ui.walk, base = this.lv2() === 2 ? this.built.F2 : 0;
    rec.g.traverse(o => {
      if (!(o as THREE.Mesh).isMesh) return;
      bb.setFromObject(o);
      const h = { o, minY: bb.min.y, vis: o.visible };
      this.highMeshes.push(h); this.meshMinY.set(o, bb.min.y);
      if (in2D) o.visible = h.vis && h.minY <= base + PLAN_HIDE_ABOVE;
    });
  }
  /** after undo / redo / revert / discard: sync the scene; one item changed -> show its floor and select it. group (a 多选 step
   *  undone / redone): the members that still exist are selected as the group again, on their floor (in 3D, where 多选 is off,
   *  one member is selected) */
  private applyStore(ids: string[], group = false) {
    this.syncScene(ids);
    const live = group ? ids.filter(id => this.built.records[id] && !this.joinProblem(id)) : [];
    const one = live.length === 1 ? this.built.records[live[0]] : !group && ids.length === 1 ? this.built.records[ids[0]] : undefined;
    const show = (lv: number) => {
      if (this.ui.view === '2d' && lv !== this.lv2()) { this.ui.mode = lv === 2 ? 'f2' : 'f1'; this.followFloor(); this.applyVisibility(); }
      // 3D 只看 1F / 2F: show the item's floor, camera where it is (no flyTo); 两层 shows both
      else if (this.ui.view === '3d' && !this.ui.walk && !this.showsLevel(lv === 2 ? 2 : 1)) { this.ui.mode = lv === 2 ? 'f2' : 'f1'; this.applyVisibility(); }
    };
    if (live.length > 1 && (this.ui.view !== '2d' || this.ui.walk)) { // a 多选 step undone / redone in 3D: 多选 is 2D only, select one member
      const id = this.ui.sel && live.includes(this.ui.sel.id) ? this.ui.sel.id : live[live.length - 1];
      show(this.built.records[id].level); this.selectItem(id);
    } else if (live.length > 1) {
      show(this.built.records[live[0]].level);
      this.ui.multi = true; this.gids = live;
      this.applyGroup(this.ui.sel && live.includes(this.ui.sel.id) ? this.ui.sel.id : undefined);
    } else if (one) {
      show(one.level);
      const id = one.item.id;
      if (this.ui.multi) { this.gids = this.joinProblem(id) ? [] : [id]; this.ui.group = null; }
      this.selectItem(id);
    } else if (this.ui.group) this.applyGroup(); // e.g. 全部丢弃 with a group: the members that still exist (dropItem took the others out)
    else if (this.ui.sel && this.built.records[this.ui.sel.id]) this.selectItem(this.ui.sel.id);
    else { this.ui.sel = null; this.emit(); }
    this.renderActive();
  }
  undo() { if (!this.drag2) { const r = this.store.undo(); this.applyStore(r.ids, r.group); } }
  redo() { if (!this.drag2) { const r = this.store.redo(); this.applyStore(r.ids, r.group); } }
  revertSel() { const sel = this.ui.sel; if (sel && !this.drag2 && !this.ui.group && this.store.revert(sel.id)) this.applyStore([sel.id]); }
  discardAll() { if (!this.drag2) this.applyStore(this.store.discardAll()); }
  /** can the editor act on the selection now (edit mode in the 2D plan or the 3D orbit view, a movable item, no drag)? */
  private editable(): string | null {
    const sel = this.ui.sel;
    return !this.ui.walk && this.ui.edit && !this.drag2 && !this.ui.group && sel?.movable ? sel.id : null;
  }
  /** 复制一件: a copy of the selected item 30 cm away (+x, else +z, −x, −z: the first that stays on the floor), selected */
  duplicateSel() {
    const id = this.editable(), src = id ? this.store.item(id) : null;
    if (!id || !src) return;
    const { id: _id, name, level, pos: _p, rotY, label: _l, ...rest } = clone(src);
    const nid = this.store.newId(id), p0 = this.store.pose(id), rec = this.built.records[id];
    let pose: Pose;
    if (isWallItem(rec.item)) {
      // wall item: next to the original on the same wall stretch, its width + 10 cm along the wall (else the other side), same height
      const wo = this.wallObs[rec.level] ??= wallObstacles(this.built, rec.level);
      pose = wallDupPose(this.built, rec, p0, p => !wallCollides(this.built, id, p, i => this.livePose(i), wo));
    } else {
      const depth = (p0.level === 2 ? this.floor.D : this.floor.D1) + 1e-6, W = this.floor.W + 1e-6;
      const fits = (p: typeof p0) => { const r = footprint(rec, p).rect; return r.x1 >= -1e-6 && r.x2 <= W && r.z1 >= -1e-6 && r.z2 <= depth; };
      const cands = ([[DUP_OFFSET, 0], [0, DUP_OFFSET], [-DUP_OFFSET, 0], [0, -DUP_OFFSET]] as XZ[]).map(([dx, dz]) => ({ ...p0, pos: [roundPos(p0.pos[0] + dx), roundPos(p0.pos[1] + dz)] as XZ }));
      pose = cands.find(fits) ?? cands[0];
    }
    this.store.add(withPose({ id: nid, name: this.store.newName(name), level, pos: pose.pos, ...(rotY !== undefined ? { rotY } : {}), ...rest } as FurnitureItem, pose), id);
    this.applyStore([nid]);
  }
  /** 添加: a new item from a prefab (ADD_PREFABS) with its footprint centred in the current 2D view, on the shown floor */
  addPrefab(prefab: string) {
    const def = ADD_PREFABS.find(a => a.prefab === prefab), pf = this.layout.prefabs?.[prefab];
    if (!def || !pf || this.ui.view !== '2d' || this.ui.walk || !this.ui.edit || this.drag2) return;
    const lv = this.lv2(), depth = lv === 2 ? this.floor.D : this.floor.D1, W = this.floor.W;
    // the middle of what the user sees: right of the panel on wide screens (see fit2D), above the edit toolbar
    const panelW = innerWidth < 600 ? 0 : 350, [tx, tz] = this.planPoint((panelW + innerWidth) / 2, (innerHeight - this.inset) / 2);
    const id = this.store.newId(def.idBase), buy = pf.buy ? clone(pf.buy) : undefined;
    const name = (buy?.[0] && this.composer.productName(buy[0].product)) || def.label;
    const item: FurnitureItem = { id, name: this.store.names().includes(name) ? this.store.newName(name) : name, level: lv, pos: [0, 0], rotY: 0, prefab, ...(buy ? { buy } : {}) };
    if (def.wall) {
      const pose = this.wallPlace({ ...item, mount: def.wall.mount, parts: clone(def.wall.parts) }, [tx, tz]);
      if (!pose) return;
      this.store.add(withPose({ ...item, mount: def.wall.mount, parts: clone(def.wall.parts) }, pose), `prefab:${prefab}`);
      this.applyStore([id]);
      return;
    }
    // the prefab's local footprint (origins sit at a corner or the seat centre): build it once into the scene to measure it and
    // take it out again (removeItem undoes everything addItem did), then add it through the store with its footprint centred
    const probe = this.built.addItem(this.composer.item(item, 'furniture')), r = footprint(probe, { pos: [0, 0], rotY: 0 }).rect;
    this.built.removeItem(id);
    // footprint centre on the view centre, then the whole footprint kept on the floor (x 0..W, z 0..depth)
    const fit = (want: number, lo: number, hi: number, max: number) => Math.max(-lo, Math.min(max - hi, want - (lo + hi) / 2));
    const cm = (v: number) => Math.round(v * 100) / 100;
    this.store.add({ ...item, pos: [cm(fit(tx, r.x1, r.x2, W)), cm(fit(tz, r.z1, r.z2, depth))] }, `prefab:${prefab}`);
    this.applyStore([id]);
  }
  /**
   * Where a new wall item goes: on the house wall face of the shown floor nearest to the view centre `at` where it fits, facing
   * into the room (rotY turns its mount direction to the face's normal), its back on the face, centred along the wall on the
   * view centre and kept inside the free stretch (constrainWall). null when no wall stretch on this floor is long enough.
   */
  private wallPlace(item: FurnitureItem, at: XZ): Pose | null {
    const lv = this.lv2();
    const probe = this.built.addItem(this.composer.item({ ...item, pos: [0, 0], rotY: 0 }, 'furniture'));
    try { return nearestWallPose(this.built, probe, lv, at, { W: this.floor.W, depth: lv === 2 ? this.floor.D : this.floor.D1 }); }
    finally { this.built.removeItem(item.id); }
  }
  /** 删除: the selected item leaves the scene (undo brings it back); no confirmation */
  deleteSel() {
    const g = this.ui.group;
    if (g) {
      if (this.ui.view !== '2d' || this.ui.walk || !this.ui.edit || this.drag2 || !this.store.removeMany(g.ids)) return; // groups: 2D only
      this.syncScene(g.ids); this.gids = []; this.ui.group = null; this.ui.sel = null; this.emit(); this.renderActive();
      return;
    }
    const id = this.editable();
    if (!id || !this.store.remove(id)) return;
    this.syncScene([id]); this.ui.sel = null; this.emit(); this.renderActive();
  }
  /** 移到 2F / 移到 1F: same x, z on the other floor; the plan follows it */
  moveSelToLevel(lv: 1 | 2) {
    const id = this.editable();
    if (!id) return;
    if (this.selWall()) return; // wall items stay on their wall (moving one to another wall / floor: ask the designer)
    if (lv > this.built.levels) return; // a one-floor house has no 2F
    const p = this.store.pose(id);
    if (p.level !== lv && this.store.commit(id, { ...p, level: lv })) this.applyStore([id]);
  }
  /** item names by id: repo furniture and added items (复制改动 text, the GitHub save) */
  nameMap(): Record<string, string> {
    return Object.fromEntries([...Object.values(this.store.repo).map(i => [i.id, i.name]), ...Object.values(this.store.edits.added).map(a => [a.item.id, a.item.name])]);
  }
  /** 复制改动 text */
  changesText() { return changesText(this.store.edits, this.nameMap(), this.scheme); }
  /** keyboard in edit mode (2D plan and 3D orbit view): undo / redo, arrow-key nudges in world axes (Shift = 5 cm), Delete;
   *  ignored while an input has focus */
  private editKey(e: KeyboardEvent) {
    if (this.ui.walk || !this.ui.edit) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (e.key === 'Escape' && this.ui.multi && !this.drag2) { this.clearGroup(true); this.ui.sel = null; this.setNote(null); this.emit(); this.renderActive(); return; }
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
    if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && this.ui.sel?.movable) { e.preventDefault(); this.deleteSel(); return; }
    const dir: Record<string, XZ> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }; // screen up = window end (−z)
    const v = dir[e.key];
    if (!v || mod || !this.ui.sel?.movable) return;
    e.preventDefault();
    const old = this.ui.step; this.ui.step = e.shiftKey ? 0.05 : 0.01;
    this.nudge(v[0], v[1]);
    this.ui.step = old;
  }

  // ---------- walk ----------
  private updateLabels() {
    const { ui } = this, { G, labelSprites } = this.built, lv = this.player.h > this.built.upstairs ? 2 : 1;
    // labels: overview = all, always on top; walk = current floor, occluded, shrink when close
    if (ui.walk) { G.labels1.visible = ui.labels && lv === 1; G.labels2.visible = ui.labels && lv === 2; }
    for (const sp of labelSprites) {
      sp.material.depthTest = ui.walk && !sp.userData.always;
      const d = this.camera.position.distanceTo(sp.position);
      const f = ui.walk ? Math.min(1, Math.max(0.3, d / 4.5)) : 1;
      sp.scale.copy(sp.userData.base).multiplyScalar(f);
      sp.material.opacity = ui.walk && d < 1.3 ? 0 : 1;
    }
  }
  stepWalk = (dt: number) => {
    const { keys, pad, player, camera } = this;
    const fwd = (keys.KeyW || keys.ArrowUp || pad.f ? 1 : 0) - (keys.KeyS || keys.ArrowDown || pad.b ? 1 : 0);
    const side = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    const turn = (keys.ArrowLeft || pad.l ? 1 : 0) - (keys.ArrowRight || pad.r ? 1 : 0);
    stepPlayer(player, { fwd, side, turn }, dt, this.world);
    camera.position.set(player.x, player.h + (player.eye || 1.6), player.z);
    camera.lookAt(camera.position.clone().add(new THREE.Vector3(...viewDir(player.yaw, player.pitch))));
  };
  // fade walls between the camera and the interior
  private tmp = new THREE.Vector3();
  private updateWalls() {
    for (const w of this.built.fadeWalls) {
      const out = !this.ui.walk && this.ui.view === '3d' && this.tmp.copy(this.camera.position).sub(w.c).dot(w.n) > 0;
      w.mesh.material.opacity = out ? 0.08 : 1;
      w.mesh.material.depthWrite = !out;
      w.mesh.castShadow = !out;
    }
  }
}

declare global {
  interface Window {
    __ready?: boolean;
    __rendered?: boolean;
    __dbg?: { layout: Layout; itemGroups: Record<string, THREE.Group>; player: Player; keys: Record<string, boolean>; stepWalk: (dt: number) => void; render: () => void; viewer: Viewer };
  }
}
