import type { RestoreStep } from '../garage/catalogue/barn';
import type { VehicleId } from '../garage/catalogue/vehicles';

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
