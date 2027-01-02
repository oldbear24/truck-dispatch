/** What a face is, for the shader: a wall with windows, one of a hall, a roof, or anything else. */
export const parts = { plain: 0, wall: 85, hall: 170, roof: 255 } as const;
export type Colour = readonly [r: number, g: number, b: number];
export interface Solid { position: Float32Array; normal: Int8Array; colour: Uint8Array; uv: Float32Array; index: Uint32Array }

/** Houses of a block as one mesh. Every face has its own corners, so that it is flat. */
export class SolidBuilder {
  private position: number[] = [];
  private normal: number[] = [];
  private colour: number[] = [];
  private uv: number[] = [];
  private index: number[] = [];

  /** Three or four corners, against the clock as seen from outside. */
  face(corners: readonly number[], [r, g, b]: Colour, part: number, uv?: readonly number[]): void {
    const start = this.position.length / 3;
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = corners as [number, number, number, number, number, number, number, number, number];
    const [ux, uy, uz, vx, vy, vz] = [bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const long = Math.hypot(...n) || 1;
    const count = corners.length / 3;
    for (let i = 0; i < count; i++) {
      this.position.push(corners[i * 3]!, corners[i * 3 + 1]!, corners[i * 3 + 2]!);
      this.normal.push(Math.round((n[0]! / long) * 127), Math.round((n[1]! / long) * 127), Math.round((n[2]! / long) * 127), 0);
      this.colour.push(r, g, b, part);
      this.uv.push(uv ? uv[i * 2]! : 0, uv ? uv[i * 2 + 1]! : 0);
    }
    this.index.push(start, start + 1, start + 2);
    if (count === 4) this.index.push(start, start + 2, start + 3);
  }

  /** A flat shape that looks up. */
  lid(points: readonly number[], triangles: readonly number[], y: number, [r, g, b]: Colour, part: number): void {
    const start = this.position.length / 3;
    for (let i = 0; i < points.length; i += 2) {
      this.position.push(points[i]!, y, points[i + 1]!);
      this.normal.push(0, 127, 0, 0);
      this.colour.push(r, g, b, part);
      this.uv.push(points[i]!, points[i + 1]!);
    }
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b2, c] = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
      const up = (points[b2 * 2]! - points[a * 2]!) * (points[c * 2 + 1]! - points[a * 2 + 1]!) - (points[b2 * 2 + 1]! - points[a * 2 + 1]!) * (points[c * 2]! - points[a * 2]!);
      this.index.push(start + a, start + (up > 0 ? c : b2), start + (up > 0 ? b2 : c));
    }
  }

  build(): Solid {
    return { position: new Float32Array(this.position), normal: new Int8Array(this.normal), colour: new Uint8Array(this.colour), uv: new Float32Array(this.uv), index: new Uint32Array(this.index) };
  }
}

export const mix = (a: Colour, b: Colour, t: number): Colour => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t].map(Math.round) as unknown as Colour;
export const hex = (text: string): Colour => [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16)) as unknown as Colour;
export const shaded = (c: Colour, by: number): Colour => c.map((v) => Math.max(0, Math.min(255, Math.round(v * by)))) as unknown as Colour;
