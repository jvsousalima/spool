/** How the printer moves. The numbers are the ones that Bambu Studio brings for the A1 with a 0.4 mm nozzle. */
export interface Profile {
  name: string;
  /** Millimetres. */
  bed: [number, number, number];
  layer: number;
  firstLayer: number;
  /** Width of the lines, in millimetres. */
  outerWidth: number;
  innerWidth: number;
  solidWidth: number;
  sparseWidth: number;
  topLayers: number;
  bottomLayers: number;
  /** Part of the inside that is plastic, from 0 to 1. */
  infill: number;
  /** mm/s */
  speed: { outer: number; inner: number; sparse: number; solid: number; top: number; bridge: number; first: number; firstInfill: number };
  /** mm/s² */
  push: { normal: number; outer: number; top: number; first: number };
  /** Change of speed allowed in a corner, in mm/s. */
  jerk: number;
  /** How much of a line may hang in the air (in line widths) and the speed for it. */
  overhang: readonly (readonly [over: number, speed: number])[];
}

export interface Material {
  name: string;
  /** g/cm³ */
  density: number;
  /** Plastic that the nozzle can melt, in mm³/s. */
  melts: number;
  flow: number;
  /** Seconds that a layer needs to cool down, and the slowest that the printer goes for it, in mm/s. */
  shortestLayer: number;
  slowest: number;
}

export const A1: Profile = {
  name: 'Bambu Lab A1',
  bed: [256, 256, 256],
  layer: 0.2,
  firstLayer: 0.2,
  outerWidth: 0.42,
  innerWidth: 0.45,
  solidWidth: 0.42,
  sparseWidth: 0.45,
  topLayers: 5,
  bottomLayers: 3,
  infill: 0.15,
  speed: { outer: 200, inner: 300, sparse: 270, solid: 250, top: 200, bridge: 50, first: 50, firstInfill: 105 },
  push: { normal: 6000, outer: 5000, top: 2000, first: 500 },
  jerk: 9,
  overhang: [[0.5, 50], [0.75, 30], [1, 10]],
};

export const QUALITIES = {
  draft: { ...A1, layer: 0.28, topLayers: 4, speed: { ...A1.speed, inner: 200, sparse: 200, solid: 200 } },
  standard: A1,
  fine: { ...A1, layer: 0.12, bottomLayers: 5, speed: { ...A1.speed, inner: 350, sparse: 430, solid: 350 }, overhang: [[0.5, 30], [0.75, 10]] },
} as const satisfies Record<string, Profile>;
export type Quality = keyof typeof QUALITIES;

export const MATERIALS = {
  PLA: { name: 'PLA', density: 1.26, melts: 21, flow: 0.98, shortestLayer: 6, slowest: 20 },
  PETG: { name: 'PETG', density: 1.27, melts: 8, flow: 0.95, shortestLayer: 12, slowest: 20 },
  TPU: { name: 'TPU', density: 1.24, melts: 3.2, flow: 1, shortestLayer: 8, slowest: 10 },
} as const satisfies Record<string, Material>;
export type MaterialName = keyof typeof MATERIALS;
