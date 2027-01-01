import { NODE_COUNT, NX, NY, WORLD_H, WORLD_W } from '../physics/constants';
import { VORTEX_RADIUS, type MpmSolver } from '../physics/solver';
import { View } from './colormap';
import { fillScalars } from './scalars';
import { BLUR_FRAG, FINAL_FRAG, QUAD_VERT, SCENE_FRAG, SPLAT_FRAG, SPLAT_RADIUS, SPLAT_VERT } from './shaders';

const MAX_CANVAS_WIDTH = 2560;
/** The particle field is smooth, so it can stay below screen resolution. */
const MAX_FIELD_WIDTH = 1440;
const THICK_DIVISOR = 4;
const BLOOM_DIVISOR = 4;

interface Program {
  readonly handle: WebGLProgram;
  readonly uniforms: ReadonlyMap<string, WebGLUniformLocation>;
}

interface Target {
  readonly framebuffer: WebGLFramebuffer;
  readonly textures: readonly WebGLTexture[];
  readonly width: number;
  readonly height: number;
}

/** WebGL2 objects. They are all rebuilt together after a lost context. */
interface Resources {
  readonly splat: Program;
  readonly scene: Program;
  readonly blur: Program;
  readonly final: Program;
  readonly particleVao: WebGLVertexArrayObject;
  readonly emptyVao: WebGLVertexArrayObject;
  readonly buffers: readonly WebGLBuffer[];
  readonly walls: WebGLTexture;
}

export class Renderer {
  view: View = View.Material;
  /** x, y, radius and strength of up to four shock fronts. */
  readonly blasts = new Float32Array(16);

