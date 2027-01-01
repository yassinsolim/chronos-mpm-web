import { volumeRatio } from '../physics/materials';
import type { Particles } from '../physics/particles';
import { SPEED_FULL, STRESS_FULL, View, VOLUME_RANGE } from './colormap';

/** Fills `out` with the quantity a data view shows, scaled to its 0..1 colour range. */
export function fillScalars(view: View, s: Particles, out: Float32Array): void {
  for (let p = 0; p < s.count; p++) {
    let value = 0;
    if (view === View.Stress) value = s.vonMises[p]! / STRESS_FULL;
    else if (view === View.Velocity) value = Math.sqrt(s.vx[p]! * s.vx[p]! + s.vy[p]! * s.vy[p]!) / SPEED_FULL;
    else if (view === View.Volume) value = 0.5 + (0.5 * (volumeRatio(s, p) - 1)) / VOLUME_RANGE;
    out[p] = Math.max(0, Math.min(1, value));
  }
}
