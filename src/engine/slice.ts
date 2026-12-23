/**
 * Cuts the part in layers, the way a slicer does, but only measures them. Each layer becomes
 * outlines (for the walls and the time they take) and a grid of bits (for what is inside, what is
 * solid, what hangs in the air and what is too thin).
 */
import type { Mesh } from './mesh';
import type { Material, Profile } from './profile';

export interface Filling { area: number; length: number; lines: number; time: number }

/** What each layer spends, added up. Areas in mm², lengths in mm, times in s. */
export interface Totals {
  layers: number;
  /** Height that was really cut. */
  height: number;
  area: number;
  outer: { length: number; area: number; time: number; loops: number };
  inner: { area: number; time: number };
  gap: { area: number };
  /** Lines that fill something: their length, how many, and the time without the extras. */
  first: Filling;
  solid: Filling;
  top: Filling;
  /** Solid layers over the grid inside the part: slower, and with thicker lines. */
  over: Filling;
  /** Solid layers over the air, or over a support. */
  bridge: Filling;
  sparse: Filling;
  support: { contact: number; column: number; layers: number };
  /** Regions that are filled, over all layers: the head goes up and moves between them. */
  regions: number;
  /** Time that layers had to wait to cool down. */
  cooling: number;
  /** Area of the first layer. */
  touches: number;
  /** Area too thin for the nozzle, over all layers. */
  thin: number;
  /** Area printed in one line, over all layers. */
  weak: number;
  /** Pieces of a layer that start in the air. */
  floating: number;
  /** Outlines that did not close. */
  broken: number;
  time: number;
}

export interface Marks {
  /** x, y, z of places to show, three numbers each. */
  support: number[];
  thin: number[];
  floating: number[];
}

export interface Sliced { totals: Totals; marks: Marks; cell: number }

/** What was learned by comparing with a real slicer. The first ones multiply the times that come from the speeds of the printer. */
export interface TimeFit {
  outer: number; inner: number; first: number; solid: number; top: number; over: number; bridge: number; sparse: number;
  /** Seconds for each mm² of gaps between walls, line of the grid or of the top, outline, region that is filled, and layer. */
  gap: number; line: number; loop: number; region: number; layer: number;
}
export const PLAIN: TimeFit = { outer: 1, inner: 1, first: 1, solid: 1, top: 1, over: 1, bridge: 1, sparse: 1, gap: 0, line: 0, loop: 0, region: 0, layer: 0 };

/** Regions smaller than this (mm²) are filled whole, without the grid. */
const SMALL = 15;

export const lineArea = (width: number, height: number) => (width - height * (1 - Math.PI / 4)) * height;

