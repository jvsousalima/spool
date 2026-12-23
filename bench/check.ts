/** Compares the estimates with the slicer: `npx tsx bench/check.ts`. With --save, the page shows the result. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { estimate } from '../src/engine/estimate';
import { MATERIALS, QUALITIES, type MaterialName, type Quality } from '../src/engine/profile';
import { answerOf, isLesson } from './fit';
import type { Measured } from './measure';

const at = (list: number[], part: number) => { const sorted = [...list].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.round(part * (sorted.length - 1)))] ?? NaN; };
const percent = (value: number) => Math.round(value * 1000) / 10;
const saved: Record<string, unknown> = {};

for (const variant of ['standard-PLA-15', 'draft-PLA-15', 'fine-PLA-15', 'standard-PETG-15', 'standard-PLA-40']) {
  const file = `bench/cache/fitted-${variant}.json`;
  if (!existsSync(file)) continue;
  const [quality, plastic, infill] = variant.split('-') as [Quality, MaterialName, string];
  const profile = { ...QUALITIES[quality], infill: Number(infill) / 100 }, material = MATERIALS[plastic];
  const main = variant === 'standard-PLA-15';
  const lessons = new Set((JSON.parse(readFileSync('bench/cache/fitted-standard-PLA-15.json', 'utf8')) as Measured[]).filter((_, index) => isLesson(index)).map(({ name }) => name));
  const rows = (JSON.parse(readFileSync(file, 'utf8')) as Measured[]).filter((one) => !one.error).map((one) => ({ one, right: answerOf(variant, one.name), mine: estimate(one.totals, profile, material), lesson: lessons.has(one.name) })).filter(({ right }) => !right.error);
  for (const [says, list] of [['learned from', rows.filter(({ lesson }) => lesson)], ['never seen', rows.filter(({ lesson }) => !lesson)]] as const) {
    const grams = list.map(({ right, mine }) => (mine.part + mine.support - right.grams) / right.grams);
    const time = list.map(({ right, mine }) => (mine.seconds - right.seconds) / right.seconds);
    const sum = (pick: (row: (typeof list)[number]) => number) => list.reduce((total, row) => total + pick(row), 0);
    const result = {
      parts: list.length,
      grams: { middle: percent(at(grams.map(Math.abs), 0.5)), nine: percent(at(grams.map(Math.abs), 0.9)), all: percent(sum(({ mine }) => mine.part + mine.support) / sum(({ right }) => right.grams) - 1) },
      time: { middle: percent(at(time.map(Math.abs), 0.5)), nine: percent(at(time.map(Math.abs), 0.9)), all: percent(sum(({ mine }) => mine.seconds) / sum(({ right }) => right.seconds) - 1) },
    };
    console.log(variant.padEnd(18), says.padEnd(13), JSON.stringify(result));
    if (says === 'never seen') saved[variant] = main ? { ...result, points: list.map(({ one, right, mine }) => [one.name.split('--')[1]!.replaceAll('_', ' ').trim(), ...[right.grams, mine.part + mine.support, right.seconds / 3600, mine.seconds / 3600].map((value) => Math.round(value * 100) / 100)]) } : result;
    if (main && process.argv.includes('--worst')) {
      list.map((row, i) => ({ row, g: grams[i]!, t: time[i]! })).sort((a, b) => Math.max(Math.abs(b.g), Math.abs(b.t)) - Math.max(Math.abs(a.g), Math.abs(a.t))).slice(0, 14)
        .forEach(({ row: { one, right, mine }, g, t }) => console.log('  ', one.name.slice(0, 48).padEnd(48), `grams ${right.grams.toFixed(1)} ${percent(g)}%`, `(support ${mine.support.toFixed(1)}, real ${(((right.lines.Support?.[0] ?? 0) + (right.lines['Support interface']?.[0] ?? 0)) * 2.405 * 1.26 / 1000).toFixed(1)})`, `hours ${(right.seconds / 3600).toFixed(2)} ${percent(t)}%`));
    }
  }
}
if (process.argv.includes('--save')) writeFileSync('bench/results.json', `${JSON.stringify(saved)}\n`);
