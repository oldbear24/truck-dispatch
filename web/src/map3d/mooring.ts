// How a boat comes to its quay. Its line goes along the middle of the river, and the quay is somewhere at the bank.

export interface Spot2 { x: number; z: number }
/** The middle of the edge of a quay, and the angle of its front: along Z, as for all places. */
export interface Quay extends Spot2 { turn: number }

/** From the edge to the middle of the boat, in metres, and from there to one that lies beside it. */
const [beside, apart] = [6.4, 10.6];
/** After so many metres beyond the quay, it is in the middle of the river. */
const leaves = 620;
/** The quay is looked for on so much of the way from the stop. */
const looks = 800;

const soft = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

/**
 * How much further from its stop a train stands, so that its middle is below the cranes. `cranes` are the metres from the stop to them, and
 * `gone` are those from the stop to its front. On the way, it loses this head start slowly.
 */
export const headStart = (cranes: number, trainLong: number, gone: number): number => Math.max(0, cranes - trainLong / 2) * (1 - soft(gone / 2500));
/** The metres from the stop to the nearest place of a line. */
export function metersTo(at: (meters: number) => Spot2, long: number, to: Spot2): number {
  let [best, found] = [Infinity, 0];
  for (let m = 0; m <= Math.min(looks, long / 2); m += 5) { const p = at(m); const far = Math.hypot(p.x - to.x, p.z - to.z); if (far < best) [best, found] = [far, m]; }
  return found;
}

export class Mooring {
  /** Where on the line the quay is, in metres from its stop. */
  private from = 0;
  /** From there to the place at the quay. */
  private side: Spot2 = { x: 0, z: 0 };
  private out: Spot2;
  /** The direction of the edge, as an angle of the boat that leaves. */
  private heading: number;

  /** `at` gives a place for the metres from this stop on. */
  constructor(private at: (meters: number) => Spot2, private long: number, quay: Quay, /** So much wider than a boat on a river it is on each side, in metres. */ private wider = 0) {
    this.out = { x: Math.sin(quay.turn), z: Math.cos(quay.turn) };
    const bed = { x: quay.x + this.out.x * (beside + wider), z: quay.z + this.out.z * (beside + wider) };
    this.from = metersTo(at, long, bed);
    const near = at(this.from);
    this.side = { x: bed.x - near.x, z: bed.z - near.z };
    // Of the two directions along the edge, the one in which the line goes on
    const ahead = at(Math.min(long, this.from + 80));
    const edge = { x: this.out.z, z: -this.out.x };
    const way = (ahead.x - near.x) * edge.x + (ahead.z - near.z) * edge.z < 0 ? -1 : 1;
    this.heading = Math.atan2(-edge.z * way, edge.x * way);
  }

  /** Whether the quay changes anything there. */
  isNear(meters: number): boolean {
    return meters < this.end;
  }
  private get end(): number { return Math.min(this.long, this.from + leaves); }

  /** Where a boat is that has gone so far from the stop, and where its bow points when it leaves. `row` is 0 at the edge, and 1 beside that boat. */
  poseOf(meters: number, row = 0): Spot2 & { turn: number } {
    const place = (m: number): Spot2 => {
      const share = soft(m / this.end);
      // It begins at the quay, and has caught up with its line when it is in the middle of the river.
      const on = this.at(this.from + (m * (this.end - this.from)) / this.end);
      return { x: on.x + (this.side.x + this.out.x * (apart + 2.4 * this.wider) * row) * (1 - share), z: on.z + (this.side.z + this.out.z * (apart + 2.4 * this.wider) * row) * (1 - share) };
    };
    const [back, ahead] = [place(Math.max(0, meters - 25)), place(meters + 25)];
    const own = Math.atan2(-(ahead.z - back.z), ahead.x - back.x);
    // At the edge, it lies exactly along it.
    const off = Math.atan2(Math.sin(own - this.heading), Math.cos(own - this.heading));
    return { ...place(meters), turn: this.heading + off * soft(meters / 140) };
  }
}
