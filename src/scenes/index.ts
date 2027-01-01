import { WALL, WORLD_H, WORLD_W } from '../physics/constants';
import { DAMP_SAND, Material } from '../physics/materials';
import type { MpmSolver } from '../physics/solver';

export type GravityId = 'earth' | 'moon' | 'zero' | 'sideways' | 'inverted';

export const GRAVITY: Record<GravityId, { label: string; x: number; y: number }> = {
  earth: { label: 'Earth ↓', x: 0, y: -9.81 },
  moon: { label: 'Moon', x: 0, y: -1.62 },
  zero: { label: 'Zero-G', x: 0, y: 0 },
  sideways: { label: 'Sideways →', x: 9.81, y: 0 },
  inverted: { label: 'Inverted ↑', x: 0, y: 9.81 },
};

interface Shape {
  kind: 'box' | 'disc';
  material: Material;
  /** Centre and half extents, in metres. */
  x: number;
  y: number;
  hw: number;
  hh: number;
  vx?: number;
  vy?: number;
  variant?: number;
}

export interface Scene {
  id: string;
  name: string;
  hint: string;
  gravity: GravityId;
  shapes: readonly Shape[];
  /** Share of the particle budget the scene may use. The rest is left for the tools. */
  fill: number;
  /** Area (m^2) that `fill` should be able to cover, when it is more than the shapes need. */
  coverage?: number;
  setup?: (sim: MpmSolver) => void;
}

const FLOOR = WALL;
const LEFT = WALL;
const RIGHT = WORLD_W - WALL;

/** Box from its edges, which is how stacked scenes are easiest to read. */
function box(
  material: Material, x0: number, y0: number, x1: number, y1: number,
  extra: { vx?: number; vy?: number; variant?: number } = {},
): Shape {
  return { kind: 'box', material, x: (x0 + x1) / 2, y: (y0 + y1) / 2, hw: (x1 - x0) / 2, hh: (y1 - y0) / 2, ...extra };
}

function disc(
  material: Material, x: number, y: number, r: number,
  extra: { vx?: number; vy?: number; variant?: number } = {},
): Shape {
  return { kind: 'disc', material, x, y, hw: r, hh: r, ...extra };
}

function orbit(material: Material, turn: number, distance: number, r: number, variant = 0): Shape {
  const angle = turn * 2 * Math.PI;
  const speed = 5.2;
  return disc(material, WORLD_W / 2 + distance * Math.cos(angle), WORLD_H / 2 + distance * Math.sin(angle), r, {
    vx: -speed * Math.sin(angle),
    vy: speed * Math.cos(angle),
    variant,
  });
}

