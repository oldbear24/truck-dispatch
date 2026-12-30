import { useEffect, useRef } from 'react';
import { type Site, type Yard, type YardCatalogue, Refused, buyYard, getYardCatalogue, moveYard } from '../api';
import { useCityName } from '../cities';
import { money } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { orReload } from './amounts';
import { Ask } from './Ask';
import { type Wish, minutesOf, obstacleOf, wayOf } from './sites';
import './yards.css';
import './sites.css';

interface Props {
  wish: Wish;
  /** The free places. Null until they are loaded. */
  sites: Site[] | null;
  error: Error | null;
  onReload: () => void;
  chosen: string | undefined;
  onChoose: (id: string) => void;
  yards: Yard[];
  balance: number | null;
  /** The yard has its place now. */
  onDone: (yard: number) => void;
  onClose: () => void;
}

/** The free places of a city beside the map. The player picks one here or there, sees the price, and confirms. */
export function SitePanel({ onClose, ...props }: Props) {
  const { wish: { city, yard } } = props;
  const cityName = useCityName();
  return (
    <aside className="beside details site-panel" aria-label={`A place in ${cityName(city)}`} tabIndex={-1}>
      <header>
        <p>{yard ? 'Another place for your yard' : 'A new yard'}</p>
        <h2>{cityName(city)}</h2>
        <button type="button" className="quiet" title="Close (Escape)" onClick={onClose}><Icon name="close" /><span className="sr-only">Close</span></button>
      </header>
      <SiteChoice {...props} />
    </aside>
  );
}

export function SiteChoice({ wish, sites, error, onReload, chosen, onChoose, yards, balance, onDone }: Omit<Props, 'onClose'>) {
  const { data: catalogue, error: noPrices, reload } = useLoaded(() => getYardCatalogue(), 'catalogue');
  const cityName = useCityName();
  const list = useRef<HTMLFieldSetElement>(null);
  // The name of a place that is not free any more.
  const names = useRef(new Map<string, string>());
  sites?.forEach((s) => names.current.set(s.id, s.name));
  useEffect(() => { list.current?.querySelector('label:has(:checked)')?.scrollIntoView({ block: 'nearest' }); }, [chosen, sites]);

  if (!sites) return <div className="site-body">{error ? <Trouble what="The free places" isOld={false} error={error} onRetry={onReload} /> : <p className="hint" role="status">Looking for free places…</p>}</div>;
  const obstacle = obstacleOf(wish, sites, chosen, yards);
  const city = cityName(wish.city);
  if (obstacle === 'has') {
    const own = yards.find((y) => (chosen !== undefined && y.site?.id === chosen)) ?? yards.find((y) => y.city === wish.city)!;
    return <div className="site-body"><p>Your yard in {city} {own.site ? <>stands here: <b>{own.site.name}</b>.</> : 'is there already.'}</p><Link to={{ panel: 'home', ...(!own.isHome && { yard: own.id }) }} className="plain">Go to the yard</Link></div>;
  }
  if (obstacle === 'full') {
    return (
      <div className="site-body">
        <p className="notice" role="status"><b>There is no land left in {city}.</b> {wish.yard ? 'Your yard can only move when another company gives up its place.' : 'Choose another city, or wait until a company gives up its yard here.'}</p>
        <Link to={{ panel: 'home', isLand: true }} className="plain">Back to your land</Link>
      </div>
    );
  }
  const site = sites.find((s) => s.id === chosen);
  return (
    <>
      <div className="site-body">
        <p>{wish.yard?.site && <>Your yard stands here now: <b>{wish.yard.site.name}</b>. Everything in it comes along. </>}All places cost the same and bring the same loads. Near a motorway, your service trucks are quicker.</p>
        <fieldset ref={list} className="site-list">
          <legend><span>{sites.length === 1 ? 'The last free place' : `${sites.length} free places`}</span><span>To the motorway</span></legend>
          {sites.map((s) => (
            <label key={s.id}>
              <input type="radio" name="site" checked={s.id === chosen} onChange={() => onChoose(s.id)} />
              <span>{s.name}</span><span className="when">{minutesOf(s)}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <footer>
        {obstacle === 'taken' && <p className="notice" role="alert"><b>Somebody else has {names.current.get(chosen!) ?? 'this place'} by now.</b> Choose another one.</p>}
        {!site && !obstacle && <p className="hint">You have not chosen a place yet.</p>}
        {noPrices && !catalogue && <Trouble what="The prices for land" isOld={false} error={noPrices} onRetry={reload} />}
        {site && <p className="site-chosen"><b>{site.name}</b><span>{wayOf(site)}</span></p>}
        {site && catalogue && <Deal key={site.id} {...{ wish, site, catalogue, balance, onDone, onReload }} onPrices={reload} />}
      </footer>
    </>
  );
}

function Deal({ wish: { city, yard }, site, catalogue, balance, onDone, onReload, onPrices }: Pick<Props, 'wish' | 'balance' | 'onDone' | 'onReload'> & { site: Site; catalogue: YardCatalogue; onPrices: () => void }) {
  const cityName = useCityName()(city);
  const { land, sizes } = catalogue;
  /** If somebody else was quicker, the list says so. */
  const orLook = async <T,>(answer: Promise<T>): Promise<T> => {
    try {
      return await orReload(answer, onPrices);
    } catch (e) {
      if (e instanceof Refused) onReload();
      throw e;
    }
  };
  if (yard) {
    const price = yard.movePrice;
    return (
      <Ask about={`move-${yard.id}`} decision={site.id} label={price ? `Move here for ${money(price)}` : 'Move here for free'} title={`Move your yard to ${site.name}?`} submit={price ? `Pay ${money(price)}` : 'Move for free'} price={price} balance={balance} isMain
        action={async (key) => { await orLook(moveYard(yard.id, site.id, price, key)); onDone(yard.id); return true; }}>
        <p>It is {wayOf(site)}. Everything in the yard comes with it, and all work goes on.</p>
        {!price && land.move > 0 && <p>This move is free. After it, each move costs {money(land.move)}.</p>}
      </Ask>
    );
  }
  return (
    <Ask about="new-yard" decision={{ city, site: site.id }} label={`Buy it for ${money(land.price)}`} title={`Buy a yard in ${cityName}?`} submit={`Pay ${money(land.price)}`} price={land.price} balance={balance} isMain
      action={async (key) => { const { id } = await orLook(buyYard(city, site.id, land.price, key)); onDone(id); return true; }}>
      <p>It stands here: <b>{site.name}</b>, {wayOf(site)}.</p>
      <p>You get a small yard with {sizes.small.plots} plots. It is empty at first, and you can build there at once.</p>
      <p>If you give it up again, you get {land.percentBack}% back. You can move it later for {money(land.move)}.</p>
    </Ask>
  );
}
