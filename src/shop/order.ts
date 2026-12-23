/** An order, and how one is made. The page and the server use the same code, so they reach the same price. */
import { FITTED } from '../engine/estimate';
import type { Part, Trouble } from '../engine/inspect';
import { MATERIALS, QUALITIES, type MaterialName, type Profile, type Quality } from '../engine/profile';
import { priceOf, type Price, type Shop } from './price';
import { promise, type Status, type Waiting } from './queue';

export interface Options {
  material: MaterialName;
  quality: Quality;
  /** Part of the inside that is plastic, from 0 to 1. */
  infill: number;
  colour: string;
  pieces: number;
}
export const INFILLS = [0.15, 0.4, 1] as const;
export const COLOURS: Record<string, string> = { Tangerine: '#f2701d', Cobalt: '#2f5fe0', Moss: '#3f8f4f', Raspberry: '#d3265e', Lemon: '#f4c81c', Black: '#2a2d31', White: '#f3f4f2' };
export const MOST_PIECES = 200;

export interface Order extends Waiting {
  number: number;
  file: string;
  options: Options;
  size: [number, number, number];
  price: Price | null;
  troubles: Pick<Trouble, 'kind' | 'severity' | 'title' | 'advice'>[];
  placed: number;
  promised: number | null;
  client: string;
  contact: string;
}

export const profileOf = ({ quality, infill }: Options): Profile => ({ ...QUALITIES[quality], infill });

/** Reads what came from outside. Null when something doesn't exist in this shop. */
export function optionsFrom(raw: Record<string, unknown>): Options | null {
  const material = String(raw.material), quality = String(raw.quality), colour = String(raw.colour);
  const infill = Number(raw.infill), pieces = Number(raw.pieces);
  if (!Object.hasOwn(MATERIALS, material) || !Object.hasOwn(QUALITIES, quality) || !Object.hasOwn(COLOURS, colour)) return null;
  if (!INFILLS.some((value) => value === infill) || !Number.isInteger(pieces) || pieces < 1 || pieces > MOST_PIECES) return null;
  return { material: material as MaterialName, quality: quality as Quality, colour, infill, pieces };
}

export interface Quote { price: Price | null; ready: number | null; promised: number | null; /** A person has to look before it goes to the queue. */ check: boolean }

export function quote(part: Part, options: Options, shop: Shop, orders: Waiting[], now: number): Quote {
  const price = priceOf(part, options.material, options.pieces, shop, profileOf(options), FITTED.prepare);
  const check = !price || part.troubles.some(({ severity }) => severity === 'stop');
  return { price, check, ...(price ? promise(orders, price.plates, shop, now) : { ready: null, promised: null }) };
}

export function makeOrder(id: string, number: number, file: string, part: Part, options: Options, shop: Shop, orders: Waiting[], now: number, client: string, contact: string): Order {
  const { price, promised, check } = quote(part, options, shop, orders, now);
  const status: Status = check ? 'check' : 'waiting';
  return {
    id, number, file, options, size: part.size, price, status, plates: price?.plates ?? [], placed: now, promised: check ? null : promised, client, contact,
    troubles: part.troubles.map(({ kind, severity, title, advice }) => ({ kind, severity, title, advice })),
  };
}
