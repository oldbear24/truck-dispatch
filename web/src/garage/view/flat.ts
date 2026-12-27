import type { BufferGeometry } from 'three';
import type { Vec } from '../models/kit';
import { type Box, cameraFor, type Look, project, type Size } from './camera';

const sun: Vec = unit([0.5, 0.8, 0.55]);
const sky: Vec = unit([-0.6, 0.5, -0.5]);

function unit([x, y, z]: Vec): Vec {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

const toScreen = (v: number) => 255 * Math.min(1, v) ** (1 / 2.2);

/**
 * Draws a shape without a graphics card, for devices that have none or a weak one. It takes a few hundredths of a second
 * for the simple model of a vehicle. The background stays empty.
 */
export function drawFlat(shape: BufferGeometry, box: Box, look: Look, size: Size): Uint8ClampedArray<ArrayBuffer> {
  const { width, height } = size;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const depths = new Float32Array(width * height).fill(Infinity);
  const [position, normal, color, glow, index] = [shape.getAttribute('position'), shape.getAttribute('normal'), shape.getAttribute('color'), shape.getAttribute('glow'), shape.getIndex()!];
  const { at } = cameraFor(look, box, width / height);
  const spots = Array.from({ length: position.count }, (_, i) => project([position.getX(i), position.getY(i), position.getZ(i)], look, box, size));
  for (let t = 0; t < index.count; t += 3) {
    const [i, j, k] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    const [a, b, c] = [spots[i]!, spots[j]!, spots[k]!];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (area >= 0 || Math.min(a[2], b[2], c[2]) < 0.1) continue; // seen from behind
    const n: Vec = [normal.getX(i), normal.getY(i), normal.getZ(i)];
    const lit = (from: Vec) => Math.max(0, n[0] * from[0] + n[1] * from[1] + n[2] * from[2]);
    const view = unit([at[0] - position.getX(i), at[1] - position.getY(i), at[2] - position.getZ(i)]);
    const power = 0.24 + 0.1 * n[1] + 0.72 * lit(sun) + 0.22 * lit(sky) + 0.06 * lit(view);
    const lamp = glow.getW(i) * 0.8;
    const colour = [color.getX(i) * power + glow.getX(i) * lamp, color.getY(i) * power + glow.getY(i) * lamp, color.getZ(i) * power + glow.getZ(i) * lamp].map(toScreen);
    const [left, right] = [Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), Math.min(width - 1, Math.ceil(Math.max(a[0], b[0], c[0])))];
    const [top, bottom] = [Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), Math.min(height - 1, Math.ceil(Math.max(a[1], b[1], c[1])))];
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const u = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const v = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        const w = 1 - u - v;
        if (u < 0 || v < 0 || w < 0) continue;
        const depth = 1 / (u / a[2] + v / b[2] + w / c[2]);
        const spot = y * width + x;
        if (depth >= depths[spot]!) continue;
        depths[spot] = depth;
        pixels.set([colour[0]!, colour[1]!, colour[2]!, 255], spot * 4);
      }
    }
  }
  return pixels;
}

/** Paints a drawing on a canvas, with a soft shadow below and smooth edges. */
export function paintFlat(canvas: HTMLCanvasElement, shape: BufferGeometry, look: Look, size: Size): void {
  shape.computeBoundingBox();
  const { min, max } = shape.boundingBox!;
  const box: Box = { min: min.toArray() as Vec, max: max.toArray() as Vec };
  const large = { width: Math.round(size.width * 2), height: Math.round(size.height * 2) };
  const sheet = document.createElement('canvas');
  Object.assign(sheet, large);
  sheet.getContext('2d')!.putImageData(new ImageData(drawFlat(shape, box, look, large), large.width, large.height), 0, 0);
  Object.assign(canvas, size);
  const pen = canvas.getContext('2d')!;
  const corners = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([i, k]) => project([i ? max.x : min.x, 0, k ? max.z : min.z], look, box, size));
  pen.filter = `blur(${Math.max(1, size.height / 60)}px)`;
  pen.fillStyle = 'rgb(0 0 0 / 0.45)';
  pen.beginPath();
  for (const [x, y] of corners) pen.lineTo(x, y);
  pen.fill();
  pen.filter = 'none';
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(sheet, 0, 0, size.width, size.height);
}
