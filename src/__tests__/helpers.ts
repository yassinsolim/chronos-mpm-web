import type { Particles } from '../physics/particles';
import type { MpmSolver, Stats } from '../physics/solver';

export const DT = 1 / 480;

export function run(sim: MpmSolver, seconds: number, dt = DT): void {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) sim.substep(dt);
}

export function stats(sim: MpmSolver): Stats {
  const s: Stats = { particles: 0, kineticEnergy: 0, maxVonMises: 0, maxSpeed: 0 };
  sim.readStats(s);
  return s;
}

/** Name of the first particle field that holds a NaN or an infinity, or null. */
export function firstBadField(s: Particles): string | null {
  for (const [name, data] of Object.entries(s)) {
    if (!(data instanceof Float32Array)) continue;
    for (let p = 0; p < s.count; p++) if (!Number.isFinite(data[p]!)) return `${name}[${p}] = ${data[p]}`;
  }
  return null;
}

export function bounds(s: Particles): { left: number; right: number; bottom: number; top: number } {
  const b = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
  for (let p = 0; p < s.count; p++) {
    b.left = Math.min(b.left, s.px[p]!);
    b.right = Math.max(b.right, s.px[p]!);
    b.bottom = Math.min(b.bottom, s.py[p]!);
    b.top = Math.max(b.top, s.py[p]!);
  }
  return b;
}
