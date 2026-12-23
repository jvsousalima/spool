/** Parts drawn with code, for whoever doesn't have a file at hand. */
import { ShapeUtils, Vector2 } from 'three';

type Point = readonly [number, number];
const DOTS = 72;

/** A flat drawing, made `tall` millimetres thick. */
export function extrude(outline: Point[], holes: Point[][], tall: number, at: readonly [number, number, number] = [0, 0, 0]): number[] {
  const turn = (list: Point[], left: boolean) => { const points = list.map(([x, y]) => new Vector2(x, y)); return ShapeUtils.area(points) > 0 === left ? points : points.reverse(); };
  const rings = [turn(outline, true), ...holes.map((hole) => turn(hole, false))];
  const all = rings.flat();
  const out: number[] = [];
  const put = ({ x, y }: Vector2, z: number) => out.push(x + at[0], y + at[1], z + at[2]);
  for (const [a, b, c] of ShapeUtils.triangulateShape(rings[0]!, rings.slice(1)) as [number, number, number][]) {
    for (const i of [c, b, a]) put(all[i]!, 0);
    for (const i of [a, b, c]) put(all[i]!, tall);
  }
  for (const ring of rings) {
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      put(p, 0); put(q, 0); put(q, tall);
      put(p, 0); put(q, tall); put(p, tall);
    });
  }
  return out;
}

/** A drawing turned around the vertical axis: distance to the middle and height of each point, going up on the outside. */
export function lathe(profile: Point[]): number[] {
  const out: number[] = [];
  const put = ([far, z]: Point, step: number) => { const angle = ((step % DOTS) / DOTS) * Math.PI * 2; out.push(Math.cos(angle) * far, Math.sin(angle) * far, z); };
  profile.forEach((p, i) => {
    const q = profile[(i + 1) % profile.length]!;
    for (let step = 0; step < DOTS; step++) {
      if (p[0]) { put(p, step); put(p, step + 1); put(q, step); }
      if (q[0]) { put(p, step + 1); put(q, step + 1); put(q, step); }
    }
  });
  return out;
}

export const circle = (x: number, y: number, radius: number, dots = 40): Point[] => Array.from({ length: dots }, (_, i) => [x + Math.cos((i / dots) * 2 * Math.PI) * radius, y + Math.sin((i / dots) * 2 * Math.PI) * radius]);
export const box = (x: number, y: number, z: number, at: readonly [number, number, number] = [0, 0, 0]) => extrude([[0, 0], [x, 0], [x, y], [0, y]], [], z, at);
/** Stands a part up: what pointed to the back points up. */
export const stand = (list: number[]) => { const out = list.slice(); for (let i = 0; i < out.length; i += 3) [out[i + 1], out[i + 2]] = [-out[i + 2]!, out[i + 1]!]; return out; };
const arc = (x: number, y: number, radius: number, from: number, to: number, dots = 20): Point[] => Array.from({ length: dots + 1 }, (_, i) => { const angle = ((from + ((to - from) * i) / dots) * Math.PI) / 180; return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius]; });

/** Holds a headphone on the wall. It comes standing up, the worst way to print it. */
function hook(): number[] {
  const outline: Point[] = [[0, 0], ...arc(34, 0, 28, 180, 360), ...arc(65, 6, 3, 0, 180, 10), ...arc(34, 4, 25, 0, -180), [9, 4], [9, 70], ...arc(6, 70, 3, 0, 90, 8), [0, 73]];
  return stand(extrude(outline, [circle(4.5, 56, 1.6, 24), circle(4.5, 22, 1.6, 24)], 26));
}

/** Prints well as it is. */
function planter(): number[] {
  const outside = Array.from({ length: 25 }, (_, i): Point => { const up = i / 24; return [30 + 12 * Math.sin(up * 2.2) + 1.1 * Math.sin(up * 40), up * 78]; });
  const inside = outside.slice(1).map(([far, z]): Point => [far - 2.6, z]).reverse();
  const last = inside.at(-1)![0];
  return lathe([[0, 0], ...outside, [outside.at(-1)![0] - 2.6, 78], ...inside.slice(1), [last, 3.2], [0, 3.2]]);
}

/** The fins have 0.3 mm: the nozzle can't draw them. */
function rocket(): number[] {
  const body = lathe([[0, 0], [9, 0], [10, 4], [13, 22], [13.5, 48], [11, 70], [6, 88], [0, 98]]);
  const fin: Point[] = [[8, 0], [30, 0], [30, 8], [12, 40]];
  const fins = [0, 90, 180, 270].flatMap((angle) => {
    const flat = stand(extrude(fin, [], 0.3, [0, 0, -0.15]));
    const c = Math.cos((angle * Math.PI) / 180), s = Math.sin((angle * Math.PI) / 180);
    for (let i = 0; i < flat.length; i += 3) [flat[i], flat[i + 1]] = [flat[i]! * c - flat[i + 1]! * s, flat[i]! * s + flat[i + 1]! * c];
    return flat;
  });
  return [...body, ...fins];
}

interface Sample { file: [en: string, pt: string]; title: [en: string, pt: string]; make: () => number[] }
export const SAMPLES: [Sample, Sample, Sample] = [
  { file: ['headphone-hook.stl', 'gancho-de-fone.stl'], title: ['Headphone hook', 'Gancho para fone'], make: hook },
  { file: ['planter.stl', 'vaso.stl'], title: ['Planter', 'Vaso de planta'], make: planter },
  { file: ['rocket.stl', 'foguete.stl'], title: ['Rocket with paper fins', 'Foguete com asas de papel'], make: rocket },
];

export function stl(list: number[]): Uint8Array<ArrayBuffer> {
  const out = new DataView(new ArrayBuffer(84 + (list.length / 9) * 50));
  out.setUint32(80, list.length / 9, true);
  for (let i = 0; i < list.length; i++) out.setFloat32(96 + Math.floor(i / 9) * 50 + (i % 9) * 4, list[i]!, true);
  return new Uint8Array(out.buffer);
}
