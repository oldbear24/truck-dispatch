import type { Group } from 'three';
import { accent, Builder } from './kit';
import { dark, plastic, window } from './looks';
import { type Place, takenPlaces, type YardPlan } from './plans';

const guests = ['#eef1f3', '#2f9a5f', '#4b5661', '#ffab1a', '#2b6fd0'];

/** All other trucks in a yard as one simple model. Most of them wear the colour of the company. */
export function createParkedTrucks(plan: YardPlan, paint: string): Group {
  const b = new Builder();
  takenPlaces(plan).forEach((place, i) => addSimpleTruck(b, place, i % 3 === 2 ? guests[i % guests.length]! : paint, i % 4 === 1));
  return b.build('parked-trucks');
}

/** The shape of the real truck with a twentieth of its triangles. */
function addSimpleTruck(b: Builder, { x, z, turn }: Place, paint: string, small: boolean): void {
  b.place([x, 0, z], { y: turn }, () => {
    const light = accent(paint);
    const roof = small ? 3.04 : 3.72;
    b.profile([[small ? 4.2 : 3.72, 1.2], [3.72, 1.2], [3.72, 0.84], [3.95, 0.84], [4.2, 1.15], [5.05, 1.15], [5.35, 0.6], [6.05, 0.6], [6.06, 1.95], [5.78, small ? 2.86 : 3], [5.4, roof], [small ? 4.2 : 3.72, roof]], 2.34, paint, { gloss: 0.7 });
    b.box([0.75, 0.4, 2.38], [5.74, 0.36, 0], dark, plastic);
    b.profile([[6.0, 2.02], [6.09, 2.02], [5.83, 2.9], [5.7, 2.9]], 2.1, window, { gloss: 1 });
    b.box([0.72, 0.78, 2.37], [5.26, 2.02, 0], window, { gloss: 1 });
    b.box([0.06, 0.24, 2], [6.06, 0.9, 0], '#f1f5f8', { gloss: 0.9 });
    b.box([0.05, 0.42, 1.6], [6.05, 1.36, 0], dark, plastic);
    b.box([8.8, 0.3, 0.9], [-0.6, 0.86, 0], '#3a4149', plastic);
    b.box([9.38, 2.6, 2.46], [-1.41, 1.22, 0], paint, { gloss: 0.35 });
    b.box([9.42, 0.16, 2.5], [-1.41, 3.74, 0], '#dfe4e8', { gloss: 0.5 });
    b.box([9.1, 0.42, 2.49], [-1.41, 1.4, 0], light, { gloss: 0.35 });
    for (const at of [4.62, 1.35, -2.55, -3.7, -4.85]) {
      b.rod(0.54, 2.28, [at, 0.53, 0], 'z', '#23272c', { gloss: 0.1 }, 10);
      b.rod(0.3, 2.32, [at, 0.53, 0], 'z', '#c3c9cd', { gloss: 0.4 }, 8);
    }
    b.box([0.05, 0.16, 2.1], [-6.12, 0.78, 0], '#b3261e', { gloss: 0.8 });
  });
}
