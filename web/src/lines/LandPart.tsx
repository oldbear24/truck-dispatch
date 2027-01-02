import { clock, duration, money } from '../format';
import { useLoaded } from '../hooks/useLoaded';
import { useCityName } from '../cities';
import { Link } from '../Link';
import { Trouble } from '../panels/Trouble';
import { yardSizes } from '../yard/plan';
import { backNow, orReload } from '../yards/amounts';
import { Ask } from '../yards/Ask';
import { Built } from '../yards/YardCard';
import type { Line, LineStop } from './api';
import { buyLand, getLandCatalogue, growLand, leaveLand } from './landApi';
import { forWhom, isShared, landHome, ownPlace, type OwnLand, ownLands, sizeOfLand } from './landWords';
import { reloadLines } from './useLines';
import { kindOf } from './words';

interface Props { balance: number | null; speed: number; now: number }

/** The own lands beside terminals, airports and ports, between the yards and the bill for all of them. */
export const LineLands = ({ lines, ...more }: Props & { lines: readonly Line[] }) => ownLands(lines).map((own) => <OneLand key={own.land.id} own={own} {...more} />);

function OneLand({ own: { line, stop, land, isShared: shared }, balance, speed, now }: Props & { own: OwnLand }) {
  const cityName = useCityName();
  const { data: catalogue, error, reload } = useLoaded(() => getLandCatalogue(stop.id, line.id), `${line.id} ${stop.id}`);
  const { size, growsSince, growsUntil } = land;
  const next = yardSizes[yardSizes.indexOf(size) + 1];
  const [here, more] = [catalogue?.sizes[size], next && catalogue?.sizes[next]];
  const isGrowing = growsUntil !== null && growsUntil > now;
  const back = backNow(land.back, now);
  const grow = here?.grow;
  return (
    <section className="land">
      <h3><Link to={landHome(stop.id, line.id)}>{stop.name}</Link> <small>{sizeOfLand[size]}</small></h3>
      <p>For {forWhom(line, shared, cityName)}, with {land.places.length - 2} plots, and room for a crane and for works</p>
      {error && !catalogue && <Trouble what="The prices for land" isOld={false} error={error} onRetry={reload} />}
      {isGrowing && (
        <div className="plot-ready">
          <span>{more ? `Larger with ${more.plots} plots` : 'Larger'}</span><b>{clock(growsUntil)}</b><span className="when">in {duration(growsUntil - now)}</span>
          <Built site={{ startedAt: growsSince ?? now, endsAt: growsUntil }} now={now} />
        </div>
      )}
      <div className="land-ways">
        {!isGrowing && grow && more && (
          <Ask about={`grow-land-${land.id}`} label={`Make it larger, ${money(grow.price)}`} title={`Make your land at ${stop.name} larger?`} submit={`Pay ${money(grow.price)}`} price={grow.price} balance={balance} action={async (key) => { await orReload(growLand(land.id, grow.price, key), reload); await reloadLines(); return true; }}>
            <p>It gets {more.plots} plots, and its buildings can get better. All buildings and all decoration stay, and everything works on.</p>
            <p>It takes {duration((grow.hours * 3_600_000) / speed)}. You cannot stop it, and the money does not come back.</p>
          </Ask>
        )}
        <Ask about={`leave-land-${land.id}`} label="Give it up" title={`Give up your land at ${stop.name}?`} submit={`Give it up for ${money(back)}`} back={back} isQuiet action={async (key) => { await leaveLand(land.id, key); await reloadLines(); return true; }}>
          <p>You get {money(back)} back for the land and its buildings. All buildings and all decoration there are gone for good.</p>
          <p>Your {kindOf[line.kind].low}s stay, and use the {kindOf[line.kind].stop} as before.</p>
        </Ask>
      </div>
    </section>
  );
}

/** Stops of lines where the company has a carrier, and no land yet. Somebody without a train needs no crane for one. */
export const freeStops = (lines: readonly Line[]): { line: Line; stop: LineStop }[] =>
  lines.flatMap((line) => (line.lands && line.carriers.length ? line.stops.filter((s) => !line.lands!.some((l) => l.stop === s.id)).map((stop) => ({ line, stop })) : []));

/** Land at a stop has one price and a fixed place, so there is nothing to choose on the map. */
export function NewLineLand({ lines, balance }: Pick<Props, 'balance'> & { lines: readonly Line[] }) {
  const cityName = useCityName();
  const free = freeStops(lines);
  const first = free[0];
  const { data: catalogue, error, reload } = useLoaded(() => (first === undefined ? Promise.resolve(null) : getLandCatalogue(first.stop.id, first.line.id)), first ? `${first.line.id} ${first.stop.id}` : 'none');
  if (!free.length) return null;
  return (
    <section className="land">
      <h3>Land for your trains, planes and boats</h3>
      <p>Beside a terminal, an airport or a port, you can build a crane, works and more, only for your own ones there.</p>
      {error && !catalogue && <Trouble what="The prices for land" isOld={false} error={error} onRetry={reload} />}
      {catalogue && (
        <ul className="stop-lands">
          {free.map(({ line, stop }) => (
            <li key={`${line.id} ${stop.id}`}>
              <span><b>{stop.name}</b><small>{cityName(stop.city)}, for {forWhom(line, isShared(lines, stop.id), cityName)}</small></span>
              <StopLand line={line} stop={stop} balance={balance} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StopLand({ line, stop, balance }: { line: Line; stop: LineStop; balance: number | null }) {
  const { data: catalogue, reload } = useLoaded(() => getLandCatalogue(stop.id, line.id), `${line.id} ${stop.id}`);
  if (!catalogue) return null;
  const { land: { price, percentBack }, sizes: { small } } = catalogue;
  return (
    <Ask about={`new-land-${line.id}-${stop.id}`} label={`Buy, ${money(price)}`} title={`Buy land at ${stop.name}?`} submit={`Pay ${money(price)}`} price={price} balance={balance} action={async (key) => { await orReload(buyLand(line.id, stop.id, price, key), reload); await reloadLines(); return true; }}>
      <p>It lies directly beside the {kindOf[line.kind].stop}. There is room for a crane with a {ownPlace[line.kind]} of your own, for works, and {small.plots} plots for more. It is empty at first, and you can build there at once.</p>
      <p>If you give it up again, you get {percentBack}% back.</p>
    </Ask>
  );
}
