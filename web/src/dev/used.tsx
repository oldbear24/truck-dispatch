// Only for development: the pages for used trucks, barn finds and the museum with example data, before the server has them.
// /src/dev/used.html?at=/trucks/used/4 opens a page. A test program can click on it like a player.
import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { City } from '../api';
import { type PanelId, panels } from '../address';
import { Balance } from '../Balance';
import { Bar } from '../Bar';
import { Cities } from '../cities';
import { GameClock } from '../GameClock';
import { useMedia } from '../hooks/useMedia';
import { useSize } from '../hooks/useSize';
import { Icon } from '../Icon';
import { getMuseum, type Museum } from '../museum/api';
import { MuseumPart } from '../museum/Museum';
import { guestOf } from '../museum/words';
import { go, leave, useAddress } from '../navigation';
import type { BuildingLevel, PlotView } from '../yard/plots';
import { YardView } from '../yard/YardView';
import { purposes } from '../yards/words';
import '../yards/yards.css';
import type { Find } from '../barn/api';
import { BarnCard, BarnFind } from '../barn/BarnFind';
import '../styles.css';
import { Ads } from '../used/Ads';
import { Dealer } from '../shop/Dealer';
import type { Market } from '../hooks/useMarket';
import type { Crew } from '../hooks/usePeople';
import { finds, museum, start } from './fakeUsed';

const query = new URLSearchParams(location.search);
start();
history.replaceState(null, '', query.get('at') ?? '/trucks/used');
const names = { plzen: 'Plzeň', dresden: 'Dresden', wroclaw: 'Wrocław', ostrava: 'Ostrava', linz: 'Linz', bratislava: 'Bratislava', leipzig: 'Leipzig', jihlava: 'Jihlava', brno: 'Brno' };
const cities = new Map(Object.entries(names).map(([id, name]) => [id, { id, name } as City]));

/** A page with one thing that the player changes. */
function Finds({ id, ...rest }: { id: number; balance: number; now: number }) {
  const [find, setFind] = useState(() => finds.find((f) => f.id === id)!);
  return <BarnFind key={id} find={find} speed={4} onChanged={(next) => setFind((old) => ({ ...(next as Find | null ?? old) }))} {...rest} />;
}

const levels = { 1: 1, 3: 2, 6: 3 } as const;
/** The start page with only the yard. ?plot=1 opens the museum, and otherwise the cards tell about a barn. ?stands=6 is the largest museum. */
function Yard({ plot, now }: { plot: number | undefined; now: number }) {
  const [shown, setShown] = useState<Museum>(() => { const room = Number(query.get('stands') ?? 3); return { ...Object.assign(museum, { stands: Array.from({ length: room }, (_, i) => museum.stands[i] ?? null) }) }; });
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const isPhone = useMedia('(max-width: 45rem)');
  const guests = shown.stands.map((id) => { const e = shown.exhibits.find((one) => one.id === id); return e ? guestOf(e) : null; });
  const level: BuildingLevel = levels[shown.stands.length as keyof typeof levels];
  const free: PlotView = { kind: null, level: 0, site: null };
  const heard = finds.find((f) => f.id === Number(query.get('heard') ?? 1))!;
  const area = size && (isPhone ? { left: 0, top: 0, right: size.width, bottom: size.height * 0.44 } : { left: 416, top: 0, right: size.width, bottom: size.height });
  return (
    <section ref={box} className="panel" data-panel="home">
      <YardView gameTime={12.4 * hour} {...(area && { free: area })} yard={level === 3 ? 'medium' : 'small'} trucks={[{ id: 1, number: 1, isHome: true, name: 'Bo\u017eena', vehicle: { model: 'bozena' } }]} openPlot={plot === undefined ? null : plot - 1} onSelectPlot={(i) => go({ panel: 'home', plot: i + 1 })}
        plots={[{ kind: 'museum', level, site: null, guests }, { kind: 'workshop', level: 1, site: null }, free, ...(level === 3 ? [free, free, free] : [])]} />
      <div className="cards">
        {plot === undefined ? <BarnCard find={heard} now={now} /> : (
          <section className="card plot-panel details" tabIndex={-1}>
            <header><p>Plot {plot}</p><h2>Museum, level {level}</h2><button type="button" className="quiet" aria-label="Close" onClick={() => leave()}><Icon name="close" /></button></header>
            <div className="plot-body"><p>{purposes.museum}</p><MuseumPart yard={1} museum={shown} onChanged={() => getMuseum(1).then((next) => setShown({ ...next }))} /></div>
          </section>
        )}
      </div>
    </section>
  );
}
const hour = 3_600_000;

function Example() {
  const address = useAddress();
  const isPhone = useMedia('(max-width: 45rem)');
  const [balance, setBalance] = useState(Number(query.get('money') ?? 42_300) * 100);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(timer); }, []);
  Object.assign(window, { setBalance });
  const pages: Partial<Record<PanelId, ReactNode>> = {
    home: <Yard plot={address.plot} now={now} />,
    trucks: address.find !== undefined ? <Finds id={address.find} balance={balance} now={now} /> : address.isUsed ? <Ads chosen={address.ad} balance={balance} speed={4} now={now} taken={['Božena', 'Flea']} line={undefined} onBoughtCarrier={() => {}} onBought={() => {}} /> : address.isDealer ? <Dealer {...(address.model && { chosen: address.model })} isPhone={isPhone} fleet={[]} balance={balance} crew={{ data: null } as Crew} speed={4} market={null as never as Market} homeCity="brno" onNew={() => {}} onSay={() => {}} onNewCarrier={() => {}} onNewTrailer={() => {}} /> : null,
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
