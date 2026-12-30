import type { CSSProperties } from 'react';
import { useCityName } from '../cities';
import { kilometres, money } from '../format';
import { modelOf, UsedPicture } from '../garage';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Link } from '../Link';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import { type Ad, getAds } from './api';
import { AdPage } from './AdPage';
import './used.css';
import { columnsFor, newspaper, untilText, vehicleIn, yearsText } from './words';

interface Props {
  /** The ad in the address. */
  chosen: number | undefined;
  balance: number | null;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  /** Names of the own vehicles. */
  taken: string[];
  onBought: (vehicle: { id: number; name: string }) => void;
}

/** Ads for used trucks and vans, as in a small newspaper. */
export function Ads({ chosen, balance, speed, now, taken, onBought }: Props) {
  const { data, error, reload } = useLoaded(getAds);
  const ads = data?.filter((ad) => ad.until > now);
  const ad = ads?.find((a) => a.id === chosen);
  if (chosen !== undefined && ad) return <AdPage key={ad.id} ad={ad} balance={balance} speed={speed} taken={taken} onChanged={reload} onBought={onBought} />;
  return (
    <section className="panel used" aria-label="Used trucks and vans" data-panel="trucks" tabIndex={-1}>
      <div className="scroll">
        <button type="button" className="quiet way-back" onClick={() => leave({ panel: 'trucks', isDealer: true })}><Icon name="back" />The dealer</button>
        {error && <Trouble what="The newspaper" isOld={data !== null} error={error} onRetry={reload} />}
        {!data && !error && <p className="hint" role="status">Looking for the page with the ads…</p>}
        {ads && (
          <div className={columnsFor(ads.length) % 2 ? 'newspaper is-flat' : 'newspaper'} style={{ '--columns': columnsFor(ads.length) } as CSSProperties}>
            <header>
              <p>Found by the road, read in every cab</p>
              <h2>{newspaper}</h2>
              <p>{ads.length === 0 ? 'Used trucks and vans.' : ads.length === 1 ? 'One used vehicle.' : `${ads.length} used vehicles.`} Everybody reads the same ads, so be quick.</p>
            </header>
            {chosen !== undefined && <p className="gone" role="status">That one is gone. Somebody was quicker, or the ad has ended.</p>}
            {ads.length === 0 ? (
              <div className="no-ads"><h3>Nobody sells anything today</h3><p>That happens. Everybody seems to be happy with their trucks. The next ad comes in some hours.</p></div>
            ) : (
              <ul>
                {ads.map((a) => <li key={a.id}><SmallAd ad={a} balance={balance} /></li>)}
                {ads.length !== 4 && ads.length < 8 && <li className="more-soon"><p>That was all for now. New ads come every day.</p></li>}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function SmallAd({ ad, balance }: { ad: Ad; balance: number | null }) {
  const { id, model, headline, text, meters, years, city, until, seller, check, talk } = ad;
  const cityName = useCityName();
  const price = talk?.price ?? ad.price;
  return (
    <Link to={{ panel: 'trucks', isUsed: true, ad: id }} className="small-ad" data-choice={`ad-${id}`}>
      <h3>{headline}</h3>
      <UsedPicture vehicle={vehicleIn(ad)} ad={id} width={300} height={200} alt="" />
      <p className="facts"><b>{modelOf(model).name}</b> <span>{kilometres(meters)}</span> <span>{yearsText(years)}</span></p>
      <p className="words">{text} <i>{seller.name}</i></p>
      <p className="deal-line">
        <b>{price !== ad.price && <s>{money(ad.price)}</s>} {money(price)}</b>
        <span>{cityName(city)}, {untilText(until)}</span>
      </p>
      {(check.findings || talk || (balance !== null && balance < price)) && (
        <p className="notes">
          {check.findings && <span className="is-own">Checked</span>}
          {talk && <span className="is-own">{talk.state === 'agreed' ? 'You have a deal' : talk.state === 'over' ? 'The talk is over' : 'You are talking'}</span>}
          {balance !== null && balance < price && <span>Not enough money yet</span>}
        </p>
      )}
    </Link>
  );
}
