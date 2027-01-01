import type { RestoreStep } from '../garage/catalogue/barn';
import type { VehicleId } from '../garage/catalogue/vehicles';
import { restoreSteps } from '../garage/catalogue/barn';
import { findSteps } from '../garage/carriers/found';
import type { Address } from '../address';
import type { Line, Lines } from '../lines/api';
import { kindOf, stopName } from '../lines/words';
import { type AnyFind, type CarrierFind, isCarrierFind } from './api';

export const stepText: Record<RestoreStep, { name: string; does: string; start: string }> = {
  body: { name: 'Body', does: 'New metal where the rust was. The birds get a nest box on the wall.', start: 'Repair the body' },
  paint: { name: 'Paint', does: 'Its old colour again, in three thin coats.', start: 'Paint it' },
  engine: { name: 'Engine', does: 'Everything out, everything clean, and everything back in.', start: 'Repair the engine' },
  cab: { name: 'Cab', does: 'Windows, seats, and a steering wheel that turns.', start: 'Repair the cab' },
  wheels: { name: 'Wheels', does: 'New tyres, and brakes that really brake.', start: 'Repair the wheels' },
};

/** The first words after the blanket is gone, as proposed in docs/STORY.md. */
export const firstLook: Partial<Record<VehicleId, { called: string; words: string }>> = {
  murmel: { called: 'A Grantl H 55!', words: 'From the fifties, with a long nose and a serious face. Everybody calls it Murmel, because it whistles on the way up and sleeps all winter. This time it has slept a little longer.' },
  pelikan: { called: 'A Zorza Pelikan!', words: 'From the sixties, round like a drop of water. Only a few hundred were built, and most of them carried fish. You can still smell it a little.' },
};

type StepText = (typeof stepText)[RestoreStep];
const carrierSteps: Record<Line['kind'], Record<string, StepText>> = {
  train: {
    boiler: { name: 'Boiler', does: 'New pipes inside, and new brass outside. Then it bubbles again.', start: 'Repair the boiler' },
    wheels: { name: 'Wheels', does: 'Round again, all of them, with rods that move and brakes that hold.', start: 'Repair the wheels' },
    cab: { name: 'Cab', does: 'The boards come down, and somebody finds a very old sandwich.', start: 'Repair the cab' },
    paint: { name: 'Paint', does: 'Black, in three thin coats, and red where it turns.', start: 'Paint it' },
    whistle: { name: 'Whistle', does: 'A small thing of brass. The whole village waits for it.', start: 'Repair the whistle' },
  },
  plane: {
    engines: { name: 'Engines', does: 'Eighteen cylinders out, clean, and in again. None is left over.', start: 'Repair the engines' },
    wings: { name: 'Wings', does: 'New metal where the owls had their door.', start: 'Repair the wings' },
    cockpit: { name: 'Cockpit', does: 'All needles move again, and most of them say the same.', start: 'Repair the cockpit' },
    paint: { name: 'Paint', does: 'Silver, as it was, with a blue line.', start: 'Paint it' },
    tyres: { name: 'Tyres', does: 'Two large ones and a very small one.', start: 'Change the tyres' },
  },
  boat: {
    hull: { name: 'Hull', does: 'New metal below the water. The ducks get another place.', start: 'Repair the hull' },
    engine: { name: 'Steam engine', does: 'Everything out, everything clean, and everything back in.', start: 'Repair the engine' },
    bridge: { name: 'Bridge', does: 'Windows, a wheel of wood, and a hook for the cap.', start: 'Repair the bridge' },
    paint: { name: 'Paint', does: 'Dark blue outside, and red for the chimney.', start: 'Paint it' },
    ropes: { name: 'Ropes', does: 'New ropes and new fenders, so that it can come near again.', start: 'Get new ropes' },
  },
};
/** The steps of a find, in their usual order. */
export const stepsOf = (find: AnyFind): readonly string[] => (isCarrierFind(find) ? findSteps[find.type] : restoreSteps);
export const textOf = (find: AnyFind, step: string): StepText => (isCarrierFind(find) ? carrierSteps[find.type][step] : stepText[step as RestoreStep]) ?? { name: step, does: '', start: 'Repair it' };

/** The first words after the cloth is gone, as proposed in docs/STORY.md. */
const carrierLook: Record<Line['kind'], { called: string; words: string }> = {
  train: { called: 'A steam locomotive!', words: 'From the thirties, black, heavy and very patient. Everybody calls it Bublina, because it bubbles for a while before it moves. First its coffee, then the work.' },
  plane: { called: 'An old passenger plane!', words: 'From the fifties, round and friendly. Everybody calls it Beruška. It was never quick, and it still says hello to every village.' },
  boat: { called: 'A steam tug!', words: 'From the twenties, with a chimney that has to bow under each bridge. Everybody calls it Mrož, because it snores in the harbour and only gets up for work.' },
};
export const firstLookOf = (find: AnyFind): { called: string; words: string } | undefined => (isCarrierFind(find) ? carrierLook[find.type] : find.known ? firstLook[find.known.model] : undefined);

export const addressOf = (find: AnyFind): Address => ({ panel: 'trucks', find: find.id, ...(isCarrierFind(find) && { line: find.line }) });
/** The stop where it is restored, such as "Uhříněves rail terminal". */
export function stopOf(find: CarrierFind, lines: Lines | null): string { const line = lines?.lines.find((l) => l.id === find.line); return line ? stopName(line, find.stop) : `the ${kindOf[find.type].stop}`; }
/** Where somebody has seen it. */
export const foundIn: Record<Line['kind'], string> = { train: 'In a shed near', plane: 'In an old hangar near', boat: 'In an old harbour near' };