export const SCENES: readonly Scene[] = [
  {
    id: 'tower-smash',
    name: 'Tower Smash',
    hint: 'A snowball and two jelly blocks hit a tower of jelly and snow.',
    gravity: 'earth',
    fill: 0.72,
    shapes: [
      box(Material.Jelly, 9.4, FLOOR, 13.4, 1.6, { variant: 0 }),
      box(Material.Snow, 9.8, 1.6, 13.0, 2.8),
      box(Material.Jelly, 10.1, 2.8, 12.7, 3.8, { variant: 1 }),
      box(Material.Snow, 10.4, 3.8, 12.4, 4.9),
      box(Material.Jelly, 10.7, 4.9, 12.1, 5.9, { variant: 2 }),
      disc(Material.Snow, 2.4, 3.9, 1.05, { vx: 18, vy: 2.5 }),
      box(Material.Jelly, 0.7, 5.9, 2.3, 7.5, { vx: 13, vy: 1.5, variant: 1 }),
      box(Material.Jelly, 3.4, 0.9, 4.9, 2.4, { vx: 9, vy: 3, variant: 2 }),
    ],
  },
  {
    id: 'dam-break',
    name: 'Dam Break',
    hint: 'Water against a sand castle, with jelly cubes that float.',
    gravity: 'earth',
    fill: 0.85,
    shapes: [
      box(Material.Water, LEFT, FLOOR, 4.3, 6.4),
      box(Material.Sand, 8.2, FLOOR, 13.8, 1.5, { variant: DAMP_SAND }),
      box(Material.Sand, 8.5, 1.5, 9.7, 3.3, { variant: DAMP_SAND }),
      box(Material.Sand, 12.3, 1.5, 13.5, 3.3, { variant: DAMP_SAND }),
      box(Material.Sand, 10.3, 1.5, 11.7, 2.7, { variant: DAMP_SAND }),
      box(Material.Jelly, 5.4, FLOOR, 6.5, 1.53, { variant: 1 }),
      box(Material.Jelly, 6.9, FLOOR, 7.8, 1.33, { variant: 2 }),
      box(Material.Jelly, 10.5, 2.7, 11.5, 3.7, { variant: 0 }),
    ],
  },
  {
    id: 'press-lab',
    name: 'Hydraulic Press',
    hint: 'A steel piston crushes hot lava, jelly and snow. Try the stress view.',
    gravity: 'earth',
    fill: 0.8,
    shapes: [
      box(Material.Lava, 5.3, FLOOR, 10.7, 1.4),
      box(Material.Jelly, 5.5, 1.4, 10.5, 2.5, { variant: 0 }),
      box(Material.Snow, 5.7, 2.5, 10.3, 3.5),
      box(Material.Jelly, 5.9, 3.5, 10.1, 4.5, { variant: 1 }),
      box(Material.Snow, 6.3, 4.5, 9.7, 5.2),
    ],
    setup: (sim) => sim.piston.reset(true),
  },
  {
    id: 'lava-water',
    name: 'Lava Meets Water',
    hint: 'Magma runs down a ramp, then cools and stiffens in the water.',
    gravity: 'earth',
    fill: 0.85,
    shapes: [
      box(Material.Lava, 0.6, 5.5, 4.2, 8.3),
      box(Material.Water, 7.6, FLOOR, RIGHT, 2.5),
      box(Material.Jelly, 10.2, 2.7, 11.4, 3.9, { variant: 1 }),
      box(Material.Jelly, 13.0, 2.7, 14.2, 3.9, { variant: 2 }),
    ],
    setup: (sim) => {
      sim.strokeWall(0, 5, 6.2, 3.7, 0.36);
      sim.fillWall(6.7, 0, 7.4, 1.9);
    },
  },
  {
    id: 'centrifuge',
    name: 'Orbital Centrifuge',
    hint: 'No gravity. Blobs circle a turning wheel under a weak pull to the centre.',
    gravity: 'zero',
    fill: 0.75,
    shapes: [
      orbit(Material.Snow, 0, 3.3, 0.95),
      orbit(Material.Jelly, 1 / 6, 3.1, 0.9, 1),
      orbit(Material.Water, 2 / 6, 3.1, 0.95),
      orbit(Material.Snow, 3 / 6, 3.3, 0.95),
      orbit(Material.Jelly, 4 / 6, 3.1, 0.9, 2),
      orbit(Material.Water, 5 / 6, 3.1, 0.95),
      orbit(Material.Jelly, 0.04, 5.7, 0.8, 0),
      orbit(Material.Water, 0.54, 5.7, 0.8),
    ],
    setup: (sim) => {
      sim.centralPull = 9;
      sim.wheel.place(WORLD_W / 2, WORLD_H / 2, 1.5, 2.4);
      sim.wheel.enabled = true;
    },
  },
  {
    id: 'sandbox',
    name: 'Sandbox',
    hint: 'An empty chamber with a pedestal. Paint, sling and blast.',
    gravity: 'earth',
    fill: 0.9,
    coverage: 38,
    shapes: [
      box(Material.Jelly, 7.2, 1.75, 8.8, 3.35, { variant: 0 }),
    ],
    setup: (sim) => sim.fillWall(5.6, 0, 10.4, 1.6),
  },
];

/** Finer spacing than this only costs time: a cell already holds six particles. */
const MIN_SPACING = 0.058;

/** Clears the solver and builds a scene that fits the particle budget. */
export function loadScene(sim: MpmSolver, scene: Scene): void {
  sim.reset(7);
  let area = 0;
  for (const s of scene.shapes) area += (s.kind === 'box' ? 4 : Math.PI) * s.hw * s.hh;
  sim.spacing = Math.max(MIN_SPACING, Math.sqrt((scene.coverage ?? area) / (sim.budget * scene.fill)));
  sim.gravityX = GRAVITY[scene.gravity].x;
  sim.gravityY = GRAVITY[scene.gravity].y;
  scene.setup?.(sim);
  for (const s of scene.shapes) {
    sim.addShape(s.kind, s.material, s.x, s.y, s.hw, s.hh, s.vx, s.vy, s.variant);
  }
}
