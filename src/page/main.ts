import '@fontsource-variable/anybody/standard.css';
import '@fontsource-variable/onest';
import './style.css';
import type { Better, Part, Trouble } from '../engine/inspect';
import type { Turn } from '../engine/mesh';
import { MATERIALS, QUALITIES, type MaterialName, type Quality } from '../engine/profile';
import { COLOURS, INFILLS, MOST_PIECES, type Options } from '../shop/order';
import type { Shop } from '../shop/price';
import { showFloor } from './floor';
import { showResults } from './results';
import { SAMPLES, stl } from './samples';
import { openStore, type ShownQuote } from './store';
import { View } from './view';
import { $, day, lasts, make, money, weight } from './words';
import type { Answer, Ask } from './worker';

/** The colour of the page goes with the colour of the plastic. */
const ROOMS: Record<string, string> = { Tangerine: '#a9d3dc', Cobalt: '#ffd596', Moss: '#f5c4d2', Raspberry: '#bfe5c6', Lemon: '#c0bdf0', Black: '#d3dadd', White: '#92b5c9' };
const FINISH: Record<Quality, string> = { draft: 'Quick', standard: 'Normal', fine: 'Fine' };
const INSIDE: Record<string, string> = { 0.15: 'Light', 0.4: 'Strong', 1: 'Solid' };
const MOST_BYTES = 120 * 2 ** 20;
const STRAIGHT: Turn = [1, 0, 0, 0, 1, 0, 0, 0, 1];

const store = openStore();
const options: Options = { material: 'PLA', quality: 'standard', infill: 0.15, colour: 'Tangerine', pieces: 1 };
let file: { name: string; bytes: Uint8Array } | undefined;
let turn: Turn = STRAIGHT;
let part: Part | undefined;
let better: Better | null = null;
let quote: ShownQuote | undefined;
let shown: Trouble | undefined;
let job = 0;

const layer = $<HTMLInputElement>('layer');
const view = new View($('stage'), (upTo) => {
  layer.value = String(Math.max(1, Math.round(upTo * Number(layer.max))));
  $('layerSays').textContent = part?.layers ? `Layer ${layer.value} of ${part.layers}` : '';
});
layer.addEventListener('input', () => view.slice(Number(layer.value) / Number(layer.max)));

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const ask = (more: Partial<Ask> = {}) => {
  part = undefined;
  better = null;
  quote = undefined;
  shown = undefined;
  $('working').textContent = 'Slicing…';
  document.body.classList.add('busy');
  showReport();
  showQuote();
  worker.postMessage({ job: ++job, material: options.material, quality: options.quality, infill: options.infill, ...more } satisfies Ask);
};
worker.onmessage = async ({ data }: MessageEvent<Answer>) => {
  if (data.kind === 'mesh') {
    if (data.job === job || !data.turn) view.show(data.corners, data.faces as Uint32Array, data.turn);
    return;
  }
  if (data.job !== job) return;
  if (data.kind === 'error') {
    $('working').textContent = data.says;
    document.body.classList.remove('busy');
    file = undefined;
    return;
  }
  if (data.kind === 'better') {
    better = data.better;
    await showBetter();
    return;
  }
  part = data.part;
  $('working').textContent = '';
  document.body.classList.remove('busy');
  layer.max = String(Math.max(1, part.layers));
  layer.disabled = !part.layers;
  layer.value = layer.max;
  $('layerSays').textContent = part.layers ? `Layer ${part.layers} of ${part.layers}` : '';
  view.layers(QUALITIES[options.quality].layer);
  showReport(data.took);
  await showPrice();
};
worker.onerror = () => { $('working').textContent = 'This file was too heavy for the browser. Try to export it with less detail.'; document.body.classList.remove('busy'); };

function open(name: string, bytes: Uint8Array) {
  if (bytes.length > MOST_BYTES) { $('working').textContent = 'This file is over 120 MB. Export it with less detail.'; return; }
  file = { name, bytes };
  turn = STRAIGHT;
  $('placed').textContent = '';
  ask({ file });
}

