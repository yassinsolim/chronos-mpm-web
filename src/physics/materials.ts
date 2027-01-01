import type { Particles } from './particles';
import { svd2x2 } from './svd';

export const enum Material {
  Jelly = 0,
  Snow = 1,
  Water = 2,
  Sand = 3,
  Lava = 4,
}
export const MATERIAL_COUNT = 5;

interface MaterialInfo {
  readonly name: string;
  /** Rest density, t/m^3. */
  readonly density: number;
  readonly initialTemp: number;
  readonly initialJp: number;
}

export const MATERIALS: readonly MaterialInfo[] = [
  { name: 'Jelly', density: 0.8, initialTemp: 0, initialJp: 1 },
  { name: 'Snow', density: 0.4, initialTemp: 0, initialJp: 1 },
  { name: 'Water', density: 1, initialTemp: 0, initialJp: 1 },
  { name: 'Sand', density: 1.6, initialTemp: 0, initialJp: 0 },
  { name: 'Lava', density: 2.2, initialTemp: 1, initialJp: 1 },
];

const lameMu = (e: number, nu: number) => e / (2 * (1 + nu));
const lameLambda = (e: number, nu: number) => (e * nu) / ((1 + nu) * (1 - 2 * nu));

// Jelly: compressible Neo-Hookean solid.
const JELLY_MU = lameMu(190, 0.33);
const JELLY_LAMBDA = lameLambda(190, 0.33);
const JELLY_MIN_STRETCH = 0.25;
const JELLY_MAX_STRETCH = 3.5;

// Snow: Stomakhin et al. 2013, with their stiffness, density and critical strains.
const SNOW_MU = lameMu(140, 0.2);
const SNOW_LAMBDA = lameLambda(140, 0.2);
export const SNOW_MIN_STRETCH = 1 - 0.025;
export const SNOW_MAX_STRETCH = 1 + 0.0075;
const SNOW_HARDENING = 10;
/** Keeps packed snow inside the CFL limit. */
const SNOW_MAX_HARDENING = 3.2;
const SNOW_MIN_JP = 0.6;
const SNOW_MAX_JP = 1.6;

// Water: Tait equation of state with gamma = 7.
const WATER_BULK = 520;
const WATER_GAMMA = 7;
const WATER_VISCOSITY = 0.004;
const WATER_MIN_J = 0.7;
const WATER_MAX_J = 1.01;

// Sand: Drucker-Prager cone on Hencky strain, Klar et al. 2016.
const SAND_MU = lameMu(480, 0.25);
const SAND_LAMBDA = lameLambda(480, 0.25);
const SAND_FRICTION_ANGLE = (37 * Math.PI) / 180;
const SAND_SIN = Math.sin(SAND_FRICTION_ANGLE);
export const SAND_ALPHA = (Math.sqrt(2 / 3) * 2 * SAND_SIN) / (3 - SAND_SIN);
const SAND_CONE = ((2 * SAND_LAMBDA + 2 * SAND_MU) / (2 * SAND_MU)) * SAND_ALPHA;
const SAND_MAX_GAIN = 0.25;
/** Sand of this variant is damp: it has cohesion until it breaks, then turns into dry sand. */
export const DAMP_SAND = 1;
const DAMP_SHEAR = 16 / (2 * SAND_MU);
const DAMP_TENSION = 0.006;

// Lava: Bingham solid. It is elastic below a yield stress and a viscous fluid above it.
const LAVA_MU = lameMu(260, 0.35);
const LAVA_LAMBDA = lameLambda(260, 0.35);
const LAVA_YIELD_HOT = 0.8;
const LAVA_YIELD_COLD = 30;
const LAVA_VISCOSITY_HOT = 0.5;
const LAVA_VISCOSITY_COLD = 5;
const LAVA_MAX_TENSION = 0.02;

/** Stretch limits for sand and lava. */
const MIN_STRETCH = 0.3;
const MAX_STRETCH = 3;

const svd = new Float64Array(6);

// The helpers below pass numbers through `svd` and `out`, because V8 may allocate for every
// floating-point argument or result of a call that it does not inline.

/** F = U diag(s1, s2) V^T, from `svd`. */
function storeF(s: Particles, p: number): void {
  const uc = svd[0]!;
  const us = svd[1]!;
  const s1 = svd[2]!;
  const s2 = svd[3]!;
  const vc = svd[4]!;
  const vs = svd[5]!;
  s.f00[p] = uc * s1 * vc + us * s2 * vs;
  s.f01[p] = uc * s1 * vs - us * s2 * vc;
  s.f10[p] = us * s1 * vc - uc * s2 * vs;
  s.f11[p] = us * s1 * vs + uc * s2 * vc;
}

