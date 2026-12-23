/** Reads the 3D files that clients send: STL, 3MF and OBJ. */
import { strFromU8, unzipSync } from 'fflate';
import { t } from '../language';

/** Nine numbers for each triangle, in millimetres: x, y and z of its three corners. */
export type Triangles = Float32Array;

export class NotReadable extends Error {
  override name = 'NotReadable';
}

/** More than this freezes a phone. */
export const MOST_TRIANGLES = 3_000_000;

export function read(name: string, bytes: Uint8Array): Triangles {
  const triangles = parse(name, bytes);
  if (!triangles.length) throw new NotReadable(t('There is no solid shape in this file.', 'Não há nenhuma forma sólida neste arquivo.'));
  if (!triangles.every(Number.isFinite)) throw new NotReadable(t('This file is damaged: some of its corners have no position.', 'Este arquivo está danificado: alguns vértices não têm posição.'));
  return triangles;
}

function parse(name: string, bytes: Uint8Array): Triangles {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return read3mf(bytes);
  if (/\.obj$/i.test(name)) return readObj(text(bytes));
  if (/\.(step|stp|iges|igs|f3d|sldprt|ipt)$/i.test(name)) throw new NotReadable(t('This is a CAD drawing. Export it as STL or 3MF and send that file.', 'Este é um desenho de CAD. Exporte como STL ou 3MF e envie esse arquivo.'));
  if (/\.gcode$/i.test(name)) throw new NotReadable(t('This file is already sliced for a printer. Send the STL or 3MF that it came from.', 'Este arquivo já foi fatiado para uma impressora. Envie o STL ou 3MF de onde ele saiu.'));
  return readStl(bytes);
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

function limit(count: number): number {
  if (count > MOST_TRIANGLES) throw new NotReadable(`This file has ${(count / 1e6).toFixed(1)} million triangles. The limit is ${MOST_TRIANGLES / 1e6} million: export it with less detail.`);
  return count;
}

function readStl(bytes: Uint8Array): Triangles {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length >= 84 ? view.getUint32(80, true) : 0;
  // Some binary files also start with "solid", so the size decides.
  if (count && bytes.length >= 84 + count * 50 && !(bytes.length > 84 + count * 50 + 1024 && startsLikeText(bytes))) {
    const triangles = new Float32Array(limit(count) * 9);
    for (let triangle = 0, at = 96; triangle < count; triangle++, at += 50) {
      for (let i = 0; i < 9; i++) triangles[triangle * 9 + i] = view.getFloat32(at + i * 4, true);
    }
    return triangles;
  }
  if (!startsLikeText(bytes)) throw new NotReadable(count ? t('This STL is cut short: the download or the export did not finish.', 'Este STL está cortado: o download ou a exportação não terminou.') : t('This is not a 3D file that I know. Send an STL, a 3MF or an OBJ.', 'Não conheço este tipo de arquivo 3D. Envie um STL, um 3MF ou um OBJ.'));
  const corners = [...text(bytes).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)];
  limit(corners.length / 3);
  const triangles = new Float32Array(Math.floor(corners.length / 3) * 9);
  for (let i = 0; i < triangles.length; i++) triangles[i] = Number(corners[Math.floor(i / 3)]![(i % 3) + 1]);
  return triangles;
}

const startsLikeText = (bytes: Uint8Array) => /^\s*solid[\s\S]*facet/i.test(text(bytes.subarray(0, 2048)));

function readObj(source: string): Triangles {
  const corners: number[] = [];
  const triangles: number[] = [];
  for (const line of source.split('\n')) {
    const [kind, ...rest] = line.trim().split(/\s+/);
    if (kind === 'v') corners.push(Number(rest[0]), Number(rest[1]), Number(rest[2]));
    else if (kind === 'f') {
      const face = rest.map((corner) => {
        const index = parseInt(corner, 10);
        return (index < 0 ? corners.length / 3 + index : index - 1) * 3;
      });
      if (!face.every((at) => at >= 0 && at < corners.length)) throw new NotReadable(t('This OBJ is damaged: a face uses a corner that is not in the file.', 'Este OBJ está danificado: uma face usa um vértice que não está no arquivo.'));
      for (let i = 2; i < face.length; i++) for (const at of [face[0]!, face[i - 1]!, face[i]!]) triangles.push(corners[at]!, corners[at + 1]!, corners[at + 2]!);
      limit(triangles.length / 9);
    }
  }
  return Float32Array.from(triangles);
}

/** Four rows of three numbers, the way 3MF writes them. */
type Move = number[];
const STILL: Move = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const join = (first: Move, then: Move): Move => {
  const out: Move = [];
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 3; column++) {
      let sum = row === 3 ? then[9 + column]! : 0;
      for (let i = 0; i < 3; i++) sum += first[row * 3 + i]! * then[i * 3 + column]!;
      out.push(sum);
    }
  }
  return out;
};
const UNITS: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

