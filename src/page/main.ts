import '@fontsource-variable/anybody/standard.css';
import '@fontsource-variable/onest';
import './style.css';
import { onLanguage } from './switch';
import type { Better, Part, Trouble } from '../engine/inspect';
import type { Turn } from '../engine/mesh';
import { MATERIALS, QUALITIES, type MaterialName, type Quality } from '../engine/profile';
import { language, local, t } from '../language';
import { COLOURS, INFILLS, MOST_PIECES, type Options } from '../shop/order';
import type { Shop } from '../shop/price';
import { showFloor } from './floor';
import { showResults } from './results';
import { SAMPLES, stl } from './samples';
import { openStore, type ShownQuote } from './store';
import { View } from './view';
import { $, colourName, day, lasts, make, money, onDay, weight } from './words';
import type { Answer, Ask } from './worker';

/** The colour of the page goes with the colour of the plastic. */
const ROOMS: Record<string, string> = { Tangerine: '#a9d3dc', Cobalt: '#ffd596', Moss: '#f5c4d2', Raspberry: '#bfe5c6', Lemon: '#c0bdf0', Black: '#d3dadd', White: '#92b5c9' };
const FINISH: Record<Quality, [en: string, pt: string]> = { draft: ['Quick', 'Rápido'], standard: ['Normal', 'Normal'], fine: ['Fine', 'Fino'] };
const INSIDE: Record<string, [en: string, pt: string]> = { 0.15: ['Light', 'Leve'], 0.4: ['Strong', 'Forte'], 1: ['Solid', 'Maciço'] };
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

const layerText = (now: string, all: number) => t(`Layer ${now} of ${all}`, `Camada ${now} de ${all}`);
const layer = $<HTMLInputElement>('layer');
const view = new View($('stage'), (upTo) => {
  layer.value = String(Math.max(1, Math.round(upTo * Number(layer.max))));
  $('layerSays').textContent = part?.layers ? layerText(layer.value, part.layers) : '';
});
layer.addEventListener('input', () => view.slice(Number(layer.value) / Number(layer.max)));

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const ask = (more: Partial<Ask> = {}) => {
  part = undefined;
  better = null;
  quote = undefined;
  shown = undefined;
  $('working').textContent = t('Slicing…', 'Fatiando…');
  document.body.classList.add('busy');
  showReport();
  showQuote();
  worker.postMessage({ job: ++job, material: options.material, quality: options.quality, infill: options.infill, language: language(), ...more } satisfies Ask);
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
  $('layerSays').textContent = part.layers ? layerText(layer.max, part.layers) : '';
  view.layers(QUALITIES[options.quality].layer);
  showReport(data.took);
  await showPrice();
};
worker.onerror = () => { $('working').textContent = t('This file was too heavy for the browser. Try to export it with less detail.', 'Este arquivo pesou demais para o navegador. Tente exportar com menos detalhes.'); document.body.classList.remove('busy'); };

