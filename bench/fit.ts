/**
 * Learns from half of the parts what the plain sums don't see: how much each kind of line costs in a
 * real slicer. The other half is only used in bench/check.ts.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { FITTED, type Fit, estimate } from '../src/engine/estimate';
import { MATERIALS, QUALITIES } from '../src/engine/profile';
import type { Measured } from './measure';

const VARIANT = 'standard-PLA-15';
const profile = QUALITIES.standard, material = MATERIALS.PLA;
const FILAMENT = Math.PI * 0.875 ** 2;
export interface Answer { grams: number; seconds: number; times: Record<string, number>; lines: Record<string, [number, number, number]>; layers: number; error?: string }
export const answerOf = (variant: string, name: string) => JSON.parse(readFileSync(`bench/cache/sliced/${variant}/${name}.json`, 'utf8')) as Answer;
/** Every other part, in alphabetical order, so that each source is in both halves. */
export const isLesson = (index: number) => index % 2 === 0;

const load = (how: string) => (JSON.parse(readFileSync(`bench/cache/${how}-${VARIANT}.json`, 'utf8')) as Measured[])
  .filter((_, index) => isLesson(index)).filter((one) => !one.error).map((one) => ({ t: one.totals, r: answerOf(VARIANT, one.name) })).filter(({ r }) => !r.error);
type Row = ReturnType<typeof load>[number];
const volume = (r: Answer, ...kinds: string[]) => kinds.reduce((sum, kind) => sum + (r.lines[kind]?.[0] ?? 0) * FILAMENT, 0);
const time = (r: Answer, ...kinds: string[]) => kinds.reduce((sum, kind) => sum + (r.times[kind] ?? 0), 0);

/** The multipliers (never negative) with the smallest error, compared with the size of the whole answer. */
function learn<K extends string>(rows: Row[], clues: Record<K, (row: Row) => number>, right: (row: Row) => number, whole: (row: Row) => number): Record<K, number> {
  const names = Object.keys(clues) as K[];
  const x = rows.map((row) => names.map((name) => clues[name](row))), y = rows.map(right), size = rows.map(whole);
  const found = names.map(() => 0.1);
  let worth = size.map((one) => 1 / one ** 2);
  const guess = (at: number) => x[at]!.reduce((sum, value, i) => sum + value * found[i]!, 0);
  for (let round = 0; round < 6; round++) {
    for (let step = 0; step < 3000; step++) {
      for (let j = 0; j < names.length; j++) {
        let up = 0, down = 0;
        for (let i = 0; i < y.length; i++) {
          const value = x[i]![j]!;
          up += worth[i]! * value * (y[i]! - guess(i) + value * found[j]!);
          down += worth[i]! * value * value;
        }
        found[j] = down ? Math.max(0, up / down) : 0;
      }
    }
    // Strange parts count less, so that a few of them don't decide everything.
    worth = size.map((one, i) => 1 / one ** 2 / Math.max(0.01, Math.abs(guess(i) - y[i]!) / one));
  }
  return Object.fromEntries(names.map((name, i) => [name, Number(found[i]!.toPrecision(4))])) as Record<K, number>;
}
const middle = (list: number[]) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)]!;

if (process.argv[1]?.endsWith('fit.ts')) {
  const run = (how: string) => execFileSync(process.execPath, [...process.execArgv, 'bench/measure.ts', VARIANT, how], { stdio: 'inherit' });
  if (!process.argv.includes('--again')) run('plain');
  const rows = load('plain');
  const sheet = profile.layer * material.flow;
  const mm3 = (r: Answer) => (r.grams * 1000) / material.density;
  const held = (r: Answer) => volume(r, 'Support', 'Support interface');
  const seconds = (r: Answer) => r.seconds;
  const own = (r: Answer) => mm3(r) - held(r);

  const plastic = learn(rows, {
    walls: ({ t }) => (t.outer.area + t.inner.area + t.gap.area + t.first.area) * sheet, solid: ({ t }) => (t.solid.area + t.top.area + t.bridge.area) * sheet,
    over: ({ t }) => t.over.area * sheet, grid: ({ t }) => t.sparse.area * sheet * profile.infill, start: () => 1,
  }, ({ r }) => own(r), ({ r }) => own(r));
  // The slicer's times for each kind of line already have the wait to cool down in them: `cool` takes it out.
  const cool = ({ t }: Row) => t.cooling;
  const outer = learn(rows, { each: ({ t }) => t.outer.time, loop: ({ t }) => t.outer.loops, cool }, ({ r }) => time(r, 'Outer wall', 'Overhang wall'), ({ r }) => seconds(r));
  const inner = learn(rows, { each: ({ t }) => t.inner.time, loop: ({ t }) => t.outer.loops, cool }, ({ r }) => time(r, 'Inner wall'), ({ r }) => seconds(r));
  const gap = learn(rows, { each: ({ t }) => t.gap.area, loop: ({ t }) => t.outer.loops, layer: ({ t }) => t.layers }, ({ r }) => time(r, 'Gap infill'), ({ r }) => seconds(r));
  const grids = learn(rows, { each: ({ t }) => t.sparse.time, line: ({ t }) => t.sparse.lines, cool }, ({ r }) => time(r, 'Sparse infill'), ({ r }) => seconds(r));
  const flat = learn(rows, { solid: ({ t }) => t.solid.time, first: ({ t }) => t.first.time, over: ({ t }) => t.over.time, bridge: ({ t }) => t.bridge.time, cool }, ({ r }) => time(r, 'Internal solid infill', 'Floating vertical shell', 'Bottom surface', 'Bridge'), ({ r }) => seconds(r));
  const top = learn(rows, { each: ({ t }) => Math.max(0, t.top.time + t.top.lines * grids.line) }, ({ r }) => time(r, 'Top surface'), ({ r }) => seconds(r));
  const moves = learn(rows, { layer: ({ t }) => t.layers, loop: ({ t }) => t.outer.loops, region: ({ t }) => t.regions, reach: ({ t }) => t.support.contact }, ({ r }) => time(r, 'Undefined'), ({ r }) => seconds(r));
  const support = learn(rows, { contact: ({ t }) => t.support.contact, column: ({ t }) => t.support.column }, ({ r }) => held(r), ({ r }) => mm3(r));
  const supportTime = learn(rows, { time: ({ r }) => held(r) }, ({ r }) => time(r, 'Support', 'Support interface'), ({ r }) => seconds(r));
  const fit: Fit = {
    time: {
      outer: outer.each, inner: inner.each, first: flat.first, solid: flat.solid, top: top.each, over: flat.over, bridge: flat.bridge, sparse: grids.each,
      gap: gap.each, line: grids.line, loop: outer.loop + inner.loop + gap.loop + moves.loop, region: moves.region, layer: gap.layer + moves.layer,
    },
    plastic, support: { ...support, time: supportTime.time, reach: moves.reach },
    prepare: Math.round(middle(rows.map(({ r }) => time(r, 'Custom', 'Flush')))), overall: 1,
  };
  const save = () => writeFileSync('src/engine/fitted.json', `${JSON.stringify(fit, (_, value) => (typeof value === 'number' ? Number(value.toPrecision(4)) : value), 1)}\n`);
  save();
  run('fitted');
  fit.overall = middle(load('fitted').map(({ t, r }) => (r.seconds - fit.prepare) / (estimate(t, profile, material, fit).seconds - fit.prepare)));
  save();
  console.log(JSON.stringify(fit), FITTED === fit);
}
