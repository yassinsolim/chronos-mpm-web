/** Colour stops shared by the shader and the legend, so the two cannot drift apart. */
type Stop = readonly [at: number, r: number, g: number, b: number];

export const enum View {
  Material = 0,
  Stress = 1,
  Velocity = 2,
  Volume = 3,
}

interface ViewInfo {
  readonly id: string;
  readonly label: string;
  readonly low: string;
  readonly high: string;
  readonly stops: readonly Stop[];
}

/** Stress and speed at the top of their scales. Volume runs over J = 1 +- this range. */
export const STRESS_FULL = 140;
export const SPEED_FULL = 16;
export const VOLUME_RANGE = 0.3;

export const VIEWS: readonly ViewInfo[] = [
  { id: 'material', label: 'Material', low: '', high: '', stops: [] },
  {
    id: 'stress', label: 'Von Mises stress', low: '0', high: `${STRESS_FULL} kPa`,
    stops: [
      [0, 0.07, 0.05, 0.24], [0.18, 0.13, 0.16, 0.5], [0.42, 0.04, 0.68, 0.45],
      [0.68, 1, 0.72, 0.12], [0.88, 0.95, 0.14, 0.13], [1, 1, 0.1, 0.16],
    ],
  },
  {
    id: 'velocity', label: 'Speed', low: '0', high: `${SPEED_FULL} m/s`,
    stops: [
      [0, 0.03, 0.05, 0.34], [0.14, 0.05, 0.2, 0.85], [0.36, 0.05, 0.78, 0.92],
      [0.58, 0.5, 0.95, 0.35], [0.78, 1, 0.78, 0.08], [1, 0.9, 0.12, 0.05],
    ],
  },
  {
    id: 'volume', label: 'Volume det(F)', low: `${1 - VOLUME_RANGE} squeezed`, high: `${1 + VOLUME_RANGE} stretched`,
    stops: [
      [0, 0.25, 1, 1], [0.3, 0.05, 0.6, 0.78], [0.5, 0.15, 0.16, 0.2],
      [0.7, 0.78, 0.1, 0.55], [1, 1, 0.35, 0.95],
    ],
  },
];

export function cssGradient(view: View): string {
  const stops = VIEWS[view]!.stops.map(
    ([at, r, g, b]) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)}) ${at * 100}%`,
  );
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/** GLSL `vec3 colormap(int view, float t)`, interpolating the same stops in sRGB. */
export function glslColormap(): string {
  const body = VIEWS.map(({ stops }, view) => {
    if (stops.length === 0) return '';
    const f = (x: number) => x.toFixed(4);
    const vec = ([, r, g, b]: Stop) => `vec3(${f(r)}, ${f(g)}, ${f(b)})`;
    const lines = [`vec3 c = ${vec(stops[0]!)};`];
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1]![0];
      lines.push(`c = mix(c, ${vec(stops[i]!)}, clamp((t - ${f(from)}) / ${f(stops[i]![0] - from)}, 0.0, 1.0));`);
    }
    return `if (view == ${view}) { ${lines.join(' ')} return c; }`;
  });
  return `vec3 colormap(int view, float t) { ${body.join('\n')} return vec3(0.0); }`;
}
