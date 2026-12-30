// Only for development: the pages for used trucks, barn finds and the museum with example data, before the server has them.
// /src/dev/used.html?at=/trucks/used/4 opens a page. A test program can click on it like a player.
import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import { type ReactNode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { City } from '../api';
import { type PanelId, panels } from '../address';
import { Balance } from '../Balance';
import { Bar } from '../Bar';
import { Cities } from '../cities';
import { GameClock } from '../GameClock';
import { useMedia } from '../hooks/useMedia';
import { useAddress } from '../navigation';
import '../styles.css';
import { Ads } from '../used/Ads';
import { Dealer } from '../shop/Dealer';
import type { Market } from '../hooks/useMarket';
import type { Crew } from '../hooks/usePeople';
import { ads, start } from './fakeUsed';

const query = new URLSearchParams(location.search);
start();
history.replaceState(null, '', query.get('at') ?? '/trucks/used');
const names = { plzen: 'Plzeň', dresden: 'Dresden', wroclaw: 'Wrocław', ostrava: 'Ostrava', linz: 'Linz', bratislava: 'Bratislava', leipzig: 'Leipzig', jihlava: 'Jihlava', brno: 'Brno' };
const cities = new Map(Object.entries(names).map(([id, name]) => [id, { id, name } as City]));

function Example() {
  const address = useAddress();
  const isPhone = useMedia('(max-width: 45rem)');
  const [balance, setBalance] = useState(Number(query.get('money') ?? 42_300) * 100);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(timer); }, []);
  Object.assign(window, { setBalance });
  const pages: Partial<Record<PanelId, ReactNode>> = {
    trucks: address.isUsed ? <Ads {...(address.ad !== undefined && { chosen: address.ad })} balance={balance} speed={4} now={now} taken={['Božena', 'Flea']} onBought={() => {}} /> : address.isDealer ? <Dealer {...(address.model && { chosen: address.model })} isPhone={isPhone} fleet={[]} balance={balance} crew={{ data: null } as Crew} speed={4} market={null as never as Market} homeCity="brno" used={ads} onNew={() => {}} onNewTrailer={() => {}} /> : null,
  };
  return (
    <Cities value={cities}>
      <div className="layout">
        <Bar panels={[...panels]} current={address.panel} news={{}} isPhone={isPhone} before={<><h1>Novák Trans</h1><Balance cents={balance} /></>}
          after={<GameClock time={12.4 * 3_600_000} day={{ year: 2, season: 'autumn', day: 11 }} />} onSignOut={() => {}} />
        <main className="stage">{pages[address.panel]}</main>
      </div>
    </Cities>
  );
}

createRoot(document.getElementById('root')!).render(<Example />);
