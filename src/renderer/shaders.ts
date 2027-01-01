import { DX, NX, NY, WALL, WORLD_H, WORLD_W } from '../physics/constants';
import { glslColormap } from './colormap';

const f = (x: number) => x.toFixed(6);

const COMMON = `#version 300 es
precision highp float;
const vec2 WORLD = vec2(${f(WORLD_W)}, ${f(WORLD_H)});
const float WALL = ${f(WALL)};
`;

/** Splat radius in particle spacings. */
export const SPLAT_RADIUS = 2.2;

export const SPLAT_VERT = `${COMMON}
layout(location = 0) in float a_x;
layout(location = 1) in float a_y;
layout(location = 2) in float a_material;
layout(location = 3) in float a_variant;
layout(location = 4) in float a_seed;
layout(location = 5) in float a_temp;
layout(location = 6) in float a_scalar;
uniform float u_size;
uniform float u_time;
uniform int u_view;
flat out vec3 v_value;
flat out vec3 v_kind;

vec3 materialColor(int m, int variant) {
  if (m == 0) return variant == 0 ? vec3(0.90, 0.035, 0.13) : variant == 1 ? vec3(0.20, 0.66, 0.03) : vec3(0.30, 0.09, 0.88);
  if (m == 1) return vec3(0.80, 0.88, 0.96);
  if (m == 2) return vec3(0.008, 0.125, 0.42);
  if (m == 3) return variant == 1 ? vec3(0.44, 0.26, 0.09) : vec3(0.66, 0.42, 0.16);
  return vec3(0.07, 0.035, 0.03);
}

void main() {
  gl_Position = vec4(vec2(a_x, a_y) / WORLD * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = u_size;
  int m = int(a_material + 0.5);
  float glow = m == 4 ? a_temp : 0.0;
  if (u_view != 0) {
    v_value = vec3(a_scalar);
  } else {
    vec3 c = materialColor(m, int(a_variant + 0.5));
    if (m == 1) {
      // A few flakes catch the light, each at its own moment.
      float twinkle = pow(max(0.0, sin(u_time * 2.0 + a_seed * 400.0)), 12.0);
      c *= 0.92 + 0.16 * fract(a_seed * 31.0);
      c += step(0.93, a_seed) * (0.25 + 2.2 * twinkle);
    }
    if (m == 2) c = mix(c, vec3(0.62, 0.74, 0.80), clamp(a_temp * 1.5, 0.0, 0.8));
    if (m == 3) c *= 0.62 + 0.72 * a_seed;
    if (m == 4) c *= 0.7 + 0.6 * a_seed;
    v_value = c;
  }
  v_kind = vec3(m == 2 ? 1.0 : 0.0, glow * (0.75 + 0.5 * a_seed), m == 1 || m == 3 ? 1.0 : 0.0);
}
`;

/**
 * Two kernels per particle. The smooth one adds up to about 1 inside matter and carves out the
 * surface. The sharp one favours the nearest particle, which keeps colours and grains crisp.
 */
export const SPLAT_FRAG = `${COMMON}
flat in vec3 v_value;
flat in vec3 v_kind;
layout(location = 0) out vec4 o_value;
layout(location = 1) out vec4 o_field;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float k = 1.0 - r2;
  float smoothW = k * k * ${f(3 / (Math.PI * SPLAT_RADIUS * SPLAT_RADIUS))};
  float sharpW = exp(-9.0 * r2) * k;
  o_value = vec4(v_value * sharpW, sharpW);
  o_field = vec4(smoothW, smoothW * v_kind);
}
`;

export const QUAD_VERT = `${COMMON}
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const SCENE_FRAG = `${COMMON}
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_value;
uniform sampler2D u_field;
uniform sampler2D u_walls;
uniform sampler2D u_thick;
uniform int u_view;
uniform float u_time;
uniform float u_pixel;          // metres per pixel
uniform vec4 u_piston;          // x, y, half width, on
uniform vec4 u_wheel;           // x, y, radius, on
uniform vec4 u_wheelShape;      // cos, sin, half thickness, hub
uniform vec4 u_blasts[4];       // x, y, radius, strength
uniform vec4 u_vortex;          // x, y, radius, on

