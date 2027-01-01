// The id of a line says what goes there: "rail" is the first line of the trains, and "rail-2" the second one.

export type LineKind = 'train' | 'plane' | 'boat';
const kinds: Readonly<Record<string, LineKind>> = { rail: 'train', air: 'plane', river: 'boat' };
const ids: Readonly<Record<LineKind, string>> = { train: 'rail', plane: 'air', boat: 'river' };

/** What goes on a line, also before the page has asked for the lines. Undefined for an id that it does not know. */
export const kindOfLine = (id: string): LineKind | undefined => kinds[/^([a-z]+)(?:-\d+)?$/.exec(id)?.[1] ?? ''];
/** The word of a line in an address: "train", and "train2" for the second line of the trains. */
export const wordOfLine = (id: string): string => `${kindOfLine(id) ?? 'train'}${/-(\d+)$/.exec(id)?.[1] ?? ''}`;
/** The line of such a word, or undefined for any other word. */
export function lineOfWord(word: string | undefined): string | undefined {
  const [, kind, more] = /^(train|plane|boat)(\d+)?$/.exec(word ?? '') ?? [];
  return kind && `${ids[kind as LineKind]}${more ? `-${more}` : ''}`;
}