const attributes = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)].map(([, name, value]) => [name!.replace(/^.*:/, ''), value!]));

/** What is unpacked must fit in memory: a small zip can hold gigabytes. */
const MOST_BYTES = 600e6;

function read3mf(bytes: Uint8Array): Triangles {
  let files: Record<string, Uint8Array>;
  let unpacked = 0;
  try {
    files = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        if (!/\.model$/i.test(name)) return false;
        unpacked += originalSize;
        if (unpacked > MOST_BYTES) throw new NotReadable(t('This 3MF is too big when unpacked.', 'Este 3MF fica grande demais quando aberto.'));
        return true;
      },
    });
  } catch (error) {
    if (error instanceof NotReadable) throw error;
    throw new NotReadable(t('This file is damaged: it could not be unpacked.', 'Este arquivo está danificado: não foi possível abrir.'));
  }
  const paths = Object.keys(files);
  if (!paths.length) throw new NotReadable(t('This zip is not a 3MF. Unpack it and send the 3D file that is inside.', 'Este zip não é um 3MF. Extraia e envie o arquivo 3D que está dentro.'));

  interface Thing { triangles?: Float32Array; parts: { path: string; id: string; move: Move }[] }
  const things = new Map<string, Thing>();
  const placed: { path: string; id: string; move: Move }[] = [];
  const moveOf = (written: string | undefined, size: number) => {
    const move = written?.trim().split(/\s+/).map(Number);
    return move?.length === 12 ? move.map((value, i) => (i > 8 ? value * size : value)) : STILL;
  };
  // The main file comes first: the others are only used through it.
  const main = paths.find((path) => /^\/?3D\/3dmodel\.model$/i.test(path)) ?? paths[0]!;
  for (const path of paths) {
    const xml = strFromU8(files[path]!);
    const size = UNITS[attributes(/<(?:\w+:)?model\b[^>]*>/.exec(xml)?.[0] ?? '').unit ?? 'millimeter'] ?? 1;
    const key = `/${path.replace(/^\//, '')}`;
    for (const [, tag, body] of xml.matchAll(/<(?:\w+:)?object\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?object>/g)) {
      const { id, type } = attributes(tag!);
      if (type === 'support' || type === 'other') continue;
      const thing: Thing = { parts: [] };
      const corners: number[] = [];
      for (const [corner] of body!.matchAll(/<(?:\w+:)?vertex\b[^>]*>/g)) {
        const { x, y, z } = attributes(corner);
        corners.push(Number(x) * size, Number(y) * size, Number(z) * size);
      }
      if (corners.length) {
        const list: number[] = [];
        for (const [triangle] of body!.matchAll(/<(?:\w+:)?triangle\b[^>]*>/g)) {
          const { v1, v2, v3 } = attributes(triangle);
          for (const corner of [v1, v2, v3]) for (let i = 0; i < 3; i++) list.push(corners[Number(corner) * 3 + i]!);
        }
        limit(list.length / 9);
        thing.triangles = Float32Array.from(list);
      }
      for (const [component] of body!.matchAll(/<(?:\w+:)?component\b[^>]*>/g)) {
        const { objectid, path: other, transform } = attributes(component);
        thing.parts.push({ path: other ?? key, id: objectid!, move: moveOf(transform, size) });
      }
      things.set(`${key}#${id}`, thing);
    }
    if (path !== main) continue;
    for (const [item] of xml.matchAll(/<(?:\w+:)?item\b[^>]*>/g)) {
      const { objectid, path: other, transform, printable } = attributes(item);
      if (printable !== '0') placed.push({ path: other ?? key, id: objectid!, move: moveOf(transform, size) });
    }
  }

  const pieces: Float32Array[] = [];
  let total = 0;
  const place = (path: string, id: string, move: Move, depth: number) => {
    const thing = things.get(`${path}#${id}`);
    if (!thing || depth > 8) return;
    if (thing.triangles) {
      const from = thing.triangles;
      total += from.length / 9;
      limit(total);
      const to = new Float32Array(from.length);
      for (let at = 0; at < from.length; at += 3) {
        for (let column = 0; column < 3; column++) to[at + column] = from[at]! * move[column]! + from[at + 1]! * move[3 + column]! + from[at + 2]! * move[6 + column]! + move[9 + column]!;
      }
      pieces.push(to);
    }
    for (const part of thing.parts) place(part.path, part.id, join(part.move, move), depth + 1);
  };
  for (const { path, id, move } of placed) place(path, id, move, 0);

  const triangles = new Float32Array(total * 9);
  let at = 0;
  for (const piece of pieces) {
    triangles.set(piece, at);
    at += piece.length;
  }
  return triangles;
}
