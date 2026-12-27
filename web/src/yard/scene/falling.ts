import { BufferGeometry, Float32BufferAttribute, Group, LineSegments, Points } from 'three';
import { drops, flakes } from '../models/materials';
import type { Weather } from '../outside';

/** The most drops and flakes. Weaker rain draws fewer of them. */
const most = { drops: 1500, flakes: 1700 };
/** The space that they fill, around the yard. */
const space = { x: 96, y: 26, z: 84 };

/** Random-looking numbers from 0 to 1 that are the same every time. */
const spread = (i: number, step: number) => (i * step) % 1;
const spotOf = (i: number) => [
  (spread(i, 0.754877666) - 0.5) * space.x, spread(i, 0.569840296) * space.y, (spread(i, 0.438447187) - 0.5) * space.z,
] as const;

/**
 * Rain and snow in the air. They stand still like in a photo, because moving ones would need new pictures all the time.
 * Each is one draw call, and none when the weather is dry.
 */
export class Falling {
  readonly group = new Group();
  private rain = new LineSegments(new BufferGeometry(), drops);
  private snow = new Points(new BufferGeometry(), flakes);

  constructor() {
    const lines = Array.from({ length: most.drops }, (_, i) => {
      const [x, y, z] = spotOf(i + 1);
      const long = 0.7 + spread(i, 0.618) * 0.7;
      return [x, y, z, x + long * 0.16, y + long, z];
    });
    this.rain.geometry.setAttribute('position', new Float32BufferAttribute(lines.flat(), 3));
    this.snow.geometry.setAttribute('position', new Float32BufferAttribute(Array.from({ length: most.flakes }, (_, i) => spotOf(i + 1)).flat(), 3));
    for (const part of [this.rain, this.snow]) part.frustumCulled = false;
    this.set({ snow: 0, snowfall: 0, rain: 0, fog: 0 });
    this.group.add(this.rain, this.snow);
  }

  set({ rain, snowfall }: Weather): void {
    this.rain.visible = rain > 0;
    this.rain.geometry.setDrawRange(0, 2 * Math.round(most.drops * rain));
    drops.opacity = 0.28 + 0.2 * rain;
    this.snow.visible = snowfall > 0;
    this.snow.geometry.setDrawRange(0, Math.round(most.flakes * snowfall));
  }
}
