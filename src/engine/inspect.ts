/** Everything about one part: measures, price-ready numbers, what will give trouble and the best side to print on. */
import { estimate, FITTED, type Estimate } from './estimate';
import { layDown, turned, UPRIGHT, type Mesh, type Turn } from './mesh';
import type { Material, Profile } from './profile';
import { Slicer, type Marks } from './slice';

export type Severity = 'stop' | 'fix' | 'note';
export interface Trouble {
  kind: 'size' | 'holes' | 'units' | 'thin' | 'weak' | 'support' | 'floating' | 'tall' | 'small-base' | 'pieces';
  /** `stop` needs a person before printing. `fix` prints, but the client should know. `note` is only information. */
  severity: Severity;
  title: string;
  /** What to do about it. */
  advice: string;
  /** Which places to show on the model. */
  marks?: keyof Marks;
}

export interface Part {
  /** Millimetres. */
  size: [number, number, number];
  /** cm³ */
  volume: number;
  estimate: Estimate;
  layers: number;
  /** cm² that touch the table. */
  base: number;
  troubles: Trouble[];
  marks: Marks;
}

const mm = (value: number) => (value < 10 ? value.toFixed(1) : value.toFixed(0));
const grams = (value: number) => (value < 10 ? value.toFixed(1) : value.toFixed(0));

export function inspect(mesh: Mesh, profile: Profile, material: Material): Part {
  const size = mesh.high.map((high, axis) => high - mesh.low[axis]!) as Part['size'];
  const troubles: Trouble[] = [];
  const empty: Marks = { support: [], thin: [], floating: [] };
  const biggest = Math.max(...size);
  const [x, y, z] = size;

  if (!fits(size, profile)) {
    const share = Math.min(...[...profile.bed].sort((a, b) => b - a).map((bed, i) => bed / [...size].sort((a, b) => b - a)[i]!));
    const metres = biggest > 5000;
    troubles.push(metres
      ? { kind: 'units', severity: 'stop', title: `This part would be ${(biggest / 1000).toFixed(1)} m long`, advice: 'The file probably has the wrong unit. Export it in millimetres.' }
      : { kind: 'size', severity: 'stop', title: `Too big for the printer: ${mm(x)} × ${mm(y)} × ${mm(z)} mm`, advice: `The limit is ${profile.bed.join(' × ')} mm. Make it ${Math.floor(share * 100)}% of the size, or cut it in pieces.` });
    return { size, volume: mesh.volume / 1000, estimate: { part: 0, support: 0, seconds: 0, supportSeconds: 0 }, layers: 0, base: 0, troubles, marks: empty };
  }
  if (biggest < 6) {
    troubles.push({ kind: 'units', severity: 'stop', title: `Very small: its longest side has ${mm(biggest)} mm`, advice: `If it was drawn in inches, it should be ${mm(biggest * 25.4)} mm. If it was in centimetres, ${mm(biggest * 10)} mm.` });
  }

  const { totals, marks } = new Slicer(mesh, profile, material, FITTED.time).run();
  const result = estimate(totals, profile, material);
  const area = totals.area || 1;

  // A few open sides hardly change the part. When outlines don't close, layers come out wrong.
  if ((mesh.open && totals.broken > totals.outer.loops * 0.02) || mesh.volume <= 0) {
    troubles.push({ kind: 'holes', severity: 'stop', title: 'The surface has holes', advice: `${mesh.open.toLocaleString('en')} edges have nothing on the other side, so the printer can't tell inside from outside. Repair the file before printing; the price may change.` });
  } else if (mesh.open) {
    troubles.push({ kind: 'holes', severity: 'fix', title: 'Small holes in the surface', advice: `${mesh.open.toLocaleString('en')} open ${mesh.open === 1 ? 'edge' : 'edges'}. The slicer can usually close them, but look at the result before printing.` });
  }
  if (totals.thin / area > 0.004 && totals.thin * profile.layer > 2) {
    troubles.push({ kind: 'thin', severity: totals.thin / area > 0.05 ? 'stop' : 'fix', title: 'Walls thinner than the nozzle', advice: `The nozzle draws lines of ${profile.outerWidth} mm. What is thinner than that disappears. Make it at least 0.8 mm.`, marks: 'thin' });
  } else if (totals.weak / area > 0.25) {
    troubles.push({ kind: 'weak', severity: 'note', title: 'Many thin walls', advice: 'Much of this part has less than 0.8 mm. It prints, but it bends and breaks easily.' });
  }
  if (totals.floating) {
    troubles.push({ kind: 'floating', severity: 'fix', title: totals.floating === 1 ? 'One piece starts in the air' : `${totals.floating} places start in the air`, advice: 'They only print with support under them, and support leaves marks.', marks: 'floating' });
  }
  if (result.support > 0.3 && result.support / (result.part + result.support) > 0.03) {
    const share = Math.round((100 * result.support) / (result.part + result.support));
    troubles.push({ kind: 'support', severity: share > 30 ? 'fix' : 'note', title: `Needs ${grams(result.support)} g of support`, advice: `${share}% of the plastic is thrown away, and the places it touches come out rough.`, marks: 'support' });
  }
  const across = Math.sqrt(totals.touches);
  if (totals.touches < 1) troubles.push({ kind: 'small-base', severity: 'fix', title: 'Almost nothing touches the table', advice: 'It can come loose while printing. Turn it, or give it a flat side.' });
  else if (z > 40 && z / across > 6) troubles.push({ kind: 'tall', severity: 'fix', title: 'Tall and thin', advice: `It is ${mm(z)} mm tall on a base of ${(totals.touches / 100).toFixed(1)} cm². It needs a wide edge around the base so that it doesn't fall.` });
  if (mesh.pieces > 1 && mesh.pieces <= 200) troubles.push({ kind: 'pieces', severity: 'note', title: `${mesh.pieces} separate pieces in the file`, advice: 'They print together, in the places where they are in the file.' });

  const order: Severity[] = ['stop', 'fix', 'note'];
  troubles.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return { size, volume: mesh.volume / 1000, estimate: result, layers: totals.layers, base: totals.touches / 100, troubles, marks };
}

