import { describe, expect, it } from 'vitest';
import { Rng } from '../physics/rng';
import { polar2x2, svd2x2 } from '../physics/svd';

const out = new Float64Array(6);

/** Largest error of U S V^T against F, relative to the size of F. */
function reconstructionError(a: number, b: number, c: number, d: number): number {
  svd2x2(a, b, c, d, out);
  const [uc, us, s1, s2, vc, vs] = out as unknown as [number, number, number, number, number, number];
  const r = [
    uc * s1 * vc + us * s2 * vs, uc * s1 * vs - us * s2 * vc,
    us * s1 * vc - uc * s2 * vs, us * s1 * vs + uc * s2 * vc,
  ];
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d)) || 1;
  return Math.max(...[a, b, c, d].map((x, i) => Math.abs(x - r[i]!))) / scale;
}

function expectValid(a: number, b: number, c: number, d: number): void {
  expect(reconstructionError(a, b, c, d)).toBeLessThan(1e-12);
  expect(Math.abs(out[0]! ** 2 + out[1]! ** 2 - 1)).toBeLessThan(1e-12);
  expect(Math.abs(out[4]! ** 2 + out[5]! ** 2 - 1)).toBeLessThan(1e-12);
  expect(out[2]!).toBeGreaterThanOrEqual(Math.abs(out[3]!));
}

describe('svd2x2', () => {
  it('reconstructs 20,000 random matrices with orthogonal factors', () => {
    const rng = new Rng(3);
    const r = () => (rng.next() - 0.5) * 6;
    for (let i = 0; i < 20_000; i++) expectValid(r(), r(), r(), r());
  });

  it.each([
    ['zero', 0, 0, 0, 0],
    ['identity', 1, 0, 0, 1],
    ['quarter turn', 0, -1, 1, 0],
    ['half turn', -1, 0, 0, -1],
    ['reflection in x', -1, 0, 0, 1],
    ['reflection in y', 1, 0, 0, -1],
    ['swap', 0, 1, 1, 0],
    ['negative swap', 0, -1, -1, 0],
    ['rank one', 1, 2, 2, 4],
    ['single entry', 0, 0, 3, 0],
    ['larger second axis', 0.5, 0, 0, 2],
    ['nearly isotropic', 1, 1e-13, -1e-13, 1 + 1e-14],
    ['very small', 1e-20, 2e-20, -3e-20, 1e-20],
    ['very large', 1e12, 2e12, -3e12, 1e12],
    ['badly scaled', 1e6, 1, 1, 1e-6],
  ])('handles the %s matrix', (_name, a, b, c, d) => expectValid(a, b, c, d));

  it('reports a reflection as a negative second singular value', () => {
    svd2x2(2, 0, 0, -3, out);
    expect(out[2]).toBeCloseTo(3, 12);
    expect(out[3]).toBeCloseTo(-2, 12);
  });

  it('agrees with the polar decomposition: R = U V^T', () => {
    const rng = new Rng(4);
    const polar = new Float64Array(2);
    for (let i = 0; i < 5000; i++) {
      const [a, b, c, d] = [rng.next() * 2, rng.next() - 0.5, rng.next() - 0.5, rng.next() * 2] as const;
      svd2x2(a, b, c, d, out);
      polar2x2(a, b, c, d, polar);
      expect(out[0]! * out[4]! + out[1]! * out[5]!).toBeCloseTo(polar[0]!, 10);
      expect(out[1]! * out[4]! - out[0]! * out[5]!).toBeCloseTo(polar[1]!, 10);
    }
  });
});
