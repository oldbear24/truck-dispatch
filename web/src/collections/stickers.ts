import type { Sticker } from '../ride/finds';

/** What each sticker is called, and where one finds it. */
export const about: Record<Sticker, { name: string; hint: string }> = {
  cow: { name: 'Cow', hint: 'Likes meadows, never in winter' },
  hay: { name: 'Hay', hint: 'On the fields in summer and autumn' },
  church: { name: 'Church', hint: 'In many villages' },
  castle: { name: 'Castle', hint: 'Often beside a forest' },
  windmill: { name: 'Windmill', hint: 'Stands in open fields' },
  stork: { name: 'Stork', hint: 'In wet meadows, in spring and summer' },
  deer: { name: 'Deer', hint: 'Early or late, at the edge of a forest' },
  tractor: { name: 'Tractor', hint: 'Works in the fields by day' },
  bus: { name: 'Bus', hint: 'Comes towards you now and then' },
  'ice-cream-van': { name: 'Ice cream van', hint: 'On country roads when it is warm' },
  'police-car': { name: 'Police car', hint: 'Comes towards you now and then' },
  balloon: { name: 'Hot-air balloon', hint: 'On calm mornings and evenings' },
  train: { name: 'Train', hint: 'Where a railway is beside the road' },
  'other-truck': { name: 'A neighbour on the road', hint: 'Ride along with somebody else' },
  'plate-at': { name: 'Plate from Austria', hint: 'Tap a car that is close' },
  'plate-cz': { name: 'Plate from Czechia', hint: 'Tap a car that is close' },
  'plate-de': { name: 'Plate from Germany', hint: 'Tap a car that is close' },
  'plate-fi': { name: 'Plate from Finland', hint: 'Tap a car that is close' },
  'plate-pl': { name: 'Plate from Poland', hint: 'Tap a car that is close' },
  'plate-sk': { name: 'Plate from Slovakia', hint: 'Tap a car that is close' },
  'northern-hare': { name: 'Northern hare', hint: 'Rare. White as the snow' },
  'wedding-car': { name: 'Wedding car', hint: 'Rare. Listen for the cans' },
  'circus-truck': { name: 'Circus truck', hint: 'Rare. Red and white' },
};
const rare: ReadonlySet<Sticker> = new Set<Sticker>(['northern-hare', 'wedding-car', 'circus-truck']);
export const isRare = (sticker: Sticker): boolean => rare.has(sticker);
