import { WALL, WORLD_H, WORLD_W } from './constants';

const CEILING = WORLD_H - WALL;

/** Steel piston that cycles down, holds and retracts. Parked flush with the ceiling when off. */
export class Piston {
  enabled = false;
  x = WORLD_W / 2;
  halfWidth = 3.3;
  /** Height of the lower face. */
  y = CEILING;
  vy = 0;
  top = CEILING;
  bottom = 2;
  speed = 1.3;
  private phase: 'down' | 'hold' | 'up' | 'rest' = 'down';
  private timer = 0;

  get active(): boolean {
    return this.enabled || this.y < CEILING;
  }

  reset(enabled: boolean): void {
    this.enabled = enabled;
    this.top = enabled ? 6.4 : CEILING;
    this.y = this.top;
    this.vy = 0;
    this.phase = 'down';
    this.timer = 0;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      this.top = 6.4;
      this.phase = 'down';
    } else {
      this.top = CEILING;
    }
  }

  advance(dt: number): void {
    let target = this.top;
    if (this.enabled) {
      if (this.phase === 'down') target = this.bottom;
      else if (this.phase === 'hold') target = this.bottom;
    }
    const step = this.speed * dt;
    const next = this.y + Math.max(-step, Math.min(step, target - this.y));
    this.vy = dt > 0 ? (next - this.y) / dt : 0;
    this.y = next;
    if (!this.enabled) return;

    if (this.phase === 'down' && this.y <= this.bottom) this.enter('hold');
    else if (this.phase === 'up' && this.y >= this.top) this.enter('rest');
    else if (this.phase === 'hold' || this.phase === 'rest') {
      this.timer += dt;
      if (this.timer > 1) this.enter(this.phase === 'hold' ? 'up' : 'down');
    }
  }

  private enter(phase: 'down' | 'hold' | 'up' | 'rest'): void {
    this.phase = phase;
    this.timer = 0;
  }
}

/** Four-blade paddle wheel turning at constant speed. */
export class PaddleWheel {
  enabled = false;
  x = WORLD_W / 2;
  y = 3;
  radius = 1.7;
  /** Half thickness of a blade. */
  thickness = 0.2;
  hub = 0.42;
  omega = 2.2;
  angle = 0.3;
  cos = Math.cos(0.3);
  sin = Math.sin(0.3);

  place(x: number, y: number, radius: number, omega: number): void {
    this.x = x;
    this.y = y;
    this.radius = radius;
    this.omega = omega;
    this.angle = 0.3;
    this.advance(0);
  }

  advance(dt: number): void {
    this.angle = (this.angle + this.omega * dt) % (2 * Math.PI);
    this.cos = Math.cos(this.angle);
    this.sin = Math.sin(this.angle);
  }
}
