/** The shop: gives the page, keeps the orders, and puts its own price on each file. */
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import type { Part } from '../engine/inspect';
import type { Language } from '../language';
import type { Turn } from '../engine/mesh';
import { makeOrder, optionsFrom, quote, type Options, type Order } from '../shop/order';
import { EXAMPLE, type Shop } from '../shop/price';
import { plan, type Status } from '../shop/queue';

export interface Settings {
  /** Folder for the orders and the files. */
  data: string;
  /** Folder with the built page. */
  page: string;
  shop: Shop;
  /** Opens the orders. */
  key: string;
  /** Behind a proxy, the address of the client comes in this header. */
  addressHeader?: string;
}

const MOST_BYTES = 120 * 2 ** 20;
const KINDS = ['.stl', '.3mf', '.obj'];
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const SAFE = {
  'content-security-policy': "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
};

/** Lets the other process read TypeScript. It gets none of the secrets that may be in the environment. */
const LOADER = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const QUIET = Object.fromEntries(['SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'PATH'].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))) as NodeJS.ProcessEnv;

const languageOf = ({ headers }: IncomingMessage): Language => (headers['x-language'] === 'pt' ? 'pt' : 'en');

class Refused extends Error {
  /** Many people talk to the server at the same time, so each answer carries the two languages. */
  constructor(readonly status: number, says: string, readonly portuguese = says) { super(says); }
}
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, most: number) => (typeof value === 'string' ? value.replace(/\p{C}/gu, ' ').trim().slice(0, most) : '');
const number = (value: unknown, most: number) => { if (typeof value !== 'number' || !(value >= 0 && value <= most)) throw new Refused(400, 'These measures make no sense.', 'Estas medidas não fazem sentido.'); return value; };

/** Only a real turn: it can't stretch the part, or mirror it. */
export function turnFrom(raw: unknown): Turn {
  const turn = raw as number[];
  const wrong = new Refused(400, 'This is not a way to turn a part.', 'Não dá para virar uma peça assim.');
  if (!Array.isArray(raw) || turn.length !== 9 || !turn.every((value) => typeof value === 'number' && Math.abs(value) <= 1.001)) throw wrong;
  const row = (i: number) => turn.slice(i * 3, i * 3 + 3) as [number, number, number];
  const [a, b, c] = [row(0), row(1), row(2)];
  const dot = (p: number[], q: number[]) => p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!;
  const near = (value: number, goal: number) => Math.abs(value - goal) < 1e-3;
  const across = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  if (![a, b, c].every((one) => near(dot(one, one), 1)) || !near(dot(a, b), 0) || !near(dot(across, c), 1)) throw wrong;
  return turn;
}

/** The settings of the shop, from its file. What is missing comes from the example. */
export function shopFrom(raw: unknown): Shop {
  if (!isObject(raw)) throw new Error('shop.json must have the settings between { and }.');
  const shop = { ...EXAMPLE, ...raw, filament: { ...EXAMPLE.filament, ...(isObject(raw.filament) ? raw.filament : {}) } } as Shop;
  const wrong = [...(['hour', 'order', 'plate', 'fails', 'profit', 'least', 'printers', 'opens', 'closes'] as const).filter((name) => !(Number.isFinite(shop[name]) && shop[name] >= 0)), ...Object.entries(shop.filament).filter(([, value]) => !(Number.isFinite(value) && value >= 0)).map(([name]) => `filament.${name}`)];
  if (shop.fails >= 1) wrong.push('fails (from 0 to 0.99)');
  if (!Number.isInteger(shop.printers) || shop.printers < 1) wrong.push('printers');
  if (shop.closes > 24 || shop.closes <= shop.opens) wrong.push('opens and closes');
  if (!Array.isArray(shop.closed) || shop.closed.length > 6 || !shop.closed.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) wrong.push('closed');
  if (typeof shop.currency !== 'string') wrong.push('currency');
  if (wrong.length) throw new Error(`Wrong in shop.json: ${wrong.join(', ')}.`);
  return shop;
}

export function openShop({ data, page, shop, key, addressHeader }: Settings): Server {
  mkdirSync(join(data, 'files'), { recursive: true });
  const db = new DatabaseSync(join(data, 'orders.db'));
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS orders (number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, status TEXT NOT NULL, kind TEXT NOT NULL, about TEXT NOT NULL)');
  const all = () => db.prepare('SELECT number, status, about FROM orders ORDER BY number').all().map((row) => ({ ...JSON.parse(String(row.about)), number: Number(row.number), status: String(row.status) }) as Order);

  const secret = createHash('sha256').update(key).digest();
  const mayEnter = (request: IncomingMessage) => timingSafeEqual(createHash('sha256').update((request.headers.authorization ?? '').replace(/^Bearer /, '')).digest(), secret);

  // So many tries for each address, coming back with time.
  const tries = new Map<string, { left: number; at: number }>();
  const allow = (request: IncomingMessage, what: string, most: number, perMinute: number) => {
    const from = `${what} ${(addressHeader && String(request.headers[addressHeader] ?? '').split(',').at(-1)!.trim()) || request.socket.remoteAddress}`;
    const now = Date.now(), one = tries.get(from) ?? { left: most, at: now };
    one.left = Math.min(most, one.left + ((now - one.at) / 60_000) * perMinute);
    one.at = now;
    if (tries.size > 10_000) for (const [name, { at }] of tries) if (now - at > 600_000) tries.delete(name);
    tries.set(from, one);
    if (one.left < 1) throw new Refused(429, 'Too many tries. Wait a minute.', 'Tentativas demais. Espere um minuto.');
    one.left--;
  };

  async function body(request: IncomingMessage, most: number): Promise<Buffer> {
    const pieces: Buffer[] = [];
    let size = 0;
    for await (const piece of request) {
      size += piece.length;
      if (size > most) throw new Refused(413, `The file is over ${Math.round(most / 2 ** 20)} MB.`, `O arquivo passa de ${Math.round(most / 2 ** 20)} MB.`);
      pieces.push(piece);
    }
    return Buffer.concat(pieces);
  }
  const json = async (request: IncomingMessage) => {
    try {
      const value: unknown = JSON.parse((await body(request, 20_000)).toString());
      if (isObject(value)) return value;
    } catch (error) { if (error instanceof Refused) throw error; }
    throw new Refused(400, 'I could not read this request.', 'Não consegui ler este envio.');
  };

  // One file at a time, so that many orders together don't stop the computer.
  let turnToSlice: Promise<unknown> = Promise.resolve();
  let inLine = 0;
  function measure(path: string, name: string, options: Options, turn: Turn, language: Language): Promise<Part> {
    if (inLine >= 8) throw new Refused(503, 'The shop is busy with other files. Try again in a minute.', 'A loja está ocupada com outros arquivos. Tente de novo em um minuto.');
    inLine++;
    const mine = turnToSlice.then(() => new Promise<Part>((done, fail) => {
      const child = spawn(process.execPath, ['--max-old-space-size=2048', '--import', LOADER, join(import.meta.dirname, 'measure.ts'), path, name, JSON.stringify({ options, turn, language })], { stdio: ['ignore', 'pipe', 'inherit'], timeout: 90_000, env: QUIET, windowsHide: true });
      let says = '';
      child.stdout.on('data', (piece) => { says += piece; });
      child.on('error', fail);
      child.on('close', (code) => {
        if (code) return fail(new Refused(422, 'This file is too heavy to measure here. Send it to the shop another way.', 'Este arquivo é pesado demais para medir aqui. Envie para a loja de outro jeito.'));
        const answer = JSON.parse(says) as { part?: Part; says?: string };
        if (answer.part) done(answer.part);
        else fail(new Refused(422, answer.says!));
      });
    }));
    turnToSlice = mine.catch(() => {}).finally(() => { inLine--; });
    return mine;
  }

  async function place(request: IncomingMessage) {
    allow(request, 'order', 6, 1);
    let about: Record<string, unknown>;
    try { about = JSON.parse(decodeURIComponent(String(request.headers['x-order']))); } catch { throw new Refused(400, 'I could not read this order.', 'Não consegui ler este pedido.'); }
    if (!isObject(about)) throw new Refused(400, 'I could not read this order.', 'Não consegui ler este pedido.');
    const options = isObject(about.options) ? optionsFrom(about.options) : null;
    if (!options) throw new Refused(400, 'This shop does not have what was asked for.', 'Esta loja não tem o que foi pedido.');
    const client = text(about.client, 60), contact = text(about.contact, 80);
    const name = text(about.name, 120).replace(/[\\/:*?"<>|]/g, '_');
    const kind = extname(name).toLowerCase();
    if (!client || !contact) throw new Refused(400, 'The shop needs a name and a way to answer.', 'A loja precisa de um nome e de um jeito de responder.');
    if (!KINDS.includes(kind)) throw new Refused(415, 'Send an STL, a 3MF or an OBJ.', 'Envie um STL, um 3MF ou um OBJ.');
    const turn = turnFrom(about.turn);
    const id = randomUUID(), path = join(data, 'files', id + kind);
    try {
      await writeFile(path, await body(request, MOST_BYTES), { flag: 'wx' });
      const part = await measure(path, name, options, turn, languageOf(request));
      const order = makeOrder(id, 0, name, part, options, shop, all(), Date.now(), client, contact);
      const { price, promised, status, number: _, ...rest } = order;
      const total = price?.total ?? null;
      // The client saw another price: they decide again.
      if (total !== null && typeof about.seen === 'number' && total > about.seen + 0.01) {
        await rm(path, { force: true });
        return { status: 409, answer: { changed: total } };
      }
      const { lastInsertRowid } = db.prepare('INSERT INTO orders (id, status, kind, about) VALUES (?, ?, ?, ?)').run(id, status, kind, JSON.stringify({ ...rest, price, promised, turn }));
      return { status: 201, answer: { number: Number(lastInsertRowid), total, promised, check: status === 'check' } };
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }
  }

  async function answer(request: IncomingMessage, response: ServerResponse) {
    const { pathname } = new URL(request.url ?? '/', 'http://shop');
    const send = (value: unknown, status = 200) => response.writeHead(status, { ...SAFE, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
    const does = `${request.method} ${pathname}`;

    if (does === 'POST /api/quote') {
      allow(request, 'quote', 120, 120);
      const { options: raw, part } = await json(request);
      const options = isObject(raw) ? optionsFrom(raw) : null;
      if (!options || !isObject(part) || !isObject(part.estimate) || !Array.isArray(part.size) || part.size.length !== 3) throw new Refused(400, 'I could not read this request.', 'Não consegui ler este envio.');
      const measured = {
        size: part.size.map((value) => number(value, 1e5)), layers: number(part.layers, 1e5), volume: 0, base: 0, marks: { support: [], thin: [], floating: [] },
        estimate: { part: number(part.estimate.part, 1e5), support: number(part.estimate.support, 1e5), seconds: number(part.estimate.seconds, 1e7), supportSeconds: 0 },
        troubles: part.stops ? [{ kind: 'holes', severity: 'stop', title: '', advice: '' }] : [],
      } as unknown as Part;
      const { price, ...when } = quote(measured, options, shop, all(), Date.now());
      return send({ ...when, price: price && { total: price.total, each: price.each, plates: price.plates, grams: price.grams, seconds: price.seconds } });
    }
    if (does === 'GET /api/queue') {
      const orders = all(), numbers = new Map(orders.map(({ id, number }) => [id, number]));
      return send(plan(orders, shop, Date.now()).slots.map(({ id, ...slot }) => ({ ...slot, id: String(numbers.get(id)), number: numbers.get(id) })));
    }
    if (does === 'POST /api/orders') { const { status, answer } = await place(request); return send(answer, status); }

    if (pathname.startsWith('/api/orders')) {
      allow(request, 'shop', 60, 60);
      if (!mayEnter(request)) { allow(request, 'key', 10, 5); throw new Refused(401, 'That is not the key.', 'Essa não é a chave.'); }
      if (does === 'GET /api/orders') return send(all());
      const [, id, wants] = /^\/api\/orders\/([0-9a-f-]{36})(\/file)?$/.exec(pathname) ?? [];
      const row = id && db.prepare('SELECT kind, about FROM orders WHERE id = ?').get(id);
      if (!row) throw new Refused(404, 'There is no such order.', 'Esse pedido não existe.');
      const path = join(data, 'files', id + String(row.kind));
      if (request.method === 'GET' && wants) {
        if (!existsSync(path)) throw new Refused(404, 'The file is gone.', 'O arquivo não está mais aqui.');
        response.writeHead(200, { ...SAFE, 'content-type': 'application/octet-stream', 'content-disposition': 'attachment', 'content-length': statSync(path).size });
        return void createReadStream(path).pipe(response);
      }
      if (request.method === 'POST' && !wants) {
        const { status } = await json(request);
        if (status === 'gone') { db.prepare('DELETE FROM orders WHERE id = ?').run(id); await rm(path, { force: true }); return send({}); }
        if (!(['waiting', 'printing', 'done'] satisfies Status[] as unknown[]).includes(status)) throw new Refused(400, 'There is no such state.', 'Esse estado não existe.');
        const about = { ...JSON.parse(String(row.about)), ...(status === 'printing' ? { began: Date.now() } : {}) };
        db.prepare('UPDATE orders SET status = ?, about = ? WHERE id = ?').run(status as string, JSON.stringify(about), id);
        return send({});
      }
    }
    if (request.method !== 'GET' || pathname.startsWith('/api/')) throw new Refused(404, 'There is nothing here.', 'Não há nada aqui.');

    const root = resolve(page);
    const file = resolve(root, `.${pathname === '/' ? '/index.html' : decodeURIComponent(pathname)}`);
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) throw new Refused(404, 'There is nothing here.', 'Não há nada aqui.');
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    response.writeHead(200, { ...SAFE, 'content-type': type, 'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    if (!file.endsWith('index.html')) return void createReadStream(file).pipe(response);
    // Only what a client may see: no costs, no profit.
    const { currency, printers, opens, closes, closed } = shop;
    const hours = JSON.stringify({ currency, printers, opens, closes, closed }).replace(/[&"<>]/g, (sign) => `&#${sign.charCodeAt(0)};`);
    response.end(readFileSync(file, 'utf8').replace('</head>', () => `<meta name="shop" content="${hours}"></head>`));
  }

  const server = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      const known = error instanceof Refused;
      const portuguese = languageOf(request) === 'pt';
      if (!known) console.error(error);
      if (response.headersSent) return void response.destroy();
      // What is left of a big file is not worth reading.
      response.writeHead(known ? error.status : 500, { ...SAFE, 'content-type': 'application/json', connection: 'close' }).end(JSON.stringify({ error: known ? (portuguese ? error.portuguese : error.message) : portuguese ? 'Algo deu errado na loja.' : 'Something went wrong in the shop.' }));
    });
  });
  server.requestTimeout = 180_000;
  server.on('close', () => db.close());
  return server;
}

export const newKey = () => randomBytes(18).toString('base64url');
