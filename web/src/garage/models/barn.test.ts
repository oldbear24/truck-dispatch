import { describe, expect, it } from 'vitest';
import { asFound, type Barn, isRestored, restoreSteps } from '../catalogue/barn';
import { type Vehicle, vehicleModels } from '../catalogue/vehicles';
import { buildVehicle } from './build';
import { flickering, floating } from './check';
import { corners, expectSound, looksOf, piecesOf } from './testing';

const finds = vehicleModels.filter((m) => m.isOld).map((m) => m.id);
/** From the blanket to the last step, as one does them in the yard. */
const stages: (Barn | undefined)[] = [{ isCovered: true, done: [] }, ...restoreSteps.map((_, i) => ({ done: restoreSteps.slice(0, i) })), undefined];
const nameOf = (barn?: Barn) => (barn?.isCovered ? 'blanket' : barn ? barn.done.join(' ') || 'uncovered' : 'finished');

describe('an old truck from a barn', () => {
  it('is one of two that no dealer has', () => expect(finds).toEqual(['murmel', 'pelikan']));

  it.each(finds)('looks different after each step, is sound, does not flicker and does not float: %s', (model) => {
    const seen = new Map<string, string>();
    for (const barn of stages) {
      const vehicle: Vehicle = { model, ...(barn && { barn }) };
      const name = `${model} ${nameOf(barn)}`;
      const kit = buildVehicle(vehicle);
      expectSound(kit, name);
      expect(flickering(kit.body.build()), name).toEqual([]);
      expect(floating(piecesOf(kit)).map((box) => box.map((v) => v.toFixed(2)).join(' ')), name).toEqual([]);
      const looks = looksOf(kit) + JSON.stringify(asFound(vehicle));
      expect(seen.get(looks), name).toBeUndefined();
      seen.set(looks, name);
      expect(kit.body.index.length / 3, name).toBeLessThan(9_500);
      expect(buildVehicle(vehicle, null, true).body.index.length / 3, name).toBeLessThan(2_600);
      // Nothing goes into the ground, and it stands on it, also on flat tyres.
      const lowest = Math.min(...corners(kit).map((c) => c.y));
      expect(lowest, name).toBeGreaterThan(-0.02);
      expect(lowest, name).toBeLessThan(0.02);
    }
  }, 60_000);

  it.each(finds)('can be restored in any order: %s', (model) => {
    for (let mask = 0; mask < 32; mask++) {
      const done = restoreSteps.filter((_, i) => mask & (1 << i));
      const kit = buildVehicle({ model, barn: { done } });
      expect(floating(piecesOf(kit)).map((box) => box.map((v) => v.toFixed(2)).join(' ')), `${model} ${done.join()}`).toEqual([]);
    }
  }, 60_000);

  it('is a truck like any other when all steps are done', () => {
    const vehicle: Vehicle = { model: 'murmel', name: 'Marta', condition: { engine: 80 }, dirt: 0.3 };
    const done: Vehicle = { ...vehicle, barn: { done: restoreSteps } };
    expect([isRestored(vehicle), isRestored(done), isRestored({ barn: { done: ['body'] } }), isRestored({ barn: { isCovered: true, done: restoreSteps } })]).toEqual([true, true, false, false]);
    expect(asFound(done)).toEqual(done);
    expect(looksOf(buildVehicle(done))).toBe(looksOf(buildVehicle(vehicle)));
  });

  it('keeps the colours of the player, and is grey only between new metal and new paint', () => {
    const paint = { main: '#112233' };
    const mainOf = (done: Barn['done']) => buildVehicle({ model: 'pelikan', paint, barn: { done } }).coats[0]!.main;
    expect([mainOf([]), mainOf(['body', 'paint'])]).toEqual(['#112233', '#112233']);
    expect(mainOf(['body'])).not.toBe('#112233');
  });
});
