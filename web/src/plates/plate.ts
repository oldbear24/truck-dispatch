import { countryOf } from '../country';

// Number plates of the six countries, as plain shapes. The garage, the ride and the cards draw the same ones. The letters are strokes,
// because a plate has letters of its own, and no file of a font has to be loaded for them. All sizes are millimetres of a real plate.

export interface Plate {
  /** The code of the server, such as DE. Without one, the plate belongs to a vehicle at the dealer. */
  country: string;
  /** With a gap between its groups, such as "M TD 2041", or with a line as in "ABC-123" from Finland. An own text has none. */
  text: string;
}

export const plateSize = { width: 520, height: 110 } as const;

/** One shape of a plate: a line with a width, or a filled one. */
export interface PlateShape { path: string; fill?: string; line?: string; width?: number }

interface Style {
  /** Height of the letters, their width and that of numbers, and how thick the lines are. */
  high: number; letter: number; number: number; thick: number;
  /** How round the corners are, from 0 to 1. */
  round: number;
  /** Between two letters, between two groups, and between the first group and the second one. */
  gap: number; group: number; seal: number;
  /** Where a real one has a coat of arms or the stickers of an office, there are only plain dots: how many, and how large. */
  dots: number; dot: number;
  /** Thin red lines above and below, as in Austria. */
  hasLines?: boolean;
  /** A short line stands between the groups, and no seal, as in Finland. */
  hasDash?: boolean;
}

const usual: Style = { high: 75, letter: 45, number: 43, thick: 10.5, round: 0.8, gap: 11, group: 28, seal: 50, dots: 1, dot: 13 };
const styles: Record<string, Style> = {
  DE: { ...usual, letter: 47, number: 44, thick: 11, round: 0.62, gap: 10, group: 26, seal: 48, dots: 2, dot: 14 },
  CZ: { ...usual, letter: 43, number: 42, gap: 14, seal: 44, dot: 10 },
  PL: { ...usual, high: 80, letter: 44, number: 42, thick: 11, round: 0.5, gap: 13, seal: 46, dot: 7 },
  SK: { ...usual, letter: 44, number: 42, thick: 10, round: 0.9, gap: 12, seal: 58, dot: 17 },
  AT: { ...usual, high: 67, letter: 42, number: 40, thick: 10, round: 1, gap: 12, group: 26, seal: 60, dot: 17, hasLines: true },
  FI: { ...usual, high: 79, letter: 46, number: 42, thick: 10.5, round: 0.72, gap: 13, seal: 54, dots: 0, hasDash: true },
};

/**
 * The lines of each letter in a box from 0 to 1. A point with "r" is a round corner. A letter with "=" at its end is closed. The
 * number in front is its width beside the usual one.
 */
