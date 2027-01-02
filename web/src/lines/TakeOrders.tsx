import { officeText } from './landWords';
import { needsText } from './wagonWords';
import { useEffect, useState } from 'react';
import { failureOf } from '../decision';
import { Failed } from '../Failed';
import { clock, money, plural } from '../format';
import { useDecision } from '../hooks/useDecision';
import { Link } from '../Link';
import { type Carrier, type Line, type LineOrder, quoteTake, takeOrder, takeOrders } from './api';
import { paintOf } from './carrier';
import { usePlaceText } from './Order';
import { pilesAt } from './store';
import { reloadLines } from './useLines';
import { isOfferInTime, oneMore, oneMoreText, splitOf, splitText } from './twoTrips';
import { mostOn } from './waterWords';
import { bringerOf, goodsOf, kindOf, nameOf } from './words';

/** The server takes so many at once. */
export const mostAtOnce = 20;

/** How much still fits into an own carrier that stands at a stop, without the loads that are on their way to it already. */
export interface Room { carrier: Carrier; places: number; loads: number; tonnes: number; /** With nothing that waits for it. */ most: number }
export function roomAt(line: Line, stop: string): Room | null {
  const taken = { loads: 0, tonnes: 0 };
  for (const p of pilesAt(line, stop)) { const n = p.ready.length + p.coming.length + p.waiting; taken.loads += n; taken.tonnes += n * p.order.tonnes; }
  const rooms = line.carriers.filter((c) => c.stop === stop && !c.trip).flatMap((carrier): Room[] => {
    const model = line.models.find((m) => m.id === carrier.model);
    if (!model) return [];
    // A plane needs a part of its weight for the fuel, and a boat carries as much as the water lets it.
    const most = model.air ? (model.maxTonnes - model.air.emptyTonnes) * 0.7 : line.water ? mostOn(line.water.today, model.id) : model.maxTonnes - model.maxLoads * (model.emptyTonnes ?? 0);
    return [{ carrier, places: model.maxLoads, loads: model.maxLoads - taken.loads, tonnes: most - taken.tonnes, most }];
  });
  return rooms.sort((a, b) => b.loads - a.loads)[0] ?? null;
}
/** What is left of its pay after the hired trucks at both ends. */
const brings = ({ pay, loads, hire }: LineOrder): number => pay - loads * (hire.first.price + hire.last.price);
/**
 * The orders that bring the most together, as long as all of their loads still fit beside the first one. A train is full by its wagons, and a plane
 * and a boat nearly always by their weight, and then the heavy loads that pay most are not the best ones. So the room is filled in four ways, and the
 * best of them counts. The first one is the simple one, so the others can only be better.
 */
export function fitting(first: LineOrder, others: readonly LineOrder[], room: Room): number[] {
  const start = { loads: room.loads - first.loads, tonnes: room.tonnes - first.loads * first.tonnes };
  const pick = (worth: (o: LineOrder) => number) => {
    let [{ loads, tonnes }, count] = [start, 1];
    return [...others].sort((a, b) => worth(b) - worth(a)).filter((o) => {
      if (o.loads > loads || o.loads * o.tonnes > tonnes || count >= mostAtOnce) return false;
      [loads, tonnes, count] = [loads - o.loads, tonnes - o.loads * o.tonnes, count + 1];
      return true;
    });
  };
  const ways: ((o: LineOrder) => number)[] = [
    (o) => o.pay / o.loads,
    (o) => brings(o) / o.loads,
    (o) => brings(o) / (o.loads * o.tonnes),
    // For the share of the room that it takes, by what ends first
    (o) => brings(o) / Math.max(o.loads / Math.max(start.loads, 1e-9), (o.loads * o.tonnes) / Math.max(start.tonnes, 1e-9)),
  ];
  const sum = (list: readonly LineOrder[]) => list.reduce((all, o) => all + brings(o), 0);
  return ways.map(pick).reduce((best, next) => (sum(next) > sum(best) ? next : best)).map((o) => o.id);
}

type Price = { price: number; arrivesAt: number | null };

