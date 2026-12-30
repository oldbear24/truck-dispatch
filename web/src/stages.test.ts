// @ts-expect-error There are no types for Node in this project.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Segment, StageKind, Truck } from './api';
import { blocksOf } from './board/blocks';
import { height } from './panels/Tachograph';
import { kinds as inRide } from './ride/stages';
import { layoutOf } from './ride/stand';
import { stageName, stageText, truckState } from './text';

// The server decides which stages there are. When it learns a new one, this test says what the page does not know about it yet.

const source: string = readFileSync('../server/internal/sim/hours.go', 'utf8');
const kinds = [...source.matchAll(/^\t\w+\s+SegmentKind = "(\w+)"/gm)].map((m) => m[1] as StageKind);
/** Every file of the page with a style for them. */
const styles = ['src/styles.css', 'src/road/road.css'].map((file): string => readFileSync(file, 'utf8')).join('\n');
const names = { city: (id: string) => id, place: () => null } as unknown as Parameters<typeof truckState>[2];

const truckIn = (kind: StageKind) => {
  const segments: Segment[] = [{ kind, leg: 0, startsAt: 0, endsAt: 100, driveFrom: 0, driveTo: 0 }];
  const trip = { departedAt: 0, arrivesAt: 100, dueAt: null, from: 'prague', to: 'kiel', cargo: null, tonnes: null, legs: [{ fromPlace: null, toPlace: null, routeId: 'r', meters: 1, loaded: false }], segments };
  return { id: 1, driver: { name: 'Eva' }, own: {}, trip } as unknown as Truck;
};

it('finds the stages of the server', () => {
  expect(kinds).toContain('drive');
  expect(kinds).toHaveLength((source.match(/SegmentKind = "/g) ?? []).length);
  expect(new Set(Object.keys(stageName))).toEqual(new Set(kinds));
});

describe.each(kinds)('the page knows the stage "%s"', (kind) => {
  it('with a name and a text', () => {
    expect(stageName[kind]).toMatch(/^[A-Z]/);
    const { trip } = truckIn(kind);
    const texts = [stageText(trip!.segments, 0, trip!.legs, () => null), truckState(truckIn(kind), 50, names)];
    for (const text of texts) expect(text).toMatch(/^(?!.*(undefined|null|NaN))[A-Z]/);
  });

  it('with a height and a colour in the strip', () => {
    expect(height[kind]).toBeGreaterThan(0);
    expect(styles).toMatch(new RegExp(`\\.stage-${kind}(?![\\w-])[^{}]*\\{[^}]*fill:[^}]*background:`));
  });

  it('on the board, where only what holds a vehicle up is trouble', () => {
    const isTrouble = ['wait', 'repair', 'check', 'unload_rest'].includes(kind);
    expect(blocksOf(truckIn(kind))[0]!.parts.map((p) => p.look === 'trouble')).toEqual([isTrouble]);
  });

  it('in "Ride along"', () => {
    expect(inRide[kind]).toBeDefined();
    const layout = layoutOf({ kind: inRide[kind], startsAt: 0, endsAt: 1, from: 0, to: 0 }, { right: 4.6, isWide: true }, 'curtain', 1);
    // Only a truck that drives has nothing around it.
    expect(layout.props.length + layout.movers.length > 0).toBe(kind !== 'drive');
  });
});