function open(name: string, bytes: Uint8Array) {
  if (bytes.length > MOST_BYTES) { $('working').textContent = t('This file is over 120 MB. Export it with less detail.', 'Este arquivo passa de 120 MB. Exporte com menos detalhes.'); return; }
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
  const [x, y, z] = part.size.map((value) => local(value < 10 ? value.toFixed(1) : value.toFixed(0)));
  about.replaceChildren(make('strong', { text: file.name }), ` ${x} × ${y} × ${z} mm${took && part.layers ? t(`, ${part.layers} layers sliced in ${(took / 1000).toFixed(1)} s`, `, ${part.layers} camadas fatiadas em ${local((took / 1000).toFixed(1))} s`) : ''}`);
  if (!part.troubles.length) $('troubles').append(make('li', { class: 'good' }, make('div', {}, make('strong', { text: t('Nothing to worry about', 'Nada com que se preocupar') }), make('p', { text: t('It stands well, holds itself up, and every wall is thick enough.', 'Ela fica firme, se sustenta sozinha e todas as paredes têm espessura suficiente.') }))));
  for (const trouble of part.troubles) {
    const places = trouble.marks && part.marks[trouble.marks].length ? part.marks[trouble.marks] : null;
    const item = make('li', { class: trouble.severity }, make('div', {}, make('strong', { text: trouble.title }), make('p', { text: trouble.advice })));
    if (places) {
      const button = make('button', { type: 'button', text: t('Show where', 'Mostrar onde'), 'aria-pressed': 'false', onclick: () => {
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
  if (plastic > 0.2) saves.push(`${weight(plastic * options.pieces)} ${t('of plastic', 'de plástico')}`);
  const cheaper = quote?.price && other?.price ? quote.price.total - other.price.total : 0;
  if (cheaper >= 0.5) saves.push(money(cheaper, store.hours));
  box.replaceChildren(
    make('div', {}, make('strong', { text: now.layers ? t('It prints better on another side', 'Imprime melhor de outro lado') : t('It fits if you turn it', 'Cabe se você virar') }), make('p', { text: saves.length && now.layers ? `${t('This saves', 'Isso economiza')} ${saves.length > 1 ? `${saves.slice(0, -1).join(', ')} ${t('and', 'e')} ${saves.at(-1)}` : saves[0]}.` : t('Lay it on another side to print it.', 'Deite a peça de outro lado para imprimir.') })),
    make('button', { type: 'button', text: t('Turn it', 'Virar'), onclick: () => { turn = after(turn, way); ask({ turn: way }); } }));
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
    $('price').textContent = t('No price yet', 'Ainda sem preço');
    $('ready').textContent = t('This part can\'t be printed as it is. See what to change next to it.', 'Esta peça não pode ser impressa assim. Veja ao lado dela o que mudar.');
    button.disabled = true;
    return;
  }
  $('price').textContent = money(price.total, hours);
  $('ready').textContent = check ? t('Someone has to look at this file before it goes to the queue, so the price and the day may change.', 'Alguém precisa olhar este arquivo antes de ele entrar na fila, então o preço e o dia podem mudar.') : t(`Ready ${day(promised!)} if you order now.`, `Fica pronto ${onDay(promised!)}, se você pedir agora.`);
  button.textContent = check ? t('Send it for a check', 'Enviar para conferir') : t('Place order', 'Fazer o pedido');
  const row = (name: string, value: string) => sums.append(make('div', {}, make('dt', { text: name }), make('dd', { text: value })));
  if (options.pieces > 1) row(t('Each piece', 'Cada peça'), money(price.each, hours));
  row(t('Plastic', 'Plástico'), weight(price.grams));
  row(t('Printing', 'Impressão'), `${lasts(price.seconds)}${price.plates.length > 1 ? t(` in ${price.plates.length} plates`, ` em ${price.plates.length} placas`) : ''}`);
  if (price.plastic !== undefined) {
    const inside = make('details', {}, make('summary', { text: t('What the price is made of', 'Do que é feito o preço') }));
    const list = make('dl', {});
    for (const [name, value] of [[t('Plastic', 'Plástico'), price.plastic], [t('Printer', 'Impressora'), price.machine], [t('Preparing and packing', 'Preparar e embalar'), price.work], [t('Prints that fail', 'Impressões que falham'), price.fails], [t('Profit', 'Lucro'), price.profit]] as const) list.append(make('div', {}, make('dt', { text: name }), make('dd', { text: money(value!, hours) })));
    inside.append(list, make('p', { text: t('Costs of a made-up shop. Change them further down.', 'Custos de uma loja inventada. Mude mais abaixo.') }));
    const was = $('made').querySelector('details');
    if (was) inside.open = was.open;
    $('made').replaceChildren(inside);
  }
}

function pick<T extends string | number>(id: string, name: string, choices: readonly T[], says: (value: T) => string, value: T, change: (value: T) => void) {
  for (const choice of choices) {
    const input = make('input', { type: 'radio', name, value: choice, checked: choice === value, onchange: () => change(choice) });
    const text = make('span', { text: says(choice) });
    onLanguage(() => { text.textContent = says(choice); });
    $(id).append(make('label', {}, input, text));
  }
}
const again = () => { if (file) ask(); };
pick('materials', 'material', Object.keys(MATERIALS) as MaterialName[], (name) => name, options.material, (value) => { options.material = value; again(); });
pick('qualities', 'quality', Object.keys(QUALITIES) as Quality[], (name) => t(...FINISH[name]), options.quality, (value) => { options.quality = value; again(); });
pick('infills', 'infill', INFILLS, (value) => t(...INSIDE[value]!), options.infill, (value) => { options.infill = value; again(); });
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
  const text = make('span', { class: 'hidden' });
  const label = make('label', {}, make('input', { type: 'radio', name: 'colour', value: name, checked: name === options.colour, onchange: () => paint(name) }), swatch, text);
  const say = () => { label.title = text.textContent = colourName(name); };
  say();
  onLanguage(say);
  $('colours').append(label);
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
for (const { title, file: name, make: build } of SAMPLES) {
  const button = make('button', { type: 'button', text: t(...title), onclick: () => open(t(...name), stl(build())) });
  onLanguage(() => { button.textContent = t(...title); });
  $('samples').append(button);
}

const tell = (text: string) => { $('floorTells').textContent = text; };
$<HTMLFormElement>('quote').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!part || !file || !quote) return;
  const button = $<HTMLButtonElement>('order'), says = $('placed');
  button.disabled = true;
  says.textContent = store.example ? '' : t('The shop is checking the file…', 'A loja está conferindo o arquivo…');
  try {
    const done = await store.place({ ...file, turn, part, options: { ...options }, client: $<HTMLInputElement>('client').value.trim(), contact: $<HTMLInputElement>('contact').value.trim(), seen: quote.price?.total ?? null });
    if ('changed' in done) {
      says.textContent = t(
        `The shop measured it again: the price is ${money(done.changed, store.hours)}. Place the order again if that is fine.`,
        `A loja mediu de novo: o preço é ${money(done.changed, store.hours)}. Faça o pedido outra vez se estiver bom.`,
      );
      if (quote.price) quote.price.total = done.changed;
      $('price').textContent = money(done.changed, store.hours);
    } else {
      says.replaceChildren(done.check
        ? t(`Order ${done.number} is waiting for someone to look at it. `, `O pedido ${done.number} está esperando alguém olhar. `)
        : t(`Order ${done.number} is in the queue. Ready ${day(done.promised!)}. `, `O pedido ${done.number} está na fila. Fica pronto ${onDay(done.promised!)}. `),
      make('a', { href: '#floor', text: t('See it on the printers', 'Veja nas impressoras') }), store.example ? t('. This is an example: nothing is printed or charged.', '. Isto é um exemplo: nada é impresso nem cobrado.') : '');
      await showFloor(store, tell, done.number);
      // The next order waits for this one, so its day may be another.
      await showPrice();
    }
  } catch (error) { says.textContent = (error as Error).message; }
  button.disabled = false;
});
const FIELDS: [keyof Shop | 'PLA' | 'PETG' | 'TPU', [en: string, pt: string], number, number, number][] = [
  ['PLA', ['PLA, for each kg', 'PLA, por kg'], 0, 2000, 1], ['PETG', ['PETG, for each kg', 'PETG, por kg'], 0, 2000, 1], ['TPU', ['TPU, for each kg', 'TPU, por kg'], 0, 2000, 1],
  ['hour', ['One hour of printer', 'Uma hora de impressora'], 0, 500, 0.1], ['order', ['Preparing and packing an order', 'Preparar e embalar um pedido'], 0, 1000, 0.5], ['plate', ['Changing a plate', 'Trocar a placa'], 0, 500, 0.5],
  ['fails', ['Prints that fail, %', 'Impressões que falham, %'], 0, 90, 1], ['profit', ['Profit, %', 'Lucro, %'], 0, 1000, 1], ['least', ['Smallest order', 'Pedido mínimo'], 0, 5000, 1],
  ['printers', ['Printers', 'Impressoras'], 1, 20, 1], ['opens', ['Opens at', 'Abre às'], 0, 23, 1], ['closes', ['Closes at', 'Fecha às'], 1, 24, 1],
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
    const text = make('span', { text: t(...says) });
    onLanguage(() => { text.textContent = t(...says); });
    $('fields').append(make('label', {}, text, field));
  }
}

