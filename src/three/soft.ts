// Minimal z-buffer software renderer (fallback when WebGL is unavailable, e.g. headless screenshots, or with ?soft).
// It has the parts of the WebGLRenderer interface that react-three-fiber and the viewer touch
// (domElement, setSize, setPixelRatio, render, shadowMap, colour/tone-mapping fields), so R3F can host it via <Canvas gl={...}>.
import * as THREE from 'three';

type Tex = { w: number; h: number; d: Uint8ClampedArray; avg: { r: number; g: number; b: number } };
type SP = number[]; // screen point: [x, y, z, (u/w, v/w, 1/w)]

export class SoftRenderer {
  readonly isSoftRenderer = true;
  domElement: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  shadowMap: { enabled: boolean; type?: THREE.ShadowMapType; needsUpdate?: boolean } = { enabled: false };
  // set by R3F / the viewer; ignored by this renderer (flat shading)
  outputColorSpace: string = THREE.SRGBColorSpace;
  toneMapping: THREE.ToneMapping = THREE.NoToneMapping;
  toneMappingExposure = 1;
  w = 300; h = 150; pr = 1;

  /** canvas: the canvas to draw on (R3F passes its own); a new one when omitted */
  constructor(canvas?: HTMLCanvasElement) {
    this.domElement = canvas || document.createElement('canvas');
    const ctx = this.domElement.getContext('2d');
    if (!ctx) throw new Error('SoftRenderer: no 2D canvas context');
    this.ctx = ctx;
  }
  setPixelRatio(p: number) { this.pr = p; }
  getPixelRatio() { return this.pr; }
  setSize(w: number, h: number) {
    this.w = Math.round(w * this.pr); this.h = Math.round(h * this.pr);
    this.domElement.width = this.w; this.domElement.height = this.h;
    this.domElement.style.width = w + 'px'; this.domElement.style.height = h + 'px';
  }
  dispose() { /* nothing to free */ }
  render(scene: THREE.Scene, camera: THREE.Camera) {
    const { w, h, ctx } = this;
    scene.updateMatrixWorld(); camera.updateMatrixWorld();
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const img = ctx.createImageData(w, h); const px = img.data;
    const bg = scene.background instanceof THREE.Color ? scene.background.clone().convertLinearToSRGB() : new THREE.Color(1, 1, 1);
    // vertical gradient background
    for (let y = 0; y < h; y++) {
      const t = y / h, r = (bg.r * (1 - 0.06 * t)) * 255, g = (bg.g * (1 - 0.06 * t)) * 255, b = (bg.b * (1 - 0.04 * t)) * 255;
      for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; }
    }
    const zb = new Float32Array(w * h).fill(Infinity);
    const L = new THREE.Vector3(-0.35, 0.8, -0.5).normalize();
    const opaque: THREE.Mesh[] = [], trans: THREE.Mesh[] = [], sprites: THREE.Sprite[] = [];
    scene.traverseVisible(o => {
      if ((o as THREE.Sprite).isSprite) sprites.push(o as THREE.Sprite);
      else if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).material) {
        const m = (o as THREE.Mesh).material as THREE.Material;
        if (m.transparent && m.opacity < 0.99) { if (m.opacity >= 0.1) trans.push(o as THREE.Mesh); } else opaque.push(o as THREE.Mesh);
      }
    });
    const camPos = camera.position;
    const v = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
    const wv = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), toCam = new THREE.Vector3();
    const drawMesh = (o: THREE.Mesh, blend: boolean) => {
      const m = o.material as THREE.MeshStandardMaterial, geo = o.geometry, pos = geo.attributes.position, idx = geo.index;
      const col = m.color.clone().convertLinearToSRGB();
      const em = m.emissive ? m.emissive.clone().convertLinearToSRGB().multiplyScalar(m.emissiveIntensity || 0) : null;
      const metal = m.metalness || 0;
      const alpha = blend ? m.opacity : 1;
      const count = idx ? idx.count : pos.count;
      const doubleSide = m.side === THREE.DoubleSide || blend;
      const T = m.map && m.map.image ? texels(m.map.image as CanvasImageSource & { width: number; height: number }) : null, uv = T && geo.attributes.uv;
      const tcol = T ? T.avg : null;
      for (let t = 0; t < count; t += 3) {
        for (let k = 0; k < 3; k++) {
          const vi = idx ? idx.getX(t + k) : t + k;
          wv[k].fromBufferAttribute(pos, vi).applyMatrix4(o.matrixWorld);
        }
        e1.subVectors(wv[1], wv[0]); e2.subVectors(wv[2], wv[0]); n.crossVectors(e1, e2);
        if (n.lengthSq() < 1e-14) continue;
        n.normalize();
        toCam.subVectors(camPos, wv[0]);
        let nn = n;
        if (toCam.dot(n) < 0) { if (!doubleSide) continue; nn = n.clone().negate(); }
        const diff = Math.max(0, nn.dot(L));
        const hemi = 0.5 + 0.5 * nn.y;
        let s = 0.7 + 0.12 * hemi + 0.26 * diff;
        if (metal > 0.5) s = 0.75 + 0.45 * Math.pow(Math.max(0, nn.dot(L)), 2);
        const base = tcol || col; // textured: the texture's mean colour (clipped triangles), texels below
        let r = base.r * s, g = base.g * s, b = base.b * s;
        if (em) { r += em.r * 0.6; g += em.g * 0.6; b += em.b * 0.6; }
        r = Math.min(1, r) * 255; g = Math.min(1, g) * 255; b = Math.min(1, b) * 255;
        for (let k = 0; k < 3; k++) v[k].set(wv[k].x, wv[k].y, wv[k].z, 1).applyMatrix4(vp);
        if (T && uv && v.every(p => p.z + p.w > 1e-5)) { // textured, unclipped: perspective-correct UVs (u/w, v/w, 1/w); textured materials are assumed non-emissive (posters)
          const q = v.map((p, k) => { const vi = idx ? idx.getX(t + k) : t + k, iw = 1 / p.w;
            return [(p.x * iw * 0.5 + 0.5) * w, (1 - (p.y * iw * 0.5 + 0.5)) * h, p.z * iw, uv.getX(vi) * iw, uv.getY(vi) * iw, iw]; });
          raster(q[0], q[1], q[2], r, g, b, alpha, blend, { T, s });
          continue;
        }
        const poly = clipNear([v[0].clone(), v[1].clone(), v[2].clone()]);
        if (poly.length < 3) continue;
        const sp = poly.map(p => [(p.x / p.w * 0.5 + 0.5) * w, (1 - (p.y / p.w * 0.5 + 0.5)) * h, p.z / p.w]);
        for (let k = 1; k < sp.length - 1; k++) raster(sp[0], sp[k], sp[k + 1], r, g, b, alpha, blend);
      }
    };
    const raster = (a: SP, b2: SP, c: SP, r: number, g: number, b: number, alpha: number, blend: boolean, tx?: { T: Tex; s: number }) => {
      const minX = Math.max(0, Math.floor(Math.min(a[0], b2[0], c[0]))), maxX = Math.min(w - 1, Math.ceil(Math.max(a[0], b2[0], c[0])));
      const minY = Math.max(0, Math.floor(Math.min(a[1], b2[1], c[1]))), maxY = Math.min(h - 1, Math.ceil(Math.max(a[1], b2[1], c[1])));
      if (minX > maxX || minY > maxY) return;
      const area = (b2[0] - a[0]) * (c[1] - a[1]) - (b2[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(area) < 1e-9) return;
      for (let y = minY; y <= maxY; y++) {
        const py = y + 0.5;
        for (let x = minX; x <= maxX; x++) {
          const pxx = x + 0.5;
          const w0 = ((b2[0] - pxx) * (c[1] - py) - (b2[1] - py) * (c[0] - pxx)) / area;
          const w1 = ((c[0] - pxx) * (a[1] - py) - (c[1] - py) * (a[0] - pxx)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
          const z = w0 * a[2] + w1 * b2[2] + w2 * c[2];
          if (z < -1 || z > 1) continue;
          const i = y * w + x;
          if (tx) { // texel (nearest, flipY like three's CanvasTexture) times the face shading
            const iw = w0 * a[5] + w1 * b2[5] + w2 * c[5];
            const u = (w0 * a[3] + w1 * b2[3] + w2 * c[3]) / iw, vv = (w0 * a[4] + w1 * b2[4] + w2 * c[4]) / iw;
            const { T, s } = tx, k = (Math.min(T.h - 1, Math.max(0, Math.floor((1 - vv) * T.h))) * T.w + Math.min(T.w - 1, Math.max(0, Math.floor(u * T.w)))) * 4;
            r = Math.min(255, T.d[k] * s); g = Math.min(255, T.d[k + 1] * s); b = Math.min(255, T.d[k + 2] * s);
          }
          if (blend) {
            if (z >= zb[i]) continue;
            const j = i * 4;
            px[j] = px[j] * (1 - alpha) + r * alpha; px[j + 1] = px[j + 1] * (1 - alpha) + g * alpha; px[j + 2] = px[j + 2] * (1 - alpha) + b * alpha;
          } else {
            if (z >= zb[i] - 1e-6) continue;
            zb[i] = z; const j = i * 4; px[j] = r; px[j + 1] = g; px[j + 2] = b;
          }
        }
      }
    };
    for (const o of opaque) drawMesh(o, false);
    // simple edge darkening (depth discontinuities) for readability
    const out = new Uint8ClampedArray(px);
    const lin = (d: number) => (d === Infinity ? 1e9 : 1 / (1 - d + 1e-6));
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, z = zb[i];
      if (z === Infinity) continue;
      const zc = lin(z);
      let edge = false;
      for (const o of [1, -1, w, -w]) { const zo = lin(zb[i + o]); if (Math.abs(zo - zc) / zc > 0.04) { edge = true; break; } }
      if (edge) { const j = i * 4; out[j] *= 0.72; out[j + 1] *= 0.72; out[j + 2] *= 0.72; }
    }
    px.set(out);
    trans.sort((p, q) => q.getWorldPosition(new THREE.Vector3()).distanceTo(camPos) - p.getWorldPosition(new THREE.Vector3()).distanceTo(camPos));
    for (const o of trans) drawMesh(o, true);
    ctx.putImageData(img, 0, 0);
    // sprites (labels) as 2D overlays, far to near
    const tanHalf = Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov) / 2);
    sprites.map(s => ({ s, p: s.getWorldPosition(new THREE.Vector3()) }))
      .map(o => ({ ...o, d: o.p.distanceTo(camPos), c: o.p.clone().project(camera) }))
      .filter(o => o.c.z > -1 && o.c.z < 1)
      .sort((a, b) => b.d - a.d)
      .forEach(({ s, d, c }) => {
        const im = s.material.map && (s.material.map.image as HTMLCanvasElement); if (!im || s.material.opacity === 0) return;
        const ph = s.scale.y / (2 * d * tanHalf) * h, pw = ph * im.width / im.height;
        const sx = (c.x * 0.5 + 0.5) * w, sy = (1 - (c.y * 0.5 + 0.5)) * h;
        if (s.material.depthTest) {
          const ix = Math.round(sx), iy = Math.round(sy);
          if (ix >= 0 && iy >= 0 && ix < w && iy < h && zb[iy * w + ix] < c.z - 0.0005) return;
        }
        ctx.drawImage(im, sx - pw / 2, sy - ph / 2, pw, ph);
      });
  }
}

// canvas texture pixels, read once per image: { w, h, d: RGBA bytes, avg: mean colour 0..1 (used for clipped triangles) }
const texCache = new WeakMap<object, Tex>();
function texels(im: CanvasImageSource & { width: number; height: number }): Tex {
  let T = texCache.get(im);
  if (T) return T;
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  const x = c.getContext('2d')!; x.drawImage(im, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let r = 0, g = 0, b = 0; const n = d.length / 4;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  T = { w: c.width, h: c.height, d, avg: { r: r / n / 255, g: g / n / 255, b: b / n / 255 } };
  texCache.set(im, T);
  return T;
}

function clipNear(poly: THREE.Vector4[]) {
  const out: THREE.Vector4[] = [], inside = (p: THREE.Vector4) => p.z + p.w > 1e-5;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) {
      const da = a.z + a.w, db = b.z + b.w, t = da / (da - db);
      out.push(a.clone().lerp(b, t));
    }
  }
  return out;
}
