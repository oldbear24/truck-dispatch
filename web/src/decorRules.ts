/** A place for something that the player chooses for its looks, in a yard, on a land or in the own flat. */
export interface Place { name: string; kind: string; /** It cannot be empty. */ isNeeded?: boolean }
/** Something that fits into all places of its kind. */
export interface Item { id: string; name: string; kind: string; /** In whole euros. */ price: number }

/** The rules for decorating, for one list of places and things. The server has the same ones. */
export function rulesOf<S extends string, I extends Item>(places: Readonly<Record<S, Place>>, items: readonly I[]) {
  type Id = I['id'];
  type Look = Partial<Record<S, Id>>;
  /** What the player has bought so far, also what is put away. */
  type Owned = Partial<Record<Id, number>>;
  const names = Object.keys(places) as S[];
  const itemsFor = (slot: S): I[] => items.filter((item) => item.kind === places[slot].kind);
  const itemOf = (id: string): I | undefined => items.find((item) => item.id === id);
  /** What is in a needed place from the beginning. */
  const standardFor = (slot: S): Id | undefined => (places[slot].isNeeded ? itemsFor(slot).find((item) => item.price === 0)!.id : undefined);

  /** Everything in these places, also what nobody has chosen. What this page does not know is left out, because a newer server can know more. */
  const fill = (look: Look, slots: readonly S[]): Look => Object.fromEntries(slots.flatMap((slot) => {
    const chosen = look[slot];
    const id = chosen && itemsFor(slot).some((item) => item.id === chosen) ? chosen : standardFor(slot);
    return id ? [[slot, id]] : [];
  })) as Look;

  /** Puts something in a place, or takes it away with null. Only what differs from the beginning is kept. */
  const put = (look: Look, slot: S, id: Id | null): Look => {
    const { [slot]: _, ...rest } = look;
    return (id === null || id === standardFor(slot) ? rest : { ...rest, [slot]: id }) as Look;
  };

  /** Everything that is wrong with a look, for the test that the server has the same rules. */
  const problemsIn = (look: Readonly<Record<string, string>>, slots: readonly S[]): string[] => Object.entries(look).flatMap(([slot, id]) => {
    if (!slots.includes(slot as S)) return `no such place: ${slot}`;
    return itemsFor(slot as S).some((item) => item.id === id) ? [] : `does not fit: ${id} in ${slot}`;
  });

  const count = (look: Look): Map<Id, number> => {
    const all = new Map<Id, number>();
    for (const id of Object.values(look) as Id[]) all.set(id, (all.get(id) ?? 0) + 1);
    return all;
  };

  /** What has to be bought for a look, with its price in cents. Whatever was bought once can be put away and taken out again for free. */
  const toBuy = (look: Look, owned: Owned): { item: I; count: number; price: number }[] => [...count(look)].flatMap(([id, used]) => {
    const [item, more] = [itemOf(id), used - (owned[id] ?? 0)];
    return item && item.price > 0 && more > 0 ? { item, count: more, price: more * item.price * 100 } : [];
  });

  return {
    places, names, itemsFor, itemOf, standardFor, fill, put, problemsIn, toBuy,
    priceOf: (look: Look, owned: Owned): number => toBuy(look, owned).reduce((sum, { price }) => sum + price, 0),
    /** How many of a thing are bought and not in use. */
    spare: (id: Id, look: Look, owned: Owned): number => (owned[id] ?? 0) - (count(look).get(id) ?? 0),
    sameLook: (a: Look, b: Look): boolean => names.every((slot) => (a[slot] ?? standardFor(slot)) === (b[slot] ?? standardFor(slot))),
  };
}
export type Rules<S extends string, I extends Item> = ReturnType<typeof rulesOf<S, I>>;
