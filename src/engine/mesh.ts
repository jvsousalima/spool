/** Puts the triangles together: which ones touch, what is open, how many separate pieces there are. */
import type { Triangles } from './read';

export interface Mesh {
  /** Three coordinates for each corner, without repeating corners. */
  corners: Float64Array;
  /** Three corners for each triangle. */
  faces: Uint32Array;
  /** For each side of each triangle, the triangle on the other side, or -1. */
  beside: Int32Array;
  low: [number, number, number];
  high: [number, number, number];
  /** In mm³. */
  volume: number;
  /** Sides with nothing on the other side: the surface has a hole there. */
  open: number;
  /** Sides shared by triangles that face opposite ways, or by more than two triangles. */
  tangled: number;
  pieces: number;
}

/** Corners closer than this are the same corner. */
const SAME = 1e-4;

export function weld(triangles: Triangles): Mesh {
  const total = triangles.length / 9;
  const size = 1 << Math.ceil(Math.log2(total * 3 * 1.6 + 16));
  const table = new Int32Array(size).fill(-1);
  const corners = new Float64Array(total * 9);
  const keys = new Int32Array(total * 9);
  const index = new Uint32Array(total * 3);
  let many = 0;
  for (let at = 0; at < total * 3; at++) {
    const x = Math.round(triangles[at * 3]! / SAME), y = Math.round(triangles[at * 3 + 1]! / SAME), z = Math.round(triangles[at * 3 + 2]! / SAME);
    let slot = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
    slot = (slot ^ (slot >>> 15)) & (size - 1);
    for (;;) {
      const found = table[slot]!;
      if (found < 0) {
        table[slot] = many;
        for (let i = 0; i < 3; i++) corners[many * 3 + i] = triangles[at * 3 + i]!;
        keys[many * 3] = x;
        keys[many * 3 + 1] = y;
        keys[many * 3 + 2] = z;
        index[at] = many++;
        break;
      }
      if (keys[found * 3] === (x | 0) && keys[found * 3 + 1] === (y | 0) && keys[found * 3 + 2] === (z | 0)) {
        index[at] = found;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }

  // Triangles without area say nothing.
  let faces = new Uint32Array(total * 3);
  let kept = 0;
  for (let face = 0; face < total; face++) {
    const a = index[face * 3]!, b = index[face * 3 + 1]!, c = index[face * 3 + 2]!;
    if (a === b || b === c || c === a) continue;
    faces[kept++] = a;
    faces[kept++] = b;
    faces[kept++] = c;
  }
  faces = faces.slice(0, kept);
  const mesh: Mesh = { corners: corners.slice(0, many * 3), faces, beside: new Int32Array(kept).fill(-1), low: [0, 0, 0], high: [0, 0, 0], volume: volumeOf(corners, faces), open: 0, tangled: 0, pieces: 0 };
  if (mesh.volume < 0) {
    // Everything inside out: turn it.
    for (let at = 0; at < kept; at += 3) [faces[at + 1], faces[at + 2]] = [faces[at + 2]!, faces[at + 1]!];
    mesh.volume *= -1;
  }
  connect(mesh);
  measure(mesh);
  return mesh;
}

function volumeOf(p: Float64Array, faces: Uint32Array): number {
  let six = 0;
  for (let at = 0; at < faces.length; at += 3) {
    const a = faces[at]! * 3, b = faces[at + 1]! * 3, c = faces[at + 2]! * 3;
    six += p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) + p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return six / 6;
}

export function measure(mesh: Mesh): void {
  const low: Mesh['low'] = [Infinity, Infinity, Infinity], high: Mesh['high'] = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < mesh.corners.length; at++) {
    const value = mesh.corners[at]!, axis = at % 3;
    if (value < low[axis]!) low[axis] = value;
    if (value > high[axis]!) high[axis] = value;
  }
  mesh.low = low;
  mesh.high = high;
}

function connect(mesh: Mesh): void {
  const { faces, beside } = mesh;
  const sides = faces.length;
  const size = 1 << Math.ceil(Math.log2(sides * 1.6 + 16));
  const table = new Int32Array(size).fill(-1);
  const group = new Int32Array(sides / 3).map((_, i) => i);
  const top = (at: number): number => {
    while (group[at] !== at) at = group[at] = group[group[at]!]!;
    return at;
  };
  const start = (side: number) => faces[side]!;
  const end = (side: number) => faces[side % 3 === 2 ? side - 2 : side + 1]!;
  const slotOf = (a: number, b: number) => {
    const low = Math.min(a, b), high = Math.max(a, b);
    const mixed = (Math.imul(low, 73856093) ^ Math.imul(high, 19349663)) >>> 0;
    return (mixed ^ (mixed >>> 13)) & (size - 1);
  };
  /** How many triangles were seen on each side, kept at its first one. */
  const seen = new Uint8Array(sides);
  for (let side = 0; side < sides; side++) {
    const a = start(side), b = end(side);
    let slot = slotOf(a, b);
    for (;;) {
      const first = table[slot]!;
      if (first < 0) {
        table[slot] = side;
        seen[side] = 1;
        break;
      }
      const c = start(first), d = end(first);
      if ((c === a && d === b) || (c === b && d === a)) {
        const face = Math.floor(side / 3), other = Math.floor(first / 3);
        group[top(face)] = top(other);
        if (seen[first] === 1 && c === b) {
          beside[side] = other;
          beside[first] = face;
        } else mesh.tangled++;
        if (seen[first]! < 255) seen[first]!++;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  for (let side = 0; side < sides; side++) if (seen[side] === 1) mesh.open++;
  for (let face = 0; face < sides / 3; face++) if (top(face) === face) mesh.pieces++;
}

/** Nine numbers: where x, y and z go. */
export type Turn = readonly number[];
export const UPRIGHT: Turn = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** The turn that puts this side of the part on the table. */
export function layDown([x, y, z]: readonly number[]): Turn {
  // Turns `down` into (0, 0, -1) around the line between them.
  const long = Math.hypot(x!, y!, z!);
  const [a, b, c] = [-x! / long, -y! / long, -z! / long];
  if (c > 0.999999) return UPRIGHT;
  if (c < -0.999999) return [1, 0, 0, 0, -1, 0, 0, 0, -1];
  const k = 1 / (1 + c);
  return [1 - a * a * k, -a * b * k, -a, -a * b * k, 1 - b * b * k, -b, a, b, c];
}

export function turned(mesh: Mesh, turn: Turn): Mesh {
  if (turn === UPRIGHT) return mesh;
  const corners = new Float64Array(mesh.corners.length);
  for (let at = 0; at < corners.length; at += 3) {
    const x = mesh.corners[at]!, y = mesh.corners[at + 1]!, z = mesh.corners[at + 2]!;
    for (let row = 0; row < 3; row++) corners[at + row] = turn[row * 3]! * x + turn[row * 3 + 1]! * y + turn[row * 3 + 2]! * z;
  }
  const out = { ...mesh, corners };
  measure(out);
  return out;
}