/** Number of ones in a word. */
const ones = (v: number) => {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

/** A layer as a grid: one bit for each cell. */
type Bits = Uint32Array;

export class Slicer {
  readonly cell: number;
  /** The walls are this many cells deep. */
  private readonly deep: number;
  private readonly wide: number;
  private readonly tall: number;
  private readonly words: number;
  private readonly x0: number;
  private readonly y0: number;
  private readonly spare: Bits[] = [];

  constructor(private readonly mesh: Mesh, private readonly profile: Profile, private readonly material: Material, private readonly fit: TimeFit, fine: boolean | 'finest' = true) {
    const { outerWidth, innerWidth, layer } = profile;
    const round = layer * (1 - Math.PI / 4);
    /** From the surface to where the filling starts. */
    const walls = outerWidth / 2 + (outerWidth - round + (innerWidth - round)) / 2 + (innerWidth - round) / 2;
    const x = mesh.high[0] - mesh.low[0], y = mesh.high[1] - mesh.low[1];
    this.deep = fine === 'finest' ? 21 : fine && x * y < 300 * 300 ? 4 : 2;
    // Eleven of the finest cells are one line.
    this.cell = fine === 'finest' ? (outerWidth * 0.985) / 11 : walls / this.deep;
    this.wide = Math.ceil(x / this.cell) + 8;
    this.tall = Math.ceil(y / this.cell) + 8;
    this.words = Math.ceil(this.wide / 32) + 1;
    // Half a cell away from round numbers, because parts have many edges on them.
    this.x0 = mesh.low[0] - 4 * this.cell + 0.0137 * this.cell;
    this.y0 = mesh.low[1] - 4 * this.cell + 0.0173 * this.cell;
  }

  private take(): Bits {
    const bits = this.spare.pop();
    return bits ? bits.fill(0) : new Uint32Array(this.words * this.tall);
  }

  private count(bits: Bits): number {
    let sum = 0;
    for (let i = 0; i < bits.length; i++) if (bits[i]) sum += ones(bits[i]!);
    return sum;
  }

  /** How many separate runs there are in the rows and in the columns: the ends of the lines that fill it. */
  private runs(bits: Bits): number {
    const { words } = this;
    let sum = 0;
    for (let i = 0; i < bits.length; i++) {
      const word = bits[i]!;
      if (!word) continue;
      sum += ones(word & ~((word << 1) | (i % words ? bits[i - 1]! >>> 31 : 0)));
      sum += ones(word & ~(i >= words ? bits[i - words]! : 0));
    }
    return sum;
  }

  /** Cells whose whole neighbourhood is inside (or, with `grow`, cells near something inside). */
  private shrink(bits: Bits, radius: number, grow = false): Bits {
    const { words, tall } = this;
    const out = this.take();
    out.set(bits);
    const row = new Uint32Array(words);
    for (let dy = -radius; dy <= radius; dy++) {
      const reach = Math.floor(Math.sqrt(radius * radius - dy * dy + 0.01));
      for (let y = 0; y < tall; y++) {
        const from = (y + dy) * words, to = y * words;
        const inside = y + dy >= 0 && y + dy < tall;
        for (let i = 0; i < words; i++) {
          const word = inside ? bits[from + i]! : 0;
          let mixed = word;
          if (reach) {
            const before = inside && i ? bits[from + i - 1]! : 0, after = inside && i + 1 < words ? bits[from + i + 1]! : 0;
            for (let step = 1; step <= reach; step++) {
              const left = (word << step) | (before >>> (32 - step)), right = (word >>> step) | (after << (32 - step));
              mixed = grow ? mixed | left | right : mixed & left & right;
            }
          }
          row[i] = mixed;
        }
        for (let i = 0; i < words; i++) out[to + i] = grow ? out[to + i]! | row[i]! : out[to + i]! & row[i]!;
      }
    }
    return out;
  }

  /**
   * Counts the separate regions. The ones smaller than `least` (mm²) are taken out of the grid.
   * It goes row by row, joining each run of cells with the runs that it touches in the row before.
   */
  private regions(bits: Bits, least = 0): number {
    const { words, tall, cell } = this;
    const group: number[] = [], size: number[] = [], runs: number[] = [];
    const top = (at: number) => { while (group[at] !== at) at = group[at] = group[group[at]!]!; return at; };
    let before = 0, after = 0;
    for (let y = 0; y < tall; y++) {
      const now = runs.length;
      let other = before;
      for (let i = 0; i < words; i++) {
        let word = bits[y * words + i]!;
        while (word) {
          const low = 31 - Math.clz32(word & -word);
          const rest = ~(word >>> low);
          const many = Math.min(rest ? 31 - Math.clz32(rest & -rest) : 32, 32 - low);
          const from = (i << 5) + low, to = from + many;
          word = many === 32 ? 0 : word & ~(((1 << many) - 1) << low);
          const at = runs.length / 3 - 1;
          // A run that goes on from the word before.
          if (runs.length > now && runs[at * 3 + 2] === from) runs[at * 3 + 2] = to;
          else runs.push(y, from, to);
        }
      }
      for (let at = now; at < runs.length; at += 3) {
        const mine = at / 3;
        group[mine] = mine;
        size[mine] = runs[at + 2]! - runs[at + 1]!;
        while (other < after && runs[other + 2]! <= runs[at + 1]!) other += 3;
        for (let old = other; old < after && runs[old + 1]! < runs[at + 2]!; old += 3) {
          const a = top(old / 3), b = top(mine);
          if (a !== b) { group[b] = a; size[a]! += size[b]!; }
        }
      }
      before = now;
      after = runs.length;
    }
    let found = 0;
    for (let at = 0; at < group.length; at++) if (group[at] === at && size[at]! * cell * cell >= Math.max(least, 0.25)) found++;
    if (least) {
      for (let at = 0; at < group.length; at++) {
        if (size[top(at)]! * cell * cell >= least) continue;
        for (let x = runs[at * 3 + 1]!; x < runs[at * 3 + 2]!; x++) bits[runs[at * 3]! * words + (x >> 5)]! &= ~(1 << (x & 31));
      }
    }
    return found;
  }

  /** Fills the grid between the places where the outlines cross each row. The last bit of each number is the direction. */
  private fill(crossX: number[][]): Bits {
    const { words, tall } = this;
    const bits = this.take();
    for (let y = 0; y < tall; y++) {
      const row = crossX[y]!;
      if (row.length < 2) continue;
      if (row.length === 2) { if (row[0]! > row[1]!) row.reverse(); } else row.sort((a, b) => a - b);
      let depth = 0;
      for (let i = 0; i < row.length - 1; i++) {
        depth += row[i]! & 1 ? 1 : -1;
        if (!depth) continue;
        const from = row[i]! >> 1, to = row[i + 1]! >> 1;
        for (let x = from; x < to;) {
          const word = x >> 5, bit = x & 31, many = Math.min(32 - bit, to - x);
          bits[y * words + word]! |= (many === 32 ? 0xffffffff : ((1 << many) - 1) << bit) >>> 0;
          x += many;
        }
      }
    }
    return bits;
  }

  /**
   * One layer with cells of 0.04 mm: what is too thin for the nozzle to draw. The other grid is too
   * coarse to tell 0.3 mm from 0.5 mm.
   */
  private tooThin(z: number, into: number[], want: number): { lost: number; area: number } {
    const { mesh: { corners, faces }, tall, cell, x0, y0 } = this;
    const crossX: number[][] = Array.from({ length: tall }, () => []);
    for (let at = 0; at < faces.length; at += 3) {
      const tops = [0, 1, 2].map((i) => corners[faces[at + i]! * 3 + 2]! > z);
      if (tops[0] === tops[1] && tops[1] === tops[2]) continue;
      let inX = 0, inY = 0, outX = 0, outY = 0;
      for (let side = 0; side < 3; side++) {
        const a = faces[at + side]!, b = faces[at + ((side + 1) % 3)]!;
        const bUp = tops[(side + 1) % 3]!;
        if (tops[side] === bUp) continue;
        const [p, q] = a < b ? [a * 3, b * 3] : [b * 3, a * 3];
        const part = (z - corners[p + 2]!) / (corners[q + 2]! - corners[p + 2]!);
        const x = corners[p]! + part * (corners[q]! - corners[p]!), y = corners[p + 1]! + part * (corners[q + 1]! - corners[p + 1]!);
        if (bUp) { outX = x; outY = y; } else { inX = x; inY = y; }
      }
      const rowIn = (inY - y0) / cell - 0.5, rowOut = (outY - y0) / cell - 0.5;
      const high = Math.max(rowIn, rowOut), way = rowOut > rowIn ? 1 : 0;
      for (let row = Math.ceil(Math.min(rowIn, rowOut)); row < high; row++) {
        const x = inX + ((row - rowIn) / (rowOut - rowIn)) * (outX - inX);
        crossX[row]?.push(Math.max(0, Math.ceil((x - x0) / cell - 0.5)) * 2 + way);
      }
    }
    const bits = this.fill(crossX);
    // A circle as wide as a line goes everywhere it can. What it doesn't reach is lost.
    const radius = 5;
    const middle = this.shrink(bits, radius), drawn = this.shrink(middle, radius, true);
    const all = this.count(bits);
    for (let i = 0; i < bits.length; i++) bits[i]! &= ~drawn[i]!;
    // The circle also leaves a little of each corner. That is not a thin wall.
    const corner = this.shrink(bits, 2), walls = this.shrink(corner, 4, true);
    for (let i = 0; i < bits.length; i++) walls[i]! &= bits[i]!;
    const lost = this.count(walls) * cell * cell;
    this.note(into, walls, z, want);
    this.spare.push(bits, middle, drawn, corner, walls);
    return { lost, area: all * cell * cell };
  }

  /** What is left when squares of `side` cells can't get in. */
  private narrow(bits: Bits, side: number): Bits {
    const { words, tall } = this;
    // Corners where a whole square fits, then the squares themselves.
    const fits = this.take(), out = this.take();
    for (let y = 0; y + side <= tall; y++) {
      for (let i = 0; i < words; i++) {
        let all = 0xffffffff;
        for (let dy = 0; dy < side && all; dy++) {
          const at = (y + dy) * words + i;
          const word = bits[at]!, after = i + 1 < words ? bits[at + 1]! : 0;
          for (let dx = 0; dx < side; dx++) all &= dx ? (word >>> dx) | (after << (32 - dx)) : word;
        }
        fits[y * words + i] = all;
      }
    }
    for (let y = 0; y < tall; y++) {
      for (let i = 0; i < words; i++) {
        const word = bits[y * words + i]!;
        if (!word) continue;
        let covered = 0;
        for (let dy = 0; dy < side && y - dy >= 0; dy++) {
          const at = (y - dy) * words + i;
          const corner = fits[at]!, before = i ? fits[at - 1]! : 0;
          for (let dx = 0; dx < side; dx++) covered |= dx ? (corner << dx) | (before >>> (32 - dx)) : corner;
        }
        out[y * words + i] = word & ~covered;
      }
    }
    this.spare.push(fits);
    return out;
  }

  run(want = 6000): Sliced {
    const { mesh, profile, material, fit, cell, words, tall, x0, y0, deep } = this;
    const { corners, faces, beside } = mesh;
    const floor = mesh.low[2];
    const height = mesh.high[2] - floor;
    const { layer: thick } = profile;
    const total = Math.max(1, Math.round((height - profile.firstLayer) / thick) + 1);
    const cutAt = (layer: number) => floor + (layer ? profile.firstLayer + (layer - 0.5) * thick : profile.firstLayer / 2);
    const count = faces.length / 3;

    // The triangles, by the layer where each one starts.
    const lowest = new Float32Array(count), highest = new Float32Array(count);
    const first = new Int32Array(count);
    const starts = new Int32Array(total + 2);
    for (let face = 0; face < count; face++) {
      const a = corners[faces[face * 3]! * 3 + 2]!, b = corners[faces[face * 3 + 1]! * 3 + 2]!, c = corners[faces[face * 3 + 2]! * 3 + 2]!;
      lowest[face] = Math.min(a, b, c);
      highest[face] = Math.max(a, b, c);
      let layer = Math.max(0, Math.floor((lowest[face]! - floor - profile.firstLayer) / thick + 0.5));
      // A corner exactly at the height of the cut counts as under it, here and in the walk.
      while (layer < total && cutAt(layer) < Math.min(a, b, c)) layer++;
      first[face] = Math.min(layer, total);
      starts[first[face]! + 1]!++;
    }
    for (let i = 1; i < starts.length; i++) starts[i]! += starts[i - 1]!;
    const ordered = new Int32Array(count), next = starts.slice();
    for (let face = 0; face < count; face++) ordered[next[first[face]!]!++] = face;

    const nothing = (): Filling => ({ area: 0, length: 0, lines: 0, time: 0 });
    const totals: Totals = {
      layers: total, height: total * thick, area: 0,
      outer: { length: 0, area: 0, time: 0, loops: 0 }, inner: { area: 0, time: 0 }, gap: { area: 0 },
      first: nothing(), solid: nothing(), top: nothing(), over: nothing(), bridge: nothing(), sparse: nothing(),
      support: { contact: 0, column: 0, layers: 0 }, regions: 0, cooling: 0, touches: 0, thin: 0, weak: 0, floating: 0, broken: 0, time: 0,
    };
    const marks: Marks = { support: [], thin: [], floating: [] };
    const area = cell * cell;

    // For each row of the grid, where the outlines cross it.
    const crossX: number[][] = Array.from({ length: tall }, () => []);
    const visited = new Int32Array(count).fill(-1);
    let active: number[] = [];

    const melt = (width: number, speed: number) => Math.min(speed, material.melts / lineArea(width, thick));
    const outerSpeed = melt(profile.outerWidth, profile.speed.outer), innerSpeed = melt(profile.innerWidth, profile.speed.inner);

    // One outline, as points and the top speed of each piece.
    let px = new Float64Array(4096), py = new Float64Array(4096), cap = new Float64Array(4096), long = new Float64Array(4096), pace = new Float64Array(4096);
    let points = 0;
    const add = (x: number, y: number, speed: number) => {
      if (points + 2 > px.length) {
        const more = (old: Float64Array) => { const big = new Float64Array(old.length * 2); big.set(old); return big; };
        px = more(px); py = more(py); cap = more(cap); long = more(long); pace = more(pace);
      }
      px[points] = x;
      py[points] = y;
      cap[points++] = speed;
    };
    /** Seconds to go around the outline, braking in the corners. `cap[i]` is for the piece that ends in point `i`. */
    const around = (top: number, push: number, slow: boolean): number => {
      const jerk = profile.jerk;
      const limit = (i: number) => (slow ? Math.min(top, cap[i]!) : top);
      pace[0] = jerk;
      for (let i = 1; i < points; i++) {
        if (i === points - 1) { pace[i] = jerk; break; }
        const ax = (px[i]! - px[i - 1]!) / long[i]!, ay = (py[i]! - py[i - 1]!) / long[i]!;
        const bx = (px[i + 1]! - px[i]!) / long[i + 1]!, by = (py[i + 1]! - py[i]!) / long[i + 1]!;
        const turn = Math.max(Math.abs(ax - bx), Math.abs(ay - by));
        pace[i] = Math.min(limit(i), limit(i + 1), turn > 1e-6 ? jerk / turn : Infinity);
      }
      for (let i = 1; i < points; i++) pace[i] = Math.min(pace[i]!, Math.sqrt(pace[i - 1]! ** 2 + 2 * push * long[i]!));
      for (let i = points - 2; i >= 0; i--) pace[i] = Math.min(pace[i]!, Math.sqrt(pace[i + 1]! ** 2 + 2 * push * long[i + 1]!));
      let time = 0;
      for (let i = 1; i < points; i++) {
        const from = pace[i - 1]!, to = pace[i]!, speed = limit(i), length = long[i]!;
        const peak = Math.min(speed, Math.sqrt((from * from + to * to) / 2 + push * length));
        const ramp = (peak * peak - from * from + peak * peak - to * to) / (2 * push);
        time += (peak - from + peak - to) / push + Math.max(0, length - ramp) / peak;
      }
      return time;
    };
    const lines = (into: Filling, bits: Bits, width: number, density: number, speed: number, push: number): number => {
      const cells = this.count(bits);
      if (!cells) return 0;
      const spacing = (width - thick * (1 - Math.PI / 4)) / density;
      const length = (cells * area) / spacing;
      const many = Math.max(1, (this.runs(bits) * cell) / Math.SQRT2 / spacing);
      const each = length / many;
      // Each line starts and ends almost stopped.
      const time = many * (each > (speed * speed) / push ? each / speed + speed / push : 2 * Math.sqrt(each / push));
      into.area += cells * area;
      into.length += length;
      into.lines += many;
      into.time += time;
      return time;
    };

    /** The layers above, waiting: what is solid in a layer depends on them. */
    interface Waiting { layer: number; bits: Bits; filled: Bits; time: number; wall: number; moves: number }
    const queue: Waiting[] = [];
    const below: { bits: Bits; filled: Bits }[] = [];
    let grid: Bits = this.take();
    const empty = new Uint32Array(words * tall);
    const { speed, push } = profile;

    /** Now that the layers above are known, fill this one. */
    const finish = (one: Waiting) => {
      const { layer, bits, filled } = one;
      const isFirst = layer === 0;
      const above = queue.filter((other) => other.layer > layer).slice(0, profile.topLayers);
      const top = this.take(), bridge = this.take(), over = this.take(), solid = this.take(), sparse = this.take();
      const up = above[0]?.bits ?? empty, down = below[0]?.bits ?? empty;
      for (let i = 0; i < filled.length; i++) {
        const inside = filled[i]!;
        if (!inside) continue;
        let covered = above.length < profile.topLayers ? 0 : 0xffffffff;
        for (const other of above) covered &= other.filled[i]!;
        let held = below.length < profile.bottomLayers ? 0 : 0xffffffff;
        for (const other of below) held &= other.filled[i]!;
        const seen = inside & ~up[i]!;
        const hangs = isFirst ? 0 : inside & ~down[i]! & ~seen;
        top[i] = seen;
        bridge[i] = hangs;
        // What is under or over the walls of the layers near this one is solid too: a slope needs it.
        solid[i] = inside & ~(covered & held);
      }
      const slivers = this.narrow(solid, deep === 4 ? 3 : 2);
      for (let i = 0; i < filled.length; i++) sparse[i] = filled[i]! & ~(solid[i]! & ~slivers[i]!) & ~top[i]! & ~bridge[i]!;
      this.spare.push(slivers);
      let regions = this.regions(sparse, profile.infill < 0.999 ? SMALL : Infinity);
      for (let i = 0; i < filled.length; i++) {
        const rest = filled[i]! & ~sparse[i]! & ~top[i]! & ~bridge[i]!;
        over[i] = rest & grid[i]!;
        solid[i] = rest & ~grid[i]!;
      }
      for (const bits of [top, bridge, over, solid]) regions += this.regions(bits);
      totals.regions += regions;
      const limited = (width: number, value: number) => (isFirst ? Math.min(melt(width, value), speed.firstInfill) : melt(width, value));
      const force = isFirst ? push.first : push.normal;
      let time = one.time + regions * fit.region;
      time += fit.over * lines(totals.over, over, profile.solidWidth, 1, speed.bridge, force);
      const { top: tops, sparse: grids } = totals, linesBefore = tops.lines + grids.lines;
      const drawn = () => totals.first.length + totals.solid.length + tops.length + totals.over.length + totals.bridge.length + grids.length;
      const drawnBefore = drawn();
      time += fit.top * lines(totals.top, top, profile.solidWidth, 1, limited(profile.solidWidth, speed.top), isFirst ? push.first : push.top);
      time += fit.bridge * lines(totals.bridge, bridge, profile.solidWidth, 1, speed.bridge, force);
      time += (isFirst ? fit.first : fit.solid) * lines(isFirst ? totals.first : totals.solid, solid, isFirst ? 0.5 : profile.solidWidth, 1, limited(profile.solidWidth, speed.solid), force);
      // Lines in two directions, half of the plastic in each.
      time += fit.sparse * lines(totals.sparse, sparse, profile.sparseWidth, profile.infill, limited(profile.sparseWidth, speed.sparse), force);
      time += (tops.lines + grids.lines - linesBefore) * fit.line;
      if (time < material.shortestLayer && time > 0) {
        const slowest = one.moves + regions * fit.region + (one.wall + drawn() - drawnBefore) / material.slowest;
        const waits = Math.max(time, Math.min(material.shortestLayer, slowest)) - time;
        totals.cooling += waits;
        time += waits;
      }
      totals.time += time;
      this.spare.push(top, bridge, over, solid, grid);
      grid = sparse;
      below.unshift({ bits, filled });
      if (below.length > profile.bottomLayers) {
        const old = below.pop()!;
        this.spare.push(old.bits, old.filled);
      }
    };

    /** Where the last solid part under each empty cell ends, to know how tall a support is. */
    const suspects: { z: number; maybe: number }[] = [];
    const roof = new Int32Array(words * 32 * tall).fill(-1);
    let last: Bits = empty;
    let lastOwn: Bits | undefined;
    const hangsBy = Math.max(1, Math.round(thick / Math.tan(Math.PI / 6) / cell));

    for (let layer = 0; layer < total; layer++) {
      const z = cutAt(layer);
      active = active.filter((face) => highest[face]! > z);
      for (let i = starts[layer]!; i < starts[layer + 1]!; i++) if (highest[ordered[i]!]! > z) active.push(ordered[i]!);
      for (const row of crossX) row.length = 0;
      let wallTime = 0, wallLength = 0, loops = 0, innerTime = 0;

      for (const begin of active) {
        if (visited[begin] === layer) continue;
        points = 0;
        let face = begin, closed = false;
        let fromX = 0, fromY = 0, keptX = 0, keptY = 0, drift = 0;
        for (let guard = 0; guard <= active.length; guard++) {
          visited[face] = layer;
          // Where the outline comes in and goes out of this triangle.
          let out = -1, inX = 0, inY = 0, outX = 0, outY = 0;
          for (let side = 0; side < 3; side++) {
            const a = faces[face * 3 + side]!, b = faces[face * 3 + (side === 2 ? 0 : side + 1)]!;
            const aUp = corners[a * 3 + 2]! > z, bUp = corners[b * 3 + 2]! > z;
            if (aUp === bUp) continue;
            // Always from the same end, so that the two triangles of a side find the same point.
            const [p, q] = a < b ? [a * 3, b * 3] : [b * 3, a * 3];
            const part = (z - corners[p + 2]!) / (corners[q + 2]! - corners[p + 2]!);
            const x = corners[p]! + part * (corners[q]! - corners[p]!), y = corners[p + 1]! + part * (corners[q + 1]! - corners[p + 1]!);
            if (bUp) { out = side; outX = x; outY = y; } else { inX = x; inY = y; }
          }
          if (out < 0) break;

          // Mark the rows of the grid that this piece crosses.
          const rowIn = (inY - y0) / cell - 0.5, rowOut = (outY - y0) / cell - 0.5;
          if (rowIn !== rowOut) {
            const low = Math.min(rowIn, rowOut), high = Math.max(rowIn, rowOut);
            const way = rowOut > rowIn ? 1 : 0;
            for (let row = Math.ceil(low); row < high; row++) {
              const x = inX + ((row - rowIn) / (rowOut - rowIn)) * (outX - inX);
              // The direction travels in the last bit.
              crossX[row]?.push(Math.max(0, Math.ceil((x - x0) / cell - 0.5)) * 2 + way);
            }
          }

          // How far this wall leans over the one below.
          const a = faces[face * 3]! * 3, b = faces[face * 3 + 1]! * 3, c = faces[face * 3 + 2]! * 3;
          const ux = corners[b]! - corners[a]!, uy = corners[b + 1]! - corners[a + 1]!, uz = corners[b + 2]! - corners[a + 2]!;
          const vx = corners[c]! - corners[a]!, vy = corners[c + 1]! - corners[a + 1]!, vz = corners[c + 2]! - corners[a + 2]!;
          const nz = ux * vy - uy * vx;
          let most = outerSpeed;
          if (nz < 0 && layer) {
            const leans = (-nz / Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz)) * thick / profile.outerWidth;
            for (const [over, slower] of profile.overhang) if (leans >= over) most = Math.min(most, slower);
          }
          if (!points) { add(inX, inY, most); fromX = keptX = inX; fromY = keptY = inY; }
          const length = Math.hypot(outX - fromX, outY - fromY);
          wallLength += length;
          // Points that hardly move the line are left out, as slicers do.
          const chordX = outX - keptX, chordY = outY - keptY, chord = Math.hypot(chordX, chordY);
          const off = chord > 1e-9 ? Math.abs((fromX - keptX) * chordY - (fromY - keptY) * chordX) / chord : Math.hypot(fromX - keptX, fromY - keptY);
          drift += off;
          if (points > 1 && drift < 0.012 && cap[points - 1] === most) points--;
          else { drift = 0; keptX = fromX; keptY = fromY; }
          add(outX, outY, most);
          fromX = outX;
          fromY = outY;

          const other = beside[face * 3 + out]!;
          if (other === begin) { closed = true; break; }
          if (other < 0 || visited[other] === layer) break;
          face = other;
        }
        if (!closed) totals.broken++;
        // Leave out the pieces without length.
        let kept = 1;
        for (let i = 1; i < points; i++) {
          const length = Math.hypot(px[i]! - px[kept - 1]!, py[i]! - py[kept - 1]!);
          if (length < 1e-6) continue;
          px[kept] = px[i]!;
          py[kept] = py[i]!;
          cap[kept] = cap[i]!;
          long[kept++] = length;
        }
        points = kept;
        if (points < 3) continue;
        loops++;
        if (layer) {
          wallTime += around(outerSpeed, push.outer, true);
          innerTime += around(innerSpeed, push.normal, true);
        } else {
          wallTime += around(speed.first, push.first, false);
          innerTime += around(speed.first, push.first, false);
        }
      }

      const bits = this.fill(crossX);
      const cells = this.count(bits);
      totals.area += cells * area;
      if (!layer) totals.touches = cells * area;

      // Walls: the outer line, the inner line, and what is left between them.
      const one = this.shrink(bits, deep / 2), filled = this.shrink(bits, deep);
      const outerArea = (cells - this.count(one)) * area, bothArea = this.count(one) * area - this.count(filled) * area;
      const roomy = this.narrow(one, deep / 2 + 1);
      // Between two walls there may be room for less than a line of filling: that is a gap too.
      const between = this.narrow(filled, deep);
      const gapArea = (this.count(roomy) + this.count(between)) * area;
      for (let i = 0; i < filled.length; i++) filled[i]! &= ~between[i]!;
      const wallGap = this.count(roomy) * area;
      this.spare.push(roomy, between, one);
      const innerSpacing = profile.innerWidth - thick * (1 - Math.PI / 4);
      const innerPart = wallLength ? Math.min(1, Math.max(0, bothArea - wallGap) / (wallLength * innerSpacing)) : 0;
      totals.outer.length += wallLength;
      totals.outer.area += outerArea;
      totals.outer.time += wallTime;
      totals.outer.loops += loops;
      totals.inner.area += Math.max(0, bothArea - wallGap);
      totals.inner.time += innerTime * innerPart;
      totals.gap.area += gapArea;
      const wallSeconds = wallTime * fit.outer + innerTime * innerPart * fit.inner + gapArea * fit.gap + loops * fit.loop + fit.layer;

      if (deep === 4 && cells) {
        const thin = this.narrow(bits, 3);
        const maybe = this.count(thin) * area;
        if (maybe > 0.5 && maybe > cells * area * 0.003) suspects.push({ z, maybe });
        this.spare.push(thin);
        const weak = this.narrow(bits, 4);
        totals.weak += this.count(weak) * area;
        this.spare.push(weak);
      }

      // What has nothing under it.
      if (layer) {
        const wider = this.shrink(last, hangsBy, true);
        let any = 0;
        for (let i = 0; i < bits.length; i++) any |= wider[i] = bits[i]! & ~wider[i]!;
        if (any) {
          const specks = this.narrow(wider, 2);
          let hanging = 0;
          for (let i = 0; i < bits.length; i++) hanging += ones(wider[i]! &= ~specks[i]!);
          this.spare.push(specks);
          if (hanging) {
            totals.support.contact += hanging * area;
            this.note(marks.support, wider, z - thick / 2, want);
            for (let i = 0; i < wider.length; i++) {
              for (let word = wider[i]!; word; word &= word - 1) {
                const bit = 31 - Math.clz32(word & -word);
                totals.support.column += (layer - 1 - roof[(i << 5) + bit]!) * thick * area;
              }
            }
            totals.floating += this.islands(bits, wider, last, z, marks.floating);
          }
        }
        this.spare.push(wider);
      }
      for (let i = 0; i < bits.length; i++) for (let word = last[i]! & ~bits[i]!; word; word &= word - 1) roof[(i << 5) + 31 - Math.clz32(word & -word)] = layer - 1;
      if (lastOwn) this.spare.push(lastOwn);
      lastOwn = this.take();
      lastOwn.set(bits);
      last = lastOwn;

      queue.push({ layer, bits, filled, time: wallSeconds, wall: wallLength * (1 + innerPart), moves: loops * fit.loop + fit.layer });
      if (queue.length > profile.topLayers) finish(queue.shift()!);
    }
    while (queue.length) finish(queue.shift()!);
    if (suspects.length && want) {
      // Some of the layers, far apart, speak for the others.
      const finest = new Slicer(mesh, profile, material, fit, 'finest');
      const step = Math.max(1, suspects.length / 8);
      let looked = 0, lost = 0;
      for (let at = step / 2; at < suspects.length; at += step) {
        const { z, maybe } = suspects[Math.floor(at)]!;
        looked += maybe;
        lost += finest.tooThin(z, marks.thin, want).lost;
      }
      totals.thin = (lost / looked) * suspects.reduce((sum, { maybe }) => sum + maybe, 0);
    }
    return { totals, marks, cell };
  }

  /** Keeps some of the cells of a layer to show on the model: all of them would be too many. */
  private note(into: number[], bits: Bits, z: number, want: number): void {
    if (!want) return;
    const { words, cell, x0, y0 } = this;
    for (let i = 0; i < bits.length; i++) {
      for (let word = bits[i]!; word; word &= word - 1) {
        const x = ((i % words) << 5) + 31 - Math.clz32(word & -word), y = Math.floor(i / words);
        if ((x + y) & 1) continue;
        into.push(x0 + (x + 0.5) * cell, y0 + (y + 0.5) * cell, z);
      }
    }
    // When there are too many, one of each two goes.
    while (into.length > want * 6) {
      let to = 0;
      for (let from = 0; from < into.length; from += 6) for (let i = 0; i < 3; i++) into[to++] = into[from + i]!;
      into.length = to;
    }
  }

  /** Pieces of this layer that touch nothing below them. */
  private islands(bits: Bits, hanging: Bits, last: Bits, z: number, into: number[]): number {
    const { words, tall, cell, x0, y0 } = this;
    const has = (from: Bits, x: number, y: number) => x >= 0 && y >= 0 && y < tall && x < words * 32 && (from[y * words + (x >> 5)]! >>> (x & 31)) & 1;
    const left = this.take();
    left.set(hanging);
    let found = 0;
    for (let i = 0; i < left.length; i++) {
      while (left[i]) {
        const x = ((i % words) << 5) + 31 - Math.clz32(left[i]! & -left[i]!), y = Math.floor(i / words);
        // Walk over the piece, stopping as soon as it touches the layer below.
        const seen = new Set<number>([y * words * 32 + x]);
        const todo = [[x, y] as const];
        let touches = false, sumX = 0, sumY = 0;
        while (todo.length) {
          const [cx, cy] = todo.pop()!;
          left[cy * words + (cx >> 5)]! &= ~(1 << (cx & 31));
          if (has(last, cx, cy)) { touches = true; break; }
          sumX += cx;
          sumY += cy;
          for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]] as const) {
            const key = ny * words * 32 + nx;
            if (!seen.has(key) && has(bits, nx, ny)) { seen.add(key); todo.push([nx, ny]); }
          }
        }
        if (touches) {
          // The rest of the piece that hangs is the same piece.
          for (const key of seen) left[Math.floor(key / 32)]! &= ~(1 << (key & 31));
          continue;
        }
        if (seen.size * cell * cell < 0.3) continue;
        found++;
        if (into.length < 600) into.push(x0 + (sumX / seen.size + 0.5) * cell, y0 + (sumY / seen.size + 0.5) * cell, z);
      }
    }
    this.spare.push(left);
    return found;
  }
}
