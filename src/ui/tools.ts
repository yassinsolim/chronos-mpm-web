import type { App } from '../app';
import { WORLD_H, WORLD_W } from '../physics/constants';
import { Material } from '../physics/materials';
import { BLAST_RADIUS, VORTEX_RADIUS } from '../physics/solver';
import { GRAVITY } from '../scenes';

export type ToolId = 'paint' | 'sling' | 'vortex' | 'blast' | 'wall';
export type SlingShape = 'snowball' | 'jelly' | 'water';

const LAUNCH_GAIN = 5;
const LAUNCH_MAX = 22;
const ERASER = -1;

/** Pointer tools and the overlay that previews them. */
export class Tools {
  tool: ToolId = 'paint';
  /** A material, or ERASER. */
  paint: Material | typeof ERASER = Material.Water;
  sling: SlingShape = 'snowball';
  wallErase = false;
  /** Brush radius in metres. */
  size = 0.5;
  /** Called with a short message when a tool could not do its job. */
  onNotice: (message: string) => void = () => {};

  static readonly ERASER = ERASER;

  private readonly ctx: CanvasRenderingContext2D;
  private x = 0;
  private y = 0;
  private lastX = 0;
  private lastY = 0;
  private startX = 0;
  private startY = 0;
  private held = false;
  private hovering = false;
  private variant = 0;
  private drawn = true;