export const fits = (size: readonly number[], { bed }: Profile) => size[2]! <= bed[2] && ((size[0]! <= bed[0] && size[1]! <= bed[1]) || (size[1]! <= bed[0] && size[0]! <= bed[1]));

/** The flat sides of the part, the biggest first. */
export function flatSides(mesh: Mesh, most = 8): number[][] {
  const { corners: p, faces } = mesh;
  const sides = new Map<string, number[]>();
  for (let at = 0; at < faces.length; at += 3) {
    const a = faces[at]! * 3, b = faces[at + 1]! * 3, c = faces[at + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const twice = Math.hypot(nx, ny, nz);
    if (!twice) continue;
    const key = `${Math.round((nx / twice) * 50)},${Math.round((ny / twice) * 50)},${Math.round((nz / twice) * 50)}`;
    const side = sides.get(key);
    if (side) for (const [i, value] of [nx, ny, nz, twice].entries()) side[i]! += value;
    else sides.set(key, [nx, ny, nz, twice]);
  }
  const axes = [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]];
  const flat = [...sides.values()].sort((a, b) => b[3]! - a[3]!).map(([x, y, z, twice]) => [x! / twice!, y! / twice!, z! / twice!]);
  const chosen: number[][] = [];
  for (const side of [...flat.slice(0, most), ...axes]) if (!chosen.some((other) => other[0]! * side[0]! + other[1]! * side[1]! + other[2]! * side[2]! > 0.995)) chosen.push(side);
  return chosen;
}

export interface Better { turn: Turn; estimate: Estimate }

/**
 * Tries the part on each of its flat sides, with thick layers so that it is quick, then measures the
 * best one properly. Null when the way it came is good enough.
 */
export function betterSide(mesh: Mesh, profile: Profile, material: Material, now: Part): Better | null {
  const upright = fits(now.size, profile);
  const rough = { ...profile, layer: Math.max(0.4, profile.layer * 2), firstLayer: Math.max(0.4, profile.layer * 2) };
  /** One gram of plastic costs about the same as two minutes of printer. */
  const cost = ({ part, support, seconds }: Estimate) => (part + support) * 120 + seconds;
  let best: { turn: Turn; cost: number } | undefined;
  let mine = Infinity;
  for (const side of flatSides(mesh)) {
    const turn = layDown(side);
    const other = turned(mesh, turn);
    if (!fits(other.high.map((high, axis) => high - other.low[axis]!), profile)) continue;
    const { totals } = new Slicer(other, rough, material, FITTED.time, false).run(0);
    // Without a base, it falls.
    const score = cost(estimate(totals, rough, material)) * (totals.touches < 20 ? 1.5 : 1);
    if (turn === UPRIGHT) mine = score;
    if (!best || score < best.cost) best = { turn, cost: score };
  }
  if (!best || best.turn === UPRIGHT || (upright && best.cost > mine * 0.93)) return null;
  const { totals } = new Slicer(turned(mesh, best.turn), profile, material, FITTED.time).run(0);
  const found = estimate(totals, profile, material);
  return upright && cost(found) > cost(now.estimate) * 0.95 ? null : { turn: best.turn, estimate: found };
}
