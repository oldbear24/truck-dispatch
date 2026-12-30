import type { Vehicle } from '../garage/catalogue/vehicles';
import { conditionOf } from '../garage/catalogue/maintenance';

// The smoke of a tired engine, as plain numbers.

/** How much an engine smokes, from 0 to 1. Down to 30 % it burns clean. */
export const smokeOf = ({ condition }: Pick<Vehicle, 'condition'>): number => Math.max(0, Math.min(1, (30 - conditionOf(condition, 'engine')) / 25));

export interface Puff { /** Metres behind the exhaust, and above it. */ behind: number; up: number; /** Away from the middle of the truck. */ side: number; wide: number; /** From 0 for clear to 1. */ thick: number }

const count = 26;

/** All puffs behind one exhaust at a time in seconds. Each one stays where it has left the truck, and gets larger and thinner. */
export function puffsAt(seconds: number, speed: number, amount: number, seed = 0): Puff[] {
  if (amount <= 0) return [];
  const life = 1.9;
  return Array.from({ length: count }, (_, i) => {
    const turn = seconds / life + i / count + seed * 0.37;
    const share = turn - Math.floor(turn);
    // An old engine does not run evenly.
    const luck = Math.abs(Math.sin((Math.floor(turn) * 13 + i) * 12.9898 + seed) * 43758.5453) % 1;
    const age = share * life;
    return {
      // The air behind the truck takes it along for a while.
      behind: 0.15 + speed * age * 0.62, up: (0.55 + 0.5 * luck) * age, side: (0.25 + 0.9 * luck) * age,
      wide: 0.45 + (1 + 0.9 * amount) * age, thick: amount ** 0.6 * (0.42 + 0.3 * luck) * (1 - share) ** 1.1 * Math.min(1, share * 9),
    };
  });
}
