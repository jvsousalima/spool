/**
 * Is the suggested side really better? Finds the parts where the engine wants another side down,
 * turns them, slices both with Bambu Studio and compares. First this script, then
 * `npx tsx bench/slice.ts standard-PLA-15 1 turned`, then this script with --compare.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import type { Estimate } from '../src/engine/estimate';
import { betterSide, inspect } from '../src/engine/inspect';
import { turned, weld } from '../src/engine/mesh';
import { A1, MATERIALS } from '../src/engine/profile';
import { read } from '../src/engine/read';

if (!process.argv.includes('--compare')) {
  mkdirSync('bench/cache/turned', { recursive: true });
  const [part = 0, of = 1] = (process.argv[2] ?? '0/1').split('/').map(Number);
  const found: Record<string, unknown> = {};
  for (const file of readdirSync('bench/cache/models').filter((_, index) => index % of === part)) {
    const mesh = weld(read(file, readFileSync(`bench/cache/models/${file}`)));
    if (mesh.faces.length > 900_000) continue;
    const now = inspect(mesh, A1, MATERIALS.PLA);
    if (!now.layers) continue;
    const better = betterSide(mesh, A1, MATERIALS.PLA, now);
    if (!better) continue;
    const { corners, faces } = turned(mesh, better.turn);
    const out = Buffer.alloc(84 + (faces.length / 3) * 50);
    out.writeUInt32LE(faces.length / 3, 80);
    for (let face = 0; face < faces.length / 3; face++) for (let i = 0; i < 9; i++) out.writeFloatLE(corners[faces[face * 3 + Math.floor(i / 3)]! * 3 + (i % 3)]!, 96 + face * 50 + i * 4);
    writeFileSync(`bench/cache/turned/${file}`, out);
    found[file.slice(0, -4)] = { before: now.estimate, after: better.estimate };
  }
  writeFileSync(`bench/cache/turned-${part}.json`, JSON.stringify(found));
  console.log(Object.keys(found).length);
}
else {
  const found = Object.assign({}, ...readdirSync('bench/cache').filter((file) => /^turned-\d+\.json$/.test(file)).map((file) => JSON.parse(readFileSync(`bench/cache/${file}`, 'utf8')))) as Record<string, { before: Estimate; after: Estimate }>;
  const real = (from: string, name: string) => { const file = `bench/cache/sliced/${from}/${name}.json`; const answer = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { error: true }; return answer.error ? null : (answer as { grams: number; seconds: number }); };
  let compared = 0, right = 0, gramsBefore = 0, gramsAfter = 0, hoursBefore = 0, hoursAfter = 0;
  for (const [name, { before, after }] of Object.entries(found)) {
    const old = real('standard-PLA-15', name), now = real('turned', name);
    if (!old || !now) { console.log(name, 'not sliced'); continue; }
    compared++;
    // The same exchange that the engine uses: a gram is worth two minutes.
    const better = now.grams * 120 + now.seconds < old.grams * 120 + old.seconds;
    if (better) right++;
    gramsBefore += old.grams; gramsAfter += now.grams; hoursBefore += old.seconds / 3600; hoursAfter += now.seconds / 3600;
    console.log(better ? 'better' : 'WORSE ', name.slice(0, 50).padEnd(50), `real ${old.grams.toFixed(1)} g ${(old.seconds / 3600).toFixed(2)} h -> ${now.grams.toFixed(1)} g ${(now.seconds / 3600).toFixed(2)} h | mine ${(before.part + before.support).toFixed(1)} g ${(before.seconds / 3600).toFixed(2)} h -> ${(after.part + after.support).toFixed(1)} g ${(after.seconds / 3600).toFixed(2)} h`);
  }
  const result = { compared, right, gramsBefore: Math.round(gramsBefore), gramsAfter: Math.round(gramsAfter), hoursBefore: Math.round(hoursBefore * 10) / 10, hoursAfter: Math.round(hoursAfter * 10) / 10 };
  console.log(result);
  writeFileSync('bench/sides.json', `${JSON.stringify(result)}\n`);
}
