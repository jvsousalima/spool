/**
 * Slices one file and answers with the measures, in a process of its own: a file made to be slow or
 * to eat memory stops this process, not the shop.
 */
import { readFileSync } from 'node:fs';
import { inspect } from '../engine/inspect';
import { turned, weld } from '../engine/mesh';
import { MATERIALS } from '../engine/profile';
import { NotReadable, read } from '../engine/read';
import { speak } from '../language';
import { optionsFrom, profileOf } from '../shop/order';

const [path = '', name = '', about = '{}'] = process.argv.slice(2);
const { options: raw, turn, language = 'en' } = JSON.parse(about);
speak(language);
const options = optionsFrom(raw)!;
let answer: object;
try {
  const part = inspect(turned(weld(read(name, readFileSync(path))), turn), profileOf(options), MATERIALS[options.material]);
  answer = { part: { ...part, marks: { support: [], thin: [], floating: [] } } };
} catch (error) {
  if (!(error instanceof NotReadable)) throw error;
  answer = { says: error.message };
}
process.stdout.write(JSON.stringify(answer));
