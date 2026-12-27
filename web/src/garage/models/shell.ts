import { arc, type Kit, type Look, type Point, turnOver, type Vec } from './kit';

/** The outline of a body at one height, seen from above. All heights of a shell have the same number of cuts. */
export interface Ring {
  y: number;
  front: number;
  back: number;
  /** Half of the width. */
  half: number;
  /** Where the sides are divided, from back to front. */
  cuts?: number[];
  /** How far the front corners are rounded: along the side, and along the front. */
  round?: Point;
}

/** Names the faces of a shell: 'back', 'side0' and so on from back to front, 'corner0' and so on to the middle, and 'front0' and so on across the front. */
export type Column = 'back' | `corner${number}` | `side${number}` | `front${number}`;

/** What a face is made of. Null leaves a hole. */
export type Skin = [colour: string, look?: Look] | { frame: [number, number, number, number] } | null;

interface Options {
  /** Steps of the rounded corners. */
  steps?: number;
  /** Where the front is divided, as parts of half of its width. */
  frontCuts?: number[];
  /** Colour of the walls inside. Without it the walls can only be seen from outside. */
  lining?: string;
  top?: Skin;
  bottom?: Skin;
}

/** The outside of a cab or van, made of rings from below to above. Tells where its surface is, so that other parts can sit on it. */
export class Shell {
  constructor(readonly rings: Ring[]) {}

