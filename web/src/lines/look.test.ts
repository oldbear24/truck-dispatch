import { describe, expect, it } from 'vitest';
import { firstLook } from './look';

describe('a carrier that nobody has painted', () => {
  const company = { name: 'Novák Trans', main: '#112233', second: '#ddeeff' };
  it('wears the colours of its company, and a plane stays white on top', () => {
    expect(firstLook({ kind: 'train' }, { number: 2 }, company)).toMatchObject({ kind: 'train', main: '#112233', second: '#ddeeff', company: 'Novák Trans', registration: '2' });
    expect(firstLook({ kind: 'plane' }, { number: 1 }, company)).toMatchObject({ main: '#f4f6f7', second: '#112233', registration: 'OK-1' });
    expect(firstLook({ kind: 'boat' }, { number: 1 }, company).second).toBe('#112233');
  });
});
