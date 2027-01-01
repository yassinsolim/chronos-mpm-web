import { MAX_DT, MAX_PARTICLES } from './physics/constants';
import { MpmSolver, type Stats } from './physics/solver';
import { View } from './renderer/colormap';
import { Renderer } from './renderer/renderer';
import { GRAVITY, loadScene, SCENES, type GravityId } from './scenes';

export const BUDGETS = [4000, 6000, 8000, 10_000, 12_000] as const;
const FRAME = 1 / 60;
const MAX_SUBSTEPS = 8;
const MIN_SUBSTEPS = 4;
/** Share of a 16.7 ms frame the solver may use before time slows down instead. */
const SOLVER_BUDGET_MS = 11.5;
const BLAST_LIFE = 0.5;

export type TimeScale = 0.25 | 0.5 | 1;

export interface Telemetry extends Stats {
  budget: number;
  substepMs: number;
  /** Simulated seconds per real second. */
  speed: number;
  fps: number;
  rescued: number;
}

/** Owns the simulation, the clock and the renderer. The UI calls methods and reads fields. */
export class App {
  readonly sim = new MpmSolver(MAX_PARTICLES);
  readonly renderer: Renderer;
  readonly telemetry: Telemetry = {
    particles: 0, kineticEnergy: 0, maxVonMises: 0, maxSpeed: 0,
    budget: 0, substepMs: 0, speed: 0, fps: 0, rescued: 0,
  };

  sceneIndex = 0;
  gravity: GravityId = 'earth';
  paused = false;
  timeScale: TimeScale = 1;
  autoBudget = true;

  /** Called once per frame before stepping, for tools that act while held. */
  onFrame: (dt: number) => void = () => {};
  /** Called a few times per second with fresh telemetry. */
  onTelemetry: () => void = () => {};
  /** Called when something other than the UI changed a setting. */
  onChange: () => void = () => {};