function explain() {
  $('stays').textContent = store.example
    ? t('The file never leaves your browser.', 'O arquivo não sai do seu navegador.')
    : t('It is only sent when you place the order.', 'Ele só é enviado quando você faz o pedido.');
  $('floorSays').textContent = store.example
    ? t('Your order joins this queue. Prints go on through the night, but nobody is there to start the next one until the shop opens. The other orders are made up.',
      'Seu pedido entra nesta fila. As impressões continuam durante a noite, mas só há alguém para começar a próxima quando a loja abre. Os outros pedidos são inventados.')
    : t('What each printer does over the next days. Prints go on through the night, but the next one only starts when the shop opens.',
      'O que cada impressora faz nos próximos dias. As impressões continuam durante a noite, mas a próxima só começa quando a loja abre.');
  showResults($('results'));
}
explain();
onLanguage(() => {
  explain();
  tell('');
  $('placed').textContent = '';
  $('working').textContent = '';
  const sample = SAMPLES.find(({ file: names }) => names.includes(file?.name ?? ''));
  if (file && sample) file.name = t(...sample.file);
  // What is wrong with the part is written while slicing.
  again();
  void showFloor(store, tell);
});
if (store.shop) showSettings(store.shop); else {
  $('settings').remove();
  $('contactBox').hidden = false;
  $<HTMLInputElement>('contact').required = true;
  $('key').hidden = false;
  $<HTMLFormElement>('key').addEventListener('submit', async (event) => {
    event.preventDefault();
    const right = await store.enter($<HTMLInputElement>('keyText').value);
    tell(right ? '' : t('That is not the key.', 'Essa não é a chave.'));
    if (right) { $('key').hidden = true; await showFloor(store, tell); }
  });
}
open(t(...SAMPLES[0].file), stl(SAMPLES[0].make()));
await showFloor(store, tell);
setInterval(() => { if (!document.hidden && !document.querySelector('#floor :focus')) void showFloor(store, tell).catch(() => {}); }, 60_000);