const letters: Record<string, readonly [wide: number, ...lines: string[]]> = {
  A: [1.06, '0,1 .4,0 .6,0 1,1', '.14,.68 .86,.68'], B: [1, '0,0 .94,0r .94,.47r 0,.47', '0,0 0,1 1,1r 1,.47r .5,.47'], C: [1, '1,.24 1,0r 0,0r 0,1r 1,1r 1,.76'],
  D: [1, '0,0 1,0r 1,1r 0,1='], E: [0.9, '1,0 0,0 0,1 1,1', '0,.49 .86,.49'], F: [0.9, '1,0 0,0 0,1', '0,.49 .86,.49'], G: [1, '1,.24 1,0r 0,0r 0,1r 1,1r 1,.54 .55,.54'],
  H: [1, '0,0 0,1', '1,0 1,1', '0,.49 1,.49'], I: [0.3, '.5,0 .5,1'], J: [0.86, '.3,0 1,0 1,1r 0,1r 0,.74'], K: [1, '0,0 0,1', '1,0 0,.62', '.36,.4 1,1'], L: [0.88, '0,0 0,1 1,1'],
  M: [1.12, '0,1 0,0 .5,.62 1,0 1,1'], N: [1, '0,1 0,0 1,1 1,0'], O: [1, '0,0r 1,0r 1,1r 0,1r='], P: [0.96, '0,1 0,0 1,0r 1,.54r 0,.54'], Q: [1, '0,0r 1,0r 1,1r 0,1r=', '.56,.7 1.06,1.06'],
  R: [1, '0,1 0,0 1,0r 1,.52r 0,.52', '.52,.52 1,1'], S: [1, '1,.22 1,0r 0,0r 0,.48r 1,.48r 1,1r 0,1r 0,.78'], T: [0.96, '0,0 1,0', '.5,0 .5,1'], U: [1, '0,0 0,1r 1,1r 1,0'],
  V: [1.04, '0,0 .5,1 1,0'], W: [1.3, '0,0 .25,1 .5,.3 .75,1 1,0'], X: [1.04, '0,0 1,1', '1,0 0,1'], Y: [1.04, '0,0 .5,.52 1,0', '.5,.5 .5,1'], Z: [0.96, '0,0 1,0 0,1 1,1'],
  0: [1, '0,0r 1,0r 1,1r 0,1r='], 1: [0.62, '0,.3 1,0 1,1'], 2: [1, '0,.24 0,0r 1,0r 1,.42r 0,.88 0,1 1,1'], 3: [1, '0,.2 0,0r 1,0r 1,.47r .4,.47', '.4,.47 1,.47r 1,1r 0,1r 0,.8'],
  4: [1.04, '.56,0 0,.74 1,.74', '.74,.44 .74,1'], 5: [1, '.95,0 .06,0 .06,.42 1,.42r 1,1r 0,1r 0,.8'], 6: [1, '.96,.2 .96,0r 0,0r 0,1r 1,1r 1,.43r 0,.43'], 7: [1, '0,0 1,0 .34,1'],
  8: [1, '.04,0r .96,0r .96,.47r .04,.47r=', '0,.47r 1,.47r 1,1r 0,1r='], 9: [1, '.04,.8 .04,1r 1,1r 1,0r 0,0r 0,.57r 1,.57'],
};

/** Only Germany has letters with dots. All other signs are left out. */
const dotted: Record<string, string> = { Ä: 'A', Ö: 'O', Ü: 'U' };
const plainOf = (text: string): string => [...text.toUpperCase()].map((c) => (c in dotted ? c : c.normalize('NFD').replace(/[^A-Z0-9 ]/g, ''))).join('');

type Corner = { x: number; y: number; isRound: boolean };

/** A line through some corners, of which some are round. */
function lineOf(source: string, left: number, top: number, wide: number, high: number, thick: number, round: number): string {
  const isClosed = source.endsWith('=');
  const corners = source.replace('=', '').split(' ').map((word): Corner => {
    const [x, y] = word.split(',').map(parseFloat) as [number, number];
    // The middle of the line is half of its width inside of the box.
    return { x: left + thick / 2 + x * (wide - thick), y: top + thick / 2 + y * (high - thick), isRound: word.endsWith('r') };
  });
  const count = corners.length;
  const n = (v: number) => Number(v.toFixed(1));
  let path = '';
  corners.forEach((c, i) => {
    const [a, b] = [corners[(i + count - 1) % count]!, corners[(i + 1) % count]!];
    const [from, to] = [Math.hypot(a.x - c.x, a.y - c.y), Math.hypot(b.x - c.x, b.y - c.y)];
    const isEnd = !isClosed && (i === 0 || i === count - 1);
    if (!c.isRound || isEnd) return void (path += `${path ? 'L' : 'M'}${n(c.x)} ${n(c.y)}`);
    const radius = Math.min(round * (wide - thick) * 0.5, from / (a.isRound ? 2 : 1), to / (b.isRound ? 2 : 1));
    const [p, q] = [radius / from, radius / to];
    path += `${path ? 'L' : 'M'}${n(c.x + (a.x - c.x) * p)} ${n(c.y + (a.y - c.y) * p)}Q${n(c.x)} ${n(c.y)} ${n(c.x + (b.x - c.x) * q)} ${n(c.y + (b.y - c.y) * q)}`;
  });
  return path + (isClosed ? 'Z' : '');
}

