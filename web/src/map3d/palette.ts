import { natureOf, type Season } from '../yard/outside';
import type { Ground } from './tile';

// The colours of the land for each season. The pictures of the ground are painted with them, so a new season needs new land.

type Greens = Record<Exclude<Ground, 'field'>, string>;
const summer: Greens = { none: '#94a071', airfield: '#99a972', homes: '#93a072', works: '#a8a69d', shops: '#aaa89f', school: '#a3a78d', meadow: '#93a864', park: '#86a060', scrub: '#839363', forest: '#5f7a4b', sand: '#cdbf98', paved: '#b1afa7', rails: '#9d958a', ice: '#e6eef3', water: '#6f9ab2' };
const grounds: Record<Season, Greens> = {
  spring: { ...summer, none: '#8fa468', airfield: '#96b066', homes: '#8ea56a', meadow: '#8fb35c', park: '#83aa59', scrub: '#84995d', forest: '#64834b' },
  summer: { ...summer, none: '#9ba26c', airfield: '#a5aa6c', homes: '#98a16e', meadow: '#a3a962', park: '#8b9f5d' },
  autumn: { ...summer, none: '#9d9868', airfield: '#a4a06a', homes: '#9b986d', meadow: '#a39d60', park: '#9a945c', scrub: '#928756', forest: '#7b6a42' },
  winter: { ...summer, none: '#949178', airfield: '#9a977c', homes: '#939079', meadow: '#98947a', park: '#918f76', scrub: '#8a8570', forest: '#6b6650', school: '#a09c8e' },
};
const fields: Record<Season, readonly string[]> = {
  spring: ['#94a95c', '#a7b35f', '#8bab54', '#b39f72', '#d6c04a', '#9cb35a', '#a58e6c', '#a9b065'], // rape blossoms in May
  summer: ['#c9b565', '#b3b060', '#99a85a', '#bba673', '#d1c07a', '#a6ad5f', '#ae9468', '#c2b96a'],
  autumn: ['#ab9a68', '#9c8a63', '#a08a5a', '#94795a', '#b5a36c', '#8f9159', '#8b7257', '#a69763'],
  winter: ['#9a8f74', '#8f8570', '#8c8a6c', '#867561', '#a0967a', '#87876a', '#7f6e5b', '#968c70'],
};

let season: Season = 'spring';
export const setSeason = (now: Season): void => { season = now; };
export const greenOf = (): Greens => grounds[season];
export const fieldsOf = (): readonly string[] => fields[season];
/** Fewer trees blossom than have leaves. */
export const leavesOf = (now: Season = season): { fir: readonly string[]; leafy: readonly string[] } => {
  const { firs, leaves, blossoms } = natureOf(now);
  const calm = (list: readonly string[]) => list.map((c) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as [number, number, number]; const grey = (r + g + b) / 3; return `#${[r, g, b].map((v) => Math.round(v * 0.84 + grey * 0.12).toString(16).padStart(2, '0')).join('')}`; });
  return { fir: calm(firs.map((c) => c)), leafy: calm([...leaves, ...leaves, ...blossoms.slice(0, 1)]) };
};
