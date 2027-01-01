import type { Kit, Point, Vec } from '../models/kit';

/** The round hull of a plane: its radius along X, from the tail to the nose, and how much its middle goes up or down there. */
export class Fuselage {
  constructor(readonly rings: readonly (readonly [x: number, r: number, lift: number])[], readonly middle: number) {}

  /** A point on the hull. At 0 degrees it is on the right side, and at 90 on top. */
  on(x: number, angle: number, out = 0): Vec {
    const { rings, middle } = this;
    const i = Math.max(1, rings.findIndex(([h]) => h >= x));
    const [[ax, ar, al], [bx, br, bl]] = [rings[i - 1]!, rings[i]!];
    const t = (x - ax) / (bx - ax);
    const [r, lift, a] = [ar + (br - ar) * t + out, al + (bl - al) * t, (angle * Math.PI) / 180];
    return [x, middle + lift + Math.sin(a) * r, Math.cos(a) * r];
  }

  /** A strip around the hull between two places, or the whole hull in its paint. */
  band(b: Kit, x0: number, x1: number, colour: string, look: object, out = 0): void {
    const sides = b.isSmall ? 10 : 32;
    const at = (x: number, s: number) => this.on(x, (s / sides) * 360, out);
    b.faces(Array.from({ length: sides }, (_, s) => [at(x0, s), at(x1, s), at(x1, s + 1), at(x0, s + 1)] as [Vec, Vec, Vec, Vec]), colour, look);
  }
  skin(b: Kit): void {
    for (let k = 1; k < this.rings.length; k++) this.band(b, this.rings[k - 1]![0], this.rings[k]![0], ...b.paint());
  }

  /** A dark window with a frame. Its corners are X and the angle around the hull: below behind, below in front, above in front and above behind. */
  pane(b: Kit, [p, q, r, s]: readonly [Point, Point, Point, Point]): void {
    const middleOf = [0, 1].map((i) => (p[i]! + q[i]! + r[i]! + s[i]!) / 4) as [number, number];
    const layer = (size: number, out: number, colour: string, look: object) => {
      const spot = (u: number, v: number): Vec => {
        const [x, a] = [0, 1].map((i) => { const whole = (p[i]! * (1 - u) + q[i]! * u) * (1 - v) + (s[i]! * (1 - u) + r[i]! * u) * v; return middleOf[i]! + (whole - middleOf[i]!) * size; }) as [number, number];
        return this.on(x, a, out);
      };
      const [wide, high] = b.isSmall ? [2, 2] : [5, 7];
      b.faces(Array.from({ length: wide * high }, (_, i) => { const [u, v] = [i % wide, Math.floor(i / wide)]; return [spot(u / wide, v / high), spot((u + 1) / wide, v / high), spot((u + 1) / wide, (v + 1) / high), spot(u / wide, (v + 1) / high)] as [Vec, Vec, Vec, Vec]; }), colour, look);
    };
    layer(1, 0.012, '#1c2228', { gloss: 0.3 });
    layer(0.86, 0.02, '#16222c', { gloss: 1, metal: 0.1 });
  }

  /** The lines around a door, which follow the hull. */
  door(b: Kit, [x0, x1]: Point, [a0, a1]: Point, thick: number, colour: string): void {
    const seam = (fx: number, fa: number, tx: number, ta: number) => { for (let k = 0; k < 6; k++) { const [s, t] = [k / 6, (k + 1) / 6]; b.bar(this.on(fx + (tx - fx) * s, fa + (ta - fa) * s, 0.004), this.on(fx + (tx - fx) * t, fa + (ta - fa) * t, 0.004), thick, colour, { gloss: 0.3 }); } };
    seam(x0, a0, x0, a1);
    seam(x1, a0, x1, a1);
    seam(x0, a0, x1, a0);
    seam(x0, a1, x1, a1);
  }
}

export const hulls = {
  air_old: new Fuselage([[-9.6, 0.1, 0.5], [-8.6, 0.34, 0.4], [-6.5, 0.72, 0.2], [-4, 1.06, 0.05], [-1.5, 1.2, 0], [4.6, 1.2, 0], [6.3, 1.08, -0.04], [7.4, 0.88, -0.12], [8.2, 0.58, -0.22], [8.7, 0.26, -0.3], [8.82, 0.03, -0.32]], 2.95),
  air_0: new Fuselage([[-6.3, 0.1, 0.62], [-5.4, 0.3, 0.5], [-3.4, 0.62, 0.2], [-1.4, 0.82, 0.02], [2.6, 0.84, 0], [3.6, 0.76, -0.06], [4.5, 0.62, -0.13], [5.25, 0.44, -0.17]], 1.78),
  air_1: new Fuselage([
    [-10.4, 0.1, 0.95], [-9.6, 0.36, 0.82], [-8.2, 0.68, 0.58], [-6.6, 0.98, 0.34], [-5, 1.2, 0.14], [-3.4, 1.31, 0.02], [-1.5, 1.34, 0], [2.5, 1.34, 0], [5.4, 1.34, 0], [6.5, 1.26, -0.03], [7.5, 1.08, -0.11], [8.3, 0.8, -0.2], [8.9, 0.48, -0.28], [9.25, 0.18, -0.32], [9.32, 0.02, -0.33],
  ], 2.55),
  air_2: new Fuselage([[-17.4, 0.16, 1.28], [-16.2, 0.5, 1.05], [-13.6, 1.05, 0.6], [-10.4, 1.6, 0.18], [-7.6, 1.86, 0], [9.6, 1.86, 0], [12, 1.72, -0.06], [13.6, 1.42, -0.18], [14.8, 0.98, -0.34], [15.5, 0.52, -0.47], [15.8, 0.12, -0.53]], 3.15),
} as const;
