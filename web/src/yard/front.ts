import { createFlatModel } from '../garage/models/flatModel';
import { modelOf, type Vehicle } from '../garage/catalogue/vehicles';
import type { Vec } from '../garage/models/kit';
import { drawShape, type View } from '../garage/view/flat';
import { sheet } from './frontView';
import type { Model } from './vehicle';

// Vehicles for the drawing of the yard. They are the models of the garage, seen from the front and a little from above.

/** Points for one metre. */
const sharp = 60;
const above = (6 * Math.PI) / 180;
const out: Vec = [Math.cos(above), Math.sin(above), 0];

/** What touches the ground in front: the front itself, or the legs of a trailer that stands alone. */
export const footOf = ({ model }: Vehicle, nose: number) => (modelOf(model).kind === 'trailer' ? -0.55 : nose);

/** Everything is as large as it is, however far away. What is at `foot` stands on the ground. */
export function frontView(foot: number, scale: number, snow: number): View {
  return {
    spot: ([x, y, z]) => [
      (sheet.width / 2 - z) * scale, (sheet.height - sheet.below - (y * Math.cos(above) - (x - foot) * Math.sin(above))) * scale,
      100 - (x * out[0] + y * out[1]),
    ],
    towards: () => out,
    lamps: 0, snow,
  };
}

/** Draws a vehicle with its trailer, or a trailer alone, and returns an address for an image. Its background is clear. */
export async function drawFront({ vehicle, trailer }: Pick<Model, 'vehicle' | 'trailer'>, snow: number): Promise<string> {
  const { shape, box } = createFlatModel(vehicle, trailer);
  const [width, height] = [sheet.width * sharp, sheet.height * sharp].map(Math.round) as [number, number];
  // Drawn twice as large and made smaller, for smooth edges
  const large = Object.assign(document.createElement('canvas'), { width: width * 2, height: height * 2 });
  const points = drawShape(shape, frontView(footOf(vehicle, box.max[0]), sharp * 2, snow), large);
  shape.dispose();
  large.getContext('2d')!.putImageData(new ImageData(points, large.width, large.height), 0, 0);
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const pen = canvas.getContext('2d')!;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(large, 0, 0, width, height);
  return canvas.toDataURL('image/webp', 0.9);
}
