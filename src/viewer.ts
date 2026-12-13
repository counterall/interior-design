// The 3D viewer: scene, lights, cameras, orbit / 2D plan controls, walk mode, URL presets.
// Imperative on purpose: per-frame camera and walk updates stay out of React state. React (App.tsx) reads a small
// UI snapshot through subscribe()/getSnapshot() and calls the action methods; react-three-fiber hosts the renderer.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildLayout, type Built } from './three/builder';
import { makeLabel, makePoster } from './three/canvasArt';
import { stepPlayer, viewDir, type Player, type WalkWorld } from './three/walk';
import type { SoftRenderer } from './three/soft';
import type { PlanInput, PlanSel } from './ui/Plan2D';
import type { Layout } from './layout';
import { EditStore, changesText } from './edit/store';
import { collides, dragPose, footprint, houseObstacles, movable, poseOf, wallRects } from './edit/model';
import { distToPoly, normRot, roundPos, rotateAbout, type Obb, type Pose, type XZ } from './edit/geom';

export type Mode = 'all' | 'f1' | 'f2';
export type ViewKind = '3d' | '2d';
export type AnyRenderer = THREE.WebGLRenderer | SoftRenderer;
export interface UiState {
  mode: Mode; walk: boolean; labels: boolean; spot: string | null; view: ViewKind; sel: PlanSel | null;
  /** 2D edit mode (编辑) */
  edit: boolean;
  /** a furniture drag is in progress */
  dragging: boolean;
  /** nudge step in metres (1 cm / 5 cm) */
  step: number;
}
export interface Snapshot extends Readonly<Omit<UiState, 'sel'>> { soft: boolean; touch: boolean; plan: PlanInput | null }

/** hit slop around the selected item's outline for starting a drag, in screen px */
export const DRAG_SLOP = 24;
/** pointer travel (px) before a press counts as a drag (or a pan) rather than a tap */
const TAP_PX = 6;

// meshes hidden in 2D because they hang above the plan cut (wall cabinets, ACs, chandelier, curtain rails …)
const PLAN_HIDE_ABOVE = 1.4;
/** can the item be clicked in the 2D plan? Items with `pick: false` (shell, rooms, fixed parts) cannot */
export const pickable = (item: { pick?: boolean }) => item.pick !== false;

export class Viewer {
  readonly layout: Layout;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  readonly built: Built;
  readonly ui: UiState = { mode: 'all', walk: false, labels: true, spot: null, view: '3d', sel: null, edit: false, dragging: false, step: 0.01 };
  /** unsaved furniture poses + undo history (src/edit/store.ts) */
  readonly store: EditStore;
  readonly touch: boolean;
  readonly keys: Record<string, boolean> = {};
  readonly pad: Record<string, boolean> = {};
  readonly player: Player;
  private presets: Record<string, Player>;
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
  private drag2: { id: string; pointerId: number; start: Pose; cur: Pose; p0: XZ; sx: number; sy: number; moved: boolean } | null = null;
  private houseObs: Record<number, Obb[]> = {};

  /** store: the edit store (main.tsx passes one with the repo poses and the autosave); default = the layout's poses, no storage */
  constructor(layout: Layout, store?: EditStore) {
    this.layout = layout;
    this.store = store ?? new EditStore(Object.fromEntries(layout.items.filter(i => i.source === 'furniture').map(i => [i.id, poseOf(i)])));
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
    const { G, colliders, heightAt, bounds: { W, D, D1 } } = this.built;
    this.world = { W, D, D1, colliders, heightAt };
    this.ortho.up.set(0, 0, -1); // window end (z = 0) at the top of the screen, kitchen wall (x = 0) on the left, like the plan
    {
      const bb = new THREE.Box3();
      scene.updateMatrixWorld(true);
      for (const gk of ['f1', 'f2', 'stair'] as const) G[gk].traverse(o => {
        if (!(o as THREE.Mesh).isMesh) return;
        bb.setFromObject(o);
        this.highMeshes.push({ o, minY: bb.min.y, vis: o.visible });
      });
    }
    // ---- first-person walk presets ----
    const F2 = this.built.F2;
    this.presets = Object.fromEntries(Object.entries(layout.walkSpots).map(([k, s]) => [k, { x: s.x, z: s.z, h: s.level === 2 ? F2 : 0, yaw: s.yaw, pitch: s.pitch, ...(s.eye ? { eye: s.eye } : {}) }]));
    this.player = { ...this.presets.entry };
    this.snap = this.makeSnapshot();
  }

