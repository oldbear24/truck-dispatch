import type { World } from './api';
import { gameClock } from './format';

/** The time in the game. All other times on the screen are the player's own. */
export function GameClock({ world, now }: { world: World; now: number }) {
  return <p className="game-time"><span>Game time</span> {gameClock(world.epoch + (now - world.epoch) * world.speed)}</p>;
}
