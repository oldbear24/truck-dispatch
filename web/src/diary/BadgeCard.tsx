import { useState } from 'react';
import type { Truck } from '../api';
import { Confetti } from '../Confetti';
import { go } from '../navigation';
import { read, write } from '../storage';
import { Badge } from './Badge';
import './diary.css';
import { kmText } from './words';

const key = 'truck-dispatch-badges-seen';
/** The feast is over after a day. */
const lasts = 24 * 3_600_000;
/** The km that a vehicle celebrates today, for the yard. Also other companies have such a day. */
export const feastOf = ({ badge }: Pick<Truck, 'badge'>, now: number): number | undefined => (badge && now - badge.at < lasts ? badge.km : undefined);
const nameOf = ({ id, badge }: Truck) => `${id}/${badge!.km}`;

/** The vehicles that have just got a badge, without those that the player has seen. */
export const newBadges = (fleet: readonly Truck[], seen: readonly string[], now: number): Truck[] =>
  fleet.filter((t) => feastOf(t, now) && !seen.includes(nameOf(t)));

/** A small feast in the yard for a vehicle that has reached a round number of km. */
export function BadgeCard({ fleet, now }: { fleet: readonly Truck[]; now: number }) {
  const [seen, setSeen] = useState(() => (read(key) ?? '').split(' ').filter(Boolean));
  const [truck] = newBadges(fleet, seen, now);
  if (!truck) return null;
  const look = () => {
    // Only the last ones count, because all others are older than a day.
    const next = [...seen, nameOf(truck)].slice(-40);
    setSeen(next);
    write(key, next.join(' '));
  };
  return (
    <section className="card badge-card" aria-label={`${truck.name} has a new badge`}>
      <span className="party-badge"><Badge km={truck.badge!.km} /><Confetti /></span>
      <div>
        <h2>{kmText(truck.badge!.km)} with {truck.name}</h2>
        <p>There is a new badge on the grille, and cake in the yard. The dog has had some, too.</p>
        <div className="buttons">
          <button type="button" className="plain" onClick={() => { look(); go({ panel: 'trucks', truck: truck.id, isDiary: true }); }}>Read its diary</button>
          <button type="button" className="quiet" onClick={look}>Well done</button>
        </div>
      </div>
    </section>
  );
}