  // ---------- React bridge ----------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.snap;
  private emit() { this.snap = this.makeSnapshot(); for (const fn of this.listeners) fn(); }
  private makeSnapshot(): Snapshot {
    const { sel: _sel, ...ui } = this.ui;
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
    on(window, 'keydown', e => { this.keys[e.code] = true; if (e.code === 'Escape') this.exitWalk(); this.editKey(e); });
    on(window, 'keyup', e => { this.keys[e.code] = false; });
    // 2D edit: dragging the selected item. Capture-phase listeners on window run before OrbitControls' and the viewer's own
    // listeners on the canvas, so a press that starts a drag never reaches them (no pan, no tap).
    const cap = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(type, fn as EventListener, true); this.cleanup.push(() => window.removeEventListener(type, fn as EventListener, true));
    };
    const swallow = (e: Event) => { e.stopImmediatePropagation(); e.preventDefault(); };
    cap('pointerdown', e => {
      if (this.drag2) { swallow(e); this.endDrag(true); return; } // a second finger ends the drag
      if (e.target !== el || !this.dragHit(e)) return;
      swallow(e);
      (document.activeElement as HTMLElement | null)?.blur?.(); // commit a focused toolbar input now, for the item it was typed for
      const id = this.ui.sel!.id, start = this.store.pose(id);
      this.drag2 = { id, pointerId: e.pointerId, start, cur: start, p0: this.planPoint(e.clientX, e.clientY), sx: e.clientX, sy: e.clientY, moved: false };
      this.down2 = null; this.controls2.enabled = false; this.ui.dragging = true;
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic events / old browsers */ }
      this.emit();
    });
    cap('pointermove', e => {
      const d = this.drag2;
      if (!d || e.pointerId !== d.pointerId) return;
      swallow(e);
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) <= TAP_PX) return;
      d.moved = true;
      const p = this.planPoint(e.clientX, e.clientY), rec = this.built.records[d.id];
      d.cur = dragPose(rec, d.start, [p[0] - d.p0[0], p[1] - d.p0[1]], wallRects(this.built, rec.level), e.shiftKey);
      this.place(d.id, d.cur); this.select2D(d.id); this.render2D();
    });
    const up = (e: PointerEvent) => {
      const d = this.drag2;
      if (!d || e.pointerId !== d.pointerId) return;
      swallow(e);
      try { el.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      if (e.type === 'pointercancel') this.endDrag(false);
      else if (d.moved) this.endDrag(true);
      else { this.endDrag(false); this.tapEdit(e.clientX, e.clientY); } // press + release on the selected item: cycle
    };
    cap('pointerup', up); cap('pointercancel', up);

    // pick furniture in 2D: a tap/click without dragging
    const pointers2 = new Set<number>();
    on(el, 'pointerdown', e => { pointers2.add(e.pointerId); if (this.ui.view === '2d') this.down2 = e.isPrimary && pointers2.size === 1 ? { x: e.clientX, y: e.clientY } : null; });
    on(window, 'pointerup', e => pointers2.delete(e.pointerId)); on(window, 'pointercancel', e => pointers2.delete(e.pointerId));
    on(el, 'pointerup', e => {
      const down2 = this.down2;
      if (this.ui.view !== '2d' || !down2 || Math.hypot(e.clientX - down2.x, e.clientY - down2.y) > TAP_PX) return;
      if (this.ui.edit) { this.tapEdit(e.clientX, e.clientY); return; }
      const g = this.itemAt(e.clientX, e.clientY);
      if (g && this.ui.sel?.id === g.userData.item.id) { this.ui.sel = null; this.emit(); } else this.select2D(g);
      if (this.soft) this.renderNow(this.ortho);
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
  detach() { this.endDrag(false); for (const fn of this.cleanup.splice(0)) fn(); this.controls?.dispose(); this.controls2?.dispose(); this.renderer = null; }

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
    if (this.ui.walk) this.stepWalk(dt); else if (this.ui.view === '2d') this.controls2.update(); else this.controls.update();
    this.updateWalls(); this.updateLabels();
    this.renderNow(this.activeCam());
    window.__rendered = true; // first frame drawn (the old build set it only in soft mode, where it drew one frame)
  };
  renderNow(cam: THREE.Camera) { this.renderer?.render(this.scene, cam); }
  activeCam() { return this.ui.view === '2d' && !this.ui.walk ? this.ortho : this.camera; }

  // ---------- URL hash presets: #all #f1 #f2 #plan-f1 #plan-f2-<itemId> #walk-<spot> ----------
  applyUrl(hsh: string) {
    const views = this.layout.views;
    if (hsh.startsWith('walk-')) { this.applyVisibility(); this.enterWalk(hsh.slice(5)); }
    else if (hsh.startsWith('plan-')) { const [, f, ...rest] = hsh.split('-'), sel = rest.join('-'); this.ui.mode = f === 'f2' ? 'f2' : 'f1'; this.setView('2d'); if (sel) this.select2D(sel); }
    else { this.ui.mode = views[hsh] ? hsh as Mode : 'all'; this.applyVisibility(); this.flyTo(views[this.ui.mode]); }
  }

  // ---------- actions (UI buttons) ----------
  setMode(mode: Mode) {
    if (!this.renderer) return; // UI clicks before the renderer exists
    this.endDrag(false); this.exitWalk(); this.ui.mode = mode;
    if (this.ui.view === '2d') { this.ui.sel = null; this.fit2D(); }
    this.applyVisibility();
    if (this.ui.view === '3d') this.flyTo(this.layout.views[this.ui.mode]);
  }
  setView(v: ViewKind) {
    if (!this.renderer) return;
    this.endDrag(false);
    if (v === '2d' && this.ui.walk) this.exitWalk();
    this.ui.view = v; this.ui.sel = null;
    if (v === '2d') { if (this.ui.mode === 'all') this.ui.mode = 'f1'; this.fit2D(); }
    this.applyVisibility();
    if (v === '3d') this.flyTo(this.layout.views[this.ui.mode]);
  }
  toggleLabels() {
    if (!this.renderer) return;
    this.ui.labels = !this.ui.labels; this.applyVisibility();
  }
  toggleWalk() { if (this.ui.walk) this.exitWalk(); else this.enterWalk('entry'); }
  enterWalk(spot: string) {
    if (!this.renderer || this.drag2) return; // walk is off during a drag
    if (this.ui.view === '2d') this.setView('3d');
    const preset = this.presets[spot];
    Object.assign(this.player, { eye: 1.6 }, preset || this.presets.entry); this.ui.spot = preset ? spot : 'entry';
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
    G.f1.visible = show1; G.labels1.visible = show1 && ui.labels && (ui.mode !== 'all' || ui.walk);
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
      sel: this.ui.sel, edit: this.ui.edit, inset: this.ui.edit ? this.inset : 0,
    };
  }
  private ray = new THREE.Raycaster();
  /** every pickable item under a screen point, nearest first (each once) */
  itemsAt(clientX: number, clientY: number): THREE.Object3D[] {
    const { G } = this.built, out: THREE.Object3D[] = [];
    this.ray.setFromCamera(new THREE.Vector2(clientX / innerWidth * 2 - 1, -(clientY / innerHeight) * 2 + 1), this.ortho);
    for (const h of this.ray.intersectObjects([this.lv2() === 2 ? G.f2 : G.f1], true)) {
      if (!h.object.visible) continue;
      let o: THREE.Object3D | null = h.object; while (o && !o.userData.item) o = o.parent;
      if (o && pickable(o.userData.item) && !out.includes(o)) out.push(o);
    }
    return out;
  }
  itemAt(clientX: number, clientY: number): THREE.Object3D | null { return this.itemsAt(clientX, clientY)[0] ?? null; }
  select2D(id: string | THREE.Object3D | null) {
    const g = typeof id === 'string' ? this.built.itemGroups[id] : id;
    if (!g) { this.ui.sel = null; this.emit(); return; }
    const it = g.userData.item, bb = new THREE.Box3(), W = this.built.bounds.W;
    g.traverse(o => { if ((o as THREE.Mesh).isMesh && o.visible) bb.expandByObject(o); });
    this.ui.sel = { id: it.id, name: it.name || it.id, sub: (it.ikea || []).join(' · '), x1: Math.max(0, bb.min.x), x2: Math.min(W, bb.max.x), z1: bb.min.z, z2: bb.max.z };
    const rec = this.built.records[it.id];
    if (it.source === 'furniture' && rec?.boxes.length) {
      const pose = this.livePose(it.id);
      Object.assign(this.ui.sel, {
        movable: movable(it), rotY: normRot(pose.rotY), poly: footprint(rec, pose).poly,
        collides: collides(this.built, it.id, pose, id => this.livePose(id), this.houseObs[rec.level] ??= houseObstacles(this.built, rec.level)),
      });
    }
    this.emit();
  }

  /** an item's pose now: the drag's current pose while it is dragged (not committed yet), else the store's */
  private livePose(id: string): Pose { return this.drag2?.id === id ? this.drag2.cur : this.store.pose(id); }

  // ---------- 2D editor (src/edit/): drag, nudge, rotate, distances, undo/redo, revert, discard ----------
  setEdit(on: boolean) {
    if (!this.renderer || this.ui.edit === on) return;
    this.endDrag(false);
    this.ui.edit = on;
    if (this.ui.sel) this.select2D(this.ui.sel.id); else this.emit();
    this.render2D();
  }
  setStep(step: number) { this.ui.step = step; this.emit(); }
  /** px the edit toolbar takes at the bottom of the screen (measured by App): the size card stays above it */
  inset = 0;
  setInset(px: number) { if (px !== this.inset) { this.inset = px; if (this.ui.view === '2d') this.emit(); } }
  private render2D() { if (this.soft && this.ui.view === '2d') this.renderNow(this.ortho); }
  /** plan point (x, z) under a screen point (orthographic top view: unproject and drop y) */
  planPoint(clientX: number, clientY: number): XZ {
    const v = new THREE.Vector3(clientX / innerWidth * 2 - 1, -(clientY / innerHeight) * 2 + 1, 0).unproject(this.ortho);
    return [v.x, v.z];
  }
  /** does a press start dragging the selected item? (edit mode, movable, primary pointer, within DRAG_SLOP px of its outline
   *  or on any of its meshes under the point) */
  private dragHit(e: PointerEvent): boolean {
    const sel = this.ui.sel;
    if (this.ui.view !== '2d' || this.ui.walk || !this.ui.edit || !sel?.movable || !sel.poly || !e.isPrimary) return false;
    if (e.pointerType === 'mouse' && e.button !== 0) return false;
    const [ax] = this.P(0, 0), [bx] = this.P(1, 0), pxPerM = Math.abs(bx - ax) || 1;
    if (distToPoly(this.planPoint(e.clientX, e.clientY), sel.poly) * pxPerM <= DRAG_SLOP) return true;
    return this.itemsAt(e.clientX, e.clientY).some(g => g.userData.item.id === sel.id);
  }
  /** finish (commit: one undo step if it moved) or cancel (back to the start pose) a drag */
  endDrag(commit: boolean) {
    const d = this.drag2;
    if (!d) return;
    this.drag2 = null; this.ui.dragging = false;
    if (this.controls2) this.controls2.enabled = this.ui.view === '2d' && !this.ui.walk;
    if (commit && d.moved) this.store.commit(d.id, d.cur);
    else if (d.moved) this.place(d.id, d.start);
    if (this.ui.sel?.id === d.id) this.select2D(d.id); else this.emit();
    this.render2D();
  }
  /** edit-mode tap: the selected item again -> the next item stacked under the point; empty floor -> deselect */
  private tapEdit(clientX: number, clientY: number) {
    const hits = this.itemsAt(clientX, clientY), cur = this.ui.sel?.id;
    const i = hits.findIndex(g => g.userData.item.id === cur);
    this.select2D(hits.length ? hits[(i + 1) % hits.length] : null);
    this.render2D();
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
    const pose = f(this.store.pose(sel.id), sel.id);
    pose.pos = [roundPos(pose.pos[0]), roundPos(pose.pos[1])];
    if (!this.store.commit(sel.id, pose, merge)) return;
    this.place(sel.id, this.store.pose(sel.id)); this.select2D(sel.id); this.render2D();
  }
  nudge(dx: number, dz: number) { this.commitSel(p => ({ pos: [p.pos[0] + dx * this.ui.step, p.pos[1] + dz * this.ui.step], rotY: p.rotY }), 'nudge'); }
  /** rotate to rotY degrees about the footprint centre */
  setRotation(deg: number, id?: string) {
    if (!Number.isFinite(deg) || (id && this.ui.sel?.id !== id)) return;
    this.commitSel((p, id) => rotateAbout(p, footprint(this.built.records[id], p).centre, deg));
  }
  rotateBy(deg: number) { const sel = this.ui.sel; if (sel) this.setRotation(this.store.pose(sel.id).rotY + deg); }
  /** set the footprint's distance (mm) to the x = 0 wall (axis x, 离左墙) or the z = 0 window wall (axis z, 离窗墙) */
  setDistance(axis: 'x' | 'z', mm: number, id?: string) {
    const sel = this.ui.sel;
    if (!sel || !Number.isFinite(mm) || (id && sel.id !== id)) return; // typed for another item (selection changed before blur)
    const d = mm / 1000 - (axis === 'x' ? sel.x1 : sel.z1);
    this.commitSel(p => ({ pos: axis === 'x' ? [p.pos[0] + d, p.pos[1]] : [p.pos[0], p.pos[1] + d], rotY: p.rotY }));
  }
  /** move items to their store poses after undo / redo / discard; reselect when one item changed */
  private applyStore(ids: string[]) {
    for (const id of ids) this.place(id, this.store.pose(id));
    if (ids.length === 1) {
      const lv = this.built.records[ids[0]].level;
      if (this.ui.view === '2d' && lv !== this.lv2()) { this.ui.mode = lv === 2 ? 'f2' : 'f1'; this.fit2D(); this.applyVisibility(); }
      this.select2D(ids[0]);
    } else if (this.ui.sel) this.select2D(this.ui.sel.id); else this.emit();
    this.render2D();
  }
  undo() { if (!this.drag2) this.applyStore(this.store.undo()); }
  redo() { if (!this.drag2) this.applyStore(this.store.redo()); }
  revertSel() { const sel = this.ui.sel; if (sel && !this.drag2 && this.store.revert(sel.id)) this.applyStore([sel.id]); }
  discardAll() { if (!this.drag2) this.applyStore(this.store.discardAll()); }
  /** 复制改动 text */
  changesText() { return changesText(this.store.overrides, Object.fromEntries(this.layout.items.map(i => [i.id, i.name || i.id]))); }
  /** keyboard in 2D edit mode: undo / redo, arrow-key nudges (Shift = 5 cm); ignored while an input has focus */
  private editKey(e: KeyboardEvent) {
    if (this.ui.view !== '2d' || this.ui.walk || !this.ui.edit) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); this.redo(); return; }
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
    const { ui } = this, { G, labelSprites } = this.built, lv = this.player.h > 2.0 ? 2 : 1;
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
