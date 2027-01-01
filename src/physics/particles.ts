/** Structure-of-arrays particle storage. Allocated once; particles are added and swap-removed. */
export class Particles {
  readonly capacity: number;
  count = 0;

  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  /** APIC affine velocity matrix C (1/s), row major. */
  readonly c00: Float32Array;
  readonly c01: Float32Array;
  readonly c10: Float32Array;
  readonly c11: Float32Array;
  /** Elastic deformation gradient F, row major. Water keeps its volume ratio in f00. */
  readonly f00: Float32Array;
  readonly f01: Float32Array;
  readonly f10: Float32Array;
  readonly f11: Float32Array;
  /** Snow: plastic volume ratio. Sand: logarithmic volume gained while separated. */
  readonly jp: Float32Array;
  /** Rest area (m^2) and mass (t). */
  readonly vol: Float32Array;
  readonly mass: Float32Array;
  /** 0 is cold, 1 is freshly molten. */
  readonly temp: Float32Array;
  /** Von Mises equivalent of the Cauchy stress (kPa), refreshed every substep. */
  readonly vonMises: Float32Array;
  /** Random per-particle number for shading. */
  readonly seed: Float32Array;
  readonly material: Uint8Array;
  /** Colour variant within the material. */
  readonly variant: Uint8Array;

  private readonly floats: Float32Array[];

  constructor(capacity: number) {
    this.capacity = capacity;
    const f = () => new Float32Array(capacity);
    this.floats = [
      (this.px = f()), (this.py = f()), (this.vx = f()), (this.vy = f()),
      (this.c00 = f()), (this.c01 = f()), (this.c10 = f()), (this.c11 = f()),
      (this.f00 = f()), (this.f01 = f()), (this.f10 = f()), (this.f11 = f()),
      (this.jp = f()), (this.vol = f()), (this.mass = f()), (this.temp = f()),
      (this.vonMises = f()), (this.seed = f()),
    ];
    this.material = new Uint8Array(capacity);
    this.variant = new Uint8Array(capacity);
  }

  /** Moves the last particle into slot `p`. */
  remove(p: number): void {
    const last = --this.count;
    for (let k = 0; k < this.floats.length; k++) this.floats[k]![p] = this.floats[k]![last]!;
    this.material[p] = this.material[last]!;
    this.variant[p] = this.variant[last]!;
  }
}
