import { describe, expect, it } from 'vitest';
import { WALL, WORLD_H } from '../physics/constants';
import { Material } from '../physics/materials';
import { MpmSolver } from '../physics/solver';
import { bounds, DT, firstBadField, run, stats } from './helpers';

describe('obstacles', () => {
  it('the press squeezes matter and never lets it through', () => {
    const sim = new MpmSolver(3000);
    sim.spacing = 0.08;
    sim.piston.reset(true);
    sim.addShape('box', Material.Jelly, 8, 2.4, 1.5, 1.9);
    let lowest = Infinity;
    let worst = 0;
    for (let i = 0; i < 480 * 5; i++) {
      sim.substep(DT);
      lowest = Math.min(lowest, sim.piston.y);
      const s = sim.particles;
      for (let p = 0; p < s.count; p++) {
        const inside = Math.min(s.py[p]! - sim.piston.y, sim.piston.halfWidth - Math.abs(s.px[p]! - sim.piston.x));
        worst = Math.max(worst, inside);
      }
    }
    expect(lowest).toBeCloseTo(sim.piston.bottom, 2);
    expect(worst).toBeLessThan(0.01);
    expect(sim.rescued).toBe(0);
  });

  it('a switched-off press parks at the ceiling', () => {
    const sim = new MpmSolver(1);
    sim.piston.reset(true);
    run(sim, 2);
    sim.piston.setEnabled(false);
    run(sim, 6);
    expect(sim.piston.active).toBe(false);
    expect(sim.piston.y).toBeCloseTo(WORLD_H - WALL, 6);
  });

  it('the paddle wheel drags water around', () => {
    const sim = new MpmSolver(3000);
    sim.gravityY = 0;
    sim.spacing = 0.08;
    sim.addShape('disc', Material.Water, 8, 4.5, 2, 2);
    sim.wheel.place(8, 4.5, 1.5, 3);
    sim.wheel.enabled = true;
    run(sim, 1);
    const s = sim.particles;
    let spin = 0;
    for (let p = 0; p < s.count; p++) spin += s.mass[p]! * ((s.px[p]! - 8) * s.vy[p]! - (s.py[p]! - 4.5) * s.vx[p]!);
    expect(spin).toBeGreaterThan(1);
  });

  it.each([false, true])('a drawn wall holds water (sticky: %s)', (sticky) => {
    const sim = new MpmSolver(3000);
    sim.stickyWalls = sticky;
    sim.spacing = 0.07;
    sim.strokeWall(5, 0, 5, 6, 0.3);
    sim.addShape('box', Material.Water, 2.5, 2, 2, 1.5);
    run(sim, 3);
    expect(bounds(sim.particles).right).toBeLessThan(5);
    sim.strokeWall(5, 0, 5, 6, 0.5, true);
    run(sim, 1);
    expect(bounds(sim.particles).right).toBeGreaterThan(8);
  });
});

describe('tools', () => {
  it('a blast throws matter outwards and adds energy', () => {
    const sim = new MpmSolver(2000);
    sim.gravityY = 0;
    sim.addShape('disc', Material.Snow, 8, 4.5, 1, 1);
    sim.blast(8, 4.5);
    const s = sim.particles;
    let outward = 0;
    for (let p = 0; p < s.count; p++) if ((s.px[p]! - 8) * s.vx[p]! + (s.py[p]! - 4.5) * s.vy[p]! > 0) outward++;
    expect(outward).toBe(s.count);
    expect(stats(sim).kineticEnergy).toBeGreaterThan(50);
  });

  it('the vortex pulls matter in against gravity', () => {
    const sim = new MpmSolver(2000);
    sim.addShape('disc', Material.Water, 8, 3, 0.8, 0.8);
    sim.vortexOn = true;
    sim.vortexX = 8;
    sim.vortexY = 5;
    run(sim, 1.5);
    const s = sim.particles;
    let y = 0;
    for (let p = 0; p < s.count; p++) y += s.py[p]!;
    expect(y / s.count).toBeGreaterThan(4);
    expect(firstBadField(s)).toBeNull();
  });

  it('painting the same spot twice adds nothing, and the budget is a hard limit', () => {
    const sim = new MpmSolver(500);
    sim.budget = 300;
    const paint = (x: number) => sim.addShape('disc', Material.Sand, x, 4, 0.5, 0.5, 0, 0, 0, true);
    const first = paint(5);
    expect(first).toBeGreaterThan(50);
    expect(paint(5)).toBeLessThan(first * 0.25);
    for (let x = 6; x < 14; x++) paint(x);
    expect(sim.particles.count).toBe(300);
  });

  it('the eraser removes exactly the particles in its disc', () => {
    const sim = new MpmSolver(2000);
    sim.addShape('box', Material.Jelly, 8, 4, 1, 1);
    const before = sim.particles.count;
    const removed = sim.removeDisc(8, 4, 0.5);
    const s = sim.particles;
    expect(removed).toBeGreaterThan(0);
    expect(s.count).toBe(before - removed);
    for (let p = 0; p < s.count; p++) expect(Math.hypot(s.px[p]! - 8, s.py[p]! - 4)).toBeGreaterThanOrEqual(0.499);
  });
});

describe('safety net', () => {
  it('repairs a particle with a broken state and counts it', () => {
    const sim = new MpmSolver(100);
    sim.addParticle(Material.Jelly, 4, 4, 0, 0);
    sim.addParticle(Material.Jelly, 12, 4, 0, 0);
    sim.particles.vx[0] = NaN;
    sim.substep(DT);
    sim.substep(DT);
    expect(sim.rescued).toBeGreaterThan(0);
    expect(firstBadField(sim.particles)).toBeNull();
  });
});
