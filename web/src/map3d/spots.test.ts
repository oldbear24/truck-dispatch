import { Box3, Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { natureOf } from '../yard/outside';
import { footprints, type SpotKind } from './footprints';
import { createSpot } from './spots';

const kinds = Object.keys(footprints).filter((kind): kind is SpotKind => !kind.startsWith('yard-'));

describe.each(kinds)('the model of %s', (kind) => {
  const [mesh] = createSpot(kind, natureOf('summer')).children as [Mesh];

  it('stays on its own ground', () => {
    const { min, max } = new Box3().setFromObject(mesh);
    const { left, right, back, front } = footprints[kind];
    // The arm of a lamp or a crane may reach over a little.
    expect(min.x).toBeGreaterThan(left - 3.5);
    expect(max.x).toBeLessThan(right + 3.5);
    expect(min.z).toBeGreaterThan(back - 1);
    expect(max.z).toBeLessThan(front + 1);
  });

  it('is small enough for many of them', () => {
    expect(mesh.geometry.getIndex()!.count / 3).toBeLessThan(26_000);
  });
});
