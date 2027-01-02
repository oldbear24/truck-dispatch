import type { Points } from '../ride/tiles';

/** A field of numbers over a tile, in small cells. It says quickly what lies at a place, and whether something is in the way. */
export class Grid {
  readonly cells: Uint8Array;
  readonly wide: number;

  constructor(readonly size: number, readonly cell: number) {
    this.wide = Math.ceil(size / cell);
    this.cells = new Uint8Array(this.wide * this.wide);
  }

  at(x: number, z: number): number {
    const [a, b] = [Math.floor(x / this.cell), Math.floor(z / this.cell)];
    return a < 0 || b < 0 || a >= this.wide || b >= this.wide ? 0 : this.cells[b * this.wide + a]!;
  }

  /** Everything inside of a shape. Its first ring is the border, the others are holes. */
  fill(rings: readonly Points[], value: number): void {
    const { cell, wide, cells } = this;
    let [top, bottom] = [Infinity, -Infinity];
    for (let i = 1; i < rings[0]!.length; i += 2) [top, bottom] = [Math.min(top, rings[0]![i]!), Math.max(bottom, rings[0]![i]!)];
    for (let b = Math.max(0, Math.floor(top / cell)); b <= Math.min(wide - 1, Math.floor(bottom / cell)); b++) {
      const z = (b + 0.5) * cell;
      const cuts: number[] = [];
      for (const ring of rings) {
        for (let i = 0, k = ring.length - 2; i < ring.length; k = i, i += 2) {
          const [az, bz] = [ring[i + 1]!, ring[k + 1]!];
          if (az > z !== bz > z) cuts.push(((ring[k]! - ring[i]!) * (z - az)) / (bz - az) + ring[i]!);
        }
      }
      cuts.sort((p, q) => p - q);
      for (let c = 0; c + 1 < cuts.length; c += 2) {
        const [from, to] = [Math.max(0, Math.round(cuts[c]! / cell)), Math.min(wide, Math.round(cuts[c + 1]! / cell))];
        if (to > from) cells.fill(value, b * wide + from, b * wide + to);
      }
    }
  }

  /** A line with a width. */
  line(points: Points, reach: number, value: number): void {
    for (let i = 2; i < points.length; i += 2) {
      const [ax, az, bx, bz] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
      // Only the cells in the box around a piece are looked at. Around a long slanted line, nearly all of them would be far away from it.
      const count = Math.max(1, Math.round(Math.min(Math.abs(bx - ax), Math.abs(bz - az)) / (reach * 2 + 30)));
      for (let n = 0; n < count; n++) this.piece(ax + ((bx - ax) * n) / count, az + ((bz - az) * n) / count, ax + ((bx - ax) * (n + 1)) / count, az + ((bz - az) * (n + 1)) / count, reach, value);
    }
  }

  private piece(ax: number, az: number, bx: number, bz: number, reach: number, value: number): void {
    const { cell, wide, cells } = this;
    const [dx, dz] = [bx - ax, bz - az];
    const long = dx * dx + dz * dz || 1;
    const [a0, a1] = [Math.max(0, Math.floor((Math.min(ax, bx) - reach) / cell)), Math.min(wide - 1, Math.floor((Math.max(ax, bx) + reach) / cell))];
    const [b0, b1] = [Math.max(0, Math.floor((Math.min(az, bz) - reach) / cell)), Math.min(wide - 1, Math.floor((Math.max(az, bz) + reach) / cell))];
    for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) {
      const [x, z] = [(a + 0.5) * cell - ax, (b + 0.5) * cell - az];
      const t = Math.max(0, Math.min(1, (x * dx + z * dz) / long));
      if ((x - dx * t) ** 2 + (z - dz * t) ** 2 < reach * reach) cells[b * wide + a] = value;
    }
  }

  /** Goes over a box that is turned, until something says no. The angle is that of its width, against the clock as seen from above. */
  every(x: number, z: number, turn: number, width: number, depth: number, isFine: (value: number) => boolean): boolean {
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const [nu, nv] = [Math.max(1, Math.ceil(width / this.cell)), Math.max(1, Math.ceil(depth / this.cell))];
    for (let i = 0; i <= nu; i++) for (let k = 0; k <= nv; k++) {
      const [u, v] = [(i / nu - 0.5) * width, (k / nv - 0.5) * depth];
      if (!isFine(this.at(x + u * cos + v * sin, z - u * sin + v * cos))) return false;
    }
    return true;
  }
}
