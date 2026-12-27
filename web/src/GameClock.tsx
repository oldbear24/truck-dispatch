import { type CalendarDay, dayText } from './almanac/calendar';
import { gameHour } from './format';

/** The day and the time in the game. All other times on the screen are the player's own. */
export function GameClock({ time, day }: { time: number; day: CalendarDay }) {
  return <p className="game-time" title={`Year ${day.year}`}><span>Game time</span> {dayText(day)}, {gameHour(time)}</p>;
}
