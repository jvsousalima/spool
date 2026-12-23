import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { betterSide, inspect } from '../src/engine/inspect';
import { weld } from '../src/engine/mesh';
import { A1, MATERIALS, QUALITIES } from '../src/engine/profile';
import { NotReadable, read } from '../src/engine/read';
import { PLAIN, Slicer } from '../src/engine/slice';
import { box, circle, extrude, SAMPLES, stl } from '../src/page/samples';

const { PLA } = MATERIALS;
const mesh = (list: number[]) => weld(read('part.stl', stl(list)));
const cut = (list: number[]) => new Slicer(mesh(list), A1, PLA, PLAIN).run().totals;
const kinds = (list: number[]) => inspect(mesh(list), A1, PLA).troubles.map(({ kind }) => kind);

describe('reading files', () => {
  const cube = box(20, 20, 20);
  it('reads binary STL', () => {
    const { volume, open, tangled, pieces, low, high } = mesh(cube);
    expect(volume).toBeCloseTo(8000, 1);
    expect([open, tangled, pieces]).toEqual([0, 0, 1]);
    expect(high.map((value, i) => value - low[i]!)).toEqual([20, 20, 20]);
  });
  it('reads text STL, and binary STL that begins with "solid"', () => {
    const facets = Array.from({ length: cube.length / 9 }, (_, i) => `facet normal 0 0 0\nouter loop\n${[0, 3, 6].map((at) => `vertex ${cube.slice(i * 9 + at, i * 9 + at + 3).join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n');
    expect(weld(read('a.stl', strToU8(`solid cube\n${facets}\nendsolid`))).volume).toBeCloseTo(8000);
    const binary = stl(cube);
    binary.set(strToU8('solid from some program'));
    expect(weld(read('a.stl', binary)).volume).toBeCloseTo(8000, 1);
  });
  it('reads OBJ with square faces and negative numbers', () => {
    const obj = 'v 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nv 0 0 10\nv 10 0 10\nv 10 10 10\nv 0 10 10\nf 4/1 3/2 2/3 1/4\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf -6 -5 -1 -2\nf 4 1 5 8\n';
    const { volume, open } = weld(read('a.obj', strToU8(obj)));
    expect(volume).toBeCloseTo(1000);
    expect(open).toBe(0);
  });
  it('reads 3MF with units, pieces inside pieces and places', () => {
    const corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
    const faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const model = `<?xml version="1.0"?><model unit="centimeter" xmlns="x"><resources><object id="1" type="model"><mesh><vertices>${corners.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${faces.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh></object><object id="2" type="model"><components><component objectid="1"/><component objectid="1" transform="2 0 0 0 1 0 0 0 1 3 0 0"/></components></object></resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 5"/></build></model>`;
    const part = weld(read('a.3mf', zipSync({ '3D/3dmodel.model': strToU8(model) })));
    expect(part.volume).toBeCloseTo(3000);
    expect([...part.low, ...part.high]).toEqual([0, 0, 50, 50, 10, 60]);
    expect(part.pieces).toBe(2);
  });
  it('says what is wrong with files it can not use', () => {
    for (const [name, bytes, says] of [['a.step', strToU8('ISO-10303-21;'), /CAD/], ['a.stl', stl(cube).slice(0, 300), /cut short/], ['a.stl', strToU8('hello'), /not a 3D file/], ['a.zip', zipSync({ 'a.txt': strToU8('x') }), /not a 3MF/], ['a.stl', new Uint8Array(), /not a 3D file/], ['a.stl', strToU8('solid x\nfacet\nendsolid'), /no solid shape/]] as const) {
      expect(() => read(name, bytes)).toThrow(says);
      expect(() => read(name, bytes)).toThrow(NotReadable);
    }
  });
  it('turns parts that are inside out', () => {
    const inside = [];
    for (let i = 0; i < cube.length; i += 9) inside.push(...cube.slice(i, i + 3), ...cube.slice(i + 6, i + 9), ...cube.slice(i + 3, i + 6));
    expect(mesh(inside).volume).toBeCloseTo(8000, 1);
    expect(cut(inside).area).toBeCloseTo(cut(cube).area, 0);
  });
});

describe('cutting in layers', () => {
  it('measures a box', () => {
    const t = cut(box(40, 30, 10));
    expect(t.layers).toBe(50);
    expect(t.area / 50).toBeCloseTo(1200, -1);
    expect(t.outer.length / 50).toBeCloseTo(140, 0);
    expect(t.touches).toBeGreaterThan(1180);
    expect(t.broken).toBe(0);
    // Two walls of 0.8 mm all around, 3 solid layers under and 5 on top, and the grid in the other 42.
    const inside = (40 - 1.61) * (30 - 1.61);
    expect(t.sparse.area / 42 / inside).toBeCloseTo(1, 1);
    expect((t.first.area + t.solid.area + t.top.area + t.over.area) / 8 / inside).toBeCloseTo(1, 1);
  });
  it('takes holes out, and counts pieces that cross only once', () => {
    const plate = cut(extrude([[0, 0], [40, 0], [40, 40], [0, 40]], [circle(20, 20, 10)], 4));
    expect(Math.abs(plate.area / plate.layers / (1600 - Math.PI * 100) - 1)).toBeLessThan(0.01);
    const crossed = cut([...box(20, 20, 10), ...box(20, 20, 10, [10, 0, 0])]);
    expect(crossed.area / crossed.layers).toBeCloseTo(600, -1);
  });
  it('loses no layer when corners are exactly at the height of a cut', () => {
    const { area, layers, floating, broken } = cut([...box(20, 20, 9.5), ...box(20, 20, 10.5, [0, 0, 9.5])]);
    expect(area / layers).toBeCloseTo(400, -1);
    expect([floating, broken]).toEqual([0, 0]);
    const pot = SAMPLES[1].make().map((value, i) => (i % 3 === 2 ? Math.round(value * 2) / 2 : value));
    expect(cut(pot).floating).toBe(0);
  });
  it('finds what hangs, how high it is, and what starts in the air', () => {
    const table = cut([...box(4, 20, 20), ...box(30, 20, 4, [0, 0, 20])]);
    expect(table.support.contact).toBeCloseTo(26 * 20, -2);
    expect(table.support.column / table.support.contact).toBeCloseTo(20, 0);
    expect(table.floating).toBe(0);
    expect(cut([...box(20, 20, 5), ...box(5, 5, 5, [30, 0, 8])]).floating).toBe(1);
  });
  it('a slope of 45 degrees holds itself', () => {
    const slope = extrude([[0, 0], [20, 0], [40, 20], [20, 20]], [], 20);
    for (let i = 0; i < slope.length; i += 3) [slope[i + 1], slope[i + 2]] = [-slope[i + 2]!, slope[i + 1]!];
    expect(cut(slope).support.contact).toBe(0);
  });
});

describe('finding trouble', () => {
  it('a good part has none', () => expect(kinds(box(40, 30, 10))).toEqual([]));
  it('finds each kind', () => {
    expect(kinds(box(300, 300, 10))).toEqual(['size']);
    expect(kinds(box(0.8, 0.4, 0.4))).toContain('units');
    expect(kinds(box(40, 30, 10).slice(9))).toContain('holes');
    expect(kinds([...box(20, 20, 2), ...box(0.3, 20, 30, [10, 0, 0])])).toContain('thin');
    expect(kinds([...box(4, 20, 20), ...box(30, 20, 4, [0, 0, 20])])).toContain('support');
    expect(kinds([...box(20, 20, 5), ...box(8, 8, 5, [30, 0, 8])])).toEqual(expect.arrayContaining(['floating', 'pieces']));
    expect(kinds(box(6, 6, 100))).toContain('tall');
  });
  it('finds the walls that Bambu Studio leaves out: 0.40 mm is gone, 0.42 mm is printed', () => {
    const wall = (wide: number) => kinds([...box(30, 30, 1.1), ...box(wide, 28.28, 20, [10.07, 0.8, 1])]).includes('thin');
    expect([0.2, 0.3, 0.36, 0.4, 0.42, 0.45, 0.6].map(wall)).toEqual([true, true, true, true, false, false, false]);
  });
  it('a part that fits only when turned is not too big', () => expect(kinds(box(100, 256, 5))).not.toContain('size'));
  it('puts the hook on its side', () => {
    const hook = mesh(SAMPLES[0].make());
    const now = inspect(hook, A1, PLA);
    const better = betterSide(hook, A1, PLA, now)!;
    expect(better.estimate.support).toBeLessThan(now.estimate.support / 10);
    expect(better.estimate.seconds).toBeLessThan(now.estimate.seconds);
    expect(betterSide(mesh(SAMPLES[1].make()), A1, PLA, inspect(mesh(SAMPLES[1].make()), A1, PLA))).toBeNull();
  });
  it('the samples show what they say', () => {
    const [, planter, rocket] = SAMPLES.map(({ make }) => mesh(make()));
    expect([planter!.open, rocket!.open]).toEqual([0, 0]);
    expect(inspect(planter!, A1, PLA).troubles).toEqual([]);
    expect(inspect(rocket!, A1, PLA).troubles[0]!.kind).toBe('thin');
  });
});

it('thinner layers take longer, and PETG is slower than PLA', () => {
  const part = mesh(SAMPLES[1].make());
  const hours = (profile: typeof A1, material: typeof PLA) => inspect(part, profile, material).estimate.seconds;
  expect(hours(QUALITIES.fine, PLA)).toBeGreaterThan(hours(A1, PLA) * 1.2);
  expect(hours(QUALITIES.draft, PLA)).toBeLessThan(hours(A1, PLA));
  expect(hours(A1, MATERIALS.PETG as unknown as typeof PLA)).toBeGreaterThan(hours(A1, PLA));
});
