/**
 * Slices the parts with Bambu Studio from the command line (it must be installed) and keeps what it says:
 * grams, seconds and what each kind of line cost. The settings are the ones the program ships for a
 * Bambu Lab A1, with supports turned on.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const STUDIO = process.env.BAMBU_STUDIO ?? 'C:/Program Files/Bambu Studio/bambu-studio.exe';
const profiles = resolve(STUDIO, '../resources/profiles/BBL');
const cache = resolve('bench/cache');
/** The folder with the parts: `models`, or `turned` for the ones that the engine put on another side. */
const from = process.argv[4] ?? 'models';
/** Quality, material and percentage of infill, and one of how many parts to slice. */
const variant = process.argv[2] ?? 'standard-PLA-15';
const each = Number(process.argv[3] ?? 1);
const [quality, plastic, infill] = variant.split('-') as [string, string, string];
const PROCESS: Record<string, string> = { draft: '0.28mm Extra Draft @BBL A1', standard: '0.20mm Standard @BBL A1', fine: '0.12mm Fine @BBL A1' };
const FILAMENT: Record<string, string> = { PLA: 'Bambu PLA Basic @BBL A1', PETG: 'Generic PETG @BBL A1', TPU: 'Generic TPU @BBL A1' };
const sliced = `${cache}/sliced/${from === 'models' ? variant : from}`;
mkdirSync(sliced, { recursive: true });

/** The profiles inherit from each other; the command line wants them whole. */
const whole = (kind: string, name: string): Record<string, unknown> => {
  const own = JSON.parse(readFileSync(`${profiles}/${kind}/${name}.json`, 'utf8'));
  let all: Record<string, unknown> = own.inherits ? whole(kind, own.inherits) : {};
  for (const part of own.include ?? []) all = { ...all, ...whole(kind, part) };
  return { ...all, ...own };
};
const files = ([['machine', 'Bambu Lab A1 0.4 nozzle', {}], ['process', PROCESS[quality]!, { enable_support: '1', sparse_infill_density: `${infill}%`, ...(plastic === 'PLA' ? {} : { curr_bed_type: 'Textured PEI Plate' }) }], ['filament', FILAMENT[plastic]!, {}]] as const).map(([kind, name, changes]) => {
  const { inherits: _, include: __, ...all } = whole(kind, name);
  const file = `${cache}/${variant}-${kind}.json`;
  writeFileSync(file, JSON.stringify({ ...all, ...changes, from: 'system' }));
  return file;
});

/** For each kind of line: millimetres of filament, millimetres of path and how many lines. And the moves without printing. */
const read = (gcode: string) => {
  const lines: Record<string, [filament: number, path: number, count: number]> = {};
  let kind = 'Custom', layers = 0, travel = 0, travels = 0, retractions = 0, x = 0, y = 0, printing = false;
  for (const line of gcode.split('\n')) {
    if (line.startsWith('; FEATURE: ')) { kind = line.slice(11).trim(); printing = false; } else if (line.startsWith('; CHANGE_LAYER')) layers++;
    else if (/^G[0123] /.test(line)) {
      const e = Number(/ E(-?[\d.]+)/.exec(line)?.[1] ?? 0);
      const toX = Number(/ X(-?[\d.]+)/.exec(line)?.[1] ?? x), toY = Number(/ Y(-?[\d.]+)/.exec(line)?.[1] ?? y);
      // Curves are measured in a straight line, which is close enough here.
      const length = Math.hypot(toX - x, toY - y);
      if (e > 0 && length > 0) {
        const total = (lines[kind] ??= [0, 0, 0]);
        total[0] += e;
        total[1] += length;
        if (!printing) total[2]++;
        printing = true;
      } else if (length > 0) {
        if (e === 0) { travel += length; travels++; }
        printing = false;
      } else if (e < 0) retractions++;
      x = toX;
      y = toY;
    }
  }
  return { lines, layers, travel, travels, retractions, warmup: /^; model printing time: (.*?); total estimated time: (.*)$/m.exec(gcode)?.slice(1, 3) };
};

const slice = (name: string) => new Promise<string>((done) => {
  // Not in the project: on Windows, the slicer gets lost in folders with very long names.
  const out = `${tmpdir()}/spool/${from}-${variant}/${name}`;
  mkdirSync(out, { recursive: true });
  copyFileSync(`${cache}/${from}/${name}.stl`, `${out}/part.stl`);
  // It is a windowed program: reading its output through a pipe breaks, so it gets none.
  const studio = spawn(STUDIO, ['--slice', '0', '--debug', '1', '--load-settings', `${files[0]};${files[1]}`, '--load-filaments', files[2]!, '--arrange', '1', '--orient', '0', '--outputdir', out, `${out}/part.stl`], { cwd: out, timeout: 240_000, windowsHide: true, stdio: 'ignore' });
  studio.on('close', () => {
    let result: Record<string, any> = { error_string: 'no answer' };
    try { result = JSON.parse(readFileSync(`${out}/result.json`, 'utf8')); } catch { /* It died without saying why. */ }
    const plate = result.sliced_plates?.[0];
    const gcode = readdirSync(out).find((file) => file.endsWith('.gcode'));
    const answer = plate && gcode && result.sliced_plates.length === 1
      ? { grams: plate.filaments.reduce((sum: number, one: any) => sum + one.total_used_g, 0), seconds: plate.total_predication, times: plate.feature_type_times, box: plate.objects.map((one: any) => one.bbox), warning: plate.warning_message, ...read(readFileSync(`${out}/${gcode}`, 'utf8')) }
      : { error: result.error_string, code: result.return_code, plates: result.sliced_plates?.length ?? 0 };
    writeFileSync(`${sliced}/${name}.json`, JSON.stringify(answer));
    rmSync(out, { recursive: true, force: true });
    done(`${name} ${'grams' in answer ? `${answer.grams.toFixed(1)} g ${(answer.seconds / 3600).toFixed(2)} h` : answer.error}`);
  });
});

const names = readdirSync(`${cache}/${from}`).filter((file) => file.endsWith('.stl')).map((file) => file.slice(0, -4)).filter((_, i) => i % each === 0).filter((name) => !existsSync(`${sliced}/${name}.json`));
console.log(names.length, 'to slice');
await Promise.all([0, 1, 2, 3].map(async () => { for (let name; (name = names.shift());) console.log(await slice(name)); }));
