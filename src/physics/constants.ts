/**
 * Units are metres, seconds and tonnes, so stresses are in kPa and sqrt(kPa / (t/m^3)) is m/s.
 * The chamber is a 16 x 9 m slice, 1 m deep.
 */
export const WORLD_W = 16;
export const WORLD_H = 9;
export const INV_DX = 7;
export const DX = 1 / INV_DX;

/** Node counts. Node (i, j) sits at (i * DX, j * DX). */
export const NX = WORLD_W * INV_DX + 1;
export const NY = WORLD_H * INV_DX + 1;
export const NODE_COUNT = NX * NY;

/** Thickness of the chamber wall in cells. The quadratic stencil never leaves the grid inside it. */
export const WALL_CELLS = 3;
export const WALL = WALL_CELLS * DX;

/** Largest substep the stiffest material tolerates with a safety margin. */
export const MAX_DT = 1 / 480;

/** Particles and nodes never move faster than this (m/s): 0.42 cells per largest substep. */
export const MAX_SPEED = 28;

export const MAX_PARTICLES = 12_000;