  private readonly gl: WebGL2RenderingContext;
  private res: Resources | null = null;
  private field: Target | null = null;
  private hdr: Target | null = null;
  private thick: [Target, Target] | null = null;
  private bloom: [Target, Target] | null = null;
  private readonly scalars: Float32Array;
  private readonly wallBytes = new Uint8Array(NODE_COUNT);
  private wallVersion = -1;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly sim: MpmSolver) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser does not offer WebGL2.');
    this.gl = gl;
    this.scalars = new Float32Array(sim.particles.capacity);
    this.res = this.createResources();
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.res = this.field = this.hdr = this.thick = this.bloom = null;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.res = this.createResources();
    });
  }

  render(time: number): void {
    const { gl, res, sim } = this;
    if (!res) return;
    this.resize();
    const { field, hdr, thick, bloom } = this;
    if (!field || !hdr || !thick || !bloom) return;

    this.uploadParticles(res);
    this.uploadWalls(res);

    gl.bindFramebuffer(gl.FRAMEBUFFER, field.framebuffer);
    gl.viewport(0, 0, field.width, field.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(res.splat.handle);
    gl.uniform1f(loc(res.splat, 'u_size'), (2 * SPLAT_RADIUS * sim.spacing * field.width) / WORLD_W);
    gl.uniform1f(loc(res.splat, 'u_time'), time);
    gl.uniform1i(loc(res.splat, 'u_view'), this.view);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.bindVertexArray(res.particleVao);
    gl.drawArrays(gl.POINTS, 0, sim.particles.count);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(res.emptyVao);

    gl.useProgram(res.blur.handle);
    gl.uniform1f(loc(res.blur, 'u_chamber'), 1);
    this.blurPass(res.blur, field.textures[1]!, thick[0], 1.2, 0, 0);
    this.blurPass(res.blur, thick[0].textures[0]!, thick[1], 0, 1.2, 0);

    gl.useProgram(res.scene.handle);
    this.bindTexture(0, field.textures[0]!);
    this.bindTexture(1, field.textures[1]!);
    this.bindTexture(2, res.walls);
    this.bindTexture(3, thick[1].textures[0]!);
    const u = res.scene;
    gl.uniform1i(loc(u, 'u_view'), this.view);
    gl.uniform1f(loc(u, 'u_time'), time);
    gl.uniform1f(loc(u, 'u_pixel'), WORLD_W / hdr.width);
    const { piston, wheel } = sim;
    gl.uniform4f(loc(u, 'u_piston'), piston.x, piston.y, piston.halfWidth, piston.active ? 1 : 0);
    gl.uniform4f(loc(u, 'u_wheel'), wheel.x, wheel.y, wheel.radius, wheel.enabled ? 1 : 0);
    gl.uniform4f(loc(u, 'u_wheelShape'), wheel.cos, wheel.sin, wheel.thickness, wheel.hub);
    gl.uniform4fv(loc(u, 'u_blasts[0]'), this.blasts);
    gl.uniform4f(loc(u, 'u_vortex'), sim.vortexX, sim.vortexY, VORTEX_RADIUS, sim.vortexOn ? 1 : 0);
    this.drawTo(hdr);

    gl.useProgram(res.blur.handle);
    gl.uniform1f(loc(res.blur, 'u_chamber'), 0);
    this.blurPass(res.blur, hdr.textures[0]!, bloom[0], 1, 0, 0.9);
    this.blurPass(res.blur, bloom[0].textures[0]!, bloom[1], 0, 1, 0);
    this.blurPass(res.blur, bloom[1].textures[0]!, bloom[0], 2.5, 0, 0);
    this.blurPass(res.blur, bloom[0].textures[0]!, bloom[1], 0, 2.5, 0);

    gl.useProgram(res.final.handle);
    this.bindTexture(0, hdr.textures[0]!);
    this.bindTexture(1, bloom[1].textures[0]!);
    this.drawTo(null);
  }

  private blurPass(program: Program, source: WebGLTexture, target: Target, dx: number, dy: number, threshold: number): void {
    const { gl } = this;
    this.bindTexture(0, source);
    gl.uniform2f(loc(program, 'u_step'), dx / target.width, dy / target.height);
    gl.uniform1f(loc(program, 'u_threshold'), threshold);
    this.drawTo(target);
  }

  private drawTo(target: Target | null): void {
    const { gl, canvas } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
    gl.viewport(0, 0, target ? target.width : canvas.width, target ? target.height : canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private bindTexture(unit: number, texture: WebGLTexture): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }

  private uploadParticles(res: Resources): void {
    const { gl, sim, scalars, view } = this;
    const s = sim.particles;
    if (view !== View.Material) fillScalars(view, s, scalars);
    const n = s.count;
    if (n === 0) return;
    // The offset and length arguments avoid a new subarray view per buffer and frame.
    this.upload(res.buffers[0]!, s.px, n);
    this.upload(res.buffers[1]!, s.py, n);
    this.upload(res.buffers[2]!, s.material, n);
    this.upload(res.buffers[3]!, s.variant, n);
    this.upload(res.buffers[4]!, s.seed, n);
    this.upload(res.buffers[5]!, s.temp, n);
    this.upload(res.buffers[6]!, scalars, n);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  private upload(buffer: WebGLBuffer, data: Float32Array | Uint8Array, count: number): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count);
  }

  private uploadWalls(res: Resources): void {
    const { gl, sim, wallBytes } = this;
    if (this.wallVersion === sim.wallVersion) return;
    this.wallVersion = sim.wallVersion;
    for (let n = 0; n < NODE_COUNT; n++) wallBytes[n] = sim.wallField[n]! * 255;
    this.bindTexture(2, res.walls);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NX, NY, gl.RED, gl.UNSIGNED_BYTE, wallBytes);
  }

  private resize(): void {
    const { canvas } = this;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(320, Math.min(MAX_CANVAS_WIDTH, Math.round(canvas.clientWidth * scale)));
    const height = Math.round((width * WORLD_H) / WORLD_W);
    if (this.hdr && canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    for (const t of [this.field, this.hdr, ...(this.thick ?? []), ...(this.bloom ?? [])]) this.deleteTarget(t);
    const fieldWidth = Math.min(MAX_FIELD_WIDTH, width);
    this.field = this.createTarget(fieldWidth, Math.round((fieldWidth * WORLD_H) / WORLD_W), 2);
    const tw = Math.ceil(fieldWidth / THICK_DIVISOR);
    const th = Math.ceil((tw * WORLD_H) / WORLD_W);
    this.thick = [this.createTarget(tw, th, 1), this.createTarget(tw, th, 1)];
    this.hdr = this.createTarget(width, height, 1);
    const bw = Math.ceil(width / BLOOM_DIVISOR);
    const bh = Math.ceil(height / BLOOM_DIVISOR);
    this.bloom = [this.createTarget(bw, bh, 1), this.createTarget(bw, bh, 1)];
  }

  // --- Setup ----------------------------------------------------------------------------------

  private createResources(): Resources {
    const { gl } = this;
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
      throw new Error('This GPU cannot render to half-float textures.');
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.wallVersion = -1;

    const capacity = this.sim.particles.capacity;
    const particleVao = gl.createVertexArray();
    gl.bindVertexArray(particleVao);
    const isByte = [false, false, true, true, false, false, false];
    const buffers = isByte.map((byte, location) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, capacity * (byte ? 1 : 4), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 1, byte ? gl.UNSIGNED_BYTE : gl.FLOAT, false, 0, 0);
      return buffer;
    });
    gl.bindVertexArray(null);

    const walls = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, walls);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, NX, NY);
    this.smoothClamped();

    return {
      splat: this.createProgram(SPLAT_VERT, SPLAT_FRAG, []),
      scene: this.createProgram(QUAD_VERT, SCENE_FRAG, ['u_value', 'u_field', 'u_walls', 'u_thick']),
      blur: this.createProgram(QUAD_VERT, BLUR_FRAG, ['u_source']),
      final: this.createProgram(QUAD_VERT, FINAL_FRAG, ['u_scene', 'u_bloom']),
      particleVao,
      emptyVao: gl.createVertexArray(),
      buffers,
      walls,
    };
  }

  /** `samplers` are bound to texture units 0, 1, 2... in order. */
  private createProgram(vertex: string, fragment: string, samplers: readonly string[]): Program {
    const { gl } = this;
    const handle = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(`Shader failed to compile: ${gl.getShaderInfoLog(shader)}`);
      }
      gl.attachShader(handle, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Shader program failed to link: ${gl.getProgramInfoLog(handle)}`);
    }
    const uniforms = new Map<string, WebGLUniformLocation>();
    const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const name = gl.getActiveUniform(handle, i)!.name;
      uniforms.set(name, gl.getUniformLocation(handle, name)!);
    }
    gl.useProgram(handle);
    samplers.forEach((name, unit) => gl.uniform1i(uniforms.get(name) ?? null, unit));
    return { handle, uniforms };
  }

  private createTarget(width: number, height: number, attachments: number): Target {
    const { gl } = this;
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const textures: WebGLTexture[] = [];
    for (let i = 0; i < attachments; i++) {
      const texture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
      this.smoothClamped();
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0);
      textures.push(texture);
    }
    gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return { framebuffer, textures, width, height };
  }

  private deleteTarget(target: Target | null): void {
    if (!target) return;
    this.gl.deleteFramebuffer(target.framebuffer);
    for (const t of target.textures) this.gl.deleteTexture(t);
  }

  private smoothClamped(): void {
    const { gl } = this;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
}

function loc(program: Program, name: string): WebGLUniformLocation | null {
  return program.uniforms.get(name) ?? null;
}
