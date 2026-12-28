import { expect, it } from 'vitest';
import { problemsOf } from './rules';
import { trailerLike, trailerTypes } from './trailers';
import { modelOf } from './vehicles';

const truck = { model: 'regional', paint: { main: '#123456' }, parts: { scheme: 'scheme-band' }, dirt: 0.4 } as const;

it.each(trailerTypes)('makes a trailer that is allowed, in the colours of the truck: %s', (type) => {
  const trailer = trailerLike(type, truck);
  expect(trailer).toMatchObject({ model: type, dirt: 0.4, parts: { scheme: 'scheme-band' } });
  expect(Object.values(trailer.paint!)).toContain('#123456');
  expect(problemsOf(trailer)).toEqual([]);
  expect(modelOf(type).kind).toBe('trailer');
});

it('keeps a reefer white, but always shows a colour of the company', () => {
  expect(trailerLike('reefer', truck).paint).toMatchObject({ main: modelOf('reefer').paint.main, second: '#123456' });
  expect(trailerLike('reefer', { model: 'regional' }).parts).toEqual({ scheme: 'scheme-wave' });
  expect(trailerLike('reefer', { model: 'van' }).paint!.second).toBe(modelOf('van').paint.second); // a white van
});

it('shows only cargo that one can see', () => {
  expect(trailerLike('tipper', truck, 'coal').cargo).toBe('coal');
  expect(trailerLike('container', truck, 'container').cargo).toBe('container');
  expect(trailerLike('container', truck)).not.toHaveProperty('cargo');
  expect(trailerLike('curtain', truck, 'coal')).not.toHaveProperty('cargo');
});
