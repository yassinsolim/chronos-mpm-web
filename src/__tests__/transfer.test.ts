import { describe, expect, it } from 'vitest';
import { MATERIAL_COUNT, type Material } from '../physics/materials';
import { quadraticWeights } from '../physics/kernel';
import { Rng } from '../physics/rng';
import { MpmSolver } from '../physics/solver';
import { DT } from './helpers';

/** A weightless blob of all materials with random velocities, away from every wall. */
function blob(): MpmSolver {
  const sim = new MpmSolver(3000);
  sim.gravityY = 0;
  sim.spacing = 0.07;
  for (let m = 0; m < MATERIAL_COUNT; m++) sim.addShape('disc', m as Material, 6 + m, 4.5, 0.7, 0.7);
  const rng = new Rng(9);
  const s = sim.particles;
  for (let p = 0; p < s.count; p++) {
    s.vx[p] = 3 + 2 * (rng.next() - 0.5);
    s.vy[p] = -1 + 2 * (rng.next() - 0.5);
    s.c01[p] = 4 * (rng.next() - 0.5);
    s.c10[p] = 4 * (rng.next() - 0.5);
  }
  return sim;
}

function particleTotals(sim: MpmSolver): { mass: number; x: number; y: number; spin: number } {
  const s = sim.particles;
  const t = { mass: 0, x: 0, y: 0, spin: 0 };
  // Quadratic APIC particles also carry angular momentum in C, weighted by dx^2 / 4.
  const inertia = 1 / (4 * 49);
  for (let p = 0; p < s.count; p++) {
    const m = s.mass[p]!;
    t.mass += m;
    t.x += m * s.vx[p]!;
    t.y += m * s.vy[p]!;
    t.spin += m * (s.px[p]! * s.vy[p]! - s.py[p]! * s.vx[p]! + inertia * (s.c10[p]! - s.c01[p]!));
  }
  return t;
}

function gridTotals(sim: MpmSolver): { mass: number; x: number; y: number } {
  const t = { mass: 0, x: 0, y: 0 };
  for (let n = 0; n < sim.grid.length; n += 4) {
    t.mass += sim.grid[n]!;
    t.x += sim.grid[n + 1]!;
    t.y += sim.grid[n + 2]!;
  }
  return t;
}

describe('quadratic B-spline weights', () => {
  it('sum to one and reproduce the particle position', () => {
    const w = new Float64Array(3);
    for (let i = 0; i <= 1000; i++) {
      const f = 0.5 + i / 1000;
      quadraticWeights(f, w);
      expect(w[0]! + w[1]! + w[2]!).toBeCloseTo(1, 14);
      expect(w[1]! + 2 * w[2]!).toBeCloseTo(f, 14);
      expect(Math.min(...w)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('particle-grid transfers', () => {
  it('P2G keeps total mass and momentum, stress forces included', () => {
    const sim = blob();
    for (let i = 0; i < 20; i++) sim.substep(DT); // build up real stress first
    const before = particleTotals(sim);
    sim.particlesToGrid(DT);
    const grid = gridTotals(sim);
    expect(Math.abs(grid.mass / before.mass - 1)).toBeLessThan(1e-5);
    expect(Math.abs(grid.x / before.x - 1)).toBeLessThan(1e-5);
    expect(Math.abs(grid.y / before.y - 1)).toBeLessThan(1e-5);
  });

  it('conserves mass, linear and angular momentum over 200 free substeps', () => {
    const sim = blob();
    const before = particleTotals(sim);
    for (let i = 0; i < 200; i++) sim.substep(DT);
    const after = particleTotals(sim);
    expect(after.mass).toBe(before.mass);
    expect(Math.abs(after.x / before.x - 1)).toBeLessThan(1e-4);
    expect(Math.abs(after.y / before.y - 1)).toBeLessThan(1e-4);
    expect(Math.abs(after.spin / before.spin - 1)).toBeLessThan(1e-3);
    expect(sim.rescued).toBe(0);
  });
});
