/** When each order will be ready. A print can end at night, but nobody is there to start the next one. */
import type { Plate, Shop } from './price';

export type Status = 'check' | 'waiting' | 'printing' | 'done';
export interface Waiting { id: string; status: Status; plates: Plate[]; /** When the printing began, in ms. */ began?: number }
export interface Slot { id: string; plate: number; printer: number; from: number; to: number }
export interface Plan {
  slots: Slot[];
  /** When each order can be picked up. */
  ready: Map<string, number>;
}

const isOpen = (time: Date, shop: Shop) => !shop.closed.includes(time.getDay()) && time.getHours() + time.getMinutes() / 60 >= shop.opens && time.getHours() + time.getMinutes() / 60 < shop.closes;

/** This moment, or the next one when the shop is open. */
export function whenOpen(at: number, shop: Shop): number {
  if (shop.closed.length >= 7 || shop.closes <= shop.opens) return at;
  const time = new Date(at);
  if (isOpen(time, shop)) return at;
  if (time.getHours() >= shop.opens) time.setDate(time.getDate() + 1);
  time.setHours(Math.floor(shop.opens), (shop.opens % 1) * 60, 0, 0);
  while (shop.closed.includes(time.getDay())) time.setDate(time.getDate() + 1);
  return time.getTime();
}

/** First come, first served: each plate goes to the printer that can start it first. */
export function plan(orders: Waiting[], shop: Shop, now: number): Plan {
  const free = Array.from({ length: Math.max(1, shop.printers) }, () => now);
  const slots: Slot[] = [];
  const ready = new Map<string, number>();
  const printing = orders.filter(({ status }) => status === 'printing'), waiting = orders.filter(({ status }) => status === 'waiting');
  const put = (id: string, plate: number, seconds: number, began?: number) => {
    const printer = free.indexOf(Math.min(...free));
    const from = began ?? whenOpen(free[printer]!, shop);
    const to = Math.max(from + seconds * 1000, now);
    free[printer] = to;
    ready.set(id, Math.max(ready.get(id) ?? now, to));
    slots.push({ id, plate, printer, from, to });
  };
  // What is on the printers now comes before everything, also before the other plates of the same order.
  for (const { id, plates, began } of printing) if (plates[0]) put(id, 0, plates[0].seconds, began);
  for (const { id, status, plates } of [...printing, ...waiting]) plates.forEach(({ seconds }, plate) => { if (plate || status === 'waiting') put(id, plate, seconds); });
  for (const [id, last] of ready) ready.set(id, whenOpen(last, shop));
  return { slots, ready };
}

/** The day to promise: when a new order would be ready, with one more open day for what goes wrong. */
export function promise(orders: Waiting[], plates: Plate[], shop: Shop, now: number): { ready: number; promised: number } {
  const id = ' new';
  const ready = plan([...orders, { id, status: 'waiting', plates }], shop, now).ready.get(id)!;
  const next = new Date(ready);
  next.setDate(next.getDate() + 1);
  next.setHours(Math.floor(shop.opens), 0, 0, 0);
  return { ready, promised: whenOpen(next.getTime(), shop) };
}
