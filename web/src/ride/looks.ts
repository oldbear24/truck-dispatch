import type { Nature, Season } from '../yard/outside';
import { natureOf } from '../yard/outside';
import type { Thing, Tone } from './pieces';

// All colours of the ride, for each season.

const always = {
  earth: '#728a53', town: '#7f8b62', works: '#918f86', sand: '#d8c79c', paved: '#a4a39d', water: '#4f86a8', track: '#a08f6d', gravel: '#8d857a', lane: '#59616a', side: '#a49c84',
  asphalt: '#565d64', shoulder: '#646b72', line: '#f1f4f5', steel: '#b9c2c9', concrete: '#98978f', deck: '#a3a59f', tunnel: '#8f8d84', light: '#fff3d8', court: '#9a9a8c',
};

const seasons: Record<Season, Partial<Record<Tone, string>>> = {
  spring: { grain: '#77924b', straw: '#8ea254', green: '#628342', fresh: '#83a64c', soil: '#846d52', rape: '#d3ba31', meadow: '#708f4d', hay: '#829f54', park: '#6b8d50', scrub: '#687f4e', forest: '#425a3a', verge: '#749051', bank: '#6a844d' },
  summer: { grain: '#c3a649', straw: '#ccb564', green: '#698044', fresh: '#7a904d', soil: '#917654', rape: '#aa9746', meadow: '#72874d', hay: '#8e9757', park: '#67824e', scrub: '#657749', forest: '#3b5235', verge: '#798853', bank: '#6e7f4d' },
  autumn: { grain: '#b09253', straw: '#b49b60', green: '#75804b', fresh: '#6f824a', soil: '#6f5944', rape: '#7a6a49', meadow: '#78804f', hay: '#898858', park: '#7b8050', scrub: '#80734a', forest: '#524e34', verge: '#7d8053', bank: '#74784c' },
  winter: { grain: '#887b5a', straw: '#908461', green: '#6f7759', fresh: '#697452', soil: '#655547', rape: '#706550', meadow: '#73795b', hay: '#7e7f62', park: '#70775c', scrub: '#716c59', forest: '#4b4b3c', verge: '#74785e', bank: '#6d7157' },
};

export const colourOf = (tone: Tone, season: Season = 'summer'): string => seasons[season][tone] ?? always[tone as keyof typeof always];

const walls = ['#efe3cb', '#e6cfa6', '#d9a98d', '#cfd9c4', '#ece8de', '#bfd0dc', '#f0d795', '#d9ab8c', '#e0b9ae', '#c98f74', '#d8d0bf'];
const roofs = ['#a9543d', '#93493a', '#7a5a50', '#b4644a', '#8b4f3f', '#5f6469'];

/** The colours that a kind of thing can have. One of them is chosen for each place. */
export function coloursFor(thing: Thing | 'roof' | 'car', season?: Season): readonly string[] {
  const nature: Nature = natureOf(season);
  switch (thing) {
    case 'fir': return ['#3f6f45', '#4a7c49', '#38643f', '#578450'];
    case 'leafy': return nature.isBare ? ['#8a7563', '#7d6a5a'] : [...nature.leaves, ...nature.blossoms.slice(0, 1)];
    case 'bush': return nature.isBare ? ['#8d7d68', '#76805a'] : nature.leaves;
    case 'house': case 'shop': case 'church': return walls;
    case 'wagon': return ['#b5382c', '#2d6fa8', '#3f7f4f', '#c9a531'];
    case 'hut': return ['#8a6a4d', '#7a5c44', '#96785a'];
    case 'fence': return ['#a08e76'];
    case 'haystack': return ['#c0a95f', '#b39b55'];
    case 'cow': return ['#ffffff', '#f2dcc4'];
    case 'flowers': return season === 'winter' ? ['#a49c78'] : season === 'autumn' ? ['#c9b48a', '#b98f6a'] : ['#ffffff', '#ffe27a', '#f0a9c4', '#b9b4f0'];
    case 'rock': return ['#9a9893', '#8b8a87', '#a7a299'];
    case 'silo': return ['#d5dadd', '#c3cbd0', '#d9d2c4'];
    case 'crane': return ['#c9402f', '#2f6fb8', '#d9a531'];
    case 'winding': return ['#7d4034', '#5d6b75'];
    case 'block': return ['#e3ddd0', '#d6cdbd', '#cfd6da', '#e6d3b8'];
    case 'roof': return roofs;
    case 'hall': return ['#dfe4e7', '#c5d0d8', '#cfd8cf', '#d9cfc0', '#9fb4c6'];
    case 'car': return ['#b23a2c', '#386ba3', '#cfd4d8', '#4a545e', '#c0922f', '#8c979f', '#dfe2e4', '#3b6b54'];
    default: return ['#ffffff'];
  }
}
