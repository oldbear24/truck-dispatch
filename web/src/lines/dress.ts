import type { Line, LineLook } from './api';

type Looks = NonNullable<Line['looks']>;
/** A look together with the name, as the player tries them and the server stores them. */
export interface CarrierDress { name: string | null; look: LineLook }

/** The same words as for trucks. */
export const schemes: readonly { id: LineLook['scheme']; name: string; description: string }[] = [
  { id: 'plain', name: 'One colour', description: 'Simple and serious.' },
  { id: 'twotone', name: 'Two colours', description: 'The second colour covers the lower third.' },
  { id: 'roof', name: 'Light top', description: 'The second colour covers the top.' },
  { id: 'band', name: 'Belt', description: 'A wide and a thin line go all the way around.' },
  { id: 'slash', name: 'Slanted stripes', description: 'Two slanted stripes that look fast, even when it stands.' },
  { id: 'wave', name: 'Wave', description: 'The second colour rises and falls like the sea.' },
];

export const extraName: Readonly<Record<string, string>> = {
  'lamps-long': 'Long-range lamps', 'horn-deep': 'Deep horn', 'sign-front': 'Sign with its name', flags: 'Small flags',
  'nose-stripe': 'Stripe on the nose', 'lights-bright': 'Bright lights', 'sign-nose': 'Its name on the nose', 'flag-tail': 'Flag on the tail',
  'flag-stern': 'Flag at the stern', 'lamps-deck': 'Lamps on the deck', 'sign-bow': 'Its name at the bow', flowers: 'Flowers at the wheelhouse',
};

const isPainted = (a: LineLook, b: LineLook) => a.main !== b.main || a.second !== b.second || a.scheme !== b.scheme;
const added = (now: LineLook, next: LineLook) => next.extras.filter((id) => !now.extras.includes(id));
const gone = (now: LineLook, next: LineLook) => now.extras.filter((id) => !next.extras.includes(id));
/** Spaces around a name do not count, and an empty one is the number again. */
export const tidy = ({ name, look }: CarrierDress): CarrierDress => ({ name: name?.trim() || null, look });

/** Everything that is new, with its price. Names and taking something off are free. */
export function changesOf(before: CarrierDress, after: CarrierDress, { paint, extras }: Looks): { id: string; text: string; price: number }[] {
  const [now, next] = [tidy(before), tidy(after)];
  const price = (id: string) => extras.find((e) => e.id === id)?.price ?? 0;
  return [
    ...(now.name === next.name ? [] : [{ id: 'name', text: next.name === null ? 'No own name' : `Name: ${next.name}`, price: 0 }]),
    ...(isPainted(now.look, next.look) ? [{ id: 'paint', text: 'New paint', price: paint }] : []),
    ...added(now.look, next.look).map((id) => ({ id, text: extraName[id] ?? id, price: price(id) })),
    ...gone(now.look, next.look).map((id) => ({ id, text: `Without: ${extraName[id] ?? id}`, price: 0 })),
  ];
}
/** The server works out the same, and refuses another price. */
export const priceOf = (now: CarrierDress, next: CarrierDress, looks: Looks): number => changesOf(now, next, looks).reduce((sum, c) => sum + c.price, 0);

/** One of the changes goes back to how it was. */
export function takeBack(now: CarrierDress, next: CarrierDress, id: string): CarrierDress {
  if (id === 'name') return { ...next, name: now.name };
  if (id === 'paint') return { ...next, look: { ...now.look, extras: next.look.extras } };
  return { ...next, look: { ...next.look, extras: now.look.extras.includes(id) ? [...next.look.extras, id] : next.look.extras.filter((e) => e !== id) } };
}
