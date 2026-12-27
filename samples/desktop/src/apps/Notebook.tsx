import { gameClock } from '../game/format';
import type { Page } from '../game/notebook';
import { pageText } from '../game/text';
import { cityName } from '../game/world';

/** What the player's trucks found in each city, for the time when nobody is there. */
export function Notebook({ pages, onShow }: { pages: Page[]; onShow: (city: string) => void }) {
  return (
    <>
      <p className="hint">Your drivers write down what they find in each city.</p>
      <ul className="notebook">
        {pages.map((p) => (
          <li key={p.city}>
            <button type="button" title={`Show ${cityName(p.city)} on the map`} onClick={() => onShow(p.city)}>
              <span className="place">{cityName(p.city)}</span>
              <span>{pageText(p)}</span>
              <time>Last visit {gameClock(p.lastAt)}</time>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
