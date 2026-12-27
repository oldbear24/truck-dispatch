import type { BuildingKind, Level } from './models/buildings';
import type { YardSize } from './models/plans';
import type { Plot } from './models/yard';

export type Example = 'new' | 'growing' | 'full';

/** Short notes for plots: a letter for the building and its level, `+` while it is being built, `-` for a free plot. */
const notes: Record<YardSize, Record<Example, string>> = {
  small: { new: 'w1 - o1', growing: 'w1 s2+ o2', full: 's2 w3 o3' },
  medium: { new: '- s1 w1+ - o1 -', growing: 'w1 s2 w2 s1+ o2 -', full: 'w2 s3 w3 o3 o1 s2' },
  large: {
    new: '- s1 w1 - - - o1 f1 - -',
    growing: 'w2 s2 w1 - w2+ - o2 f2 c1 -',
    full: 'w3 s3 w2 w3 s2 o2 o3 f3 c3 c2',
  },
};
const kinds: Record<string, BuildingKind> = { s: 'workshop', w: 'warehouse', o: 'office', f: 'fuel', c: 'wash' };

export function examplePlots(size: YardSize, example: Example): Plot[] {
  return notes[size][example].split(' ').map((note) => {
    const building = kinds[note[0]!];
    return building ? { building, level: Number(note[1]) as Level, inWork: note.endsWith('+') } : { building: 'free', level: 1, inWork: false };
  });
}
