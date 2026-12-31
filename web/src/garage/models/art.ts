import { drawPlate, type Plate } from '../../plates/plate';
import type { PartId } from '../catalogue/parts';

/** A picture or text on a vehicle. It is painted in the browser when the vehicle is shown, so no file is loaded. */
export type Art =
  | { kind: 'sticker'; id: PartId }
  | { kind: 'number'; plate: Plate }
  /** `plate` is enamel, `lit` shines in the dark, `rubber` is for mudguards and `bare` has no plate. */
  | { kind: 'text'; text: string; style: 'plate' | 'lit' | 'rubber' | 'bare'; colours?: [paper: string, ink: string] };

const font = (size: number) => `700 ${size}px "Sofia Sans Semi Condensed Variable", "Arial Narrow", system-ui, sans-serif`;

type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function box(pen: Pen, x: number, y: number, w: number, h: number, r: number, colour: string): void {
  pen.beginPath();
  pen.roundRect(x, y, w, h, r);
  pen.fillStyle = colour;
  pen.fill();
}

function drawText(pen: Pen, w: number, h: number, art: Extract<Art, { kind: 'text' }>): void {
  const styles = {
    plate: ['#f7f1de', '#26313d', 0.12], lit: ['#fff6d8', '#7a1f14', 0.12], rubber: ['#e9edf0', '#1f262e', 0.08], bare: ['', '#ffffff', 0],
  } as const;
  const [paper, ink, corner] = styles[art.style];
  const [back, front] = art.colours ?? [paper, ink];
  if (art.style !== 'bare') box(pen, 0, 0, w, h, h * corner, back);
  if (art.style === 'plate' || art.style === 'lit') {
    pen.strokeStyle = front;
    pen.lineWidth = h * 0.045;
    pen.beginPath();
    pen.roundRect(h * 0.08, h * 0.08, w - h * 0.16, h - h * 0.16, h * 0.08);
    pen.stroke();
  }
  const room = w - h * 0.4;
  let size = h * 0.7;
  pen.font = font(size);
  const width = pen.measureText(art.text).width;
  if (width > room) {
    size *= room / width;
    pen.font = font(size);
  }
  pen.fillStyle = front;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillText(art.text, w / 2, h * 0.53, room);
}

