import { Activity, type ReactNode, useRef } from 'react';
import { type Address, type AdminPart, adminParts } from '../address';
import type { Me, World } from '../api';
import { Link } from '../Link';
import './admin.css';
import { ChangePrices } from './ChangePrices';
import { Events } from './Events';
import { Log } from './Log';
import { Market } from './Market';
import { Overview } from './Overview';
import { Players } from './Players';
import { WriteNews } from './WriteNews';

const partName: Record<AdminPart, string> = { server: 'Server', players: 'Players', freight: 'Freight', prices: 'Prices', events: 'Events', news: 'News', log: 'Log' };

interface Props { address: Address; me: Me; world: World; now: number }

/** The panel of the server's owner. */
export function Admin({ address, me, world, now }: Props) {
  const current = address.part ?? 'server';
  // What was open stays, so that a look at something else does not lose a message that is half written.
  const opened = useRef(new Set<AdminPart>()).current;
  opened.add(current);
  const content: Record<AdminPart, ReactNode> = {
    server: <Overview />,
    players: <Players chosen={address.player} me={me} world={world} />,
    freight: <Market world={world} />,
    prices: <ChangePrices />,
    events: <Events now={now} speed={world.speed} />,
    news: <WriteNews now={now} />,
    log: <Log world={world} />,
  };
  return (
    <section className="panel admin" aria-label="Admin" data-panel="admin" tabIndex={-1}>
      <nav className="admin-parts" aria-label="Admin">
        {adminParts.map((id) => (
          <Link key={id} to={id === 'server' ? { panel: 'admin' } : { panel: 'admin', part: id }} aria-current={id === current ? 'page' : undefined}>{partName[id]}</Link>
        ))}
      </nav>
      {adminParts.map((id) => opened.has(id) && <Activity key={id} mode={id === current ? 'visible' : 'hidden'}><div className="admin-part">{content[id]}</div></Activity>)}
    </section>
  );
}
