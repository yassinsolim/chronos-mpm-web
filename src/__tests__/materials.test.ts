import { describe, expect, it } from 'vitest';
import { WALL, WORLD_H, WORLD_W } from '../physics/constants';
import { MATERIAL_COUNT, MATERIALS, Material, SNOW_MAX_STRETCH, SNOW_MIN_STRETCH, updateStress, vonMises } from '../physics/materials';
import { MpmSolver } from '../physics/solver';
import { svd2x2 } from '../physics/svd';
import { bounds, DT, firstBadField, run, stats } from './helpers';

const ALL = MATERIALS.map((m, i) => [m.name, i as Material] as const);

function single(material: Material): MpmSolver {
  const sim = new MpmSolver(1);
  sim.addParticle(material, 8, 4, 0, 0);
  return sim;
}

function setC(sim: MpmSolver, a: number, b: number, c: number, d: number): void {
  const s = sim.particles;
  s.c00[0] = a;
  s.c01[0] = b;
  s.c10[0] = c;
  s.c11[0] = d;
}

describe('constitutive models', () => {
  const t = new Float64Array(6);

  it.each(ALL)('%s is stress free at rest', (_name, material) => {
    const sim = single(material);
    updateStress(sim.particles, 0, DT, t);
    vonMises(t);
    expect(Math.max(...[0, 1, 2, 3, 5].map((i) => Math.abs(t[i]!)))).toBeLessThan(1e-9);
  });

  it.each(ALL)('%s pushes back when squeezed', (_name, material) => {
    const sim = single(material);
    setC(sim, -5, 0, 0, -5);
    updateStress(sim.particles, 0, DT, t);
    expect(t[0]).toBeLessThan(0);
    expect(t[2]).toBeLessThan(0);
  });

  it.each(ALL)('%s does not respond to a pure rotation', (_name, material) => {
    const sim = single(material);
    const s = sim.particles;
    if (material !== Material.Water) {
      [s.f00[0], s.f01[0], s.f10[0], s.f11[0]] = [0.8, -0.6, 0.6, 0.8];
    }
    updateStress(s, 0, DT, t);
    expect(Math.abs(t[0]!) + Math.abs(t[1]!) + Math.abs(t[2]!)).toBeLessThan(1e-3);
  });

  it.each(ALL)('%s stays finite for extreme and inverted deformation', (_name, material) => {
    const sim = single(material);
    const s = sim.particles;
    for (const c of [[-190, 0, 0, -190], [190, 190, -190, 190], [0, 190, 190, 0], [-190, 190, 190, 190]] as const) {
      setC(sim, c[0], c[1], c[2], c[3]);
      for (let i = 0; i < 500; i++) {
        updateStress(s, 0, DT, t);
        vonMises(t);
        expect([...t].every(Number.isFinite)).toBe(true);
      }
      expect(firstBadField(s)).toBeNull();
      if (material !== Material.Water) {
        expect(s.f00[0]! * s.f11[0]! - s.f01[0]! * s.f10[0]!).toBeGreaterThan(0);
      }
    }
  });

  it('snow keeps its elastic stretch inside the critical range', () => {
    const sim = single(Material.Snow);
    const s = sim.particles;
    const svd = new Float64Array(6);
    setC(sim, -60, 25, -10, 40);
    for (let i = 0; i < 20; i++) {
      updateStress(s, 0, DT, t);
      svd2x2(s.f00[0]!, s.f01[0]!, s.f10[0]!, s.f11[0]!, svd);
      expect(svd[2]!).toBeLessThanOrEqual(SNOW_MAX_STRETCH + 1e-6);
      expect(svd[3]!).toBeGreaterThanOrEqual(SNOW_MIN_STRETCH - 1e-6);
    }
  });

  it('packed snow is stiffer than fresh snow', () => {
    const stressAt = (jp: number) => {
      const sim = single(Material.Snow);
      sim.particles.jp[0] = jp;
      setC(sim, -4, 0, 0, -4);
      updateStress(sim.particles, 0, DT, t);
      return -t[0]!;
    };
    expect(stressAt(0.9)).toBeGreaterThan(2 * stressAt(1));
  });

  it('dry sand carries no tension', () => {
    const sim = single(Material.Sand);
    setC(sim, 20, 0, 0, 20);
    for (let i = 0; i < 10; i++) updateStress(sim.particles, 0, DT, t);
    expect(Math.abs(t[0]!) + Math.abs(t[1]!) + Math.abs(t[2]!)).toBe(0);
  });
});