  constructor(private readonly app: App, private readonly canvas: HTMLCanvasElement, private readonly overlay: HTMLCanvasElement) {
    this.ctx = overlay.getContext('2d')!;
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', () => this.cancel());
    canvas.addEventListener('pointerleave', () => (this.hovering = false));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  select(tool: ToolId): void {
    this.cancel();
    this.tool = tool;
  }

  /** Radius of the slung shape: a bit larger than the brush, so it holds together. */
  private get slingRadius(): number {
    return 0.35 + this.size * 0.8;
  }

  private locate(e: PointerEvent): void {
    const r = this.canvas.getBoundingClientRect();
    this.x = ((e.clientX - r.left) / r.width) * WORLD_W;
    this.y = (1 - (e.clientY - r.top) / r.height) * WORLD_H;
  }

  private down(e: PointerEvent): void {
    if (e.button !== 0 || this.held) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.locate(e);
    this.startX = this.lastX = this.x;
    this.startY = this.lastY = this.y;
    this.held = this.hovering = true;
    if (this.tool === 'blast') this.app.blast(this.x, this.y);
    else if (this.tool === 'wall') this.stroke();
  }

  private move(e: PointerEvent): void {
    this.locate(e);
    this.hovering = true;
    if (this.held && this.tool === 'wall') this.stroke();
  }

  private up(e: PointerEvent): void {
    if (!this.held) return;
    this.locate(e);
    if (this.tool === 'sling') this.launch();
    if (e.pointerType !== 'mouse') this.hovering = false;
    this.cancel();
  }

  private cancel(): void {
    this.held = false;
    this.app.sim.vortexOn = false;
  }

  private stroke(): void {
    this.app.sim.strokeWall(this.lastX, this.lastY, this.x, this.y, Math.max(0.3, this.size * 0.7), this.wallErase);
    this.lastX = this.x;
    this.lastY = this.y;
  }

  /** Runs once per frame: held tools act, then the preview is redrawn. */
  frame(dt: number): void {
    const { sim } = this.app;
    if (this.held && this.tool === 'vortex') {
      sim.vortexOn = true;
      sim.vortexX = this.x;
      sim.vortexY = this.y;
    } else if (this.held && this.tool === 'paint') {
      this.pour(dt);
    }
    this.draw();
  }

  private pour(dt: number): void {
    const { sim, gravity } = this.app;
    const { x, y, size } = this;
    if (this.paint === ERASER) {
      sim.removeDisc(x, y, size);
    } else {
      // New material leaves the brush along gravity and keeps some of the pointer's motion.
      const g = GRAVITY[gravity];
      const k = dt > 0 ? 0.3 / dt : 0;
      const vx = Math.max(-8, Math.min(8, (x - this.lastX) * k)) + Math.sign(g.x) * 3;
      const vy = Math.max(-8, Math.min(8, (y - this.lastY) * k)) + Math.sign(g.y) * 3;
      sim.addShape('disc', this.paint, x, y, size, size, vx, vy, this.variant, true);
      this.reportFull();
    }
    this.lastX = x;
    this.lastY = y;
  }

  private launch(): void {
    const { sim } = this.app;
    const r = this.slingRadius;
    const [vx, vy] = this.launchVelocity();
    const { startX: x, startY: y } = this;
    let added: number;
    if (this.sling === 'jelly') {
      this.variant = (this.variant + 1) % 3;
      added = sim.addShape('box', Material.Jelly, x, y, r * 0.9, r * 0.9, vx, vy, this.variant, true);
    } else {
      added = sim.addShape('disc', this.sling === 'snowball' ? Material.Snow : Material.Water, x, y, r, r, vx, vy, 0, true);
    }
    if (!this.reportFull() && added === 0) this.onNotice('No room there. Start the drag in open space.');
  }

  private reportFull(): boolean {
    const { sim } = this.app;
    if (sim.particles.count < sim.budget) return false;
    this.onNotice('Particle budget used up. Erase some material or raise the budget.');
    return true;
  }

  private launchVelocity(): [number, number] {
    const dx = (this.x - this.startX) * LAUNCH_GAIN;
    const dy = (this.y - this.startY) * LAUNCH_GAIN;
    const speed = Math.hypot(dx, dy);
    const k = speed > LAUNCH_MAX ? LAUNCH_MAX / speed : 1;
    return [dx * k, dy * k];
  }

  // --- Preview --------------------------------------------------------------------------------

  private draw(): void {
    const { overlay, ctx } = this;
    const visible = this.hovering || this.held;
    if (!visible && !this.drawn) return;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(this.canvas.clientWidth * scale);
    const height = Math.round(this.canvas.clientHeight * scale);
    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    this.drawn = visible;
    if (!visible) return;

    // World coordinates, y up.
    const k = width / WORLD_W;
    ctx.setTransform(k, 0, 0, -k, 0, height);
    ctx.lineWidth = (1.5 * scale) / k;
    ctx.strokeStyle = 'rgb(240 236 222 / 0.85)';
    ctx.fillStyle = 'rgb(240 236 222 / 0.12)';

    if (this.tool === 'sling') {
      const r = this.slingRadius;
      const x = this.held ? this.startX : this.x;
      const y = this.held ? this.startY : this.y;
      ctx.beginPath();
      if (this.sling === 'jelly') ctx.rect(x - r * 0.9, y - r * 0.9, r * 1.8, r * 1.8);
      else ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      if (this.held) this.drawArrow(x, y, k, scale);
      return;
    }
    const radius = this.tool === 'paint' ? this.size
      : this.tool === 'wall' ? Math.max(0.3, this.size * 0.7)
        : this.tool === 'vortex' ? VORTEX_RADIUS : BLAST_RADIUS;
    if (this.tool === 'vortex' || this.tool === 'blast') ctx.setLineDash([0.14, 0.14]);
    ctx.beginPath();
    ctx.arc(this.x, this.y, radius, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawArrow(x: number, y: number, k: number, scale: number): void {
    const { ctx } = this;
    const [vx, vy] = this.launchVelocity();
    const speed = Math.hypot(vx, vy);
    if (speed < 0.5) return;
    const tx = x + vx / LAUNCH_GAIN;
    const ty = y + vy / LAUNCH_GAIN;
    const ux = vx / speed;
    const uy = vy / speed;
    ctx.strokeStyle = ctx.fillStyle = '#f2c83a';
    ctx.lineWidth = (3 * scale) / k;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(tx - ux * 0.25, ty - uy * 0.25);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - ux * 0.38 - uy * 0.17, ty - uy * 0.38 + ux * 0.17);
    ctx.lineTo(tx - ux * 0.38 + uy * 0.17, ty - uy * 0.38 - ux * 0.17);
    ctx.fill();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `600 ${13 * scale}px ${getComputedStyle(document.body).fontFamily}`;
    ctx.fillText(`${speed.toFixed(0)} m/s`, tx * k + 10 * scale, this.overlay.height - ty * k - 8 * scale);
  }
}
