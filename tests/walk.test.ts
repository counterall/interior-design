import { describe, expect, it } from 'vitest';
import { blocked, stepPlayer, viewDir, WALK_RADIUS, type Player, type WalkWorld } from '../src/three/walk';

// 3 × 6 m room, one 1 × 1 m box at x [1, 2], z [2, 3]; a "room under the stairs" collider that only blocks walkers below 1 m
const world: WalkWorld = {
  W: 3, D: 8, D1: 6,
  colliders: { 1: [{ x1: 1, x2: 2, z1: 2, z2: 3 }, { x1: 0, x2: 0.5, z1: 5, z2: 5.5, maxH: 1 }], 2: [] },
  heightAt: (_x, z, cur) => (cur > 2 ? 2.8 : z > 4 && z < 4.5 ? 0.3 : 0),
};
const P = (x: number, z: number, h = 0, yaw = 0): Player => ({ x, z, h, yaw, pitch: 0 });
const walk = (p: Player, n: number, input = { fwd: 1, side: 0, turn: 0 }) => { for (let i = 0; i < n; i++) stepPlayer(p, input, 0.02, world); return p; };

describe('blocked', () => {
  it('walls: the walker radius keeps it off every wall', () => {
    expect(blocked(world, WALK_RADIUS - 0.01, 1, 0)).toBe(true);
    expect(blocked(world, WALK_RADIUS + 0.01, 1, 0)).toBe(false);
    expect(blocked(world, 1.5, 6 - WALK_RADIUS + 0.01, 0)).toBe(true);   // 1F ends at D1
    expect(blocked(world, 1.5, 6 - WALK_RADIUS + 0.01, 2.8)).toBe(false); // 2F runs on to D
  });
  it('colliders are widened by the radius', () => {
    expect(blocked(world, 1 - WALK_RADIUS + 0.01, 2.5, 0)).toBe(true);
    expect(blocked(world, 1 - WALK_RADIUS - 0.01, 2.5, 0)).toBe(false);
  });
  it('maxH: only blocks walkers standing lower than it', () => {
    expect(blocked(world, 0.3, 5.2, 0)).toBe(true);
    expect(blocked(world, 0.3, 5.2, 1.2)).toBe(false);
  });
});

describe('stepPlayer', () => {
  it('yaw 0 walks toward −z at 1.4 m/s', () => {
    const p = walk(P(0.5, 1.5), 25); // 0.5 s
    expect(p.x).toBeCloseTo(0.5); expect(p.z).toBeCloseTo(0.8); expect(p.eye).toBe(1.6);
  });
  it('stops in front of a collider (radius 0.18) and does not pass through', () => {
    const p = walk(P(1.5, 4.0), 200);
    expect(p.z).toBeGreaterThan(3 + WALK_RADIUS - 0.03);
    expect(p.z).toBeLessThan(3 + WALK_RADIUS + 0.03);
  });
  it('slides along a collider when walking diagonally into it', () => {
    const p = walk(P(1.2, 4.0, 0, -Math.PI / 4), 45); // toward −z and +x: hits the box front after ~41 steps, then slides along +x
    expect(p.z).toBeGreaterThan(3 + WALK_RADIUS - 0.01); expect(p.z).toBeLessThan(3 + WALK_RADIUS + 0.03);
    expect(p.x).toBeGreaterThan(2.08);
  });
  it('climbs a step of ≤ 0.4 m', () => {
    const p = walk(P(0.5, 4.8), 20);
    expect(p.h).toBe(0.3);
  });
  it('turn and strafe', () => {
    const p = P(1.5, 1.5);
    stepPlayer(p, { fwd: 0, side: 0, turn: 1 }, 0.5, world);
    expect(p.yaw).toBeCloseTo(0.8);
    const q = walk(P(0.5, 1.5), 10, { fwd: 0, side: 1, turn: 0 }); // strafe right (+x at yaw 0)
    expect(q.x).toBeCloseTo(0.78); expect(q.z).toBeCloseTo(1.5);
  });
  it('does not climb a height change above MAX_STEP (0.4 m)', () => {
    const cliff: WalkWorld = { ...world, heightAt: (_x, z) => (z < 1 ? 0.45 : 0) };
    const p = P(1.5, 1.5);
    for (let i = 0; i < 50; i++) stepPlayer(p, { fwd: 1, side: 0, turn: 0 }, 0.02, cliff);
    expect(p.h).toBe(0); expect(p.z).toBeGreaterThanOrEqual(1);
  });
  it('a walker already inside a collider can walk out of it', () => {
    const p = walk(P(1.5, 2.5), 50, { fwd: -1, side: 0, turn: 0 }); // starts inside the box, walks back (+z)
    expect(p.z).toBeGreaterThan(3.5);
  });
  it('maxH collider: a walker below it is stopped, one above walks over it; 2F colliders do not block 1F', () => {
    const low = walk(P(0.3, 6 - WALK_RADIUS - 0.05, 0), 30);       // toward −z into the maxH = 1 room at z [5, 5.5]
    expect(low.z).toBeGreaterThan(5.5 + WALK_RADIUS - 0.03);
    const stairs: WalkWorld = { ...world, D1: 8, heightAt: () => 1.2, colliders: { 1: [{ x1: 0, x2: 0.5, z1: 5, z2: 5.5, maxH: 1 }], 2: [{ x1: 0, x2: 3, z1: 1, z2: 1.2 }] } };
    const high = P(0.3, 6, 1.2);
    for (let i = 0; i < 100; i++) stepPlayer(high, { fwd: 1, side: 0, turn: 0 }, 0.02, stairs); // 2.8 m at h 1.2: over the room, not stopped by the 2F box
    expect(high.z).toBeCloseTo(3.2);
  });
});

describe('viewDir', () => {
  it('yaw 0 → −z, yaw π/2 → −x, pitch up → +y, unit length', () => {
    const c = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));
    c(viewDir(0, 0), [0, 0, -1]);
    c(viewDir(Math.PI / 2, 0), [-1, 0, 0]);
    c(viewDir(0, Math.PI / 2), [0, 1, 0]);
    expect(Math.hypot(...viewDir(1.1, 0.4))).toBeCloseTo(1, 9);
  });
});
