import {
  DX, INV_DX, MAX_PARTICLES, MAX_SPEED, NODE_COUNT, NX, NY, WALL, WALL_CELLS, WORLD_H, WORLD_W,
} from './constants';
import { quadraticWeights } from './kernel';
import { MATERIALS, updateStress, vonMises, type Material } from './materials';
import { PaddleWheel, Piston } from './obstacles';
import { Particles } from './particles';
import { Rng } from './rng';

const FLOOR_FRICTION = 0.5;
const SIDE_FRICTION = 0.1;
const SLIP_FRICTION = 0.25;
const MACHINE_FRICTION = 0.3;

/** Share of a particle's temperature difference to its surroundings that evens out per second. */
const HEAT_EXCHANGE = 1.6;
const HEAT_RADIATION = 0.012;

export const VORTEX_RADIUS = 3.6;
const VORTEX_PULL = 70;
const VORTEX_SWIRL = 30;
const VORTEX_DRAG = 6;

export const BLAST_RADIUS = 3.4;
const BLAST_SPEED = 26;

/** Random offset of a new particle, as a share of the spacing. */
const JITTER = 0.25;

const MIN_X = WALL;
const MAX_X = WORLD_W - WALL;
const MIN_Y = WALL;
const MAX_Y = WORLD_H - WALL;

const wx = new Float64Array(3);
const wy = new Float64Array(3);
const tau = new Float64Array(6);

export interface Stats {
  particles: number;
  kineticEnergy: number;
  maxVonMises: number;
  maxSpeed: number;
}

/**
 * Explicit MLS-MPM with quadratic B-splines and APIC transfers (Hu et al. 2018).
 * All five materials share one grid, so contact between them needs no extra code.
 * Nothing is allocated while stepping.
 */
export class MpmSolver {
  readonly particles: Particles;
  readonly piston = new Piston();
  readonly wheel = new PaddleWheel();

  /** Distance between particles at rest. Set per scene so the scene fits the particle budget. */
  spacing = 0.08;
  /** At most `capacity`. */
  budget: number;

  gravityX = 0;
  gravityY = -9.81;
  /** Constant acceleration towards the middle of the chamber (m/s^2). */
  centralPull = 0;
  stickyWalls = false;

  vortexOn = false;
  vortexX = 0;
  vortexY = 0;

  /** Particles reset because their state was not finite. Stays 0 unless there is a bug. */
  rescued = 0;
  time = 0;

  /**
   * Four values per node, kept together because a transfer touches all of them: mass,
   * momentum x and y (velocity after `updateGrid`), and mass times temperature.
   */
  readonly grid = new Float32Array(NODE_COUNT * 4);

  /** Hand-drawn walls: node mask, a blurred copy for drawing, and outward normals. */
  readonly solid = new Uint8Array(NODE_COUNT);
  readonly wallField = new Float32Array(NODE_COUNT);
  private readonly wallNx = new Float32Array(NODE_COUNT);
  private readonly wallNy = new Float32Array(NODE_COUNT);
  /** Changes whenever the drawn walls change. */
  wallVersion = 0;
  private hasWalls = false;

  private readonly occupancy = new Uint16Array(NODE_COUNT);
  private rng = new Rng(1);

  constructor(capacity = MAX_PARTICLES) {
    this.particles = new Particles(capacity);
    this.budget = capacity;
  }

  /** Empties the chamber: particles, drawn walls and machines. */
  reset(seed = 1): void {
    this.particles.count = 0;
    this.rng = new Rng(seed);
    this.solid.fill(0);
    this.rebuildWalls();
    this.piston.reset(false);
    this.wheel.enabled = false;
    this.centralPull = 0;
    this.vortexOn = false;
    this.rescued = 0;
    this.time = 0;
  }

  // --- Adding and removing matter -------------------------------------------------------------

