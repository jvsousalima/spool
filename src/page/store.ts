/**
 * Where the orders live. In the public example they stay in this browser. When the page comes from
 * the server of a shop, the server decides: the price that counts is always its own.
 */
import type { Part } from '../engine/inspect';
import type { Turn } from '../engine/mesh';
import { language, t } from '../language';
import { makeOrder, quote, type Options, type Order } from '../shop/order';
import { EXAMPLE, type Price, type Shop } from '../shop/price';
import { plan, type Slot, type Status } from '../shop/queue';

export type Hours = Pick<Shop, 'currency' | 'printers' | 'opens' | 'closes' | 'closed'>;
/** The shop's own costs are only here in the example: a real client doesn't see them. */
export type ShownPrice = Pick<Price, 'total' | 'each' | 'plates' | 'grams' | 'seconds'> & Partial<Price>;
export interface ShownQuote { price: ShownPrice | null; ready: number | null; promised: number | null; check: boolean }
export interface Floor { slots: (Slot & { number: number })[]; /** Only for the shop. */ orders: Order[] | null }
export interface Request { name: string; bytes: Uint8Array; turn: Turn; part: Part; options: Options; client: string; contact: string; seen: number | null }
export type Placed = { number: number; total: number | null; promised: number | null; check: boolean } | { changed: number };

export interface Store {
  readonly example: boolean;
  hours: Hours;
  /** All the settings, in the example. */
  shop: Shop | null;
  quote(part: Part, options: Options): Promise<ShownQuote>;
  place(request: Request): Promise<Placed>;
  floor(): Promise<Floor>;
  move(id: string, status: Status | 'gone'): Promise<void>;
  change(shop: Shop): void;
  /** Opens the orders with the key of the shop. */
  enter(key: string): Promise<boolean>;
  file(id: string): Promise<Blob | null>;
}

const KEEPS = 'spool';
const HOUR = 3_600_000;

/** The files of the made-up orders, in Portuguese. */
const IN_PORTUGUESE: Record<string, string> = { 'made-up-101': 'jogo-de-xadrez.3mf', 'made-up-102': 'braco-de-drone.stl', 'made-up-103': 'cortador-de-biscoito.stl' };

/** Orders of nobody, so that the example has a queue to wait in. */
function madeUp(now: number): Order[] {
  const make = (number: number, file: string, client: string, colour: string, material: Options['material'], pieces: number, hours: number[], total: number, began?: number): Order => ({
    id: `made-up-${number}`, number, file, client, contact: '', status: began ? 'printing' : 'waiting', size: [80, 60, 40], placed: now - (110 - number) * 0.7 * HOUR, promised: null, troubles: [],
    options: { material, quality: 'standard', infill: 0.15, colour, pieces }, plates: hours.map((hour) => ({ pieces: Math.ceil(pieces / hours.length), seconds: hour * 3600 })), ...(began ? { began } : {}),
    price: { total, each: total / pieces, plastic: 0, machine: 0, work: 0, fails: 0, profit: 0, plates: [], grams: hours.reduce((a, b) => a + b) * 21, seconds: hours.reduce((a, b) => a + b) * 3600 },
  });
  return [
    make(101, 'chess-set.3mf', 'Marina', 'Black', 'PLA', 32, [5.2, 5.2], 96, now - 2.1 * HOUR),
    make(102, 'drone-arm.stl', 'Caio', 'Lemon', 'PETG', 4, [3.6], 58.5, now - 0.8 * HOUR),
    make(103, 'cookie-cutter.stl', 'Bia', 'Raspberry', 'PLA', 6, [1.9], 34),
  ];
}

function local(): Store {
  let shop = EXAMPLE, orders = madeUp(Date.now()), next = 104;
  try {
    const old = JSON.parse(localStorage.getItem(KEEPS) ?? 'null');
    if (old?.version === 1) ({ shop, orders, next } = { ...old, shop: { ...EXAMPLE, ...old.shop } });
  } catch { /* A browser that keeps nothing still works. */ }
  const keep = () => { try { localStorage.setItem(KEEPS, JSON.stringify({ version: 1, shop, orders, next })); } catch { /* Same. */ } };
  return {
    example: true,
    get hours() { return shop; },
    get shop() { return shop; },
    async quote(part, options) { return quote(part, options, shop, orders, Date.now()); },
    async place({ name, part, options, client }) {
      const order = makeOrder(crypto.randomUUID(), next++, name, part, options, shop, orders, Date.now(), client, '');
      orders.push(order);
      keep();
      return { number: order.number, total: order.price?.total ?? null, promised: order.promised, check: order.status === 'check' };
    },
    async floor() {
      const numbers = new Map(orders.map(({ id, number }) => [id, number]));
      return { slots: plan(orders, shop, Date.now()).slots.map((slot) => ({ ...slot, number: numbers.get(slot.id)! })), orders: orders.map((order) => ({ ...order, file: t(order.file, IN_PORTUGUESE[order.id] ?? order.file) })) };
    },
    async move(id, status) {
      if (status === 'gone') orders = orders.filter((order) => order.id !== id);
      else for (const order of orders) if (order.id === id) { order.status = status; if (status === 'printing') order.began = Date.now(); }
      keep();
    },
    change(now) { shop = now; keep(); },
    async enter() { return true; },
    async file() { return null; },
  };
}

function remote(hours: Hours): Store {
  let key = '';
  const ask = (path: string, about: RequestInit = {}) => fetch(path, { ...about, headers: { ...about.headers, 'x-language': language(), ...(key ? { authorization: `Bearer ${key}` } : {}) } });
  const json = async (path: string, about?: RequestInit) => {
    const answer = await ask(path, about);
    const data = await answer.json().catch(() => ({}));
    if (!answer.ok && answer.status !== 409) throw new Error(data.error ?? t('The shop did not answer. Try again in a moment.', 'A loja não respondeu. Tente de novo daqui a pouco.'));
    return data;
  };
  return {
    example: false, hours, shop: null,
    quote: ({ size, layers, estimate, troubles }, options) => json('/api/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ options, part: { size, layers, estimate, stops: troubles.some(({ severity }) => severity === 'stop') } }) }),
    place: ({ name, bytes, turn, options, client, contact, seen }) => json('/api/orders', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-order': encodeURIComponent(JSON.stringify({ name, turn, options, client, contact, seen })) }, body: bytes as BodyInit }),
    async floor() { return { slots: await json('/api/queue'), orders: key ? await json('/api/orders') : null }; },
    async move(id, status) { await json(`/api/orders/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status }) }); },
    change() {},
    async enter(tried) {
      key = tried;
      const right = (await ask('/api/orders')).ok;
      if (!right) key = '';
      return right;
    },
    async file(id) { const answer = await ask(`/api/orders/${id}/file`); return answer.ok ? answer.blob() : null; },
  };
}

export function openStore(): Store {
  // The server of a shop leaves its hours in the page.
  const hours = document.querySelector<HTMLMetaElement>('meta[name=shop]')?.content;
  return hours ? remote(JSON.parse(hours)) : local();
}
