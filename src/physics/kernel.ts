/**
 * Quadratic B-spline weights for the three nodes around a particle.
 * `f` is the distance in cells from the first node and lies in [0.5, 1.5).
 */
export function quadraticWeights(f: number, out: Float64Array): void {
  const a = 1.5 - f;
  const b = f - 1;
  const c = f - 0.5;
  out[0] = 0.5 * a * a;
  out[1] = 0.75 - b * b;
  out[2] = 0.5 * c * c;
}