  /** Returns false when the budget is used up. */
  addParticle(material: Material, x: number, y: number, vx: number, vy: number, variant = 0): boolean {
    const s = this.particles;
    if (s.count >= this.budget) return false;
    const p = s.count++;
    const info = MATERIALS[material]!;
    const area = this.spacing * this.spacing;
    s.px[p] = Math.min(MAX_X, Math.max(MIN_X, x));
    s.py[p] = Math.min(MAX_Y, Math.max(MIN_Y, y));
    s.vx[p] = vx;
    s.vy[p] = vy;
    s.c00[p] = s.c01[p] = s.c10[p] = s.c11[p] = 0;
    s.f00[p] = s.f11[p] = 1;
    s.f01[p] = s.f10[p] = 0;
    s.jp[p] = info.initialJp;
    s.vol[p] = area;
    s.mass[p] = area * info.density;
    s.temp[p] = info.initialTemp;
    s.vonMises[p] = 0;
    s.seed[p] = this.rng.next();
    s.material[p] = material;
    s.variant[p] = variant;
    return true;
  }

  /**
   * Fills a box, or the ellipse inside it, with material. With `onlyFree` set, cells that
   * already hold their share of particles and cells inside walls are skipped.
   * Returns the number of particles added.
   */
  addShape(
    shape: 'box' | 'disc', material: Material, cx: number, cy: number, halfW: number, halfH: number,
    vx = 0, vy = 0, variant = 0, onlyFree = false,
  ): number {
    const h = this.spacing;
    const jitter = h * JITTER;
    const perCell = Math.max(1, Math.round((DX * DX) / (h * h)));
    if (onlyFree) this.countOccupancy();
    const nx = Math.max(1, Math.round((2 * halfW) / h));
    const ny = Math.max(1, Math.round((2 * halfH) / h));
    let added = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const lx = ((i + 0.5) / nx) * 2 - 1;
        const ly = ((j + 0.5) / ny) * 2 - 1;
        if (shape === 'disc' && lx * lx + ly * ly > 1) continue;
        const x = cx + lx * halfW + (this.rng.next() - 0.5) * jitter;
        const y = cy + ly * halfH + (this.rng.next() - 0.5) * jitter;
        if (onlyFree) {
          if (x < MIN_X || x > MAX_X || y < MIN_Y || y > MAX_Y || this.isSolidAt(x, y)) continue;
          const cell = Math.floor(y * INV_DX) * NX + Math.floor(x * INV_DX);
          if (this.occupancy[cell]! >= perCell) continue;
          this.occupancy[cell]!++;
        }
        if (!this.addParticle(material, x, y, vx, vy, variant)) return added;
        added++;
      }
    }
    return added;
  }

  removeDisc(x: number, y: number, radius: number): number {
    const s = this.particles;
    let removed = 0;
    for (let p = s.count - 1; p >= 0; p--) {
      const dx = s.px[p]! - x;
      const dy = s.py[p]! - y;
      if (dx * dx + dy * dy < radius * radius) {
        s.remove(p);
        removed++;
      }
    }
    return removed;
  }

  private countOccupancy(): void {
    const s = this.particles;
    this.occupancy.fill(0);
    for (let p = 0; p < s.count; p++) {
      this.occupancy[Math.floor(s.py[p]! * INV_DX) * NX + Math.floor(s.px[p]! * INV_DX)]!++;
    }
  }

  private isSolidAt(x: number, y: number): boolean {
    if (this.solid[Math.round(y * INV_DX) * NX + Math.round(x * INV_DX)]) return true;
    const piston = this.piston;
    return piston.active && y > piston.y && Math.abs(x - piston.x) < piston.halfWidth;
  }

  // --- Walls ----------------------------------------------------------------------------------

  /** Draws or erases a wall along a segment with round ends. */
  strokeWall(x0: number, y0: number, x1: number, y1: number, radius: number, erase = false): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    this.eachNodeIn(Math.min(x0, x1) - radius, Math.min(y0, y1) - radius, Math.max(x0, x1) + radius, Math.max(y0, y1) + radius, (x, y, n) => {
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2)) : 0;
      const ex = x - x0 - t * dx;
      const ey = y - y0 - t * dy;
      if (ex * ex + ey * ey <= radius * radius) this.solid[n] = erase ? 0 : 1;
    });
    this.rebuildWalls();
  }

  fillWall(x0: number, y0: number, x1: number, y1: number): void {
    this.eachNodeIn(x0, y0, x1, y1, (_x, _y, n) => {
      this.solid[n] = 1;
    });
    this.rebuildWalls();
  }

  private eachNodeIn(x0: number, y0: number, x1: number, y1: number, visit: (x: number, y: number, node: number) => void): void {
    const i1 = Math.min(NX - 1, Math.floor(x1 * INV_DX));
    const j1 = Math.min(NY - 1, Math.floor(y1 * INV_DX));
    for (let j = Math.max(0, Math.ceil(y0 * INV_DX)); j <= j1; j++) {
      for (let i = Math.max(0, Math.ceil(x0 * INV_DX)); i <= i1; i++) visit(i * DX, j * DX, j * NX + i);
    }
  }

  private rebuildWalls(): void {
    const { solid, wallField, wallNx, wallNy } = this;
    this.hasWalls = solid.includes(1);
    this.wallVersion++;
    wallField.fill(0);
    wallNx.fill(0);
    wallNy.fill(0);
    if (!this.hasWalls) return;
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        let sum = 0;
        let gx = 0;
        let gy = 0;
        for (let b = -2; b <= 2; b++) {
          for (let a = -2; a <= 2; a++) {
            const ii = Math.min(NX - 1, Math.max(0, i + a));
            const jj = Math.min(NY - 1, Math.max(0, j + b));
            if (!solid[jj * NX + ii]) continue;
            const w = (3 - Math.abs(a)) * (3 - Math.abs(b));
            sum += w;
            gx += w * a;
            gy += w * b;
          }
        }
        const n = j * NX + i;
        wallField[n] = sum / 81;
        const len = Math.sqrt(gx * gx + gy * gy);
        // Nodes deep inside a wall have no direction; they simply stop.
        if (solid[n] && len > 6) {
          wallNx[n] = -gx / len;
          wallNy[n] = -gy / len;
        }
      }
    }
  }

  // --- Tools ----------------------------------------------------------------------------------

  /** One outward kick. Speeds stay under the CFL limit, so the blast cannot break the solver. */
  blast(x: number, y: number, strength = 1): void {
    const s = this.particles;
    for (let p = 0; p < s.count; p++) {
      const dx = s.px[p]! - x;
      const dy = s.py[p]! - y;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r >= BLAST_RADIUS) continue;
      const fall = 1 - r / BLAST_RADIUS;
      const kick = (BLAST_SPEED * strength * fall) / Math.max(r, 0.05);
      let vx = s.vx[p]! + dx * kick;
      let vy = s.vy[p]! + dy * kick;
      const speed = Math.sqrt(vx * vx + vy * vy);
      if (speed > MAX_SPEED) {
        vx *= MAX_SPEED / speed;
        vy *= MAX_SPEED / speed;
      }
      s.vx[p] = vx;
      s.vy[p] = vy;
    }
  }

  // --- Stepping -------------------------------------------------------------------------------

  substep(dt: number): void {
    this.piston.advance(dt);
    if (this.wheel.enabled) this.wheel.advance(dt);
    this.particlesToGrid(dt);
    this.updateGrid(dt);
    this.gridToParticles(dt);
    this.time += dt;
  }

  particlesToGrid(dt: number): void {
    const { grid, particles: s } = this;
    grid.fill(0);
    const { px, py, vx, vy, c00, c01, c10, c11, mass, vol, temp, vonMises: vm } = s;
    const stressScale = -dt * 4 * INV_DX * INV_DX;

    for (let p = 0; p < s.count; p++) {
      updateStress(s, p, dt, tau);
      vonMises(tau);
      vm[p] = tau[5]!;

      const gx = px[p]! * INV_DX;
      const gy = py[p]! * INV_DX;
      const bx = (gx - 0.5) | 0;
      const by = (gy - 0.5) | 0;
      const fx = gx - bx;
      const fy = gy - by;
      quadraticWeights(fx, wx);
      quadraticWeights(fy, wy);

      // Stress force and affine momentum share one matrix. That is the MLS-MPM shortcut.
      const m = mass[p]!;
      const k = stressScale * vol[p]!;
      const a00 = (k * tau[0]! + m * c00[p]!) * DX;
      const a01 = (k * tau[1]! + m * c01[p]!) * DX;
      const a10 = (k * tau[1]! + m * c10[p]!) * DX;
      const a11 = (k * tau[2]! + m * c11[p]!) * DX;
      const mx = m * vx[p]! - a00 * fx - a01 * fy;
      const my = m * vy[p]! - a10 * fx - a11 * fy;
      const heat = m * temp[p]!;

      // The inner loop over columns is written out: this is the hottest code in the program.
      const w0 = wx[0]!;
      const w1 = wx[1]!;
      const w2 = wx[2]!;
      let n = (by * NX + bx) * 4;
      for (let b = 0; b < 3; b++) {
        const wb = wy[b]!;
        const rowX = mx + a01 * b;
        const rowY = my + a11 * b;
        let w = wb * w0;
        grid[n]! += w * m;
        grid[n + 1]! += w * rowX;
        grid[n + 2]! += w * rowY;
        grid[n + 3]! += w * heat;
        w = wb * w1;
        grid[n + 4]! += w * m;
        grid[n + 5]! += w * (rowX + a00);
        grid[n + 6]! += w * (rowY + a10);
        grid[n + 7]! += w * heat;
        w = wb * w2;
        grid[n + 8]! += w * m;
        grid[n + 9]! += w * (rowX + 2 * a00);
        grid[n + 10]! += w * (rowY + 2 * a10);
        grid[n + 11]! += w * heat;
        n += NX * 4;
      }
    }
  }

  /** Turns momentum into velocity, then applies body forces, obstacles and the speed limit. */
  updateGrid(dt: number): void {
    const { grid, solid, wallNx, wallNy, piston, wheel, hasWalls, stickyWalls, vortexOn } = this;
    const gx = this.gravityX * dt;
    const gy = this.gravityY * dt;
    const pull = this.centralPull * dt;
    const pistonOn = piston.active;
    const wheelOn = wheel.enabled;
    const wheelReach2 = (wheel.radius + DX) * (wheel.radius + DX);
    const lastX = NX - 1 - WALL_CELLS;
    const lastY = NY - 1 - WALL_CELLS;

    for (let j = 0; j < NY; j++) {
      const y = j * DX;
      for (let i = 0; i < NX; i++) {
        const n = j * NX + i;
        const g = n * 4;
        const m = grid[g]!;
        if (m <= 1e-12) continue;
        const inv = 1 / m;
        const x = i * DX;
        let vx = grid[g + 1]! * inv + gx;
        let vy = grid[g + 2]! * inv + gy;
        grid[g + 3]! *= inv;

        if (pull !== 0) {
          const dx = 0.5 * WORLD_W - x;
          const dy = 0.5 * WORLD_H - y;
          const r = Math.sqrt(dx * dx + dy * dy) + 0.3;
          vx += (pull * dx) / r;
          vy += (pull * dy) / r;
        }

        if (vortexOn) {
          const dx = this.vortexX - x;
          const dy = this.vortexY - y;
          const r = Math.sqrt(dx * dx + dy * dy);
          if (r < VORTEX_RADIUS) {
            const fall = 1 - r / VORTEX_RADIUS;
            const scale = (dt * fall) / (r + 0.25);
            const keep = 1 - VORTEX_DRAG * fall * dt;
            vx = vx * keep + scale * (VORTEX_PULL * dx - VORTEX_SWIRL * dy);
            vy = vy * keep + scale * (VORTEX_PULL * dy + VORTEX_SWIRL * dx);
          }
        }

        // Each obstacle yields a surface velocity and an outward normal; (0, 0) means "stick".
        let hit = false;
        let nx = 0;
        let ny = 0;
        let ox = 0;
        let oy = 0;
        let friction = MACHINE_FRICTION;
        if (hasWalls && solid[n]) {
          hit = true;
          if (!stickyWalls) {
            nx = wallNx[n]!;
            ny = wallNy[n]!;
          }
          friction = SLIP_FRICTION;
        }
        if (wheelOn) {
          const dx = x - wheel.x;
          const dy = y - wheel.y;
          const r2 = dx * dx + dy * dy;
          if (r2 < wheelReach2) {
            // Blades lie along the two axes of the wheel's own frame.
            const u = wheel.cos * dx + wheel.sin * dy;
            const v = -wheel.sin * dx + wheel.cos * dy;
            const r = Math.sqrt(r2);
            let bu = 0;
            let bv = 0;
            if (r < wheel.hub && r > 1e-6) {
              bu = u / r;
              bv = v / r;
            } else if (r < wheel.radius && Math.abs(v) < wheel.thickness) bv = v < 0 ? -1 : 1;
            else if (r < wheel.radius && Math.abs(u) < wheel.thickness) bu = u < 0 ? -1 : 1;
            if (bu !== 0 || bv !== 0) {
              hit = true;
              nx = wheel.cos * bu - wheel.sin * bv;
              ny = wheel.sin * bu + wheel.cos * bv;
              ox = -wheel.omega * dy;
              oy = wheel.omega * dx;
              friction = MACHINE_FRICTION;
            }
          }
        }
        if (pistonOn && y > piston.y) {
          const side = piston.halfWidth - Math.abs(x - piston.x);
          if (side > 0) {
            hit = true;
            if (y - piston.y < side) {
              nx = 0;
              ny = -1;
            } else {
              nx = x < piston.x ? -1 : 1;
              ny = 0;
            }
            ox = 0;
            oy = piston.vy;
            friction = MACHINE_FRICTION;
          }
        }
        if (hit) {
          if (nx === 0 && ny === 0) {
            vx = ox;
            vy = oy;
          } else {
            const rx = vx - ox;
            const ry = vy - oy;
            const normal = rx * nx + ry * ny;
            if (normal < 0) {
              let tx = rx - normal * nx;
              let ty = ry - normal * ny;
              const t = Math.sqrt(tx * tx + ty * ty);
              const keep = t > -friction * normal ? 1 + (friction * normal) / t : 0;
              tx *= keep;
              ty *= keep;
              vx = ox + tx;
              vy = oy + ty;
            }
          }
        }

        const speed2 = vx * vx + vy * vy;
        if (speed2 > MAX_SPEED * MAX_SPEED) {
          const k = MAX_SPEED / Math.sqrt(speed2);
          vx *= k;
          vy *= k;
        }

        // Chamber walls come last so that no machine can push matter through them.
        if ((j <= WALL_CELLS && vy < 0) || (j >= lastY && vy > 0)) {
          vx = stickyWalls ? 0 : slide(vx, FLOOR_FRICTION * Math.abs(vy));
          vy = 0;
        }
        if ((i <= WALL_CELLS && vx < 0) || (i >= lastX && vx > 0)) {
          vy = stickyWalls ? 0 : slide(vy, SIDE_FRICTION * Math.abs(vx));
          vx = 0;
        }
        grid[g + 1] = vx;
        grid[g + 2] = vy;
      }
    }
  }

  gridToParticles(dt: number): void {
    const { grid, particles: s, piston } = this;
    const { px, py, vx, vy, c00, c01, c10, c11, temp } = s;
    const gradScale = 4 * INV_DX;
    const maxC = 0.4 / dt;
    const exchange = Math.min(1, HEAT_EXCHANGE * dt);
    const cooling = 1 - HEAT_RADIATION * dt;
    const pistonOn = piston.active;

    for (let p = 0; p < s.count; p++) {
      const gx = px[p]! * INV_DX;
      const gy = py[p]! * INV_DX;
      const bx = (gx - 0.5) | 0;
      const by = (gy - 0.5) | 0;
      const fx = gx - bx;
      const fy = gy - by;
      quadraticWeights(fx, wx);
      quadraticWeights(fy, wy);

      const w0 = wx[0]!;
      const w1 = wx[1]!;
      const w2 = wx[2]!;
      const d0 = -fx;
      const d1 = 1 - fx;
      const d2 = 2 - fx;
      let nvx = 0;
      let nvy = 0;
      let b00 = 0;
      let b01 = 0;
      let b10 = 0;
      let b11 = 0;
      let heat = 0;
      let n = (by * NX + bx) * 4;
      for (let b = 0; b < 3; b++) {
        const wb = wy[b]!;
        const dy = b - fy;
        const x0 = w0 * grid[n + 1]!;
        const x1 = w1 * grid[n + 5]!;
        const x2 = w2 * grid[n + 9]!;
        const y0 = w0 * grid[n + 2]!;
        const y1 = w1 * grid[n + 6]!;
        const y2 = w2 * grid[n + 10]!;
        const rowX = wb * (x0 + x1 + x2);
        const rowY = wb * (y0 + y1 + y2);
        nvx += rowX;
        nvy += rowY;
        b00 += wb * (x0 * d0 + x1 * d1 + x2 * d2);
        b10 += wb * (y0 * d0 + y1 * d1 + y2 * d2);
        b01 += rowX * dy;
        b11 += rowY * dy;
        heat += wb * (w0 * grid[n + 3]! + w1 * grid[n + 7]! + w2 * grid[n + 11]!);
        n += NX * 4;
      }

      let x = px[p]! + dt * nvx;
      let y = py[p]! + dt * nvy;

      // Any NaN or infinity ends up in this sum.
      if (!Number.isFinite(x + y + b00 + b01 + b10 + b11 + heat)) {
        this.rescue(p);
        continue;
      }

      if (pistonOn && y > piston.y) {
        const offset = x - piston.x;
        const side = piston.halfWidth - Math.abs(offset);
        if (side > 0) {
          if (y - piston.y < side) y = piston.y;
          else x = piston.x + (offset < 0 ? -piston.halfWidth : piston.halfWidth);
        }
      }

      px[p] = x < MIN_X ? MIN_X : x > MAX_X ? MAX_X : x;
      py[p] = y < MIN_Y ? MIN_Y : y > MAX_Y ? MAX_Y : y;
      vx[p] = nvx;
      vy[p] = nvy;
      c00[p] = Math.max(-maxC, Math.min(maxC, gradScale * b00));
      c01[p] = Math.max(-maxC, Math.min(maxC, gradScale * b01));
      c10[p] = Math.max(-maxC, Math.min(maxC, gradScale * b10));
      c11[p] = Math.max(-maxC, Math.min(maxC, gradScale * b11));
      const t = temp[p]!;
      temp[p] = (t + exchange * (heat - t)) * cooling;
    }
  }

  private rescue(p: number): void {
    const s = this.particles;
    this.rescued++;
    if (!Number.isFinite(s.px[p]! + s.py[p]!)) {
      s.px[p] = WORLD_W / 2;
      s.py[p] = WORLD_H / 2;
    }
    s.vx[p] = s.vy[p] = 0;
    s.c00[p] = s.c01[p] = s.c10[p] = s.c11[p] = 0;
    s.f00[p] = s.f11[p] = 1;
    s.f01[p] = s.f10[p] = 0;
    s.jp[p] = MATERIALS[s.material[p]!]!.initialJp;
    if (!Number.isFinite(s.temp[p]!)) s.temp[p] = 0;
  }

  readStats(out: Stats): void {
    const s = this.particles;
    let energy = 0;
    let maxStress = 0;
    let maxSpeed2 = 0;
    for (let p = 0; p < s.count; p++) {
      const v2 = s.vx[p]! * s.vx[p]! + s.vy[p]! * s.vy[p]!;
      energy += 0.5 * s.mass[p]! * v2;
      if (v2 > maxSpeed2) maxSpeed2 = v2;
      if (s.vonMises[p]! > maxStress) maxStress = s.vonMises[p]!;
    }
    out.particles = s.count;
    out.kineticEnergy = energy;
    out.maxVonMises = maxStress;
    out.maxSpeed = Math.sqrt(maxSpeed2);
  }
}

function slide(v: number, loss: number): number {
  if (v > loss) return v - loss;
  if (v < -loss) return v + loss;
  return 0;
}
