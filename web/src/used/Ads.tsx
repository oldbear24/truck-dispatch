import type { CSSProperties } from 'react';
import { useCityName } from '../cities';
import { kilometres, money } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { choiceOf } from '../address';
import { Icon } from '../Icon';
import type { Line } from '../lines/api';
import { useLines } from '../lines/useLines';
import { Link } from '../Link';
import { leave } from '../navigation';
import { Trouble } from '../panels/Trouble';
import { AdPhoto } from './AdPhoto';
import { type AnyAd, getAds, getCarrierAds, isCarrierAd, keyOf } from './api';
import { AdPage } from './AdPage';
import './used.css';
import { addressOf, columnsFor, modelName, newspaper, untilText, yearsText } from './words';

interface Props {
  /** The ad in the address. */
  chosen: number | undefined;
  /** It is one for a train, a plane or a boat of this line. */
  line: Line['id'] | undefined;
  balance: number | null;
  /** Game hours per real hour. */
  speed: number;
  now: number;
  /** Names of the own vehicles. */
  taken: string[];
  onBought: (vehicle: { id: number; name: string }) => void;
  onBoughtCarrier: (made: { id: number; line: Line['id'] }) => void;
}

/** Ads for used vehicles of all kinds, as in a small newspaper. */
export function Ads({ chosen, line, balance, speed, now, taken, onBought, onBoughtCarrier }: Props) {
  const lines = useLines();
  const { data, error, reload } = useLoaded(async (): Promise<AnyAd[]> => (await Promise.all([getAds(), lines ? getCarrierAds() : []])).flat(), lines !== null);
  const ads = data?.filter((ad) => ad.until > now);
  const ad = ads?.find((a) => a.id === chosen && (isCarrierAd(a) ? a.line : undefined) === line);
  if (chosen !== undefined && ad) return <AdPage key={keyOf(ad)} ad={ad} balance={balance} speed={speed} taken={[...taken, ...lines?.lines.flatMap((l) => l.carriers.flatMap((c) => c.name ?? [])) ?? []]} onChanged={reload} onBought={(made) => (isCarrierAd(ad) ? onBoughtCarrier({ id: made.id, line: ad.line }) : onBought(made))} />;
  return (
    <section className="panel used" aria-label="Used vehicles" data-panel="trucks" tabIndex={-1}>
      <div className="scroll">
        <button type="button" className="quiet way-back" onClick={() => leave({ panel: 'trucks', isDealer: true })}><Icon name="back" />The dealer</button>
        {error && <Trouble what="The newspaper" isOld={data !== null} error={error} onRetry={reload} />}
        {!data && !error && <p className="hint" role="status">Looking for the page with the ads…</p>}
        {ads && (
          <div className={columnsFor(ads.length) % 2 ? 'newspaper is-flat' : 'newspaper'} style={{ '--columns': columnsFor(ads.length) } as CSSProperties}>
            <header>
              <p>Found by the road, read in every cab</p>
              <h2>{newspaper}</h2>
              <p>{ads.length === 0 ? 'Used vehicles.' : ads.length === 1 ? 'One used vehicle.' : `${ads.length} used vehicles.`} Everybody reads the same ads, so be quick.</p>
            </header>
            {chosen !== undefined && <p className="gone" role="status">That one is gone. Somebody was quicker, or the ad has ended.</p>}
            {ads.length === 0 ? (
              <div className="no-ads"><h3>Nobody sells anything today</h3><p>That happens. Everybody seems to be happy with what they have. The next ad comes in some hours.</p></div>
            ) : (
              <ul>
                {ads.map((a) => <li key={keyOf(a)}><SmallAd ad={a} balance={balance} /></li>)}
                {ads.length !== 4 && ads.length < 8 && <li className="more-soon"><p>That was all for now. New ads come every day.</p></li>}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function SmallAd({ ad, balance }: { ad: AnyAd; balance: number | null }) {
  const { headline, text, meters, years, city, until, seller, check, talk } = ad;
  const cityName = useCityName();
  const lines = useLines();
  const to = addressOf(ad);
  const price = talk?.price ?? ad.price;
  return (
    <Link to={to} className="small-ad" data-choice={choiceOf(to)!}>
      <h3>{headline}</h3>
      <AdPhoto ad={ad} width={300} height={200} alt="" />
      <p className="facts"><b>{modelName(ad, lines)}</b> <span>{kilometres(meters)}</span> <span>{yearsText(years)}</span></p>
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