  /** The outline at any height. */
  at(y: number): Required<Ring> {
    const { rings } = this;
    const above = Math.min(rings.length - 1, Math.max(1, rings.findIndex((r) => r.y >= y)));
    const [a, b] = [rings[above - 1]!, rings[above]!];
    const t = Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y || 1)));
    const mix = (p: number, q: number) => p + (q - p) * t;
    const round = (r: Ring) => r.round ?? [0.1, 0.1];
    return {
      y, front: mix(a.front, b.front), back: mix(a.back, b.back), half: mix(a.half, b.half),
      cuts: (a.cuts ?? []).map((c, i) => mix(c, b.cuts![i]!)), round: [mix(round(a)[0], round(b)[0]), mix(round(a)[1], round(b)[1])],
    };
  }

  /** A spot on the right side, a little outside of it. */
  side(x: number, y: number, out = 0.006): Vec {
    return [x, y, this.at(y).half + out];
  }

  /** A spot on the front. */
  front(y: number, z = 0, out = 0.006): Vec {
    return [this.at(y).front + out, y, z];
  }

  /** The X of the front at any height and Z, also where the corners are rounded. */
  frontAt(y: number, z: number): number {
    const { front, half, round: [along, across] } = this.at(y);
    const bent = Math.min(1, Math.max(0, (Math.abs(z) - (half - across)) / across));
    return front - along * (1 - Math.sqrt(1 - bent * bent));
  }

  /** How far the front leans back between two heights, in degrees. */
  lean(from: number, to: number): number {
    return (Math.atan2(this.at(from).front - this.at(to).front, to - from) * 180) / Math.PI;
  }

  /** The corners of a ring, from the back of the right side around the front to the back of the left side, with the faces between them. */
  private outline(ring: Ring, steps: number, frontCuts: number[]): { points: Vec[]; names: Column[] } {
    const { y, front, back, half, cuts = [], round: [along, across] = [0.1, 0.1] } = ring;
    const bend = arc([0, 0], 1, 90, 0, steps).map(([c, s]): Point => [front - along + c * along, half - across + s * across]);
    const right: Point[] = [[back, half], ...cuts.map((x): Point => [x, half]), ...bend];
    const across0 = half - across;
    const middle = frontCuts.map((part): Point => [front, part * across0]);
    const points = [...right, ...middle, ...right.toReversed().map(([x, z]): Point => [x, -z])].map(([x, z]): Vec => [x, y, z]);
    const sides = cuts.map((_, i): Column => `side${i}`);
    const corners = bend.slice(1).map((_, i): Column => `corner${i}`);
    const names: Column[] = [
      ...sides, `side${cuts.length}`, ...corners, ...[0, ...frontCuts].map((_, i): Column => `front${i}`),
      ...corners.toReversed(), `side${cuts.length}`, ...sides.toReversed(), 'back',
    ];
    return { points, names };
  }

  /** A thin trim around the shell between two heights, that sticks out a little. Only its outer side and its edges are built. */
  trim(b: Kit, [low, high]: Point, out: number, colour: string, look: Look, hasBack = false): void {
    if (b.isSmall) return;
    const line = (y: number, more: number): Vec[] => {
      const { front, back, half, round } = this.at(y);
      return this.outline({ y, front: front + more, back: back - (hasBack ? more : 0), half: half + more, round }, 4, []).points;
    };
    const [below, above, inside, under] = [line(low, out), line(high, out), line(high, -0.01), line(low, -0.01)];
    const count = below.length - (hasBack ? 0 : 1);
    b.faces(Array.from({ length: count }, (_, i): [Vec, Vec, Vec, Vec][] => {
      const next = (i + 1) % below.length;
      return [
        [below[i]!, below[next]!, above[next]!, above[i]!], [above[i]!, above[next]!, inside[next]!, inside[i]!], [under[i]!, under[next]!, below[next]!, below[i]!],
      ];
    }).flat(), colour, look);
  }

  build(b: Kit, skin: (row: number, column: Column) => Skin, { steps = 3, frontCuts = [], lining, top, bottom }: Options = {}): this {
    const outlines = this.rings.map((ring) => this.outline(ring, b.isSmall ? 1 : steps, frontCuts));
    outlines.slice(1).forEach(({ points: above, names }, row) => {
      const below = outlines[row]!.points;
      names.forEach((name, i) => {
        const next = (i + 1) % names.length;
        const quad: [Vec, Vec, Vec, Vec] = [below[i]!, below[next]!, above[next]!, above[i]!];
        const face = skin(row, name);
        if (!face) return;
        if ('frame' in face) {
          // The frame is told from the back edge to the front edge, but on the left side the front edge comes first.
          const [low, front, high, back] = face.frame;
          const isLeft = below[i]![2] + below[next]![2] < 0;
          b.window(quad, isLeft ? [low, back, high, front] : [low, front, high, back]);
          return;
        }
        b.faces([quad], ...face);
        if (lining && !b.isSmall) b.faces([turnOver(quad)], lining, { gloss: 0.1, dirt: 0 });
      });
    });
    const cap = (points: Vec[], face: Skin | undefined, isTop: boolean) => {
      if (!face || 'frame' in face) return;
      // Strips between the two sides, so that the cap is as good as its outline.
      const count = points.length;
      const quads = Array.from({ length: Math.floor(count / 2) - (frontCuts.length ? 0 : 1) }, (_, i) => {
        const quad: [Vec, Vec, Vec, Vec] = [points[i]!, points[i + 1]!, points[count - 2 - i]!, points[count - 1 - i]!];
        return isTop ? quad : turnOver(quad);
      }).filter(([a, , c]) => a !== c);
      b.faces(quads, ...face);
      if (lining && !b.isSmall) b.faces(quads.map(turnOver), lining, { gloss: 0.1, dirt: 0 });
    };
    cap(outlines.at(-1)!.points, top, true);
    cap(outlines[0]!.points, bottom, false);
    return this;
  }

  /** A thin line along the right side, through points of X and Y. */
  seam(b: Kit, points: Point[], colour: string, width = 0.02, out = 0.006, look: Look = { gloss: 0.2 }): void {
    if (b.isSmall) return;
    // The side is bent at every ring, so a line needs a corner there, too.
    const way = points.flatMap((point, i): Point[] => {
      const next = points[i + 1];
      if (!next) return [point];
      const bends = this.rings.map((r) => (r.y - point[1]) / (next[1] - point[1])).filter((t) => t > 0.01 && t < 0.99).sort((p, q) => p - q);
      return [point, ...bends.map((t): Point => [point[0] + (next[0] - point[0]) * t, point[1] + (next[1] - point[1]) * t])];
    });
    way.slice(1).forEach(([x1, y1], i) => {
      const [x0, y0] = way[i]!;
      const length = Math.hypot(x1 - x0, y1 - y0);
      const [dx, dy] = [((y0 - y1) / length) * width * 0.5, ((x1 - x0) / length) * width * 0.5];
      b.faces([[this.side(x0 - dx, y0 - dy, out), this.side(x1 - dx, y1 - dy, out), this.side(x1 + dx, y1 + dy, out), this.side(x0 + dx, y0 + dy, out)]], colour, look);
    });
  }

  /** A flat patch on the right side with four corners, against the clock. */
  patch(b: Kit, corners: [Point, Point, Point, Point], colour: string, look: Look = {}, out = 0.006): void {
    b.faces([corners.map(([x, y]) => this.side(x, y, out)) as [Vec, Vec, Vec, Vec]], colour, look);
  }
}
