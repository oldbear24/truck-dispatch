import { type BufferGeometry, Color } from 'three';

const names = new Map<string, string>();
/** Such as #ffab1a. */
function colourOf(values: ArrayLike<number>, at: number): string {
  const key = `${values[at]} ${values[at + 1]} ${values[at + 2]}`;
  let name = names.get(key);
  if (!name) names.set(key, (name = `#${new Color().fromArray(values as number[], at).getHexString()}`));
  return name;
}

/** Two faces of different colours in the same place. The picture would flicker between them. */
export function flickering(shape: BufferGeometry): string[] {
  const [position, color, index] = [shape.getAttribute('position').array, shape.getAttribute('color').array, shape.getIndex()!.array];
  type Face = { at: [number, number][]; colour: string; far: number; corner: number[]; box: [number, number, number, number] };
  const planes = new Map<string, Face[]>();
  for (let t = 0; t < index.length; t += 3) {
    const [i, j, k] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
    const [ux, uy, uz] = [position[j]! - position[i]!, position[j + 1]! - position[i + 1]!, position[j + 2]! - position[i + 2]!];
    const [vx, vy, vz] = [position[k]! - position[i]!, position[k + 1]! - position[i + 1]!, position[k + 2]! - position[i + 2]!];
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const long = Math.hypot(nx, ny, nz);
    if (long < 1e-5) continue;
    const unit = [nx / long, ny / long, nz / long] as const;
    const far = unit[0] * position[i]! + unit[1] * position[i + 1]! + unit[2] * position[i + 2]!;
    const axis = Math.abs(unit[0]) > Math.abs(unit[1]) ? (Math.abs(unit[0]) > Math.abs(unit[2]) ? 0 : 2) : Math.abs(unit[1]) > Math.abs(unit[2]) ? 1 : 2;
    const [p, q] = [axis === 0 ? 1 : 0, axis === 2 ? 1 : 2];
    const at: [number, number][] = [i, j, k].map((corner) => [position[corner + p]!, position[corner + q]!]);
    const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
    const face: Face = { at, far, colour: colourOf(color, i), corner: [position[i]!, position[i + 1]!, position[i + 2]!], box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    const plane = `${Math.round(unit[0] * 100)},${Math.round(unit[1] * 100)},${Math.round(unit[2] * 100)}`;
    // Faces near the edge of a step belong to both.
    for (const step of new Set([Math.floor(far * 200), Math.floor(far * 200 + 0.5)])) {
      const key = `${plane}/${step}`;
      if (!planes.has(key)) planes.set(key, []);
      planes.get(key)!.push(face);
    }
  }
  const found = new Set<string>();
  for (const faces of planes.values()) {
    faces.forEach((a, i) => {
      for (let next = i + 1; next < faces.length; next++) {
        const b = faces[next]!;
        if (a.colour === b.colour || Math.abs(a.far - b.far) > 0.0006) continue;
        if (a.box[0] > b.box[2] - 0.01 || b.box[0] > a.box[2] - 0.01 || a.box[1] > b.box[3] - 0.01 || b.box[1] > a.box[3] - 0.01) continue;
        if (overlaps(a.at, b.at)) found.add(`${a.corner.map((x) => x.toFixed(2)).join(' ')} (${a.colour}) and ${b.colour}`);
      }
    });
  }
  return [...found];
}

/** True when two triangles share more than an edge of a centimetre. */
function overlaps(a: [number, number][], b: [number, number][]): boolean {
  for (const [one] of [[a], [b]] as const) {
    for (let i = 0; i < 3; i++) {
      const [p, q] = [one[i]!, one[(i + 1) % 3]!];
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const [nx, ny] = [(q[1] - p[1]) / long, (p[0] - q[0]) / long];
      const along = (points: [number, number][]) => points.map(([x, y]) => x * nx + y * ny);
      const [s, t] = [along(a), along(b)];
      if (Math.max(...s) - Math.min(...t) < 0.01 || Math.max(...t) - Math.min(...s) < 0.01) return false;
    }
  }
  return true;
}

type Piece = [minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number];

/** Pieces that touch nothing. Every piece has to hang together with the largest group, or it would float in the air. */
export function floating(pieces: readonly Piece[], gap = 0.012): Piece[] {
  const group = pieces.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  const isNear = (a: Piece, b: Piece) =>
    a[0] <= b[3] + gap && b[0] <= a[3] + gap && a[1] <= b[4] + gap && b[1] <= a[4] + gap && a[2] <= b[5] + gap && b[2] <= a[5] + gap;
  pieces.forEach((a, i) => { for (let k = 0; k < i; k++) if (isNear(a, pieces[k]!)) group[root(i)] = root(k); });
  const sizes = new Map<number, number>();
  pieces.forEach((_, i) => sizes.set(root(i), (sizes.get(root(i)) ?? 0) + 1));
  const main = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0];
  return pieces.filter((_, i) => root(i) !== main);
}

export type { Piece };
