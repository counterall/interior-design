// First-person walk physics (pure: no DOM, no camera), shared by the viewer and the unit tests.
import type { Collider } from './builder';

export interface Player { x: number; z: number; h: number; yaw: number; pitch: number; eye?: number }
/** -1 / 0 / +1 per axis: fwd = forward/back, side = strafe right/left, turn = turn left/right */
export interface WalkInput { fwd: number; side: number; turn: number }
export interface WalkWorld {
  W: number; D: number; D1: number;
  colliders: Record<number, Collider[]>;
  heightAt: (x: number, z: number, cur: number) => number;
  /** a walker higher than this is on 2F (built.upstairs: 0.8 m below the 2F floor; Infinity in a one-floor house); default 2.0 */
  upstairs?: number;
}

export const WALK_RADIUS = 0.18;
export const WALK_SPEED = 1.4;   // m/s
export const TURN_SPEED = 1.6;   // rad/s
export const MAX_STEP = 0.4;     // highest height change per move (stairs)
export const EYE = 1.6;

/** is a walker (radius 0.18) standing at (x, z) on height h inside a wall or a collider of its floor? */
export function blocked(world: WalkWorld, x: number, z: number, h: number) {
  const r = WALK_RADIUS, lv = h > (world.upstairs ?? 2.0) ? 2 : 1;
  if (x < r || x > world.W - r || z < r || z > (lv === 1 ? world.D1 : world.D) - r) return true;
  return world.colliders[lv].some(c => (c.maxH == null || h < c.maxH) && x > c.x1 - r && x < c.x2 + r && z > c.z1 - r && z < c.z2 + r);
}

/** advance the player by dt seconds; tries the full move, then sliding along x, then along z. Mutates player. */
export function stepPlayer(player: Player, input: WalkInput, dt: number, world: WalkWorld) {
  player.yaw += input.turn * dt * TURN_SPEED;
  const sp = WALK_SPEED * dt;
  // yaw 0 looks toward -z (toward the window)
  const dx = (-Math.sin(player.yaw) * input.fwd + Math.cos(player.yaw) * input.side) * sp;
  const dz = (-Math.cos(player.yaw) * input.fwd - Math.sin(player.yaw) * input.side) * sp;
  for (const [mx, mz] of [[dx, dz], [dx, 0], [0, dz]]) {
    if (!mx && !mz) continue;
    const nx = player.x + mx, nz = player.z + mz, nh = world.heightAt(nx, nz, player.h);
    const stuck = blocked(world, player.x, player.z, player.h);
    if (Math.abs(nh - player.h) <= MAX_STEP && (stuck || !blocked(world, nx, nz, nh))) { player.x = nx; player.z = nz; player.h = nh; player.eye = EYE; break; }
  }
}

/** unit view direction for yaw / pitch (yaw 0 = toward -z) */
export function viewDir(yaw: number, pitch: number): [number, number, number] {
  return [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
}