${glslColormap()}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 q = fract(p);
  q = q * q * (3.0 - 2.0 * q);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), q.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), q.x), q.y);
}
float boxDist(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float cover(float dist) { return clamp(0.5 - dist / u_pixel, 0.0, 1.0); }

float surfaceField(vec2 uv) {
  return texture(u_field, uv).r + 0.55 * min(texture(u_value, uv).a, 1.0);
}

vec3 backdrop(vec2 w) {
  vec3 c = mix(vec3(0.0035, 0.0045, 0.0055), vec3(0.011, 0.014, 0.017), smoothstep(0.0, 9.0, w.y));
  c += vec3(0.008, 0.010, 0.012) * exp(-dot(w - vec2(4.5, 8.5), w - vec2(4.5, 8.5)) / 22.0);
  vec2 cell = abs(fract(w + 0.5) - 0.5);
  float line = 1.0 - smoothstep(0.0, 1.5 * u_pixel, min(cell.x, cell.y));
  return c + 0.005 * line;
}

vec3 steel(vec2 w, float dist, vec3 tint) {
  float brushed = noise(vec2(w.x * 3.0, w.y * 90.0)) * 0.5 + noise(vec2(w.x * 9.0, w.y * 240.0)) * 0.5;
  float edge = smoothstep(-0.09, -0.015, dist);
  return tint * (0.28 + 0.25 * brushed) + edge * tint * 0.7;
}

vec3 fire(float t) {
  return vec3(2.6, 0.34, 0.02) * pow(t, 1.3) + vec3(1.6, 1.25, 0.16) * pow(t, 4.0);
}

void main() {
  vec2 uv = v_uv;
  vec2 w = uv * WORLD;
  float ring = 0.0;

  // A blast bends the picture a little where its front passes.
  for (int i = 0; i < 4; i++) {
    vec4 b = u_blasts[i];
    if (b.w <= 0.0) continue;
    vec2 d = w - b.xy;
    float r = length(d);
    float front = exp(-pow((r - b.z) / 0.16, 2.0)) * b.w;
    uv -= d / max(r, 0.01) * front * 0.10 / WORLD;
    ring += front;
  }

  vec2 t = 1.5 / vec2(textureSize(u_field, 0));
  float s = surfaceField(uv);
  vec2 fine = vec2(
    surfaceField(uv + vec2(t.x, 0)) - surfaceField(uv - vec2(t.x, 0)),
    surfaceField(uv + vec2(0, t.y)) - surfaceField(uv - vec2(0, t.y)));
  // The blurred field rounds whole bodies, where the fine one only knows single particles.
  vec2 k = 2.0 / vec2(textureSize(u_thick, 0));
  vec2 lo = WALL / WORLD + k;
  vec2 tuv = clamp(uv, lo, 1.0 - lo);
  vec4 thick = texture(u_thick, tuv);
  vec2 broad = vec2(
    texture(u_thick, tuv + vec2(k.x, 0)).r - texture(u_thick, tuv - vec2(k.x, 0)).r,
    texture(u_thick, tuv + vec2(0, k.y)).r - texture(u_thick, tuv - vec2(0, k.y)).r);

  vec4 value = texture(u_value, uv);
  vec4 field = texture(u_field, uv);
  vec3 base = value.rgb / max(value.a, 1e-4);
  float total = max(field.r, 1e-4);
  float water = clamp(field.g / total, 0.0, 1.0);
  float heat = clamp(field.b / total, 0.0, 1.2);
  float grain = clamp(field.a / total, 0.0, 1.0);

  // Water closes over gaps that would stay open between grains.
  float level = mix(0.52, 0.36, water);
  float aa = max(fwidth(s), 0.02);
  float inside = smoothstep(level - aa, level + aa, s);

  vec3 back = backdrop(w);
  float shade = smoothstep(0.05, 0.9, texture(u_thick, uv + vec2(-0.008, 0.016)).r);
  vec3 color = back * (1.0 - 0.7 * shade);

  float bump = mix(mix(0.22, 1.1, grain), 0.10, water);
  vec3 n = normalize(vec3(-fine * bump - broad * mix(3.0, 1.6, grain), 0.5));
  vec3 light = normalize(vec3(-0.45, 0.75, 0.62));
  vec3 h = normalize(light + vec3(0, 0, 1));
  float diffuse = max(dot(n, light), 0.0);
  float facing = max(dot(n, h), 0.0);
  float rim = pow(1.0 - n.z, 1.5);
  float deep = smoothstep(0.45, 1.05, thick.r);

  vec3 matter;
  if (u_view == 0) {
    // Jelly: light leaks through thin parts, so edges glow and the core is darker.
    vec3 jelly = base * (0.10 + 0.42 * diffuse) + base * (1.0 - deep) * 0.55 + base * rim * 0.35;
    jelly += vec3(1.0) * (pow(facing, 90.0) * 0.9 + pow(facing, 14.0) * 0.07);

    vec3 grains = base * (0.05 + 0.72 * diffuse) * mix(0.72, 1.0, smoothstep(0.5, 1.4, s));
    matter = mix(jelly, grains, grain);

    vec3 through = backdrop(w + n.xy * 0.6) * 2.2;
    vec3 liquid = mix(through + base * 0.35, base, 0.30 + 0.55 * deep) * (0.45 + 0.75 * diffuse);
    liquid += vec3(0.16, 0.50, 0.75) * rim * 0.7;
    liquid += vec3(0.9, 1.0, 1.0) * (pow(facing, 160.0) * 1.1 + pow(facing, 20.0) * 0.06);
    float ripple = noise(w * 1.9 + vec2(u_time * 0.5, u_time * 0.3)) * 0.6 + noise(w * 4.1 - vec2(u_time * 0.6, 0.0)) * 0.4;
    liquid += vec3(0.012, 0.055, 0.075) * pow(1.0 - abs(2.0 * ripple - 1.0), 4.0) * deep;
    matter = mix(matter, liquid, water);

    // A cooling skin drifts over the melt. Cold lava keeps only a few glowing cracks.
    vec2 q = w * 2.6;
    float skin = noise(q + vec2(u_time * 0.15, 0.0)) * 0.6 + noise(q * 2.7 - vec2(0.0, u_time * 0.2)) * 0.4;
    matter += fire(clamp(heat * 1.08 - skin * 0.78, 0.0, 1.0)) * (0.5 + 0.5 * diffuse);
  } else {
    float q = clamp(base.r, 0.0, 1.0);
    vec3 c = colormap(u_view, q);
    c *= c * (1.0 + (u_view == 1 ? 1.5 * smoothstep(0.8, 1.0, q) : 0.0));
    matter = c * (0.45 + 0.45 * diffuse) + 0.05 * rim;
  }
  color = mix(color, matter, inside);

  // Hand-drawn walls.
  vec2 wallUv = (w / ${f(DX)} + 0.5) / vec2(${f(NX)}, ${f(NY)});
  vec2 e = 1.0 / vec2(${f(NX)}, ${f(NY)});
  float wall = texture(u_walls, wallUv).r;
  vec2 wallGrad = vec2(
    texture(u_walls, wallUv + vec2(e.x, 0)).r - texture(u_walls, wallUv - vec2(e.x, 0)).r,
    texture(u_walls, wallUv + vec2(0, e.y)).r - texture(u_walls, wallUv - vec2(0, e.y)).r);
  float wallAa = max(fwidth(wall), 0.01);
  float wallIn = smoothstep(0.46 - wallAa, 0.46 + wallAa, wall);
  vec3 stone = vec3(0.034, 0.038, 0.040) * (0.8 + 0.25 * noise(w * 5.0) + 0.25 * noise(w * 23.0));
  stone += max(0.0, dot(-wallGrad, vec2(-0.5, 0.86))) * vec3(0.10, 0.11, 0.11) * (1.0 - smoothstep(0.5, 0.95, wall));
  color = mix(color, stone, wallIn);

  if (u_wheel.w > 0.0) {
    vec2 d = w - u_wheel.xy;
    vec2 q = vec2(u_wheelShape.x * d.x + u_wheelShape.y * d.y, -u_wheelShape.y * d.x + u_wheelShape.x * d.y);
    float blades = min(boxDist(q, vec2(u_wheel.z, u_wheelShape.z)), boxDist(q, vec2(u_wheelShape.z, u_wheel.z))) ;
    float hub = length(q) - u_wheelShape.w;
    color = mix(color, steel(q, blades, vec3(0.20, 0.23, 0.25)), cover(blades));
    color = mix(color, steel(q, hub, vec3(0.30, 0.33, 0.35)), cover(hub));
    color = mix(color, vec3(0.02), cover(length(q) - 0.12));
  }

  if (u_piston.w > 0.0) {
    vec2 c = u_piston.xy;
    float rod = boxDist(w - vec2(c.x, c.y + 5.5), vec2(0.5, 5.0));
    float head = boxDist(w - vec2(c.x, c.y + 0.42), vec2(u_piston.z, 0.42));
    color = mix(color, steel(w.yx, rod, vec3(0.34, 0.37, 0.39)), cover(rod));
    color = mix(color, steel(w - c, head, vec3(0.22, 0.25, 0.27)), cover(head));
    float band = boxDist(w - vec2(c.x, c.y + 0.11), vec2(u_piston.z, 0.11));
    float stripe = step(0.5, fract((w.x + w.y) * 1.8));
    color = mix(color, mix(vec3(0.02), vec3(0.55, 0.36, 0.02), stripe), cover(band) * cover(head));
  }

  if (u_vortex.w > 0.0) {
    vec2 d = w - u_vortex.xy;
    float r = length(d);
    float a = atan(d.y, d.x);
    float arms = pow(0.5 + 0.5 * sin(a * 3.0 + r * 5.0 - u_time * 9.0), 3.0);
    float fade = smoothstep(u_vortex.z, 0.0, r);
    color += vec3(0.30, 0.16, 0.75) * arms * fade * 0.35;
    color *= mix(1.0, smoothstep(0.10, 0.42, r), 0.9);
  }

  color += vec3(1.5, 1.15, 0.7) * ring;

  // Chamber frame.
  float frame = boxDist(w - WORLD * 0.5, WORLD * 0.5 - WALL);
  vec3 plate = vec3(0.010, 0.012, 0.013) + 0.05 * smoothstep(0.05, 0.0, frame);
  color = mix(plate, color, cover(frame));

  o_color = vec4(min(color, vec3(12.0)), 1.0);
}
`;

export const BLUR_FRAG = `${COMMON}
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_source;
uniform vec2 u_step;
uniform float u_threshold;
/** 1 ignores everything outside the chamber, so matter does not thin out at its walls. */
uniform float u_chamber;
void main() {
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  for (int i = -7; i <= 7; i++) {
    float g = exp(-float(i * i) / 20.0);
    vec2 uv = v_uv + u_step * float(i);
    vec2 inner = abs(uv - 0.5) * WORLD - WORLD * 0.5 + WALL;
    if (u_chamber > 0.5 && max(inner.x, inner.y) > 0.02) continue;
    vec3 c = texture(u_source, uv).rgb;
    sum += g * max(c - u_threshold, 0.0);
    weight += g;
  }
  o_color = vec4(sum / max(weight, 1e-4), 1.0);
}
`;

export const FINAL_FRAG = `${COMMON}
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
void main() {
  vec3 c = texture(u_scene, v_uv).rgb + 0.38 * texture(u_bloom, v_uv).rgb;
  c *= 1.25;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  o_color = vec4(c + (n - 0.5) / 255.0, 1.0);
}
`;
