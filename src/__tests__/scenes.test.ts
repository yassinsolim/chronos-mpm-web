import { describe, expect, it } from 'vitest';
import { BUDGETS } from '../app';
import { MpmSolver } from '../physics/solver';
import { View } from '../renderer/colormap';
import { fillScalars } from '../renderer/scalars';
import { loadScene, SCENES } from '../scenes';
import { firstBadField, run, stats } from './helpers';

describe.each(SCENES.map((s) => [s.name, s] as const))('scene: %s', (_name, scene) => {
  it('fits every budget and leaves room for the tools', () => {
    const sim = new MpmSolver();
    for (const budget of BUDGETS) {
      sim.budget = budget;
      loadScene(sim, scene);
      expect(sim.particles.count).toBeGreaterThan(200);
      expect(sim.particles.count).toBeLessThan(budget * 0.9);
    }
  });

  it('runs 2,400 substeps with a blast and every gravity direction', () => {
    const sim = new MpmSolver();
    sim.budget = 4000;
    loadScene(sim, scene);
    run(sim, 2);
    for (const [x, y] of [[9.81, 0], [0, 9.81], [0, 0], [0, -9.81]] as const) {
      sim.gravityX = x;
      sim.gravityY = y;
      sim.blast(8, 3, 2);
      run(sim, 0.75);
    }
    expect(firstBadField(sim.particles)).toBeNull();
    expect(sim.rescued).toBe(0);
    const s = stats(sim);
    expect(s.maxSpeed).toBeLessThan(40);
    expect(s.maxVonMises).toBeLessThan(5000);

    const scalars = new Float32Array(sim.particles.capacity);
    for (const view of [View.Stress, View.Velocity, View.Volume]) {
      fillScalars(view, sim.particles, scalars);
      for (let p = 0; p < s.particles; p++) expect(scalars[p]! >= 0 && scalars[p]! <= 1).toBe(true);
    }
  });

  it('loads the same way every time', () => {
    const [a, b] = [new MpmSolver(), new MpmSolver()];
    loadScene(a, scene);
    loadScene(b, SCENES[0]!);
    run(b, 0.1);
    loadScene(b, scene);
    expect(b.particles.count).toBe(a.particles.count);
    run(a, 0.05);
    run(b, 0.05);
    const used = (s: MpmSolver) => s.particles.px.slice(0, s.particles.count);
    expect(used(b)).toEqual(used(a));
  });
});