function showReport(took?: number) {
  $('troubles').replaceChildren();
  $('better').hidden = true;
  const about = $('about');
  if (!part || !file) { about.textContent = file ? file.name : ''; return; }
  const [x, y, z] = part.size.map((value) => (value < 10 ? value.toFixed(1) : value.toFixed(0)));
  about.replaceChildren(make('strong', { text: file.name }), ` ${x} × ${y} × ${z} mm${took && part.layers ? `, ${part.layers} layers sliced in ${(took / 1000).toFixed(1)} s` : ''}`);
  if (!part.troubles.length) $('troubles').append(make('li', { class: 'good' }, make('div', {}, make('strong', { text: 'Nothing to worry about' }), make('p', { text: 'It stands well, holds itself up, and every wall is thick enough.' }))));
  for (const trouble of part.troubles) {
    const places = trouble.marks && part.marks[trouble.marks].length ? part.marks[trouble.marks] : null;
    const item = make('li', { class: trouble.severity }, make('div', {}, make('strong', { text: trouble.title }), make('p', { text: trouble.advice })));
    if (places) {
      const button = make('button', { type: 'button', text: 'Show where', 'aria-pressed': 'false', onclick: () => {
        shown = shown === trouble ? undefined : trouble;
        view.mark(shown ? places : [], trouble.marks !== 'support');
        if (shown) $('stage').scrollIntoView({ block: 'nearest' });
        for (const other of $('troubles').querySelectorAll('button')) other.setAttribute('aria-pressed', String(other === button && !!shown));
      } });
      item.append(button);
    }
    $('troubles').append(item);
  }
}

async function showBetter() {
  const box = $('better');
  box.hidden = true;
  if (!better || !part) return;
  const now = part;
  const { turn: way, estimate } = better;
  const other = await store.quote({ ...now, estimate, layers: 1, troubles: [], size: turnedSize(now.size, way) }, options).catch(() => null);
  if (part !== now) return;
  const saves: string[] = [];
  const time = now.estimate.seconds - estimate.seconds, plastic = now.estimate.part + now.estimate.support - estimate.part - estimate.support;
  if (time > 90) saves.push(lasts(time * options.pieces));
  if (plastic > 0.2) saves.push(`${weight(plastic * options.pieces)} of plastic`);
  const cheaper = quote?.price && other?.price ? quote.price.total - other.price.total : 0;
  if (cheaper >= 0.5) saves.push(money(cheaper, store.hours));
  box.replaceChildren(
    make('div', {}, make('strong', { text: now.layers ? 'It prints better on another side' : 'It fits if you turn it' }), make('p', { text: saves.length && now.layers ? `This saves ${saves.length > 1 ? `${saves.slice(0, -1).join(', ')} and ${saves.at(-1)}` : saves[0]}.` : 'Lay it on another side to print it.' })),
    make('button', { type: 'button', text: 'Turn it', onclick: () => { turn = after(turn, way); ask({ turn: way }); } }));
  box.hidden = false;
}
/** One turn, then the other. */
const after = (a: Turn, b: Turn): Turn => [0, 1, 2].flatMap((row) => [0, 1, 2].map((column) => [0, 1, 2].reduce((sum, i) => sum + b[row * 3 + i]! * a[i * 3 + column]!, 0)));
const turnedSize = (size: Part['size'], way: Turn) => [0, 1, 2].map((row) => size.reduce((sum, value, i) => sum + Math.abs(way[row * 3 + i]!) * value, 0)) as Part['size'];

let quoting = 0;
async function showPrice() {
  const mine = ++quoting;
  if (!part) { showQuote(); return; }
  try {
    const now = part.layers ? await store.quote(part, options) : { price: null, ready: null, promised: null, check: true };
    if (mine === quoting) { quote = now; showQuote(); }
  } catch (error) { if (mine === quoting) $('ready').textContent = (error as Error).message; }
}

