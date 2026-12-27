import { gameClock } from './format';

/** The time in the game. All other times on the screen are the player's own. */
export function GameClock({ time }: { time: number }) {
  return <p className="game-time"><span>Game time</span> {gameClock(time)}</p>;
}
