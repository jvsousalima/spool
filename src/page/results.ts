import results from '../../bench/results.json';
import sides from '../../bench/sides.json';
import { local, t } from '../language';
import { make } from './words';

type Point = [name: string, realGrams: number, grams: number, realHours: number, hours: number];
const SVG = 'http://www.w3.org/2000/svg';
const draw = (tag: string, about: Record<string, string | number>, text?: string) => {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(about)) element.setAttribute(name, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
};

/** Every dot is a part. On the line, both say the same. */
function chart(title: string, unit: string, points: { name: string; real: number; mine: number }[], ticks: number[], [low, high]: [number, number]): HTMLElement {
  const wide = 420, tall = 380, left = 46, bottom = 40, top = 10, right = 12;
  const share = (value: number) => (Math.log(Math.max(value, low)) - Math.log(low)) / (Math.log(high) - Math.log(low));
  const x = (value: number) => left + share(value) * (wide - left - right), y = (value: number) => tall - bottom - share(value) * (tall - bottom - top);
  const picture = draw('svg', { viewBox: `0 0 ${wide} ${tall}`, role: 'img', 'aria-label': `${title}: ${points.length} ${t('parts, Bambu Studio against Spool', 'peças, Bambu Studio contra Spool')}` });
  for (const tick of ticks) {
    picture.append(draw('line', { class: 'grid', x1: x(tick), x2: x(tick), y1: top, y2: tall - bottom }), draw('line', { class: 'grid', x1: left, x2: wide - right, y1: y(tick), y2: y(tick) }));
    picture.append(draw('text', { x: x(tick), y: tall - bottom + 17, 'text-anchor': 'middle' }, local(String(tick))), draw('text', { x: left - 8, y: y(tick) + 4, 'text-anchor': 'end' }, local(String(tick))));
  }
  picture.append(draw('line', { class: 'same', x1: x(low), y1: y(low), x2: x(high), y2: y(high) }));
  picture.append(draw('text', { x: (left + wide - right) / 2, y: tall - 4, 'text-anchor': 'middle' }, `Bambu Studio, ${unit}`), draw('text', { x: 12, y: (tall - bottom) / 2, 'text-anchor': 'middle', transform: `rotate(-90 12 ${(tall - bottom) / 2})` }, `Spool, ${unit}`));
  const dots = points.map(({ real, mine }) => draw('circle', { class: 'dot', cx: x(real), cy: y(mine), r: 4.5 }));
  picture.append(...dots);
  const tip = make('output', { class: 'tip', text: t('Point at a dot to see the part', 'Aponte para um ponto para ver a peça') });
  const near = (event: PointerEvent) => {
    const frame = picture.getBoundingClientRect();
    const px = ((event.clientX - frame.left) / frame.width) * wide, py = ((event.clientY - frame.top) / frame.height) * tall;
    let best = -1, distance = 26;
    points.forEach(({ real, mine }, i) => { const away = Math.hypot(x(real) - px, y(mine) - py); if (away < distance) { distance = away; best = i; } });
    dots.forEach((dot, i) => dot.classList.toggle('on', i === best));
    const one = points[best];
    tip.textContent = one ? `${one.name}: ${local(String(one.real))} ${unit} ${t('there', 'lá')}, ${local(String(one.mine))} ${unit} ${t('here', 'aqui')}` : t('Point at a dot to see the part', 'Aponte para um ponto para ver a peça');
  };
  picture.addEventListener('pointermove', near as EventListener);
  picture.addEventListener('pointerdown', near as EventListener);
  return make('figure', {}, make('figcaption', { text: title }), picture, tip);
}

const NAMES: Record<string, [en: string, pt: string]> = {
  'standard-PLA-15': ['PLA, 0.20 mm layers, 15% inside', 'PLA, camadas de 0,20 mm, 15% por dentro'], 'draft-PLA-15': ['PLA, 0.28 mm layers', 'PLA, camadas de 0,28 mm'],
  'fine-PLA-15': ['PLA, 0.12 mm layers', 'PLA, camadas de 0,12 mm'], 'standard-PLA-40': ['PLA, 40% inside', 'PLA, 40% por dentro'], 'standard-PETG-15': ['PETG', 'PETG'],
};

export function showResults(into: HTMLElement) {
  const main = results['standard-PLA-15'];
  const points = main.points as unknown as Point[];
  const row = (cells: string[], tag: 'td' | 'th') => make('tr', {}, ...cells.map((text, i) => make(i ? tag : 'th', { text, scope: i && tag === 'td' ? undefined : i ? 'col' : 'row' })));
  const percent = (value: number) => `${local(String(value))}%`;
  into.replaceChildren(
    make('p', { class: 'lead', text: t(
      `${main.parts} open-source parts that the program never learned from, sliced by Bambu Studio for a Bambu Lab A1 and measured here. Half of the parts are within ${main.grams.middle}% of its weight and ${main.time.middle}% of its time.`,
      `${main.parts} peças de código aberto com que o programa nunca aprendeu, fatiadas pelo Bambu Studio para uma Bambu Lab A1 e medidas aqui. Em metade das peças, a diferença é de até ${percent(main.grams.middle)} no peso e ${percent(main.time.middle)} no tempo.`,
    ) }),
    make('div', { class: 'charts' },
      chart(t('Weight', 'Peso'), 'g', points.map(([name, real, mine]) => ({ name, real, mine })), [0.1, 1, 10, 100], [0.06, 330]),
      chart(t('Time', 'Tempo'), 'h', points.map(([name, , , real, mine]) => ({ name, real, mine })), [0.2, 0.5, 1, 2, 5, 10], [0.1, 12])),
    make('table', {},
      make('caption', { text: t('Difference to Bambu Studio, in parts that were not used to learn', 'Diferença para o Bambu Studio, em peças que não foram usadas para aprender') }),
      make('thead', {}, row(t(
        ['Settings', 'Parts', 'Weight, half of them', 'Weight, 9 of 10', 'Time, half of them', 'Time, 9 of 10'],
        ['Ajustes', 'Peças', 'Peso, metade delas', 'Peso, 9 de cada 10', 'Tempo, metade delas', 'Tempo, 9 de cada 10'],
      ), 'th')),
      make('tbody', {}, ...Object.entries(results).map(([key, { parts, grams, time }]) => row([NAMES[key] ? t(...NAMES[key]) : key, String(parts), ...[grams.middle, grams.nine, time.middle, time.nine].map(percent)], 'td')))),
    make('p', { text: t(`It also suggested another side for ${sides.compared} parts. Bambu Studio agreed in ${sides.right}: together, ${Math.round((1 - sides.gramsAfter / sides.gramsBefore) * 100)}% less plastic and ${Math.round((1 - sides.hoursAfter / sides.hoursBefore) * 100)}% less time.`, `Ele também sugeriu outro lado para ${sides.compared} peças. O Bambu Studio concordou em ${sides.right}: juntas, ${Math.round((1 - sides.gramsAfter / sides.gramsBefore) * 100)}% menos plástico e ${Math.round((1 - sides.hoursAfter / sides.hoursBefore) * 100)}% menos tempo.`) }),
    make('p', { text: t('This compares two calculations. No part was printed and weighed for this test, and a real print also depends on the filament and on the printer.', 'Isto compara dois cálculos. Nenhuma peça foi impressa e pesada para este teste, e uma impressão real também depende do filamento e da impressora.') }),
  );
}
