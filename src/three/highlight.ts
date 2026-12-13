// The selected item's frame in the 3D view (phase 6): the 12 edges of its bounding box as thin box meshes (the soft renderer
// draws only meshes and sprites). Orange; red when the item collides or stands off its floor. Never picked, never in shadows.
import * as THREE from 'three';
import { NO_PICK } from './pick3d';

export const FRAME_OK = 0xff9a1f;
export const FRAME_BAD = 0xe02424;

export class SelFrame {
  readonly group = new THREE.Group();
  /** red (collides / off its floor) or orange */
  bad = false;
  private edges: THREE.Mesh[] = [];
  private mat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: FRAME_OK, emissiveIntensity: 1, side: THREE.DoubleSide, depthTest: false, toneMapped: false });

  constructor() {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(geo, this.mat);
      m.castShadow = false; m.receiveShadow = false; m.renderOrder = 999; m.frustumCulled = false;
      m.userData[NO_PICK] = true;
      this.edges.push(m); this.group.add(m);
    }
    this.group.userData[NO_PICK] = true;
    this.group.visible = false;
  }

  /** frame the box with edges `t` m thick (in place: the same meshes are moved and scaled) */
  set(box: THREE.Box3, bad: boolean, t: number) {
    const { min, max } = box, c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
    let i = 0;
    for (const a of ['x', 'y', 'z'] as const) {
      const [b, d] = a === 'x' ? (['y', 'z'] as const) : a === 'y' ? (['x', 'z'] as const) : (['x', 'y'] as const);
      for (const vb of [min[b], max[b]]) for (const vd of [min[d], max[d]]) {
        const m = this.edges[i++];
        m.position[a] = c[a]; m.position[b] = vb; m.position[d] = vd;
        m.scale.set(t, t, t); m.scale[a] = s[a] + t;
      }
    }
    this.bad = bad; this.mat.emissive.setHex(bad ? FRAME_BAD : FRAME_OK);
    this.group.visible = true;
    this.group.updateMatrixWorld(true);
  }
  hide() { this.group.visible = false; }
}