function showQuote() {
  const { hours } = store;
  const button = $<HTMLButtonElement>('order');
  const sums = $('sums');
  sums.replaceChildren();
  button.disabled = !part || !quote;
  if (!part || !quote) { $('price').textContent = '…'; $('ready').textContent = ''; return; }
  const { price, promised, check } = quote;
  if (!price) {
    $('price').textContent = 'No price yet';
    $('ready').textContent = 'This part can\'t be printed as it is. See what to change next to it.';
    button.disabled = true;
    return;
  }
  $('price').textContent = money(price.total, hours);
  $('ready').textContent = check ? 'Someone has to look at this file before it goes to the queue, so the price and the day may change.' : `Ready ${day(promised!)} if you order now.`;
  button.textContent = check ? 'Send it for a check' : 'Place order';
  const row = (name: string, value: string) => sums.append(make('div', {}, make('dt', { text: name }), make('dd', { text: value })));
  if (options.pieces > 1) row('Each piece', money(price.each, hours));
  row('Plastic', weight(price.grams));
  row('Printing', `${lasts(price.seconds)}${price.plates.length > 1 ? ` in ${price.plates.length} plates` : ''}`);
  if (price.plastic !== undefined) {
    const inside = make('details', {}, make('summary', { text: 'What the price is made of' }));
    const list = make('dl', {});
    for (const [name, value] of [['Plastic', price.plastic], ['Printer', price.machine], ['Preparing and packing', price.work], ['Prints that fail', price.fails], ['Profit', price.profit]] as const) list.append(make('div', {}, make('dt', { text: name }), make('dd', { text: money(value!, hours) })));
    inside.append(list, make('p', { text: 'Costs of a made-up shop. Change them further down.' }));
    const was = $('made').querySelector('details');
    if (was) inside.open = was.open;
    $('made').replaceChildren(inside);
  }
}

function pick<T extends string | number>(id: string, name: string, choices: readonly T[], says: (value: T) => string, value: T, change: (value: T) => void) {
  for (const choice of choices) {
    const input = make('input', { type: 'radio', name, value: choice, checked: choice === value, onchange: () => change(choice) });
    $(id).append(make('label', {}, input, make('span', { text: says(choice) })));
  }
}
const again = () => { if (file) ask(); };
pick('materials', 'material', Object.keys(MATERIALS) as MaterialName[], (name) => name, options.material, (value) => { options.material = value; again(); });
pick('qualities', 'quality', Object.keys(QUALITIES) as Quality[], (name) => FINISH[name], options.quality, (value) => { options.quality = value; again(); });
pick('infills', 'infill', INFILLS, (value) => INSIDE[value]!, options.infill, (value) => { options.infill = value; again(); });
function paint(colour: string) {
  options.colour = colour;
  document.documentElement.style.setProperty('--filament', COLOURS[colour]!);
  document.documentElement.style.setProperty('--room', ROOMS[colour]!);
  document.querySelector('meta[name=theme-color]')!.setAttribute('content', ROOMS[colour]!);
  view.paint(COLOURS[colour]!);
}
for (const [name, colour] of Object.entries(COLOURS)) {
  const swatch = make('span', { class: 'swatch' });
  swatch.style.setProperty('--filament', colour);
  $('colours').append(make('label', { title: name }, make('input', { type: 'radio', name: 'colour', value: name, checked: name === options.colour, onchange: () => paint(name) }), swatch, make('span', { class: 'hidden', text: name })));
}
paint(options.colour);

const pieces = $<HTMLInputElement>('pieces');
const setPieces = (value: number) => {
  options.pieces = Math.min(MOST_PIECES, Math.max(1, Math.round(value) || 1));
  if (pieces !== document.activeElement) pieces.value = String(options.pieces);
  void showPrice().then(showBetter);
};
pieces.addEventListener('input', () => setPieces(Number(pieces.value)));
pieces.addEventListener('change', () => { pieces.value = String(options.pieces); });
$('less').addEventListener('click', () => setPieces(options.pieces - 1));
$('more').addEventListener('click', () => setPieces(options.pieces + 1));

const input = $<HTMLInputElement>('file');
input.addEventListener('change', async () => { const one = input.files?.[0]; if (one) open(one.name, new Uint8Array(await one.arrayBuffer())); input.value = ''; });
let inside = 0;
const over = (now: boolean) => document.body.classList.toggle('dropping', now);
addEventListener('dragenter', (event) => { event.preventDefault(); inside++; over(true); });
addEventListener('dragleave', () => { if (!--inside) over(false); });
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', async (event) => {
  event.preventDefault();
  inside = 0;
  over(false);
  const one = event.dataTransfer?.files[0];
  if (one) open(one.name, new Uint8Array(await one.arrayBuffer()));
});
for (const sample of SAMPLES) $('samples').append(make('button', { type: 'button', text: sample.title, onclick: () => open(sample.file, stl(sample.make())) }));

