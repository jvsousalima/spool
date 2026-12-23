import { afterEach, expect, it } from 'vitest';
import { inspect } from '../src/engine/inspect';
import { weld } from '../src/engine/mesh';
import { MATERIALS, QUALITIES } from '../src/engine/profile';
import { read } from '../src/engine/read';
import { speak, type Language } from '../src/language';
import { SAMPLES, stl } from '../src/page/samples';
import { colourName, money, onDay, weight } from '../src/page/words';
import { COLOURS } from '../src/shop/order';

afterEach(() => speak('en'));

it('finds the same in Portuguese', () => {
  for (const { file, make } of SAMPLES) {
    const run = (language: Language) => { speak(language); return inspect(weld(read(file[0], stl(make()))), { ...QUALITIES.draft, infill: 0.15 }, MATERIALS.PLA); };
    const en = run('en'), pt = run('pt');
    const without = (part: typeof en) => ({ ...part, troubles: part.troubles.map((trouble) => ({ ...trouble, title: '', advice: '' })) });
    expect(without(pt)).toEqual(without(en));
    pt.troubles.forEach(({ title, advice }, i) => {
      expect(title).not.toBe(en.troubles[i]!.title);
      expect(`${title} ${advice}`).not.toMatch(/\b(the|and|it|of|thinner|support)\b|\d\.\d/i);
    });
  }
});

it('writes numbers and colours the Brazilian way', () => {
  speak('pt');
  expect(money(1234.5, { currency: 'R$' })).toBe('R$ 1.234,50');
  expect([weight(3.21), weight(1250)]).toEqual(['3,2 g', '1,25 kg']);
  const now = new Date(2026, 11, 23, 9).getTime(), days = (count: number) => onDay(now + count * 86_400_000, now);
  expect([0, 1, 3, 5].map(days)).toEqual(['hoje', 'amanhã', 'no sábado, 26 de dezembro', 'na segunda-feira, 28 de dezembro']);
  for (const colour of Object.keys(COLOURS)) expect(colourName(colour)).not.toBe(colour);
  expect(() => read('a.step', new Uint8Array([1]))).toThrow('desenho de CAD');
});
