/** Measures every part with the engine, in several processes, and keeps the sums in bench/cache. */
import { fork } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { weld } from '../src/engine/mesh';
import { FITTED } from '../src/engine/estimate';
import { MATERIALS, QUALITIES, type MaterialName, type Quality } from '../src/engine/profile';
import { read } from '../src/engine/read';
import { PLAIN, Slicer, type Totals } from '../src/engine/slice';

export interface Measured { name: string; totals: Totals; open: number; tangled: number; pieces: number; volume: number; box: number[]; ms: number; error?: string }

/** Which settings: standard-PLA-15 is quality, material and percentage of infill. */
const variant = process.argv[2] ?? 'standard-PLA-15';
/** With what was learned from the slicer, or only with the speeds of the printer. */
const how = process.argv[3] ?? 'plain';
const [quality, plastic, infill] = variant.split('-') as [Quality, MaterialName, string];
const profile = { ...QUALITIES[quality], infill: Number(infill) / 100 }, material = MATERIALS[plastic];

if (process.send) {
  process.on('message', (name: string) => {
    try {
      const file = `bench/cache/models/${name}.stl`;
      const start = performance.now();
      const mesh = weld(read(file, readFileSync(file)));
      const { totals } = new Slicer(mesh, profile, material, how === 'plain' ? PLAIN : FITTED.time).run();
      process.send!({ name, totals, open: mesh.open, tangled: mesh.tangled, pieces: mesh.pieces, volume: mesh.volume, box: mesh.high.map((high, i) => high - mesh.low[i]!), ms: performance.now() - start });
    } catch (error) { process.send!({ name, error: String(error) }); }
  });
} else {
  const names = readdirSync(`bench/cache/sliced/${variant}`).map((file) => file.slice(0, -5));
  const out: Measured[] = [];
  await Promise.all(Array.from({ length: 6 }, () => new Promise<void>((done) => {
    const worker = fork(process.argv[1]!, [variant, how], { execArgv: process.execArgv });
    const next = () => { const name = names.shift(); if (name) worker.send(name); else { worker.kill(); done(); } };
    worker.on('message', (one: Measured) => { out.push(one); if (one.error) console.log(one.name, one.error); next(); });
    next();
  })));
  out.sort((a, b) => a.name.localeCompare(b.name));
  writeFileSync(`bench/cache/${how}-${variant}.json`, JSON.stringify(out));
  console.log(out.length, 'parts, slowest', out.sort((a, b) => b.ms - a.ms).slice(0, 4).map(({ name, ms }) => `${name} ${(ms / 1000).toFixed(1)} s`).join(', '));
}
