import { type ReactNode, useState } from 'react';
import type { Address, FlatRoom } from '../address';
import { useCityName } from '../cities';
import { clock, duration, money, past, roundChange } from '../format';
import { Icon, type IconName } from '../Icon';
import { Link } from '../Link';
import type { Dressed } from '../yards/DecorPanel';
import '../yards/yards.css';
import { dressHome, type OwnHome } from './api';
import type { HomeSlot } from './decor/catalogue';
import './home.css';
import { homeRules, roomName, roomOf, slotsOf, type Thing } from './rooms';
import { reloadHome } from './useHome';
import { helpSlots, helpText, memoryText, moneyText, placeOf, useOf, waitsText, yearOf } from './words';

export const flatHome = (room: FlatRoom = 'living') => ({ panel: 'home', flat: room }) as const satisfies Address;

/** For the panel that decorates a yard, too. */
export const dressedHome = (home: OwnHome, room: FlatRoom, city: string): Dressed<HomeSlot, Thing> => ({
  rules: homeRules, look: home.look, owned: home.owned, key: 'home-look', home: flatHome(room), title: 'Your flat', label: 'Decorate the flat',
  groups: [{ name: roomName.living, slots: slotsOf('living') }, { name: roomName.bedroom, slots: slotsOf('bedroom') }, { name: 'Both rooms', slots: slotsOf('both') }],
  homeOf: (slot) => flatHome(roomOf(slot, room)), use: (thing) => useOf(thing, home.help, city),
  purse: { name: 'private money', more: home.wage.amount ? undefined : <Link to={{ ...flatHome(room), isWage: true }}>Choose a wage</Link> },
  dress: async (...wish) => { await dressHome(...wish); await reloadHome(); return true; },
});

const helpIcon: Record<(typeof helpSlots)[number], IconName> = { bed: 'bed', desk: 'desk', kitchen: 'kitchen' };

/** The flat, its private money, what helps a little in it, and the ways to change it. */
export function FlatCard({ home, room }: { home: OwnHome; room: FlatRoom }) {
  const city = useCityName()(home.city);
  const all = homeRules.fill(home.look, homeRules.names);
  return (
    <section className="card yard-card home-card">
      <h2>Your flat in {city}</h2>
      {home.address && <p className="hint">{home.address.name}</p>}
      <p className="home-money"><span>Private money</span><b>{money(home.money)}</b></p>
      <ol>
        {helpSlots.map((slot) => {
          const item = homeRules.itemOf(all[slot] ?? '');
          return (
            <li key={slot}>
              <Link to={{ ...flatHome(roomOf(slot, room)), isDecor: true, slot }} data-choice={`slot-${slot}`} className={item ? 'plot-link' : 'plot-link is-free'}>
                <Icon name={helpIcon[slot]} />
                <span className="called">{item?.name ?? homeRules.places[slot].name}</span>
                <span className="when">{item ? '' : 'Empty'}</span>
                <span className="state">{helpText(slot, home.help[slot].level, home.help, city)}</span>
              </Link>
            </li>
          );
        })}
      </ol>
      <div className="yard-ways">
        <Link to={{ ...flatHome(room), isDecor: true }} data-choice="decor" className="plain">Decorate</Link>
        {home.address && <Link to={{ panel: 'map', flat: 'living' }} className="plain">Show on the map</Link>}
      </div>
    </section>
  );
}

/** What the company pays its owner, in few words. Everything else is behind the button. */
export function WageCard({ home: { wage }, room, now }: { home: OwnHome; room: FlatRoom; now: number }) {
  const { amount, nextAt, waits } = wage;
  return (
    <section className="card home-card">
      <h2>Your wage</h2>
      {amount > 0 ? (
        <>
          <p className="home-money"><span>With every bill</span><b>{money(amount)}</b></p>
          <p className="hint">{money(yearOf(wage, amount))} in a game year. {nextAt !== null && `The next one comes at ${clock(nextAt)}, in ${duration(Math.max(0, nextAt - now))}.`}</p>
        </>
      ) : <p className="hint">You have no wage yet. With one, your company pays you private money every 7 game days, and with that you buy things for your flat.</p>}
      {waits && amount > 0 && <p className="notice is-calm">{waitsText[waits]}</p>}
      <div className="yard-ways"><Link to={{ ...flatHome(room), isWage: true }} data-choice="wage" className={amount > 0 ? 'plain' : 'action'}>{amount > 0 ? 'Change your wage' : 'Choose a wage'}</Link></div>
    </section>
  );
}

/** Each of them opens what it belongs to. None has a page of its own here. */
export function MemoriesCard({ home: { memories, look }, room, onLetters }: { home: OwnHome; room: FlatRoom; onLetters: () => void }) {
  const { letters, postcards, sights, badges, models } = memories;
  const row = (icon: IconName, count: number, title: string, to: Address | (() => void), text: string, hint?: ReactNode) => {
    if (!count) return null;
    const inside = <><Icon name={icon} /><span className="called">{title}</span><span className="when" /><span className="state">{text}</span></>;
    return <li>{typeof to === 'function' ? <button type="button" className="plot-link" onClick={to}>{inside}</button> : <Link to={to} className="plot-link">{inside}</Link>}{hint}</li>;
  };
  const missing = (slot: HomeSlot, text: string) => <p className="hint"><Link to={{ ...flatHome(roomOf(slot, room)), isDecor: true, slot }}>{text}</Link></p>;
  const isEmpty = !letters.length && !postcards.length && !sights.length && !badges.length && !models.length;
  return (
    <section className="card yard-card home-card">
      <h2>Memories</h2>
      {isEmpty ? <p className="hint">Nothing yet. They come by themselves while you play, and cost nothing.</p> : (
        <ul>
          {row('letterRead', letters.length, 'Grandfather\'s letters', onLetters, `${memoryText.letters(letters.length)} on your ${look.desk ? 'desk' : 'table'}`)}
          {row('notebook', postcards.length, 'Postcards', { panel: 'notebook', isCards: true }, `${memoryText.postcards(postcards.length)}${placeOf('postcards', look) ? ' on the wall' : ''}`, !placeOf('postcards', look) && missing('picture-living', 'A board on the wall would show them'))}
          {row('trucks', models.length, 'Small models', { panel: 'trucks' }, `${memoryText.models(models.length)}, one for each kind that you have had`, !look.shelf && missing('shelf', 'A shelf would show them'))}
          {row('car', sights.length, 'Sights', { panel: 'notebook', isSeen: true }, `${memoryText.sights(sights.length)} that you have seen with your car`)}
          {row('badge', badges.length, 'Great roads', { panel: 'notebook', isBadges: true }, memoryText.badges(badges.length))}
        </ul>
      )}
    </section>
  );
}

const latest = 4;
/** The account of the player. It has nothing to do with the bank of the company. */
export function PrivateCard({ home: { statement } }: { home: OwnHome }) {
  const [isAll, setIsAll] = useState(false);
  if (!statement.length) return null;
  return (
    <section className="card home-card">
      <h2>Private money</h2>
      <ul className="home-statement">
        {(isAll ? statement : statement.slice(0, latest)).map((m) => <li key={m.id}><span>{moneyText(m)}<small>{past(m.at)}</small></span><b>{roundChange(m.amount)}</b></li>)}
      </ul>
      {statement.length > latest && !isAll && <button type="button" className="quiet" onClick={() => setIsAll(true)}>Show all</button>}
    </section>
  );
}