describe('bulk behaviour', () => {
  it.each(ALL)('%s survives a drop and a blast without a bad number', (_name, material) => {
    const sim = new MpmSolver(2500);
    sim.spacing = 0.07;
    sim.addShape('box', material, 8, 2.6, 1.3, 1.3, 2, -10);
    run(sim, 0.5);
    sim.blast(8, 0.8, 4);
    run(sim, 0.5);
    for (let i = 0; i < 5; i++) {
      sim.blast(8, 1, 10);
      run(sim, 0.1);
    }
    expect(firstBadField(sim.particles)).toBeNull();
    expect(sim.rescued).toBe(0);
    const b = bounds(sim.particles);
    expect(b.left).toBeGreaterThanOrEqual(WALL - 1e-5);
    expect(b.right).toBeLessThanOrEqual(WORLD_W - WALL + 1e-5);
    expect(b.bottom).toBeGreaterThanOrEqual(WALL - 1e-5);
    expect(b.top).toBeLessThanOrEqual(WORLD_H - WALL + 1e-5);
  });

  it('jelly recovers its shape after an impact', () => {
    const sim = new MpmSolver(1000);
    sim.spacing = 0.08;
    sim.gravityY = 0;
    sim.addShape('box', Material.Jelly, 8, 2, 1, 1, 0, -9);
    let flattest = Infinity;
    for (let i = 0; i < 360; i++) {
      sim.substep(DT);
      const b = bounds(sim.particles);
      flattest = Math.min(flattest, b.top - b.bottom);
    }
    expect(flattest).toBeLessThan(1.6);
    // Stop the block in mid-air and let it ring down without touching another wall.
    const s = sim.particles;
    const n = s.count;
    let [vx, vy] = [0, 0];
    for (let p = 0; p < n; p++) {
      vx += s.vx[p]! / n;
      vy += s.vy[p]! / n;
    }
    for (let p = 0; p < n; p++) {
      s.vx[p]! -= vx;
      s.vy[p]! -= vy;
    }
    run(sim, 5);
    // It may still turn, so compare its principal spreads, not its bounding box.
    let [mx, my, xx, xy, yy] = [0, 0, 0, 0, 0];
    for (let p = 0; p < n; p++) {
      mx += s.px[p]! / n;
      my += s.py[p]! / n;
    }
    for (let p = 0; p < n; p++) {
      const [x, y] = [s.px[p]! - mx, s.py[p]! - my];
      xx += (x * x) / n;
      xy += (x * y) / n;
      yy += (y * y) / n;
    }
    const svd = new Float64Array(6);
    svd2x2(xx, xy, xy, yy, svd);
    for (const spread of [svd[2]!, svd[3]!]) {
      const side = Math.sqrt(12 * spread);
      expect(side).toBeGreaterThan(1.9);
      expect(side).toBeLessThan(2.1);
    }
  });

  it('water levels out and keeps its volume', () => {
    const sim = new MpmSolver(6000);
    sim.spacing = 0.07;
    sim.addShape('box', Material.Water, 3, 2.43, 2.57, 2);
    const area = sim.particles.count * sim.spacing ** 2;
    run(sim, 14);
    const s = sim.particles;
    // The mean height of a level pool is half its depth.
    let sum = 0;
    for (let p = 0; p < s.count; p++) sum += s.py[p]! - WALL;
    const depth = (2 * sum) / s.count;
    const expected = area / (WORLD_W - 2 * WALL);
    expect(depth / expected).toBeGreaterThan(0.85);
    expect(depth / expected).toBeLessThan(1.2);
  });

  it('sand rests in a heap where water runs flat', () => {
    const height = (material: Material) => {
      const sim = new MpmSolver(3000);
      sim.spacing = 0.07;
      sim.addShape('box', material, 8, 2.0, 1.2, 1.5);
      run(sim, 6);
      const { px, py, count } = sim.particles;
      // 95th percentile, so stray drops do not count.
      const ys = [...py.subarray(0, count)].sort((a, b) => a - b);
      const xs = [...px.subarray(0, count)].sort((a, b) => a - b);
      return { top: ys[Math.floor(count * 0.95)]! - WALL, width: xs[Math.floor(count * 0.95)]! - xs[Math.floor(count * 0.05)]!, speed: stats(sim).maxSpeed };
    };
    const sand = height(Material.Sand);
    const water = height(Material.Water);
    expect(sand.top).toBeGreaterThan(2 * water.top);
    expect(water.width).toBeGreaterThan(1.5 * sand.width);
    expect(sand.speed).toBeLessThan(0.3);
  });

  it('lava flows, stays deformed, and stiffens when water cools it', () => {
    const sim = new MpmSolver(4000);
    sim.spacing = 0.08;
    sim.addShape('box', Material.Lava, 8, 1.9, 1, 1.4);
    run(sim, 3);
    const b = bounds(sim.particles);
    expect(b.right - b.left).toBeGreaterThan(4);
    expect(b.top - WALL).toBeLessThan(2);

    const wet = new MpmSolver(4000);
    wet.spacing = 0.08;
    wet.addShape('box', Material.Water, 8, 1.2, 3, 0.7);
    const from = wet.particles.count;
    wet.addShape('disc', Material.Lava, 8, 3, 0.6, 0.6);
    run(wet, 4);
    const mean = (s: MpmSolver['particles'], lo: number, hi: number) => {
      let t = 0;
      for (let p = lo; p < hi; p++) t += s.temp[p]!;
      return t / (hi - lo);
    };
    expect(mean(wet.particles, from, wet.particles.count)).toBeLessThan(0.85);
    expect(mean(wet.particles, 0, from)).toBeGreaterThan(0.01);
  });

  it('covers every material', () => expect(ALL).toHaveLength(MATERIAL_COUNT));
});
