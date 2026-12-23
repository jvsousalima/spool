/** What the shop charges. Nothing here is a law of nature: every number is a setting. */
import type { Part } from '../engine/inspect';
import { fits } from '../engine/inspect';
import type { MaterialName, Profile } from '../engine/profile';

export interface Shop {
  currency: string;
  /** For each kilogram of filament. */
  filament: Record<MaterialName, number>;
  /** For each hour of printer: energy, wear and the price of the machine. */
  hour: number;
  /** For each order: checking the file, taking the parts off, packing. */
  order: number;
  /** For each plate that someone has to prepare and clean. */
  plate: number;
  /** Prints that fail, from 0 to 1. */
  fails: number;
  /** Over everything, from 0 to 1. */
  profit: number;
  least: number;
  printers: number;
  /** Hours of the day when someone can take a print off and start another. */
  opens: number;
  closes: number;
  /** Days of the week when the shop is closed. 0 is Sunday. */
  closed: number[];
}

/** Invented numbers, for the example. */
export const EXAMPLE: Shop = {
  currency: 'R$', filament: { PLA: 100, PETG: 110, TPU: 160 }, hour: 2.5, order: 8, plate: 2, fails: 0.06, profit: 0.5, least: 15,
  printers: 2, opens: 8, closes: 20, closed: [0],
};

export interface Plate { pieces: number; seconds: number }
export interface Price {
  total: number;
  each: number;
  /** What the total is made of, before rounding. */
  plastic: number;
  machine: number;
  work: number;
  fails: number;
  profit: number;
  plates: Plate[];
  grams: number;
  seconds: number;
}

/** Space between pieces, for the edge and the head. */
const APART = 5;
/** Longer than this is too risky for one plate. */
const LONGEST = 36 * 3600;

/** How many pieces go on one plate, side by side. */
export function perPlate([x, y]: readonly number[], { bed }: Profile): number {
  const grid = (a: number, b: number) => Math.floor((bed[0] + APART) / (a + APART)) * Math.floor((bed[1] + APART) / (b + APART));
  return Math.max(1, grid(x!, y!), grid(y!, x!));
}

export function priceOf(part: Part, material: MaterialName, pieces: number, shop: Shop, profile: Profile, prepare: number): Price | null {
  if (!part.layers || !fits(part.size, profile)) return null;
  const { estimate } = part;
  const own = Math.max(0, estimate.seconds - prepare);
  const room = Math.min(perPlate(part.size, profile), Math.max(1, Math.floor(LONGEST / Math.max(own, 1))));
  const plates: Plate[] = [];
  for (let left = pieces; left > 0; left -= room) {
    const here = Math.min(left, room);
    plates.push({ pieces: here, seconds: Math.round(prepare + own * here) });
  }
  const grams = (estimate.part + estimate.support) * pieces;
  const seconds = plates.reduce((sum, plate) => sum + plate.seconds, 0);
  const plastic = (grams / 1000) * shop.filament[material];
  const machine = (seconds / 3600) * shop.hour;
  const work = shop.order + plates.length * shop.plate;
  // What fails is plastic and machine: the order is packed only once.
  const fails = (plastic + machine) * (shop.fails / (1 - shop.fails));
  const cost = plastic + machine + work + fails;
  const total = Math.max(shop.least, Math.ceil(cost * (1 + shop.profit) * 2) / 2);
  return { total, each: total / pieces, plastic, machine, work, fails, profit: total - cost, plates, grams, seconds };
}
