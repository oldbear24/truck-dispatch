// Faces are made from a number, so the server sends no pictures. Nobody here is a real person.

export type Outline = 'narrow' | 'round' | 'square' | 'heart';
export type Hair = 'bob' | 'long' | 'bun' | 'curls' | 'pixie' | 'tail' | 'parted' | 'crew' | 'waves' | 'bald' | 'swept';
export type Beard = 'none' | 'stubble' | 'full' | 'moustache';
export type OnHead = 'nothing' | 'cap' | 'beanie';

export interface FaceLook {
  outline: Outline;
  hair: Hair;
  beard: Beard;
  onHead: OnHead;
  hasGlasses: boolean;
  hasFreckles: boolean;
  hasEarrings: boolean;
  /** 0 is straight, 1 is bent. */
  brows: number;
  skin: string;
  hairColour: string;
  jacket: string;
  shirt: string;
  back: string;
}

const skins = ['#f6cfae', '#eebb95', '#e0a57c', '#c98a62', '#a06a48', '#7d4f36', '#f9d9c0'];
const hairs = ['#2b2320', '#4a3125', '#6f4526', '#9c6433', '#c98f45', '#e2bd6d', '#a8452b', '#1d2026'];
const greys = ['#b9bdc1', '#8e9499', '#d9dcde'];
const jackets = ['#c9402f', '#2f6fb8', '#5fa23f', '#d98a1f', '#1f8a8c', '#7a4f9e', '#4b5a6a', '#a8553f'];
const shirts = ['#f1e7d6', '#dfe6ec', '#f3d27a', '#e9b7a5', '#bcd6e4'];
const backs = ['#35506b', '#4b4a6d', '#2f5f5c', '#5b4a42', '#3f5a43', '#5d4358'];

/** Even numbers wear the hair of `soft`, and odd ones that of `rough` and sometimes a beard. The server picks the number to go with the name. */
const soft: Hair[] = ['bob', 'long', 'bun', 'curls', 'pixie', 'tail'];
const rough: Hair[] = ['parted', 'crew', 'waves', 'bald', 'swept'];
export const isSoft = (face: number) => face % 2 === 0;

/** Takes one more choice out of a number each time. Neighbours get faces that have nothing in common. */
function chooser(seed: number): (count: number) => number {
  let state = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;
  return (count) => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) >>> 0;
    state = Math.imul(state ^ (state >>> 12), 0x297a2d39) >>> 0;
    state = (state ^ (state >>> 15)) >>> 0;
    return state % count;
  };
}

/** The same number and age always give the same face. */
export function faceLook(face: number, age: number): FaceLook {
  const choose = chooser(face);
  const of = <T,>(list: readonly T[]): T => list[choose(list.length)]!;
  const isSoftFace = isSoft(face);
  const outline = of<Outline>(isSoftFace ? ['narrow', 'round', 'heart'] : ['narrow', 'round', 'square', 'square']);
  const hair = of(isSoftFace ? soft : age < 35 ? rough.filter((h) => h !== 'bald') : rough);
  const beard = isSoftFace ? 'none' : of<Beard>(['none', 'none', 'stubble', 'full', 'moustache']);
  const skin = of(skins);
  const young = of(skins.indexOf(skin) > 3 && skins.indexOf(skin) < 6 ? hairs.filter((h) => h < '#5') : hairs);
  const grey = of(greys);
  // From about fifty on, more and more people are grey.
  const isGrey = choose(20) < age - 46;
  return {
    outline, hair, beard, skin, hairColour: isGrey ? grey : young,
    onHead: hair === 'bun' || hair === 'curls' ? 'nothing' : of<OnHead>(['nothing', 'nothing', 'nothing', 'cap', 'beanie', 'nothing']),
    hasGlasses: choose(4) === 0, hasFreckles: choose(5) === 0, hasEarrings: isSoftFace && choose(3) === 0,
    brows: choose(3) / 2, jacket: of(jackets), shirt: of(shirts), back: of(backs),
  };
}

/** A colour that is darker below 0 and lighter above, from -1 for black to 1 for white. */
export function tone(css: string, amount: number): string {
  const goal = amount < 0 ? 0 : 255;
  return `#${[1, 3, 5].map((i) => {
    const v = parseInt(css.slice(i, i + 2), 16);
    return Math.round(v + (goal - v) * Math.abs(amount)).toString(16).padStart(2, '0');
  }).join('')}`;
}
