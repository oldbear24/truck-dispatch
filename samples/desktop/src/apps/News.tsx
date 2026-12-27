import { useState } from 'react';
import { clock, roundChange } from '../game/format';
import { player } from '../game/sim';
import type { NewsItem } from '../game/types';
import { cityName } from '../game/world';
import { TruckSign } from '../TruckSign';

/** What happened, newest first. Each line shows its place on the map. */
export function News({ items, onShow }: { items: NewsItem[]; onShow: (n: NewsItem) => void }) {
  const [known] = useState(() => items[0]?.id ?? 0);
  return (
    <ol className="news">
      {items.map((n) => (
        <li key={n.id} className={n.id > known ? 'is-new' : undefined}>
          <button type="button" title={`Show ${cityName(n.city)} on the map`} onClick={() => onShow(n)}>
            <TruckSign number={n.truck ?? 0} isForeign={n.companyId !== player.id} />
            <span>{n.text}{n.amount !== null && <> <b className={n.amount < 0 ? 'is-bad' : undefined}>{roundChange(n.amount)}</b></>}</span>
            <time>{clock(n.at)}</time>
          </button>
        </li>
      ))}
    </ol>
  );
}
