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

export type Mode = 'all' | 'f1' | 'f2';
export type ViewKind = '3d' | '2d';
export type AnyRenderer = THREE.WebGLRenderer | SoftRenderer;
export interface UiState { mode: Mode; walk: boolean; labels: boolean; spot: string | null; view: ViewKind; sel: PlanSel | null }
export interface Snapshot extends Readonly<Omit<UiState, 'sel'>> { soft: boolean; touch: boolean; plan: PlanInput | null }

// meshes hidden in 2D because they hang above the plan cut (wall cabinets, ACs, chandelier, curtain rails …)
const PLAN_HIDE_ABOVE = 1.4;
// item ids that cannot be picked in the 2D plan (shell, rooms, fixed parts); phase 1b replaces this with `locked`
export const PICK_SKIP = /^(floor-1f|slab|shell|roof|ac-room|void-railing|stair-extras|chandelier|bedroom-wall|bathroom$|shaft|recess$|nook-wall)/;

export class Viewer {
  readonly layout: Layout;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  readonly built: Built;
  readonly ui: UiState = { mode: 'all', walk: false, labels: true, spot: null, view: '3d', sel: null };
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

  constructor(layout: Layout) {
    this.layout = layout;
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
    // ---------- scene from layout.json ----------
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
    on(window, 'keydown', e => { this.keys[e.code] = true; if (e.code === 'Escape') this.exitWalk(); });
    on(window, 'keyup', e => { this.keys[e.code] = false; });
    // pick furniture in 2D: a tap/click without dragging
    let down2: { x: number; y: number } | null = null;
    const pointers2 = new Set<number>();
    on(el, 'pointerdown', e => { pointers2.add(e.pointerId); if (this.ui.view === '2d') down2 = e.isPrimary && pointers2.size === 1 ? { x: e.clientX, y: e.clientY } : null; });
    on(window, 'pointerup', e => pointers2.delete(e.pointerId)); on(window, 'pointercancel', e => pointers2.delete(e.pointerId));
    on(el, 'pointerup', e => {
      if (this.ui.view !== '2d' || !down2 || Math.hypot(e.clientX - down2.x, e.clientY - down2.y) > 6) return;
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
    window.__dbg = { layout: this.layout, itemGroups: this.built.itemGroups, player: this.player, keys: this.keys, stepWalk: this.stepWalk, render: () => { this.updateWalls(); this.updateLabels(); this.renderNow(this.activeCam()); } };
  }
  detach() { for (const fn of this.cleanup.splice(0)) fn(); this.controls?.dispose(); this.controls2?.dispose(); this.renderer = null; }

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
    this.exitWalk(); this.ui.mode = mode;
    if (this.ui.view === '2d') { this.ui.sel = null; this.fit2D(); }
    this.applyVisibility();
    if (this.ui.view === '3d') this.flyTo(this.layout.views[this.ui.mode]);
  }
  setView(v: ViewKind) {
    if (!this.renderer) return;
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
    if (!this.renderer) return;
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
      sel: this.ui.sel,
    };
  }
  private ray = new THREE.Raycaster();
  itemAt(clientX: number, clientY: number): THREE.Object3D | null {
    const { G } = this.built;
    this.ray.setFromCamera(new THREE.Vector2(clientX / innerWidth * 2 - 1, -(clientY / innerHeight) * 2 + 1), this.ortho);
    for (const h of this.ray.intersectObjects([this.lv2() === 2 ? G.f2 : G.f1], true)) {
      if (!h.object.visible) continue;
      let o: THREE.Object3D | null = h.object; while (o && !o.userData.item) o = o.parent;
      if (o && !PICK_SKIP.test(o.userData.item.id)) return o;
    }
    return null;
  }
  select2D(id: string | THREE.Object3D | null) {
    const g = typeof id === 'string' ? this.built.itemGroups[id] : id;
    if (!g) { this.ui.sel = null; this.emit(); return; }
    const it = g.userData.item, bb = new THREE.Box3(), W = this.built.bounds.W;
    g.traverse(o => { if ((o as THREE.Mesh).isMesh && o.visible) bb.expandByObject(o); });
    this.ui.sel = { id: it.id, name: it.name || it.id, sub: (it.ikea || []).join(' · '), x1: Math.max(0, bb.min.x), x2: Math.min(W, bb.max.x), z1: bb.min.z, z2: bb.max.z };
    this.emit();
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
    __dbg?: { layout: Layout; itemGroups: Record<string, THREE.Group>; player: Player; keys: Record<string, boolean>; stepWalk: (dt: number) => void; render: () => void };
  }
}
