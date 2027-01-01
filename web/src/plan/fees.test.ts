import { describe, expect, it } from 'vitest';
import type { LoadFee } from '../api';
import { clock } from '../format';
import { feeText } from './fees';

const goal = (id: number) => ['Kiel', 'Brno', 'Ulm'][id - 1]!;
const fee = (freightId: number, why: LoadFee['why'], fee = why === 'later' ? 7_500 : 5_000): LoadFee => ({ freightId, fee, why });
const text = (...cancelFees: LoadFee[]) => feeText({ cancelFees }, goal);

describe('why giving loads back costs so much', () => {
  it('is not said when there is nothing to explain', () => {
    expect([feeText({}, goal), text(), text(fee(1, 'first')), text(fee(1, 'old')), text(fee(1, 'old', 0), fee(2, 'old', 0))]).toEqual([null, null, null, null, null]);
  });

  it('is said for one load, and for several with the same price', () => {
    expect(text(fee(1, 'later'))).toBe('This costs €75, because you gave a load back less than 24 hours ago.');
    expect(text(fee(1, 'first'), fee(2, 'first'))).toBe('2 loads go back, €50 each.');
    expect(text(fee(1, 'old'), fee(2, 'first'))).toBe('2 loads go back, €50 each.');
    expect(text(fee(1, 'later'), fee(2, 'later'), fee(3, 'later'))).toBe('3 loads go back, €75 each, because you gave a load back less than 24 hours ago.');
  });

  it('names the loads that still have their old price', () => {
    expect(text(fee(1, 'old'), fee(2, 'later'))).toBe('2 loads go back. The load to Brno costs €75, because you gave a load back less than 24 hours ago. The load to Kiel still has its old price, €50.');
    expect(text(fee(1, 'old', 0), fee(2, 'later'), fee(3, 'later'))).toBe('3 loads go back. The loads to Brno and Ulm cost €75 each, because you gave a load back less than 24 hours ago. The load to Kiel costs nothing.');
    expect(text(fee(1, 'old', 0), fee(2, 'first'))).toBe('2 loads go back. The load to Brno costs €50. The load to Kiel costs nothing.');
  });

  it('says when it is cheaper again, if the server knows the price of then', () => {
    const at = Date.now() + 5 * 3_600_000;
    expect(feeText({ cancelFees: [fee(1, 'later')], feeFallsAt: at, feeFallsTo: 5_000 }, goal)).toMatch(`From ${clock(at)}, it is €50 again.`);
    expect(feeText({ cancelFees: [fee(1, 'later'), fee(2, 'later')], feeFallsAt: at, feeFallsTo: 5_000 }, goal)).toMatch(`From ${clock(at)}, it is €50 each again.`);
    expect(feeText({ cancelFees: [fee(1, 'later')], feeFallsAt: at }, goal)).not.toMatch('From');
  });
});
