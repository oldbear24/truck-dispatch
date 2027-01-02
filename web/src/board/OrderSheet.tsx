import { useRef, useState } from 'react';
import type { Freight, Order, Truck } from '../api';
import { useNames } from '../cities';
import { Dialog } from '../Dialog';
import { type Fit, canFetchFor, canTake, fitOf } from '../fleet';
import { clock, duration, kilometres, money, roadText } from '../format';
import { FuelPart } from '../fuel/FuelPart';
import { goodsText, warnings } from '../freight';
import { useOrder } from '../hooks/useOrder';
import { emptyMeters } from '../legs';
import { listText, loadEnds } from '../names';
import { Breakdown, Due, resultName } from '../panels/Money';
import { Approach } from '../panels/Places';
import { OnTheWay } from '../road/OnTheWay';
import { stopText, stopsOf } from '../road/stops';
import { endsAt, fitText } from '../text';
import { HeavyLine, HeavyNote, NoTrailerPart, riskText, Swap } from '../trailers/PlanParts';
import { WearLine } from '../care/CarePart';
import { Steps } from '../trailers/Steps';
import { LoadTags } from '../trailers/Tags';
import { useTrailers } from '../trailers/trailers';
import { ServiceChoice } from '../yards/ServicePart';

interface Props {
  load: Freight;
  truck: Truck;
  /** False when the offer is no longer on the market. */
  isOpen: boolean;
  /** The server has accepted the order, for now or as a next load. */
  /** Game hours per real hour. */
  speed: number;
  onDone: (order: Order, truck: Truck, isNext: boolean) => void;
  onRefused: () => void;
  onClose: () => void;
}

/** What a load would bring with one vehicle. Nothing is booked before the player agrees here. */
export function OrderSheet({ load, truck: latest, isOpen, speed, onDone, onRefused, onClose }: Props) {
  const names = useNames();
  const [isSending, setIsSending] = useState(false);
  // The live connection can be faster than the answer to an order. Until then nothing here changes.
  const held = useRef({ truck: latest, isOpen });
  if (!isSending) held.current = { truck: latest, isOpen };
  const { truck } = held.current;
  const trailers = useTrailers();
  const fit = fitOf(truck, { freight: load }, trailers);
  return (
    <Dialog title={`${truck.name}: ${loadEnds(names, load).from.name} to ${loadEnds(names, load).to.name}`} className="order-sheet" isHeld={isSending} onClose={onClose}>
      {held.current.isOpen && (canTake(fit) || canFetchFor(fit)) ? (
        <Offer key={fit.kind} load={load} truck={truck} fit={fit} speed={speed} isSending={isSending} onSending={setIsSending} onDone={onDone} onRefused={onRefused} onClose={onClose} />
      ) : (
        <>
          <p role="alert">{held.current.isOpen ? `${truck.name} cannot take this load. ${fitText(fit, truck, { freight: load }, names)}.` : 'This load is gone. Another company took it, or the offer ran out.'}</p>
          <div className="buttons"><button type="button" className="action" onClick={onClose}>Back to the board</button></div>
        </>
      )}
    </Dialog>
  );
}

interface OfferProps extends Omit<Props, 'isOpen'> {
  fit: Fit;
  isSending: boolean;
  onSending: (on: boolean) => void;
}

function Offer({ load, truck, fit, speed, isSending, onSending, onDone, onRefused, onClose }: OfferProps) {
  const names = useNames();
  const isNext = fit.kind === 'next' || (fit.kind === 'noTrailer' && fit.isNext);
  const [order, setOrder] = useState<Order>({ freight: load });
  const { quote, error, isRefused, lacks, reload, send, fuel, chooseFuel, isServiceIn, chooseService, isServiceChosen, isChanging, lostFuel } = useOrder({ order, truck, isNext, isSending, onSending, onDone, onRefused });
  const warned = quote && !isRefused ? warnings(quote, false) : [];
  const stops = stopsOf(quote?.segments);
  const empty = quote ? emptyMeters(quote.legs) : 0;
  return (
    <>
      {isNext && <p className="by-itself">Starts by itself {quote ? <>at <b>{clock(quote.departsAt)}</b></> : 'later'}, right after {truck.name} arrives {endsAt(truck, names)}.</p>}
      {quote && !isRefused && <><HeavyNote quote={quote} /><Swap trailer={quote.trailer} city={quote.from} /></>}
      {quote && <Steps quote={quote} load={load} />}
      {quote && !quote.fetches && <Approach legs={quote.legs}>Nobody pays for that, but its costs are in the numbers below.</Approach>}
      {quote && <WearLine wear={quote.wear} truck={truck} speed={speed} />}
      {quote && <OnTheWay {...quote} speed={speed} />}
      {!quote && !error && <p className="hint" role="status">Planning the road…</p>}
      <dl className="load">
        <dt>Cargo</dt><dd>{goodsText(load.cargo, load.tonnes)}<LoadTags load={load} /></dd>
        <dt>With the load</dt><dd>{roadText(load.meters, !!load.ferry)}</dd>
        {quote && (
          <>
            <dt>Empty</dt><dd>{empty ? kilometres(empty) : 'Nothing'}</dd>
            <dt>Takes</dt><dd>{duration(quote.arrivesAt - quote.departsAt)} with all stops</dd>
            {stops.length > 0 && <><dt>{stops.length === 1 ? 'Stop' : 'Stops'}</dt><dd>{listText(stops.map(stopText))}</dd></>}
            <dt>Arrives</dt><dd>{clock(quote.arrivesAt)}</dd>
            <dt>Deliver by</dt><dd><Due dueAt={load.dueAt} arrivesAt={quote.arrivesAt} /></dd>
          </>
        )}
      </dl>
      {quote && !isRefused && !load.training && <FuelPart quote={quote} chosen={fuel} isBusy={isChanging || isSending} lost={lostFuel} onChoose={chooseFuel} />}
      {quote && !isRefused && <ServiceChoice quote={quote} truck={truck} speed={speed} isIn={isServiceIn} isChosen={isServiceChosen} isBusy={isChanging || isSending} onChoose={chooseService} />}
      {quote && <Breakdown caption="What this trip earns" reward={load.reward} penalty={quote.penalty} costs={quote.costs} profit={quote.profit} />}
      <div className="sheet-foot">
        {lacks ? <NoTrailerPart lacks={lacks} truck={truck} onFetch={(t) => setOrder({ freight: load, fetch: t })} /> : error && <p className="notice" role="alert">{error.message}</p>}
        {quote && !isRefused && <HeavyLine quote={quote} />}
        {warned.length > 0 && <div className="notice">{warned.map((w) => <p key={w}>{w}</p>)}</div>}
        {quote && !isRefused && <p className={quote.profit < 0 ? 'sheet-result is-bad' : 'sheet-result'}><span>{resultName(quote.profit)}</span>{money(quote.profit)}</p>}
        <div className="buttons">
          {!isRefused && (quote || !error) && (
            <button type="button" className="action" aria-disabled={!quote || isSending || isChanging} onClick={() => { if (quote) send(); }}>{isSending ? 'One moment…' : `${isNext ? 'Book for' : 'Send'} ${truck.name}${riskText(load, quote)}`}</button>
          )}
          {!isRefused && (!quote || isChanging) && error && <button type="button" className="action" onClick={reload}>Plan again</button>}
          <button type="button" className={isRefused && !lacks ? 'action' : 'plain'} disabled={isSending} onClick={onClose}>{isRefused ? 'Back to the board' : 'Not now'}</button>
        </div>
      </div>
    </>
  );
}