/** Turns principal stresses in out[0] and out[2] into tau = U diag(t1, t2) U^T. */
function rotateStress(out: Float64Array): void {
  const c = svd[0]!;
  const s = svd[1]!;
  const t1 = out[0]!;
  const t2 = out[2]!;
  out[0] = c * c * t1 + s * s * t2;
  out[1] = c * s * (t1 - t2);
  out[2] = s * s * t1 + c * c * t2;
}

/**
 * Advances the deformation gradient of particle `p` by `dt`, applies the plastic flow of its
 * material and writes [tau_xx, tau_xy, tau_yy, tau_zz, J] to `out`. tau is the Kirchhoff stress
 * P F^T in kPa. The slice is in plane strain, so tau_zz is not zero.
 */
export function updateStress(s: Particles, p: number, dt: number, out: Float64Array): void {
  const c00 = s.c00[p]!;
  const c01 = s.c01[p]!;
  const c10 = s.c10[p]!;
  const c11 = s.c11[p]!;
  const material = s.material[p]!;

  if (material === Material.Water) {
    const j = Math.max(WATER_MIN_J, Math.min(WATER_MAX_J, s.f00[p]! * (1 + dt * (c00 + c11))));
    s.f00[p] = j;
    const inv = 1 / j;
    const inv3 = inv * inv * inv;
    const pressure = (WATER_BULK / WATER_GAMMA) * (inv3 * inv3 * inv - 1);
    const shear = WATER_VISCOSITY * j;
    const dev = shear * (c00 - c11);
    out[0] = -pressure * j + dev;
    out[1] = shear * (c01 + c10);
    out[2] = -pressure * j - dev;
    out[3] = -pressure * j;
    out[4] = j;
    return;
  }

  const o00 = s.f00[p]!;
  const o01 = s.f01[p]!;
  const o10 = s.f10[p]!;
  const o11 = s.f11[p]!;
  const f00 = o00 + dt * (c00 * o00 + c01 * o10);
  const f01 = o01 + dt * (c00 * o01 + c01 * o11);
  const f10 = o10 + dt * (c10 * o00 + c11 * o10);
  const f11 = o11 + dt * (c10 * o01 + c11 * o11);

  if (material === Material.Jelly) {
    const j = f00 * f11 - f01 * f10;
    const stretch2 = f00 * f00 + f01 * f01 + f10 * f10 + f11 * f11;
    if (j > 0.3 && stretch2 < 9) {
      // tau = mu (F F^T - I) + lambda ln(J) I
      const pressure = JELLY_LAMBDA * Math.log(j);
      s.f00[p] = f00;
      s.f01[p] = f01;
      s.f10[p] = f10;
      s.f11[p] = f11;
      out[0] = JELLY_MU * (f00 * f00 + f01 * f01 - 1) + pressure;
      out[1] = JELLY_MU * (f00 * f10 + f01 * f11);
      out[2] = JELLY_MU * (f10 * f10 + f11 * f11 - 1) + pressure;
      out[3] = pressure;
      out[4] = j;
      return;
    }
    // Close to inversion or tearing: same law, with the stretches held in a safe range.
    svd2x2(f00, f01, f10, f11, svd);
    const s1 = Math.max(JELLY_MIN_STRETCH, Math.min(JELLY_MAX_STRETCH, svd[2]!));
    const s2 = Math.max(JELLY_MIN_STRETCH, Math.min(JELLY_MAX_STRETCH, svd[3]!));
    svd[2] = s1;
    svd[3] = s2;
    storeF(s, p);
    const pressure = JELLY_LAMBDA * Math.log(s1 * s2);
    out[0] = JELLY_MU * (s1 * s1 - 1) + pressure;
    out[2] = JELLY_MU * (s2 * s2 - 1) + pressure;
    out[3] = pressure;
    out[4] = s1 * s2;
    rotateStress(out);
    return;
  }

  svd2x2(f00, f01, f10, f11, svd);

  if (material === Material.Snow) {
    const s1 = Math.max(SNOW_MIN_STRETCH, Math.min(SNOW_MAX_STRETCH, svd[2]!));
    const s2 = Math.max(SNOW_MIN_STRETCH, Math.min(SNOW_MAX_STRETCH, svd[3]!));
    const j = s1 * s2;
    // Whatever the clamp removed from the elastic volume becomes plastic volume.
    const jp = Math.max(SNOW_MIN_JP, Math.min(SNOW_MAX_JP, (s.jp[p]! * (f00 * f11 - f01 * f10)) / j));
    s.jp[p] = jp;
    svd[2] = s1;
    svd[3] = s2;
    storeF(s, p);
    const hardening = Math.min(Math.exp(SNOW_HARDENING * (1 - jp)), SNOW_MAX_HARDENING);
    const mu2 = 2 * SNOW_MU * hardening;
    const pressure = SNOW_LAMBDA * hardening * j * (j - 1);
    out[0] = mu2 * (s1 - 1) * s1 + pressure;
    out[2] = mu2 * (s2 - 1) * s2 + pressure;
    out[3] = pressure;
    out[4] = j;
    rotateStress(out);
    return;
  }

  let e1 = Math.log(Math.max(MIN_STRETCH, Math.min(MAX_STRETCH, svd[2]!)));
  let e2 = Math.log(Math.max(MIN_STRETCH, Math.min(MAX_STRETCH, svd[3]!)));

  if (material === Material.Sand) {
    // Volume gained while the grains were apart must close before they push back again.
    const gain = 0.5 * s.jp[p]!;
    e1 += gain;
    e2 += gain;
    const trace = e1 + e2;
    const damp = s.variant[p] === DAMP_SAND;
    if (trace >= (damp ? DAMP_TENSION : 0)) {
      s.variant[p] = 0;
      s.jp[p] = Math.min(trace, SAND_MAX_GAIN);
      svd[2] = 1;
      svd[3] = 1;
      storeF(s, p);
      out[0] = 0;
      out[2] = 0;
      out[3] = 0;
      out[4] = 1;
      rotateStress(out);
      return;
    }
    s.jp[p] = 0;
    const dev = 0.5 * (e1 - e2); // e1 >= e2, and the deviator is (dev, -dev)
    const norm = Math.SQRT2 * dev;
    const allowed = damp ? Math.max(0, DAMP_SHEAR - SAND_CONE * trace) : -SAND_CONE * trace;
    if (norm > allowed) {
      s.variant[p] = 0;
      const d = allowed / Math.SQRT2;
      e1 = 0.5 * trace + d;
      e2 = 0.5 * trace - d;
    }
    svd[2] = Math.exp(e1);
    svd[3] = Math.exp(e2);
    storeF(s, p);
    const pressure = SAND_LAMBDA * trace;
    out[0] = 2 * SAND_MU * e1 + pressure;
    out[2] = 2 * SAND_MU * e2 + pressure;
    out[3] = pressure;
    out[4] = Math.exp(trace);
    rotateStress(out);
    return;
  }

  // Lava. Shear stress above the yield stress relaxes at a rate set by the viscosity.
  const heat = Math.max(0, Math.min(1, s.temp[p]!));
  const yieldStress = LAVA_YIELD_COLD + (LAVA_YIELD_HOT - LAVA_YIELD_COLD) * heat;
  const viscosity = LAVA_VISCOSITY_COLD + (LAVA_VISCOSITY_HOT - LAVA_VISCOSITY_COLD) * heat;
  const trace = Math.min(e1 + e2, LAVA_MAX_TENSION);
  let dev = 0.5 * (e1 - e2);
  const yieldDev = yieldStress / (2 * LAVA_MU);
  if (dev > yieldDev) dev = yieldDev + (dev - yieldDev) / (1 + (2 * LAVA_MU * dt) / viscosity);
  e1 = 0.5 * trace + dev;
  e2 = 0.5 * trace - dev;
  svd[2] = Math.exp(e1);
  svd[3] = Math.exp(e2);
  storeF(s, p);
  const pressure = LAVA_LAMBDA * trace;
  out[0] = 2 * LAVA_MU * e1 + pressure;
  out[2] = 2 * LAVA_MU * e2 + pressure;
  out[3] = pressure;
  out[4] = Math.exp(trace);
  rotateStress(out);
}

/** Writes the von Mises equivalent of the Cauchy stress tau / J to t[5], after `updateStress`. */
export function vonMises(t: Float64Array): void {
  const xx = t[0]!;
  const xy = t[1]!;
  const yy = t[2]!;
  const zz = t[3]!;
  const a = xx - yy;
  const b = yy - zz;
  const c = zz - xx;
  t[5] = Math.sqrt(0.5 * (a * a + b * b + c * c) + 3 * xy * xy) / t[4]!;
}

/** Volume ratio including plastic volume change. */
export function volumeRatio(s: Particles, p: number): number {
  const material = s.material[p]!;
  if (material === Material.Water) return s.f00[p]!;
  const j = s.f00[p]! * s.f11[p]! - s.f01[p]! * s.f10[p]!;
  if (material === Material.Snow) return j * s.jp[p]!;
  if (material === Material.Sand) return j * Math.exp(s.jp[p]!);
  return j;
}
