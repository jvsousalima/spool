import { describe, expect, it } from 'vitest';
import type { Part } from '../src/engine/inspect';
import { A1 } from '../src/engine/profile';
import { optionsFrom, quote, type Options } from '../src/shop/order';
import { EXAMPLE, perPlate, priceOf, type Shop } from '../src/shop/price';
import { plan, promise, whenOpen } from '../src/shop/queue';

const HOUR = 3600;
const part = (more: Partial<Part> = {}): Part => ({ size: [50, 50, 20], volume: 20, layers: 100, base: 25, troubles: [], marks: { support: [], thin: [], floating: [] }, estimate: { part: 20, support: 0, seconds: 1.5 * HOUR, supportSeconds: 0 }, ...more });
const options: Options = { material: 'PLA', quality: 'standard', infill: 0.15, colour: 'Cobalt', pieces: 1 };
/** Tuesday, at this hour. */
const at = (hour: number, day = 22) => new Date(2026, 11, day, Math.floor(hour), (hour % 1) * 60).getTime();

describe('the price', () => {
  it('adds up', () => {
    const price = priceOf(part(), 'PLA', 1, { ...EXAMPLE, least: 0 }, A1, 0.1 * HOUR)!;
    expect(price.plastic).toBeCloseTo(2);
    expect(price.machine).toBeCloseTo(3.75);
    expect(price.work).toBe(10);
    expect(price.plastic + price.machine + price.work + price.fails + price.profit).toBeCloseTo(price.total);
    expect(price.total).toBe(24.5);
  });
  it('never goes under the least', () => expect(priceOf(part(), 'PLA', 1, { ...EXAMPLE, least: 40 }, A1, 0)!.total).toBe(40));
  it('puts pieces together on a plate, so each one is cheaper', () => {
    expect(perPlate([50, 50], A1)).toBe(16);
    expect(perPlate([200, 60], A1)).toBe(4);
    const one = priceOf(part(), 'PLA', 1, EXAMPLE, A1, 0.1 * HOUR)!, many = priceOf(part(), 'PLA', 20, EXAMPLE, A1, 0.1 * HOUR)!;
    expect(many.plates.map(({ pieces }) => pieces)).toEqual([16, 4]);
    expect(many.seconds).toBeCloseTo((2 * 0.1 + 20 * 1.4) * HOUR);
    expect(many.each).toBeLessThan(one.each);
  });
  it('does not put a price on what does not fit', () => expect(priceOf(part({ size: [400, 50, 20] }), 'PLA', 1, EXAMPLE, A1, 0)).toBeNull());
});

describe('the queue', () => {
  const shop: Shop = { ...EXAMPLE, printers: 1, opens: 8, closes: 20, closed: [0] };
  const order = (id: string, ...hours: number[]) => ({ id, status: 'waiting' as const, plates: hours.map((hour) => ({ pieces: 1, seconds: hour * HOUR })) });
  it('knows when the shop is open', () => {
    expect(whenOpen(at(10), shop)).toBe(at(10));
    expect(whenOpen(at(6), shop)).toBe(at(8));
    expect(whenOpen(at(21), shop)).toBe(at(8, 23));
    // Saturday night: Sunday is closed.
    expect(whenOpen(at(22, 26), shop)).toBe(at(8, 28));
  });
  it('prints through the night, but starts nothing then', () => {
    const { slots, ready } = plan([order('a', 5), order('b', 6), order('c', 1)], shop, at(14));
    expect(slots.map(({ from }) => from)).toEqual([at(14), at(19), at(8, 23)]);
    expect(ready.get('a')).toBe(at(19));
    expect(ready.get('b')).toBe(at(8, 23));
  });
  it('uses the printer that is free first', () => {
    const { slots } = plan([order('a', 5), order('b', 1), order('c', 1)], { ...shop, printers: 2 }, at(9));
    expect(slots.map(({ printer }) => printer)).toEqual([0, 1, 1]);
  });
  it('two prints that are going on are never on the same printer', () => {
    const going = (id: string, began: number, ...hours: number[]) => ({ ...order(id, ...hours), status: 'printing' as const, began });
    const { slots } = plan([going('a', at(8), 5, 5), going('b', at(9), 3)], { ...shop, printers: 2 }, at(10));
    expect(slots.map(({ id, plate, printer, from }) => [id, plate, printer, from])).toEqual([['a', 0, 0, at(8)], ['b', 0, 1, at(9)], ['a', 1, 1, at(12)]]);
  });
  it('one new order never changes what was promised before', () => {
    const before = [order('a', 5), order('b', 3)];
    const old = plan(before, shop, at(9)).ready;
    const later = plan([...before, order('c', 9)], shop, at(9)).ready;
    for (const id of ['a', 'b']) expect(later.get(id)).toBe(old.get(id));
    expect(promise(before, [{ pieces: 1, seconds: HOUR }], shop, at(9))).toEqual({ ready: at(18), promised: at(8, 23) });
  });
});

describe('orders', () => {
  it('a part with serious trouble waits for a person', () => {
    const bad = part({ troubles: [{ kind: 'holes', severity: 'stop', title: '', advice: '' }] });
    expect(quote(bad, options, EXAMPLE, [], at(9)).check).toBe(true);
    expect(quote(part(), options, EXAMPLE, [], at(9)).check).toBe(false);
  });
  it('refuses options that do not exist', () => {
    expect(optionsFrom({ ...options })).toEqual(options);
    for (const wrong of [{ material: 'gold' }, { material: 'constructor' }, { pieces: 0 }, { pieces: 1.5 }, { pieces: 1e9 }, { infill: 0.2 }, { colour: '<b>' }, { quality: undefined }]) expect(optionsFrom({ ...options, ...wrong })).toBeNull();
  });
});
