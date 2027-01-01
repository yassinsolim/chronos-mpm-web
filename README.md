# CHRONOS MPM

A physics playground that runs in the browser. Jelly, snow, water, sand and lava share one solver, so they push, soak, bury and melt into each other without special cases.

**Play it: https://yassinsolim.github.io/chronos-mpm-web/**

![Water hitting a sand castle](docs/dam-break.png)

| Lava cooling in water | Von Mises stress under the press |
| --- | --- |
| ![Lava running into water](docs/lava-water.png) | ![Stress heatmap of crushed layers](docs/press-stress.png) |

## Controls

| Key | Action |
| --- | --- |
| `1` Paint | Hold to pour a material, or erase |
| `2` Sling | Drag to aim a snowball, jelly block or water bomb; release to launch |
| `3` Vortex | Hold to pull matter in |
| `4` Blast | Click to set off a shockwave |
| `5` Wall | Draw or erase solid walls |
| `Space`, `.` | Pause, single step |
| `V`, `G`, `H`, `R` | Next view, next gravity, press on or off, reset the scene |

Views: shaded material, von Mises stress, speed, and volume ratio det(F).

## How it works

The solver is explicit MLS-MPM ([Hu et al. 2018](https://doi.org/10.1145/3197517.3201293)) with quadratic B-splines and APIC transfers, in plain TypeScript on the main thread. Each substep moves mass and momentum from particles to a 113 × 64 grid, applies forces and obstacles there, and moves the result back. Particle data sits in `Float32Array`s that are allocated once.

| Material | Model |
| --- | --- |
| Jelly | Compressible Neo-Hookean solid |
| Snow | Fixed-corotated elasticity with clamped stretches and hardening ([Stomakhin et al. 2013](https://doi.org/10.1145/2461912.2461948)) |
| Water | Weakly compressible, Tait equation of state |
| Sand | Drucker-Prager cone on logarithmic strain ([Klar et al. 2016](https://doi.org/10.1145/2897824.2925906)). The castle is damp sand, which holds together until it first breaks |
| Lava | Bingham solid. Its yield stress and viscosity rise as it cools |

The 2 × 2 singular value decomposition is closed-form and uses no trigonometry (`src/physics/svd.ts`).

Units are metres, seconds and kilopascals in a 16 × 9 m slice. One frame at normal speed is 8 substeps of 1/480 s. Slow motion uses 4 to 8 smaller ones. If the computer cannot keep up, simulated time slows down and **Sim speed** drops below 1×. The Auto budget times the solver when the page loads and picks between 4,000 and 12,000 particles.

WebGL2 adds up two kernels per particle in half-float textures. One gives the surface, the other the colour of the nearest particle. A full-screen pass then shades the result and adds bloom.

### Limits

- It is a 2D slice in plane strain.
- Materials share one velocity per grid node, so they stick slightly where they touch.
- Water shows almost no von Mises stress. That is correct: pressure alone does not count towards it.
- Material constants are chosen to look right at this scale and time step. They are not fitted to measurements.
- Speeds are capped at 28 m/s on the grid to keep the time step stable. Strong blasts reach that cap.

## Development

```sh
npm ci
npm run dev
npm test          # solver, materials and scenes
npm run build
npx playwright install chromium
npm run e2e       # browser tests against dist/
```

Set `E2E_URL` to run the browser tests against a deployed copy. `window.chronos` is the running app, for use in the browser console.

MIT licensed.
