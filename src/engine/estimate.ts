/** From the measures of the layers to grams and hours. */
import fitted from './fitted.json';
import type { Material, Profile } from './profile';
import type { TimeFit, Totals } from './slice';

export interface Fit {
  time: TimeFit;
  /** Multiplies the plastic of each kind of line. `start` is what the printer throws away before the first layer, in mm³. */
  plastic: { walls: number; solid: number; over: number; grid: number; start: number };
  /** mm³ of support for each mm² that hangs and for each mm³ of air under it, and seconds for each mm³ and mm². */
  support: { contact: number; column: number; time: number; reach: number };
  /** Seconds to heat, level and clean the nozzle. */
  prepare: number;
  overall: number;
}
export const FITTED: Fit = fitted;

export interface Estimate {
  /** Grams. */
  part: number;
  support: number;
  /** Seconds, with the time to prepare the printer. */
  seconds: number;
  /** Seconds of that which are for the support. */
  supportSeconds: number;
}

export function estimate(totals: Totals, profile: Profile, material: Material, fit: Fit = FITTED): Estimate {
  const { plastic, support } = fit;
  const sheet = profile.layer * material.flow;
  const walls = totals.outer.area + totals.inner.area + totals.gap.area + totals.first.area;
  const solid = totals.solid.area + totals.top.area + totals.bridge.area;
  // Lines over the grid are round and as thick as the nozzle, whatever the height of the layer is.
  const round = 0.2 * material.flow;
  const volume = (walls * plastic.walls + solid * plastic.solid + totals.sparse.area * profile.infill * plastic.grid) * sheet + totals.over.area * plastic.over * round;
  const held = totals.support.contact * support.contact + totals.support.column * support.column;
  const supportSeconds = held * support.time + totals.support.contact * support.reach;
  return {
    part: ((volume + plastic.start) * material.density) / 1000,
    support: (held * material.density) / 1000,
    seconds: (totals.time + supportSeconds) * fit.overall + fit.prepare,
    supportSeconds: supportSeconds * fit.overall,
  };
}
