import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EXAMPLE } from '../shop/price';
import { newKey, openShop, shopFrom } from './server';

const root = resolve(import.meta.dirname, '../..');
const data = resolve(process.env.SHOP_DATA ?? join(root, 'data'));
const settings = join(data, 'shop.json'), keyFile = join(data, 'key.txt');
mkdirSync(data, { recursive: true });
if (!existsSync(settings)) writeFileSync(settings, `${JSON.stringify(EXAMPLE, null, 2)}\n`);
if (!process.env.SHOP_KEY && !existsSync(keyFile)) writeFileSync(keyFile, `${newKey()}\n`, { mode: 0o600 });

const server = openShop({
  data, page: join(root, 'dist'), shop: shopFrom(JSON.parse(readFileSync(settings, 'utf8'))), key: process.env.SHOP_KEY ?? readFileSync(keyFile, 'utf8').trim(),
  ...(process.env.ADDRESS_HEADER ? { addressHeader: process.env.ADDRESS_HEADER.toLowerCase() } : {}),
});
const port = Number(process.env.PORT ?? 8080);
server.listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log(`The shop is open at http://localhost:${port}`);
  console.log(`Prices and hours: ${settings}`);
  if (!process.env.SHOP_KEY) console.log(`Key to see the orders: in ${keyFile}`);
});
