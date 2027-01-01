/**
 * Closed-form 2x2 singular value decomposition, F = U diag(s1, s2) V^T.
 *
 * U and V are always proper rotations, so a reflection in F shows up as a negative s2, with
 * s1 >= |s2|. No trigonometry and no iteration: F is split into its polar rotation R and the
 * symmetric stretch S = R^T F, and S is diagonalised with a half-angle formula.
 *
 * `out` receives [cosU, sinU, s1, s2, cosV, sinV], where a rotation is [[c, -s], [s, c]].
 */
export function svd2x2(a: number, b: number, c: number, d: number, out: Float64Array): void {
  // F = [[a, b], [c, d]] = rotation-like part (e, h) + reflection-like part (f, g).
  const e = 0.5 * (a + d);
  const h = 0.5 * (c - b);
  const q = Math.sqrt(e * e + h * h);
  let rc = 1;
  let rs = 0;
  if (q > 1e-150) {
    rc = e / q;
    rs = h / q;
  }

  // S = R^T F. Its off-diagonal entries are equal, so one of them is enough.
  const sxx = rc * a + rs * c;
  const sxy = rc * b + rs * d;
  const syy = -rs * b + rc * d;
  const half = 0.5 * (sxx - syy);
  const r = Math.sqrt(half * half + sxy * sxy);

  let vc = 1;
  let vs = 0;
  if (r > 1e-150) {
    const c2 = half / r;
    const s2 = sxy / r;
    // Take the square root of whichever half-angle term is far from zero.
    if (c2 >= 0) {
      vc = Math.sqrt(0.5 * (1 + c2));
      vs = (0.5 * s2) / vc;
    } else {
      vs = Math.sqrt(0.5 * (1 - c2));
      vc = (0.5 * s2) / vs;
    }
  }

  out[0] = rc * vc - rs * vs;
  out[1] = rs * vc + rc * vs;
  out[2] = q + r;
  out[3] = q - r;
  out[4] = vc;
  out[5] = vs;
}

/** Rotation factor of the polar decomposition F = R S, written to `out` as [cos, sin]. */
export function polar2x2(a: number, b: number, c: number, d: number, out: Float64Array): void {
  const e = a + d;
  const h = c - b;
  const q = Math.sqrt(e * e + h * h);
  out[0] = q > 1e-150 ? e / q : 1;
  out[1] = q > 1e-150 ? h / q : 0;
}