  private last = 0;
  private debt = 0;
  private clock = 0;
  private windowStart = 0;
  private windowFrames = 0;
  private windowSimTime = 0;
  private readonly blastAges = new Float32Array(4).fill(Infinity);
  private nextBlast = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas, this.sim);
    this.sim.budget = this.measureBudget();
    this.loadScene(0);
  }

  start(): void {
    this.last = this.windowStart = performance.now();
    const loop = (now: number) => {
      this.frame(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // --- Commands -------------------------------------------------------------------------------

  loadScene(index: number): void {
    this.sceneIndex = index;
    const scene = SCENES[index]!;
    loadScene(this.sim, scene);
    this.gravity = scene.gravity;
    this.blastAges.fill(Infinity);
    this.debt = 0;
    this.onChange();
  }

  setGravity(id: GravityId): void {
    this.gravity = id;
    this.sim.gravityX = GRAVITY[id].x;
    this.sim.gravityY = GRAVITY[id].y;
    this.onChange();
  }

  /** `null` picks a budget this computer can run at full speed. The scene restarts. */
  setBudget(budget: number | null): void {
    this.autoBudget = budget === null;
    this.sim.budget = budget ?? this.measureBudget();
    this.loadScene(this.sceneIndex);
  }

  setView(view: View): void {
    this.renderer.view = view;
    this.onChange();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.debt = 0;
    this.onChange();
  }

  setTimeScale(scale: TimeScale): void {
    this.timeScale = scale;
    this.setPaused(false);
  }

  /** Pauses, then advances by one frame at the current time scale. */
  step(): void {
    this.setPaused(true);
    const count = this.substepsPerFrame();
    const dt = (FRAME * this.timeScale) / count;
    for (let i = 0; i < count; i++) this.sim.substep(dt);
  }

  togglePiston(): void {
    this.sim.piston.setEnabled(!this.sim.piston.enabled);
    this.onChange();
  }

  toggleWheel(): void {
    const { wheel } = this.sim;
    if (!wheel.enabled && SCENES[this.sceneIndex]!.id !== 'centrifuge') wheel.place(8, 3.1, 1.9, -2.2);
    wheel.enabled = !wheel.enabled;
    this.onChange();
  }

  toggleStickyWalls(): void {
    this.sim.stickyWalls = !this.sim.stickyWalls;
    this.onChange();
  }

  clear(): void {
    this.sim.particles.count = 0;
  }

  blast(x: number, y: number): void {
    this.sim.blast(x, y);
    const i = this.nextBlast;
    this.nextBlast = (i + 1) % 4;
    this.blastAges[i] = 0;
    this.renderer.blasts[i * 4] = x;
    this.renderer.blasts[i * 4 + 1] = y;
  }

  // --- Loop -----------------------------------------------------------------------------------

  /** Slow motion takes smaller substeps rather than fewer, so it stays smooth. */
  private substepsPerFrame(): number {
    return Math.max(MIN_SUBSTEPS, Math.round(MAX_SUBSTEPS * this.timeScale));
  }

  private frame(now: number): void {
    const real = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.clock += real;
    this.onFrame(real);
    if (!this.paused) this.advance(real);
    this.ageBlasts(real);
    this.renderer.render(this.clock);
    this.measure(now);
  }

  private advance(real: number): void {
    const dt = (FRAME * this.timeScale) / this.substepsPerFrame();
    this.debt += real * this.timeScale;
    const t = this.telemetry;
    const affordable = t.substepMs > 0 ? Math.floor(SOLVER_BUDGET_MS / t.substepMs) : MAX_SUBSTEPS;
    const limit = Math.max(MIN_SUBSTEPS, Math.min(MAX_SUBSTEPS, affordable));
    const wanted = Math.round(this.debt / dt);
    const count = Math.min(limit, wanted);
    // Time that cannot be caught up is dropped: the simulation slows down instead of stalling.
    this.debt = wanted > limit ? 0 : this.debt - count * dt;
    if (count <= 0) return;

    const start = performance.now();
    for (let i = 0; i < count; i++) this.sim.substep(dt);
    const ms = (performance.now() - start) / count;
    t.substepMs = t.substepMs === 0 ? ms : t.substepMs + 0.08 * (ms - t.substepMs);
    this.windowSimTime += count * dt;
  }

  private ageBlasts(real: number): void {
    const { blasts } = this.renderer;
    for (let i = 0; i < 4; i++) {
      this.blastAges[i]! += real;
      const age = this.blastAges[i]! / BLAST_LIFE;
      blasts[i * 4 + 2] = 3.6 * Math.sqrt(Math.min(1, age));
      blasts[i * 4 + 3] = age < 1 ? (1 - age) * (1 - age) : 0;
    }
  }

  private measure(now: number): void {
    this.windowFrames++;
    const elapsed = now - this.windowStart;
    if (elapsed < 250) return;
    const t = this.telemetry;
    this.sim.readStats(t);
    t.budget = this.sim.budget;
    t.rescued = this.sim.rescued;
    t.fps = (this.windowFrames * 1000) / elapsed;
    t.speed = (this.windowSimTime * 1000) / elapsed;
    this.windowStart = now;
    this.windowFrames = 0;
    this.windowSimTime = 0;
    this.onTelemetry();
  }

  /** Times the solver on the dam break and returns the largest budget that fits a frame. */
  private measureBudget(): number {
    const { sim } = this;
    sim.budget = 6000;
    loadScene(sim, SCENES[1]!);
    const begin = performance.now();
    // The first rounds run unoptimised code, so only the fastest round counts.
    let best = Infinity;
    for (let round = 0; round < 24 && performance.now() - begin < 250; round++) {
      const start = performance.now();
      for (let i = 0; i < 8; i++) sim.substep(MAX_DT);
      best = Math.min(best, performance.now() - start);
    }
    const perParticle = best / sim.particles.count;
    let pick: number = BUDGETS[0];
    for (const b of BUDGETS) if (b * perParticle < 0.8 * SOLVER_BUDGET_MS) pick = b;
    return pick;
  }
}