const rect = (x: number, y: number, w: number, h: number, r: number): string => `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
const disc = (x: number, y: number, r: number): string => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

const [ink, ground, blue] = ['#16191d', '#f4f6f5', '#1b4fae'];
/** The blue strip on the left. */
const strip = 44;
const cache = new Map<string, readonly PlateShape[]>();

/** Everything on a plate, from the ground up. */
export function plateShapes({ country, text }: Plate): readonly PlateShape[] {
  const key = `${country}/${text}`;
  const known = cache.get(key);
  if (known) return known;
  const style = styles[country] ?? usual;
  const { width, height } = plateSize;
  const shapes: PlateShape[] = [{ path: rect(0, 0, width, height, 8), fill: style.hasLines ? ground : ink }];
  if (!style.hasLines) shapes.push({ path: rect(3, 3, width - 6, height - 6, 6), fill: ground });
  shapes.push({ path: `M${strip} 3H9Q3 3 3 9V${height - 9}Q3 ${height - 3} 9 ${height - 3}H${strip}Z`, fill: blue });
  if (country) {
    for (let i = 0; i < 12; i++) shapes.push({ path: disc(Number((23.5 + 12.5 * Math.sin((i * Math.PI) / 6)).toFixed(1)), Number((33 - 12.5 * Math.cos((i * Math.PI) / 6)).toFixed(1)), 2), fill: '#ffd83d' });
    const { sign } = countryOf(country);
    // Three letters, as in FIN, are smaller, and each of them is as wide as it needs to be.
    const isLong = sign.length > 2;
    const thin = isLong ? 3.6 : 5;
    const widths = [...plainOf(sign)].map((c) => (isLong ? 12.5 * (letters[c]?.[0] ?? 1) : sign.length > 1 ? 15 : 22));
    let left = 23.5 - (widths.reduce((a, b) => a + b, 0) + (widths.length - 1) * 4) / 2;
    [...plainOf(sign)].forEach((c, i) => {
      for (const line of (letters[c] ?? []).slice(1) as string[]) shapes.push({ path: lineOf(line, left, isLong ? 65 : 62, widths[i]!, isLong ? 25 : 30, thin, style.round), line: '#ffffff', width: thin });
      left += widths[i]! + 4;
    });
  }
  if (style.hasLines) for (const y of [2.2, 8, height - 11, height - 5.2]) shapes.push({ path: `M${strip} ${y}H${width - 3}V${y + 3}H${strip}Z`, fill: '#c8312b' });

  // First the width of everything as it should be. When there is not enough room, all of it gets narrower, but the lines stay as thick.
  const groups = plainOf(text.replace('-', ' ')).split(' ').filter(Boolean);
  const wideOf = (c: string) => (letters[dotted[c] ?? c]?.[0] ?? 1) * (c >= '0' && c <= '9' ? style.number : style.letter);
  const between = groups.slice(1).map((_, i) => (i ? style.group : style.seal));
  const total = groups.reduce((sum, g) => sum + [...g].reduce((w, c) => w + wideOf(c), 0) + (g.length - 1) * style.gap, 0) + between.reduce((a, b) => a + b, 0);
  const room = width - strip - 26;
  const fit = Math.min(1, room / Math.max(1, total));
  let x = strip + 10 + (room + 3 - total * fit) / 2;
  const top = (height - style.high) / 2;
  const thick = Number((style.thick * Math.min(1, 0.25 + 0.75 * fit)).toFixed(1));
  groups.forEach((group, g) => {
    [...group].forEach((c, i) => {
      if (i) x += style.gap * fit;
      const wide = wideOf(c) * fit;
      const low = c in dotted ? 19 : 0;
      if (low) for (const part of [0.28, 0.72]) shapes.push({ path: disc(Number((x + wide * part).toFixed(1)), top + 6, 6), fill: ink });
      for (const line of (letters[dotted[c] ?? c] ?? []).slice(1) as string[]) shapes.push({ path: lineOf(line, x, top + low, wide, style.high - low, thick, style.round), line: ink, width: thick });
      x += wide;
    });
    const space = between[g];
    if (space === undefined) return;
    if (g === 0 && style.hasDash) {
      const y = height / 2;
      shapes.push({ path: `M${Number((x + space * fit * 0.3).toFixed(1))} ${y}H${Number((x + space * fit * 0.7).toFixed(1))}`, line: ink, width: thick });
    } else if (g === 0) {
      const radius = Math.min(style.dot, (space * fit) / 2 - 3);
      const middle = Number((x + (space * fit) / 2).toFixed(1));
      for (let i = 0; i < style.dots; i++) {
        const y = height / 2 + (i - (style.dots - 1) / 2) * (radius * 2 + 5);
        shapes.push({ path: disc(middle, y, Number(radius.toFixed(1))), fill: '#8f9aa5' }, { path: disc(middle, y, Number((radius * 0.72).toFixed(1))), fill: '#c9d1d8' });
      }
    }
    x += space * fit;
  });
  if (cache.size > 400) cache.clear();
  cache.set(key, shapes);
  return shapes;
}

/** Paints a plate into a rectangle of a canvas. */
export function drawPlate(pen: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, x: number, y: number, w: number, h: number, plate: Plate): void {
  pen.save();
  pen.translate(x, y);
  pen.scale(w / plateSize.width, h / plateSize.height);
  pen.lineJoin = 'miter';
  pen.miterLimit = 2;
  for (const { path, fill, line, width } of plateShapes(plate)) {
    const shape = new Path2D(path);
    if (fill) {
      pen.fillStyle = fill;
      pen.fill(shape);
    }
    if (line) {
      pen.strokeStyle = line;
      pen.lineWidth = width!;
      pen.stroke(shape);
    }
  }
  pen.restore();
}

/** Real beginnings of plates, only from places near the map. */
const places: Record<string, readonly string[]> = {
  DE: ['B', 'M', 'L', 'DD', 'C', 'HH', 'HB', 'H', 'N', 'R', 'PA', 'EF', 'G', 'J', 'Z', 'GÖ', 'KS', 'HRO', 'MD', 'BZ', 'FO', 'A', 'IN', 'DAH', 'PIR', 'MEI'],
  CZ: ['A', 'S', 'C', 'P', 'K', 'U', 'L', 'H', 'E', 'J', 'B', 'M', 'Z', 'T'],
  PL: ['WI', 'PO', 'KR', 'GD', 'DW', 'SK', 'ZS', 'LU', 'RZ', 'OP', 'FZ', 'FG', 'EL', 'DJ'],
  SK: ['BA', 'KE', 'ZA', 'NR', 'TT', 'TN', 'PO', 'BB', 'ZV', 'MT'],
  AT: ['W', 'L', 'S', 'G', 'I', 'K', 'B', 'WU', 'SL', 'KU', 'GU', 'WB', 'MD', 'ZE'],
};
const signs = 'ABCDEFGHJKLMNPRSTUVWXYZ';
/** Nobody gets these, in any country. */
const refused = /HJ|KZ|NS|SA|SS|SD|AH|HH|IS|FU|18|88|14(?=$)/;

/** A plate for a car that belongs to nobody. The same number always gives the same plate. */
export function inventedPlate(country: string, seed: number): Plate {
  let state = Math.imul(Math.floor(seed) + 7919, 0x9e3779b1) >>> 0;
  const next = (count: number) => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 0;
    state = (state ^ (state >>> 12)) >>> 0;
    return state % count;
  };
  const some = (from: string, count: number) => Array.from({ length: count }, () => from[next(from.length)]).join('');
  const list = places[country] ?? places.DE!;
  const place = list[next(list.length)]!;
  while (country === 'FI') { // its letters say nothing about the place
    const text = `${some(signs, 3)}-${1 + next(9)}${some('0123456789', 2)}`;
    if (!refused.test(text) && !/SEX|HIV|KKK|JUD|NAZ/.test(text)) return { country, text };
  }
  for (;;) {
    const digits = (count: number) => `${1 + next(9)}${some('0123456789', count - 1)}`;
    const rest = { CZ: some('0123456789', 4), PL: some('0123456789', 5), SK: `${some('0123456789', 3)}${some(signs, 2)}`, AT: `${digits(3 + next(3))} ${some(signs, 1 + next(2))}` }[country] ?? `${some(signs, 1 + next(2))} ${digits(2 + next(3))}`;
    if (!refused.test(rest)) return { country: country in places ? country : 'DE', text: country === 'CZ' ? `${1 + next(9)}${place}${next(10)} ${rest}` : `${place} ${rest}` };
  }
}