const tell = (text: string) => { $('floorTells').textContent = text; };
$<HTMLFormElement>('quote').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!part || !file || !quote) return;
  const button = $<HTMLButtonElement>('order'), says = $('placed');
  button.disabled = true;
  says.textContent = store.example ? '' : 'The shop is checking the file…';
  try {
    const done = await store.place({ ...file, turn, part, options: { ...options }, client: $<HTMLInputElement>('client').value.trim(), contact: $<HTMLInputElement>('contact').value.trim(), seen: quote.price?.total ?? null });
    if ('changed' in done) {
      says.textContent = `The shop measured it again: the price is ${money(done.changed, store.hours)}. Place the order again if that is fine.`;
      if (quote.price) quote.price.total = done.changed;
      $('price').textContent = money(done.changed, store.hours);
    } else {
      says.replaceChildren(done.check ? `Order ${done.number} is waiting for someone to look at it. ` : `Order ${done.number} is in the queue. Ready ${day(done.promised!)}. `, make('a', { href: '#floor', text: 'See it on the printers' }), store.example ? '. This is an example: nothing is printed or charged.' : '');
      await showFloor(store, tell, done.number);
      // The next order waits for this one, so its day may be another.
      await showPrice();
    }
  } catch (error) { says.textContent = (error as Error).message; }
  button.disabled = false;
});
const FIELDS: [keyof Shop | 'PLA' | 'PETG' | 'TPU', string, number, number, number][] = [
  ['PLA', 'PLA, for each kg', 0, 2000, 1], ['PETG', 'PETG, for each kg', 0, 2000, 1], ['TPU', 'TPU, for each kg', 0, 2000, 1], ['hour', 'One hour of printer', 0, 500, 0.1], ['order', 'Preparing and packing an order', 0, 1000, 0.5], ['plate', 'Changing a plate', 0, 500, 0.5],
  ['fails', 'Prints that fail, %', 0, 90, 1], ['profit', 'Profit, %', 0, 1000, 1], ['least', 'Smallest order', 0, 5000, 1], ['printers', 'Printers', 1, 20, 1], ['opens', 'Opens at', 0, 23, 1], ['closes', 'Closes at', 1, 24, 1],
];
function showSettings(shop: Shop) {
  for (const [name, says, min, max, step] of FIELDS) {
    const plastic = name === 'PLA' || name === 'PETG' || name === 'TPU', share = name === 'fails' || name === 'profit';
    const value = plastic ? shop.filament[name] : (shop[name] as number) * (share ? 100 : 1);
    const field = make('input', { type: 'number', min, max, step, value: Math.round(value * 100) / 100, onchange: () => {
      const typed = Math.min(max, Math.max(min, Number(field.value) || 0)) / (share ? 100 : 1);
      const now = store.shop!;
      store.change(plastic ? { ...now, filament: { ...now.filament, [name]: typed } } : { ...now, [name]: typed });
      field.value = String(Math.round(typed * (share ? 100 : 1) * 100) / 100);
      void showPrice().then(showBetter);
      void showFloor(store, tell);
    } });
    $('fields').append(make('label', { text: says }, field));
  }
}

$('stays').textContent = store.example ? 'The file never leaves your browser.' : 'It is only sent when you place the order.';
$('floorSays').textContent = store.example
  ? 'Your order joins this queue. Prints go on through the night, but nobody is there to start the next one until the shop opens. The other orders are made up.'
  : 'What each printer does over the next days. Prints go on through the night, but the next one only starts when the shop opens.';
if (store.shop) showSettings(store.shop); else {
  $('settings').remove();
  $('contactBox').hidden = false;
  $<HTMLInputElement>('contact').required = true;
  $('key').hidden = false;
  $<HTMLFormElement>('key').addEventListener('submit', async (event) => {
    event.preventDefault();
    const right = await store.enter($<HTMLInputElement>('keyText').value);
    tell(right ? '' : 'That is not the key.');
    if (right) { $('key').hidden = true; await showFloor(store, tell); }
  });
}
showResults($('results'));
open(SAMPLES[0].file, stl(SAMPLES[0].make()));
await showFloor(store, tell);
setInterval(() => { if (!document.hidden && !document.querySelector('#floor :focus')) void showFloor(store, tell).catch(() => {}); }, 60_000);