/** The buttons for an open order: more from the same stop with it, trucks that bring their loads, and taking it all with one click. */
export function TakeOrders({ line, order }: { line: Line; order: LineOrder }) {
  const placeText = usePlaceText();
  const { low, stop } = kindOf[line.kind];
  // An older server takes one at a time and sends no trucks.
  const canMore = line.hiresAtStart !== undefined;
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [hires, setHires] = useState<boolean | null>(null);
  const hire = canMore && (hires ?? line.hiresAtStart ?? false);
  const others = line.offers.filter((o) => o.from === order.from && o.id !== order.id);
  // Somebody else can take one of them in the meantime.
  const all = [order, ...others.filter((o) => chosen.has(o.id))].slice(0, mostAtOnce);
  const ids = all.map((o) => o.id);
  const { run, isBusy, failure } = useDecision(`line-orders-${order.id}`);
  const { price, error } = usePrice(hire ? ids : [], failure);
  const less = officeText(line, all[0]!.from);

  if (!line.carriers.length) return <div className="buttons"><Link to={{ panel: 'trucks', isDealer: true }} className="action">Get your first {low}</Link></div>;
  const canTake = !isBusy && (!hire || price !== null);
  const take = async () => {
    if (!canTake) return;
    const cost = hire ? price!.price : 0;
    const done = canMore ? await run([ids, hire, cost], (key) => takeOrders(ids, hire, cost, key)) : await run('take', (key) => takeOrder(order.id, key));
    if (done !== undefined) void reloadLines();
  };
  const loads = all.reduce((sum, o) => sum + o.loads, 0);
  const room = roomAt(line, order.from);
  const fits = room ? fitting(order, others, room) : [];
  const isFilled = fits.length === chosen.size && fits.every((id) => chosen.has(id));
  const what = all.length === 1 ? 'this order' : plural(all.length, 'order');
  const van = bringerOf(line);
  return (
    <>
      {canMore && others.length > 0 && (
        <fieldset className="more-orders">
          <legend>Take more with it</legend>
          {room && fits.length > 0 && !isFilled && <button type="button" className="plain" onClick={() => setChosen(new Set(fits))}>Fill {nameOf(line.kind, room.carrier)} with the best orders</button>}
          {others.map((o) => {
            const isOn = chosen.has(o.id);
            const isFull = !isOn && all.length >= mostAtOnce;
            return (
              <label key={o.id} className={isOn ? 'is-on' : undefined}>
                <input type="checkbox" checked={isOn} disabled={isFull} onChange={() => setChosen((old) => { const next = new Set(old); if (!next.delete(o.id)) next.add(o.id); return next; })} />
                <i className="box" style={{ background: paintOf(o.cargo) }} />
                <span><b>{goodsOf(o)}</b><small>to {placeText(o.toPlace)}</small></span>
                <strong>{money(o.pay)}</strong>
              </label>
            );
          })}
        </fieldset>
      )}
      {all.length > 1 && <p className="order-sum" aria-live="polite"><strong>{money(all.reduce((sum, o) => sum + o.pay, 0))}</strong> for {plural(all.length, 'order')} with {plural(loads, 'load')} together</p>}
      {room && canMore && <RoomText line={line} room={room} orders={all} others={others.filter((o) => !chosen.has(o.id))} isFilled={isFilled} now={Date.now()} />}
      {canMore && (
        <button type="button" role="switch" aria-checked={hire} className="plan-switch service-switch" onClick={() => setHires(!hire)}>
          <b>Hired {van}s bring the loads to the {stop}</b>
          <span>{!hire ? [`You send ${van}s yourself, own ones or hired ones.`, needsText(all)].filter(Boolean).join(' ') : price ? `They leave at once${price.arrivesAt !== null ? `, and the last one is there at ${clock(price.arrivesAt)}` : ''}. That costs ${money(price.price)} now${less ? `, and that is ${less}` : ''}.` : error ? 'The price is not there at the moment.' : 'One moment…'}</span>
          <i className="lever" aria-hidden="true" />
        </button>
      )}
      <div className="buttons">
        <button type="button" className="action" aria-disabled={!canTake} onClick={() => void take()}>
          {isBusy ? 'One moment…' : `Take ${what}${hire && price ? ` for ${money(price.price)}` : ''}`}
        </button>
      </div>
      <Failed failure={failure ?? (hire && error ? failureOf(error) : null)} />
    </>
  );
}

/** How much room there is, and what of these orders has to wait for a second trip. */
function RoomText({ line, room, orders, others, isFilled, now }: { line: Line; room: Room; orders: readonly LineOrder[]; /** That one could take with them. */ others: readonly LineOrder[]; /** Nothing more fits as a whole. */ isFilled: boolean; now: number }) {
  const { carrier, places } = room;
  const name = nameOf(line.kind, carrier);
  const waits = places - room.loads;
  // What waits already and does not fit now takes room in the next trip, too.
  const { parts, free } = splitOf(orders, room, { loads: places + Math.min(0, room.loads), tonnes: room.most + Math.min(0, room.tonnes) });
  const more = (line.kind === 'boat' || line.kind === 'ship') && isFilled && orders.length < mostAtOnce && parts.every((p) => p.rest === 0) ? oneMore(others, free, line.trips, now) : undefined;
  return (
    <div className="room" aria-live="polite">
      <p className="hint">{name} has {places} places{line.kind === 'boat' && ` and room for ${Math.max(0, Math.floor(room.tonnes)).toLocaleString('en-GB')} t today`}{waits > 0 && `, and ${plural(waits, 'load')} of your orders ${waits === 1 ? 'needs one' : 'need them'} already`}.</p>
      {parts.filter((p) => p.rest > 0).map((p) => {
        const { text, isBad } = splitText(line.kind, p, isOfferInTime(p.order, line.trips, now), now);
        return <p key={p.order.id} className={isBad ? 'hint is-bad' : 'hint'}>{orders.length > 1 && <b>{goodsOf(p.order)}: </b>}{text}</p>;
      })}
      {more && <p className="hint">{oneMoreText(more, free)}</p>}
    </div>
  );
}

/** What the trucks cost for these orders. It is asked for again when they change, and after something did not work. */
function usePrice(ids: readonly number[], failure: unknown): { price: Price | null; error: Error | null } {
  const key = ids.join();
  const [known, setKnown] = useState<{ key: string; price: Price | null; error: Error | null }>({ key: '', price: null, error: null });
  useEffect(() => {
    if (!key) return;
    let isOver = false;
    quoteTake(key.split(',').map(Number)).then(
      (price) => { if (!isOver) setKnown({ key, price, error: null }); },
      (e: unknown) => { if (!isOver) setKnown({ key, price: null, error: e instanceof Error ? e : new Error(String(e)) }); },
    );
    return () => { isOver = true; };
  }, [key, failure]);
  return known.key === key ? known : { price: null, error: null };
}
