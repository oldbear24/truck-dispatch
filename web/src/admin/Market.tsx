import { type FormEvent, useState } from 'react';
import type { World } from '../api';
import { useCityName, useNames } from '../cities';
import { clock, duration, exactMoney, kilometres, plural } from '../format';
import { cargoName, goodsText } from '../freight';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { loadEnds } from '../names';
import { Trouble } from '../panels/Trouble';
import { LoadTags } from '../trailers/Tags';
import { kindText } from '../trailers/words';
import { typeName } from '../vehicles';
import { ActionDialog, SubmitButton } from './ActionDialog';
import { inEuros, maxReward, parseEuros } from './amount';
import { type Offer, type Place, addOffer, getOffers, placesOf, removeOffer } from './api';
import { cargoes, legalTonnes, mostTonnes, suitable } from './cargo';
import { useOutcome } from './Outcome';
import { useAction } from './useAction';

/** The server sends this text only together with the offers, when it is too late to ask. */
const spoiler = 'The offers show how many loads this city has and how well it pays. Players only find that out by driving there.';

/** The freight of the cities. The admin plays too, so nothing is shown before a click. */
export function Market({ world }: { world: World }) {
  const cityName = useCityName();
  const { outcome, say } = useOutcome();
  const [city, setCity] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  /** Changes when the offers have to be read again. */
  const [version, setVersion] = useState(0);
  const onDone = (text: string) => {
    setVersion((n) => n + 1);
    say(text);
  };
  return (
    <div className="scroll">
      {outcome}
      <div className="columns">
        <section>
          <h2>Offers of a city</h2>
          <div className="fields">
            <label>
              City
              <select value={city} onChange={(e) => { setCity(e.target.value); setIsOpen(false); }}>
                <option value="">Choose…</option>
                {world.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          </div>
          {city && !isOpen && (
            <div className="spoiler">
              <h3><Icon name="warning" />This tells you a secret about {cityName(city)}</h3>
              <p>{spoiler}</p>
              <button type="button" className="plain" onClick={() => setIsOpen(true)}>Show the offers anyway</button>
            </div>
          )}
          {city && isOpen && <Offers key={city} city={city} world={world} version={version} onDone={onDone} />}
        </section>
        <AddOffer world={world} onDone={onDone} />
      </div>
    </div>
  );
}

const placeName = (places: Place[], id: string) => places.find((p) => p.id === id)?.name ?? 'an unknown place';

function Offers({ city, world, version, onDone }: { city: string; world: World; version: number; onDone: (text: string) => void }) {
  const cityName = useCityName();
  const names = useNames();
  const goalOf = (o: Offer) => loadEnds(names, o).to.name;
  const { data, error, reload } = useLoaded(() => getOffers(city), version);
  const [removing, setRemoving] = useState<Offer | null>(null);
  return (
    <>
      {error && <Trouble what="The offers" isOld={data !== null} error={error} onRetry={reload} />}
      {!data && !error && <p className="hint" role="status">Loading the offers…</p>}
      {data && <p className="hint">{plural(data.offers.length, 'open offer')}</p>}
      <ul className="rows">
        {data?.offers.map((o) => (
          <li key={o.id} className="offer-row">
            <div>
              <p><b>To {goalOf(o)}</b>, {exactMoney(o.reward)}</p>
              <p className="with-type"><Icon name={o.vehicle === 'van' ? 'van' : 'trucks'} />{typeName[o.vehicle]} load: {goodsText(o.cargo, o.tonnes)}, {kilometres(o.meters)}<LoadTags load={o} /></p>
              <p className="hint">From {placeName(placesOf(world, o.from), o.fromPlace)} to {placeName(placesOf(world, o.to), o.toPlace)}. Open until {clock(o.expiresAt)}, deliver by {clock(o.dueAt)}.</p>
            </div>
            <button type="button" className="danger" onClick={() => setRemoving(o)}><Icon name="warning" /><span>Remove<span className="sr-only"> the load to {goalOf(o)}</span></span></button>
          </li>
        ))}
      </ul>
      {removing && (
        <ActionDialog title={`Remove the load to ${goalOf(removing)}`} submit="Remove the load" isDangerous reason="optional" reasonHint="Only for the log." onClose={() => setRemoving(null)}
          action={async ({ reason }) => {
            await removeOffer(removing.id, reason);
            setRemoving(null);
            onDone(`The load from ${cityName(city)} to ${goalOf(removing)} is off the market.`);
          }}
          effect={() => <p>{cargoName(removing.cargo)} for {exactMoney(removing.reward)}. No player can take this load any more, and nobody gets a message. If it is the last {removing.vehicle} load in {cityName(city)}, the server puts another one in its place.</p>} />
      )}
    </>
  );
}

const usual = 'As usual';

function AddOffer({ world, onDone }: { world: World; onDone: (text: string) => void }) {
  const cityName = useCityName();
  const empty = { from: '', to: '', cargo: '', fromPlace: '', toPlace: '', tonnes: '', reward: '', hours: '', reason: '' };
  const [form, setForm] = useState(empty);
  const { run, isBusy, error } = useAction();
  const set = (field: keyof typeof empty) => (e: { target: { value: string } }) => setForm((old) => ({ ...old, [field]: e.target.value }));
  const cargo = cargoes.find((c) => c.id === form.cargo);
  const choices = (city: string) => (cargo ? suitable(cargo, placesOf(world, city)) : []);
  const [starts, goals] = [choices(form.from), choices(form.to)];
  // A place that does not suit another cargo or city is not chosen any more.
  const chosen = (places: Place[], id: string) => places.find((p) => p.id === id)?.id;
  const reward = form.reward === '' ? undefined : parseEuros(form.reward);
  const isRewardOk = reward === undefined || (reward !== null && reward > 0 && reward <= maxReward);
  const hours = Number(form.hours);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async (key) => {
      if (!isRewardOk) throw new Error(`Write the pay like 1250 or 1250.50, at most ${inEuros(maxReward)}.`);
      await addOffer({
        from: form.from, to: form.to, cargo: form.cargo, fromPlace: chosen(starts, form.fromPlace), toPlace: chosen(goals, form.toPlace),
        ...(form.tonnes && { tonnes: Number(form.tonnes) }), ...(reward && { reward }), ...(hours && { openHours: hours }),
      }, form.reason, key);
      setForm(empty); // so that another click cannot add it again
      onDone(`A load from ${cityName(form.from)} to ${cityName(form.to)} is on the market.`);
    });
  };
  const cityChoice = (label: string, field: 'from' | 'to', other: string) => (
    <label>
      {label}
      <select value={form[field]} onChange={set(field)} required>
        <option value="">Choose…</option>
        {world.cities.filter((c) => c.id !== other).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </label>
  );
  const placeChoice = (label: string, field: 'fromPlace' | 'toPlace', places: Place[]) => (
    <label>
      {label}
      <select value={chosen(places, form[field]) ?? ''} onChange={set(field)} disabled={places.length === 0}>
        <option value="">{usual}</option>
        {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  );
  return (
    <section>
      <h2>Add a truck load</h2>
      <form className="fields" onSubmit={submit}>
        <div className="pair">
          {cityChoice('From', 'from', form.to)}
          {cityChoice('To', 'to', form.from)}
        </div>
        <label>
          Cargo
          <select value={form.cargo} onChange={set('cargo')} required>
            <option value="">Choose…</option>
            {cargoes.map((c) => <option key={c.id} value={c.id}>{cargoName(c.id)}</option>)}
          </select>
          {cargo && cargo.trailer !== 'curtain' && <small>Only for trucks with a {kindText(cargo.trailer)}.</small>}
        </label>
        <div className="pair">
          {placeChoice('Loaded at', 'fromPlace', starts)}
          {placeChoice('Unloaded at', 'toPlace', goals)}
          <label>
            Tonnes
            <input type="number" value={form.tonnes} onChange={set('tonnes')} min={cargo?.minTonnes ?? 1} max={cargo && mostTonnes(cargo)} step={1} placeholder={cargo ? `${cargo.minTonnes} to ${mostTonnes(cargo)}` : usual} />
            {Number(form.tonnes) > legalTonnes && <small>{Number(form.tonnes) - legalTonnes} t too heavy. A truck that takes it risks a fine.</small>}
          </label>
          <label>
            Pay in euros
            <input value={form.reward} onChange={set('reward')} inputMode="decimal" autoComplete="off" placeholder={usual} aria-invalid={!isRewardOk} />
            {!isRewardOk && <small className="is-bad">Write it like 1250 or 1250.50.</small>}
          </label>
          <label>
            Game hours on the market
            <input type="number" value={form.hours} onChange={set('hours')} min={1} max={336} step={1} placeholder={usual} />
            {hours > 0 && <small>{duration((hours * 3_600_000) / world.speed)} in real time</small>}
          </label>
          <label>
            Reason (optional)
            <input value={form.reason} onChange={set('reason')} maxLength={200} autoComplete="off" />
            <small>Only for the log.</small>
          </label>
        </div>
        <p className="effect">Players with a vehicle in {form.from ? cityName(form.from) : 'the first city'}, or on the way there, find it among the other offers. Nothing tells them that it comes from an admin.</p>
        {error && <p className="notice" role="alert"><b>{error.title}</b> {error.text}</p>}
        <div className="buttons"><SubmitButton isBusy={isBusy}>Add the load</SubmitButton></div>
      </form>
    </section>
  );
}