/** Every sticker is drawn on a square from -1 to 1 with a white edge, like a real one. */
const stickers: Partial<Record<PartId, (pen: Pen) => void>> = {
  'sticker-swallow': (pen) => {
    disc(pen, 0.95, '#cfe6f5');
    shape(pen, '#1f3a5c', () => {
      pen.moveTo(0.72, -0.2);
      pen.quadraticCurveTo(0.4, -0.42, 0.2, -0.14);
      pen.quadraticCurveTo(-0.05, -0.72, -0.62, -0.72);
      pen.quadraticCurveTo(-0.3, -0.35, -0.22, 0.02);
      pen.quadraticCurveTo(-0.5, 0.2, -0.82, 0.62);
      pen.lineTo(-0.36, 0.38);
      pen.lineTo(-0.38, 0.8);
      pen.quadraticCurveTo(-0.05, 0.3, 0.2, 0.2);
      pen.quadraticCurveTo(0.55, 0.12, 0.52, -0.12);
    });
    shape(pen, '#c9402f', () => pen.ellipse(0.4, -0.06, 0.13, 0.1, 0, 0, 7));
  },
  'sticker-daisy': (pen) => {
    for (let i = 0; i < 9; i++) {
      pen.save();
      pen.rotate((i / 9) * Math.PI * 2);
      shape(pen, '#ffffff', () => pen.ellipse(0, -0.6, 0.23, 0.38, 0, 0, 7), '#b9c6d1');
      pen.restore();
    }
    disc(pen, 0.34, '#ffc21f');
  },
  'sticker-lightning': (pen) => shape(pen, '#ffc21f', () => {
    for (const [x, y] of [[0.25, -0.95], [-0.62, 0.12], [-0.08, 0.12], [-0.3, 0.95], [0.62, -0.22], [0.08, -0.22]] as const) pen.lineTo(x, y);
  }, '#7a2a12'),
  'sticker-coffee': (pen) => {
    disc(pen, 0.95, '#7a4a2a');
    shape(pen, '#fff6e4', () => { pen.moveTo(-0.5, -0.12); pen.lineTo(0.34, -0.12); pen.quadraticCurveTo(0.34, 0.6, -0.08, 0.6); pen.quadraticCurveTo(-0.5, 0.6, -0.5, -0.12); });
    stroke(pen, '#fff6e4', 0.11, () => pen.arc(0.38, 0.13, 0.17, -1.6, 1.8));
    for (const x of [-0.3, -0.05, 0.2]) stroke(pen, '#fff6e4', 0.07, () => { pen.moveTo(x, -0.24); pen.bezierCurveTo(x + 0.14, -0.38, x - 0.14, -0.48, x, -0.66); });
  },
  'sticker-paw': (pen) => {
    disc(pen, 0.95, '#f5ead0');
    shape(pen, '#4a3020', () => { pen.moveTo(0, -0.05); pen.bezierCurveTo(0.35, -0.05, 0.6, 0.62, 0.22, 0.6); pen.quadraticCurveTo(0, 0.5, -0.22, 0.6); pen.bezierCurveTo(-0.6, 0.62, -0.35, -0.05, 0, -0.05); });
    for (const [x, y, turn] of [[-0.52, -0.1, -0.5], [-0.2, -0.45, -0.15], [0.2, -0.45, 0.15], [0.52, -0.1, 0.5]] as const) shape(pen, '#4a3020', () => pen.ellipse(x, y, 0.14, 0.21, turn, 0, 7));
  },
  'sticker-sun': (pen) => {
    shape(pen, '#ff9d1f', () => {
      for (let i = 0; i < 24; i++) {
        const [r, a] = [i % 2 ? 0.62 : 0.97, (i / 24) * Math.PI * 2];
        pen.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
    });
    disc(pen, 0.52, '#ffd54a');
    for (const x of [-0.17, 0.17]) shape(pen, '#5a3a10', () => pen.arc(x, -0.1, 0.055, 0, 7));
    stroke(pen, '#5a3a10', 0.06, () => pen.arc(0, 0.02, 0.24, 0.5, 2.64));
  },
  'sticker-heart': (pen) => shape(pen, '#d8362c', () => {
    // Smaller than its room, because a wide light edge goes around it. On a red truck, one sees little else.
    pen.moveTo(0, 0.74);
    pen.bezierCurveTo(-1.06, -0.02, -0.72, -0.81, -0.32, -0.68);
    pen.quadraticCurveTo(-0.07, -0.61, 0, -0.36);
    pen.quadraticCurveTo(0.07, -0.61, 0.32, -0.68);
    pen.bezierCurveTo(0.72, -0.81, 1.06, -0.02, 0, 0.74);
  }, '#fff3ea', 0.36),
  'sticker-flag': (pen) => {
    box(pen, -0.95, -0.7, 1.9, 1.4, 0.08, '#f4f6f8');
    pen.fillStyle = '#1b2229';
    for (let x = 0; x < 6; x++) for (let y = 0; y < 4; y++) if ((x + y) % 2) pen.fillRect(-0.87 + x * 0.29, -0.62 + y * 0.31, 0.29, 0.31);
  },
};

function shape(pen: Pen, colour: string, path: () => void, edge?: string, wide = 0.09): void {
  pen.beginPath();
  path();
  pen.closePath();
  if (edge) {
    pen.strokeStyle = edge;
    pen.lineWidth = wide;
    pen.lineJoin = 'round';
    pen.stroke();
  }
  pen.fillStyle = colour;
  pen.fill();
}

function stroke(pen: Pen, colour: string, width: number, path: () => void): void {
  pen.beginPath();
  path();
  pen.strokeStyle = colour;
  pen.lineWidth = width;
  pen.lineCap = 'round';
  pen.stroke();
}

const disc = (pen: Pen, r: number, colour: string) => shape(pen, colour, () => pen.arc(0, 0, r, 0, 7), r > 0.9 ? '#ffffff' : undefined);

export const hasSticker = (id: PartId) => id in stickers;

/** Paints one picture into a part of a canvas. */
export function drawArt(pen: Pen, x: number, y: number, w: number, h: number, art: Art): void {
  pen.save();
  pen.translate(x, y);
  if (art.kind === 'number') drawPlate(pen, 0, 0, w, h, art.plate);
  else if (art.kind === 'text') drawText(pen, w, h, art);
  else {
    pen.translate(w / 2, h / 2);
    pen.scale(w * 0.46, h * 0.46);
    stickers[art.id]!(pen);
  }
  pen.restore();
}

export interface Spot { x: number; y: number; w: number; h: number }

/** Finds a place for each picture in one square canvas, in rows. Sizes are in metres. */
export function arrange(sizes: readonly (readonly [number, number])[], side: number): Spot[] {
  const gap = 4;
  const fit = (scale: number): Spot[] | null => {
    const spots = new Array<Spot>(sizes.length);
    let [x, y, row] = [gap, gap, 0];
    const order = sizes.map((size, i) => ({ i, w: Math.ceil(size[0] * scale), h: Math.ceil(size[1] * scale) })).sort((a, b) => b.h - a.h);
    for (const { i, w, h } of order) {
      if (w > side - 2 * gap) return null;
      if (x + w + gap > side) [x, y, row] = [gap, y + row + gap, 0];
      spots[i] = { x, y, w, h };
      x += w + gap;
      row = Math.max(row, h);
      if (y + h + gap > side) return null;
    }
    return spots;
  };
  for (let scale = 480; scale > 20; scale *= 0.85) {
    const spots = fit(scale);
    if (spots) return spots;
  }
  return sizes.map(() => ({ x: 0, y: 0, w: 1, h: 1 }));
}
