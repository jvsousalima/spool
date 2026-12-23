/** The printers and what waits for them. */
import { t } from '../language';
import { COLOURS, type Order } from '../shop/order';
import type { Status } from '../shop/queue';
import type { Store } from './store';
import { $, colourName, day, hour, lasts, make, money, weight } from './words';

const HOUR = 3_600_000;
type Texts = [en: string, pt: string];
const SAYS: Record<Status, Texts> = { check: ['needs a look', 'precisa de uma olhada'], waiting: ['in the queue', 'na fila'], printing: ['printing', 'imprimindo'], done: ['done', 'pronto'] };
const NEXT: Partial<Record<Status, [Status, Texts]>> = { check: ['waiting', ['Accept', 'Aceitar']], waiting: ['printing', ['Start', 'Começar']], printing: ['done', ['Finish', 'Terminar']] };

export async function showFloor(store: Store, tell: (text: string) => void, newest?: number) {
  const { slots, orders } = await store.floor();
  const { printers, opens, closes, closed } = store.hours;
  const now = Date.now();
  const from = Math.floor(Math.min(now, ...slots.map((slot) => slot.from)) / HOUR) * HOUR;
  const to = Math.max(now + 30 * HOUR, ...slots.map((slot) => slot.to + HOUR));
  const place = (element: HTMLElement, start: number, end: number) => {
    element.style.left = `${((Math.max(start, from) - from) / (to - from)) * 100}%`;
    element.style.width = `${((Math.min(end, to) - Math.max(start, from)) / (to - from)) * 100}%`;
    return element;
  };

  const chart = make('div', { class: 'chart' });
  chart.style.minWidth = `${Math.min(2600, ((to - from) / HOUR) * 15)}px`;
  const back = make('div', { class: 'nights', 'aria-hidden': 'true' });
  const marks = make('div', { class: 'hours', 'aria-hidden': 'true' });
  const date = new Date(from);
  date.setHours(0, 0, 0, 0);
  for (; date.getTime() < to; date.setDate(date.getDate() + 1)) {
    const at = (hour: number) => { const time = new Date(date); time.setHours(Math.floor(hour), (hour % 1) * 60); return time.getTime(); };
    const shut = closed.includes(date.getDay());
    for (const [start, end] of shut ? [[at(0), at(24)]] : [[at(0), at(opens)], [at(closes), at(24)]]) if (end! > from && start! < to) back.append(place(make('span'), start!, end!));
    if (at(12) > from && at(12) < to) {
      const label = place(make('span', { text: date.toLocaleDateString(t('en', 'pt-BR'), { weekday: 'long' }) }), at(12), at(12));
      marks.append(label);
    }
  }
  chart.append(back);
  for (let printer = 0; printer < printers; printer++) {
    const row = make('ol', { class: 'printer', 'aria-label': `${t('Printer', 'Impressora')} ${printer + 1}` });
    for (const slot of slots.filter((one) => one.printer === printer).sort((a, b) => a.from - b.from)) {
      const order = orders?.find(({ id }) => id === slot.id);
      const says = `${t('Order', 'Pedido')} ${slot.number}${order && order.plates.length > 1 ? t(`, plate ${slot.plate + 1} of ${order.plates.length}`, `, placa ${slot.plate + 1} de ${order.plates.length}`) : ''}: ${day(slot.from)} ${hour(slot.from)} ${t('to', 'até')} ${day(slot.to)} ${hour(slot.to)}`;
      const block = place(make('li', { class: slot.number === newest ? 'new' : '', title: says }, make('span', { text: String(slot.number) }), make('span', { class: 'hidden', text: says })), slot.from, slot.to);
      if (order) block.style.setProperty('--filament', COLOURS[order.options.colour] ?? '#888');
      row.append(block);
    }
    chart.append(row);
  }
  const line = place(make('span', { class: 'now', text: t('now', 'agora') }), now, now);
  chart.append(line, marks);
  const old = document.querySelector('#printers .scroller');
  const scroller = make('div', { class: 'scroller', tabindex: 0, role: 'region', 'aria-label': t('Printers over the next days', 'Impressoras nos próximos dias') }, chart);
  const kept = old?.scrollLeft ?? 0;
  $('printers').replaceChildren(scroller);
  scroller.scrollLeft = kept;

  const list = $('orders');
  if (!orders) { list.replaceChildren(); return; }
  const act = (order: Order, status: Status | 'gone') => store.move(order.id, status).then(() => showFloor(store, tell, newest)).catch((error: Error) => tell(error.message));
  const order = ['check', 'printing', 'waiting', 'done'];
  list.replaceChildren(...[...orders].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.number - b.number).map((one) => {
    const { number, file, options, price, status, client, contact, troubles } = one;
    const next = NEXT[status];
    const dot = make('span', { class: 'dot' });
    dot.style.setProperty('--filament', COLOURS[options.colour] ?? '#888');
    const buttons = make('div', { class: 'acts' });
    if (!store.example) buttons.append(make('button', { type: 'button', text: t('File', 'Arquivo'), onclick: async () => {
      const blob = await store.file(one.id);
      if (!blob) return tell(t('This file is not there any more.', 'Este arquivo não está mais lá.'));
      const address = URL.createObjectURL(blob);
      make('a', { href: address, download: file }).click();
      setTimeout(() => URL.revokeObjectURL(address), 10_000);
    } }));
    if (next && !(status === 'check' && !price)) buttons.append(make('button', { type: 'button', text: t(...next[1]), 'aria-label': `${t(...next[1])} ${t('order', 'pedido')} ${number}`, onclick: () => act(one, next[0]) }));
    buttons.append(make('button', { type: 'button', text: t('Remove', 'Remover'), 'aria-label': `${t('Remove order', 'Remover pedido')} ${number}`, onclick: () => act(one, 'gone') }));
    const stops = troubles.filter(({ severity }) => severity === 'stop').map(({ title }) => title);
    return make('li', { class: `${status}${number === newest ? ' new' : ''}` },
      dot,
      make('div', { class: 'what' }, make('strong', { text: `${number}  ${file}` }), make('span', { text: [client, contact, `${options.pieces} × ${options.material} ${colourName(options.colour).toLowerCase()}`, price ? `${weight(price.grams)}, ${lasts(price.seconds)}` : ''].filter(Boolean).join(', ') }), ...(stops.length ? [make('span', { class: 'why', text: stops.join('. ') })] : [])),
      make('span', { class: 'state', text: t(...SAYS[status]) }),
      make('span', { class: 'sum', text: price ? money(price.total, store.hours) : t('no price', 'sem preço') }),
      buttons);
  }));
}
