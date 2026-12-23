import { mkdtempSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { request as plain, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openShop, shopFrom, turnFrom } from '../src/server/server';
import { EXAMPLE } from '../src/shop/price';
import { box, stl } from '../src/page/samples';

const KEY = 'only-for-this-test';
const STRAIGHT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const options = { material: 'PLA', quality: 'standard', infill: 0.15, colour: 'Cobalt', pieces: 1 };
let folder: string, server: Server, at: string;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'spool-test-'));
  mkdirSync(join(folder, 'page'));
  writeFileSync(join(folder, 'page/index.html'), '<html><head></head></html>');
  writeFileSync(join(folder, 'secret.txt'), 'secret');
  server = openShop({ data: join(folder, 'data'), page: join(folder, 'page'), shop: { ...EXAMPLE, least: 0 }, key: KEY });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

const order = (about: object = {}, body: Uint8Array<ArrayBuffer> = stl(box(40, 30, 10))) => fetch(`${at}/api/orders`, { method: 'POST', headers: { 'x-order': encodeURIComponent(JSON.stringify({ name: 'box.stl', turn: STRAIGHT, options, client: 'Ana', contact: 'ana@example.com', ...about })) }, body });
const shop = (path = '', about: RequestInit = {}, key = KEY) => fetch(`${at}/api/orders${path}`, { ...about, headers: { authorization: `Bearer ${key}` } });

describe('the server of the shop', () => {
  it('uses its own price, whatever the browser says', async () => {
    const cheap = await order({ seen: 0.5 });
    expect(cheap.status).toBe(409);
    const { changed } = await cheap.json();
    expect(changed).toBeGreaterThan(5);
    expect(readdirSync(join(folder, 'data/files'))).toEqual([]);
    const placed = await order({ seen: changed, price: { total: 1 } });
    expect(placed.status).toBe(201);
    expect(await placed.json()).toMatchObject({ number: 1, total: changed, check: false });
    const [kept] = await (await shop()).json();
    expect(kept).toMatchObject({ number: 1, status: 'waiting', client: 'Ana', file: 'box.stl', price: { total: changed } });
  }, 30_000);

  it('shows the queue to everyone without names, and the orders only with the key', async () => {
    const queue = await (await fetch(`${at}/api/queue`)).text();
    expect(JSON.parse(queue)).toHaveLength(1);
    expect(queue).not.toMatch(/Ana|box|example/);
    expect((await fetch(`${at}/api/orders`)).status).toBe(401);
    expect((await shop('', {}, 'wrong')).status).toBe(401);
    const page = await (await fetch(at)).text();
    expect(page).toContain('name="shop"');
    expect(page).not.toMatch(/profit|filament|fails/);
  });

  it('moves an order along, gives its file back, and deletes both', async () => {
    const [{ id }] = await (await shop()).json();
    expect((await (await shop(`/${id}/file`)).arrayBuffer()).byteLength).toBe(stl(box(40, 30, 10)).length);
    const move = (status: string) => shop(`/${id}`, { method: 'POST', body: JSON.stringify({ status }) });
    expect((await move('printing')).status).toBe(200);
    expect((await (await shop()).json())[0].began).toBeGreaterThan(0);
    expect((await move('free')).status).toBe(400);
    expect((await move('gone')).status).toBe(200);
    expect(await (await shop()).json()).toEqual([]);
    expect(readdirSync(join(folder, 'data/files'))).toEqual([]);
  });

  it('refuses what is not an order, and keeps nothing of it', async () => {
    const tries: [object, number, Uint8Array<ArrayBuffer>?][] = [
      [{ options: { ...options, pieces: -5 } }, 400], [{ name: '../../evil.exe' }, 415], [{ turn: [2, 0, 0, 0, 1, 0, 0, 0, 1] }, 400], [{ contact: '' }, 400],
    ];
    for (const [about, status, body] of tries) {
      expect((await order(about, body)).status).toBe(status);
    }
    expect(readdirSync(join(folder, 'data/files'))).toEqual([]);
  });

  it('stops someone who tries too many times', async () => {
    const all = [];
    for (let i = 0; i < 8; i++) all.push((await order({ contact: '' })).status);
    expect(all.at(-1)).toBe(429);
  });

  it('gives no file from outside the page', async () => {
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt']) {
      // fetch would clean the address before sending it.
      const status = await new Promise((done) => plain(`${at}`, { path }, (answer) => { answer.resume(); done(answer.statusCode); }).end());
      expect(status).toBe(404);
    }
  });
});

it('a turn is only a turn', () => {
  expect(turnFrom(STRAIGHT)).toEqual(STRAIGHT);
  for (const wrong of [null, [1, 2], [-1, 0, 0, 0, 1, 0, 0, 0, 1], [0.5, 0, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 1, 0, 0, 0, 0, 1], ['1', 0, 0, 0, 1, 0, 0, 0, 1]]) expect(() => turnFrom(wrong)).toThrow();
});

it('says what is wrong in shop.json', () => {
  expect(shopFrom({ filament: { PLA: 90 } }).filament).toEqual({ ...EXAMPLE.filament, PLA: 90 });
  expect(() => shopFrom({ printers: 0, opens: 20, closes: 8, hour: 'a' })).toThrow(/hour.*printers.*opens/);
});
