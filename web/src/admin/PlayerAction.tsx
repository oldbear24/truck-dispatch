import { type ReactNode, useState } from 'react';
import type { Me, PublicYard, World } from '../api';
import { useCityName } from '../cities';
import { exactMoney } from '../format';
import { Dialog } from '../Dialog';
import { Secret } from '../Secret';
import { ActionDialog } from './ActionDialog';
import { inEuros, maxCorrection, parseEuros } from './amount';
import { type Player, type PlayerTruck, correctMoney, finishYard, givePassword, lockPlayer, moveTruck, placesOf, renameCompany, resetPlate, resetVehicle, unlockPlayer } from './api';
import { sitesOf } from './yards';
import { plateText } from '../numbers/plates';
import { lockedText, movedText, plateTakenText, renamedText, resetText } from './effects';

export type Act = { kind: 'give' | 'take' | 'rename' | 'password' | 'lock' | 'unlock' | 'plate' } | { kind: 'move' | 'reset'; truck: PlayerTruck } | { kind: 'finish'; yard: PublicYard };

interface Props {
  act: Act;
  player: Player;
  me: Me;
  world: World;
  onClose: () => void;
  /** The server has done it. */
  onChange: () => void;
  /** Closes the action and says what has happened. */
  onDone: (text: string) => void;
}

/** Asks for everything that an action needs, and says before what the player will see. */
export function PlayerAction(props: Props) {
  switch (props.act.kind) {
    case 'give': return <Money {...props} isGift />;
    case 'take': return <Money {...props} isGift={false} />;
    case 'rename': return <Rename {...props} />;
    case 'plate': return <TakePlate {...props} />;
    case 'password': return <NewPassword {...props} />;
    case 'lock': return <Lock {...props} />;
    case 'unlock': return <Unlock {...props} />;
    case 'move': return <Move {...props} truck={props.act.truck} />;
    case 'finish': return <Finish {...props} yard={props.act.yard} />;
    case 'reset': return <Reset {...props} truck={props.act.truck} />;
  }
}

/** Words that the player reads, set apart from what is only for the admin. */
export const Reads = ({ children }: { children: ReactNode }) => <blockquote>{children}</blockquote>;

function Money({ player: { company, balance, username }, me, isGift, onClose, onChange, onDone }: Props & { isGift: boolean }) {
  const [text, setText] = useState('');
  const cents = parseEuros(text);
  const amount = cents !== null && cents > 0 && cents <= maxCorrection ? cents : null;
  const after = balance + (isGift ? 1 : -1) * (amount ?? 0);
  return (
    <ActionDialog title={isGift ? `Give money to ${company.name}` : `Take money from ${company.name}`} submit={isGift ? 'Give the money' : 'Take the money'} isDangerous={!isGift}
      confirmAs={me.username} reason="needed" reasonHint="The player reads it in the bank statement." onClose={onClose}
      action={async (o) => {
        if (amount === null) throw new Error(`Write an amount like 1250 or 1250.50, at most ${inEuros(maxCorrection)}.`);
        await correctMoney(company.id, isGift ? amount : -amount, o.key, { adminPassword: o.adminPassword, reason: o.reason });
        onChange();
        onDone(isGift ? `${company.name} has got ${exactMoney(amount)}.` : `${exactMoney(amount)} are taken from ${company.name}.`);
      }}
      effect={(reason) => (
        <>
          <p>The balance changes at once{amount !== null && <>, <b>from {exactMoney(balance)} to {exactMoney(after)}</b></>}. {amount !== null && after < 0 && 'The account is overdrawn then. '}{username} reads in the bank statement:</p>
          <Reads>Correction by an admin {amount !== null && `${isGift ? '+' : '−'}${exactMoney(amount)}`}<br />Reason: {reason || '…'}</Reads>
        </>
      )}>
      <label>
        Amount in euros
        <input value={text} onChange={(e) => setText(e.target.value)} required inputMode="decimal" autoComplete="off" placeholder="1250.50" aria-invalid={text !== '' && amount === null} />
        {text !== '' && amount === null && <small className="is-bad">Write it like 1250 or 1250.50, without a comma for thousands.</small>}
      </label>
    </ActionDialog>
  );
}

function Finish({ player: { company, username }, yard, onClose, onChange, onDone }: Props & { yard: PublicYard }) {
  const city = useCityName()(yard.city);
  return (
    <ActionDialog title={`Finish the building in ${city}`} submit="Finish it now" reason="optional" reasonHint="Only for the log." onClose={onClose}
      action={async ({ reason, key }) => {
        await finishYard(yard.id, reason, key);
        onChange();
        onDone(`Everything in the yard of ${company.name} in ${city} is ready.`);
      }}
      effect={() => <p>These are ready at once: <b>{sitesOf(yard).join(', ')}</b>. {username} gets the same news as always, and does not hear that you helped.</p>} />
  );
}

function Rename({ player: { company, username }, onClose, onChange, onDone }: Props) {
  const [name, setName] = useState(company.name);
  return (
    <ActionDialog title={`Rename ${company.name}`} submit="Rename the company" reason="optional" reasonHint="The player reads it in the news." onClose={onClose}
      action={async ({ reason }) => {
        const { company: { name: stored } } = await renameCompany(company.id, name, reason);
        onChange();
        onDone(stored === company.name ? 'This was the name already, so nothing has changed.' : `${company.name} is called ${stored} now.`);
      }}
      effect={(reason) => (
        <>
          <p>All players see the new name at once, also on the map. {username} finds this in the news:</p>
          <Reads>{renamedText(company.name, name, reason)}</Reads>
        </>
      )}>
      <label>
        New name
        <input value={name} onChange={(e) => setName(e.target.value)} required minLength={3} maxLength={40} autoComplete="off" />
      </label>
    </ActionDialog>
  );
}

/** For a text on a number plate that others should not have to read. */
function TakePlate({ player: { username }, onClose, onChange, onDone }: Props) {
  const [typed, setTyped] = useState('');
  const text = plateText(typed);
  return (
    <ActionDialog title="Take back a number plate" submit="Take it back" isDangerous reason="optional" reasonHint="The player reads it in the news." onClose={onClose}
      action={async ({ reason }) => {
        const { username: owner } = await resetPlate(text, reason);
        onChange();
        onDone(`The vehicle of ${owner} has a usual number plate again.`);
      }}
      effect={(reason) => (
        <>
          <p>This works for every truck, van, trailer and service truck in the game, also if it does not belong to {username}. The price does not come back. The player finds this in the news:</p>
          <Reads>{plateTakenText(text || '…', reason)}</Reads>
        </>
      )}>
      <label>
        Text on the number plate
        <input value={typed} onChange={(e) => setTyped(e.target.value)} required autoComplete="off" />
      </label>
    </ActionDialog>
  );
}

function NewPassword({ player: { id, username }, me, onClose, onChange, onDone }: Props) {
  const [password, setPassword] = useState<string | null>(null);
  if (password !== null) {
    return (
      <Dialog title={`The new password of ${username}`} isHeld onClose={onClose}>
        <p>Tell it to {username} now, best by phone or in person. <b>It is shown only this once</b>, and it is not stored anywhere.</p>
        <Secret name="New password" text={password} />
        <p className="hint">After signing in, {username} can create a new recovery code on the page Home.</p>
        <div className="buttons after-secret">
          <button type="button" className="action" onClick={() => onDone(`${username} has a new password.`)}>I have it, close this</button>
        </div>
      </Dialog>
    );
  }
  return (
    <ActionDialog title={`New password for ${username}`} submit="Create a new password" isDangerous confirmAs={me.username} reason="optional" reasonHint="Only for the log." onClose={onClose}
      action={async ({ adminPassword, reason }) => {
        const { password } = await givePassword(id, { adminPassword, reason });
        setPassword(password);
        onChange();
      }}
      effect={() => <p>{username} is <b>signed out everywhere</b>. The old password and the recovery code stop working. The game does not tell {username} the new password. You see it next, and have to pass it on.</p>} />
  );
}

function Lock({ player: { id, username, lock }, me, onClose, onChange, onDone }: Props) {
  return (
    <ActionDialog title={lock ? `Another reason for the lock of ${username}` : `Lock ${username}`} submit={lock ? 'Change the reason' : `Lock ${username}`} isDangerous
      confirmAs={me.username} reason="needed" reasonHint="The player reads it at sign-in." onClose={onClose}
      action={async ({ adminPassword, reason }) => {
        await lockPlayer(id, { adminPassword, reason });
        onChange();
        onDone(lock ? `${username} reads the new reason at sign-in now.` : `${username} is locked and signed out.`);
      }}
      effect={(reason) => (
        <>
          <p>{lock ? `${username} stays locked.` : `${username} is signed out everywhere at once and cannot come back until you unlock the account. The vehicles finish their trips.`} At sign-in, {username} reads:</p>
          <Reads>{lockedText(reason)}</Reads>
        </>
      )} />
  );
}

function Unlock({ player: { id, username }, me, onClose, onChange, onDone }: Props) {
  return (
    <ActionDialog title={`Unlock ${username}`} submit={`Unlock ${username}`} confirmAs={me.username} reason="optional" reasonHint="Only for the log." onClose={onClose}
      action={async ({ adminPassword, reason }) => {
        await unlockPlayer(id, { adminPassword, reason });
        onChange();
        onDone(`${username} can sign in again.`);
      }}
      effect={() => <p>{username} can sign in again with the same password. The game does not send a message, so tell {username} yourself.</p>} />
  );
}

function Move({ player: { username }, truck, world, onClose, onChange, onDone }: Props & { truck: PlayerTruck }) {
  const cityName = useCityName();
  const [city, setCity] = useState('');
  const [place, setPlace] = useState('');
  const places = placesOf(world, city);
  const goal = places.find((p) => p.id === place) ?? places[0];
  return (
    <ActionDialog title={`Move ${truck.name} of ${username}`} submit={`Move the ${truck.type}`} isDangerous reason="optional" reasonHint="The player reads it in the news." onClose={onClose}
      action={async ({ reason }) => {
        await moveTruck(truck.id, city, goal?.id ?? '', reason);
        onChange();
        onDone(`${truck.name} stands in ${cityName(city)} now${goal ? `, at ${goal.name}` : ''}.`);
      }}
      effect={(reason) => (
        <>
          <p>
            {truck.trip ? <>The {truck.type} <b>leaves its trip {truck.trip.from === truck.trip.to ? 'in and around' : 'to'} {cityName(truck.trip.to)}</b>{truck.trip.cargo !== null && ', and the load is gone'}. {username} neither gets nor pays anything for it. </>
              : `The ${truck.type} stands there at once, and nobody pays for the way. `}
            {truck.hasNext && 'The next load goes back to the market. '}
            This cannot be undone. {username} finds this in the news:
          </p>
          <Reads>{movedText({ ...truck, trip: truck.trip && { to: cityName(truck.trip.to) } }, city ? cityName(city) : '…', goal?.name ?? '…', reason)}</Reads>
        </>
      )}>
      <div className="pair">
        <label>
          City
          <select value={city} onChange={(e) => { setCity(e.target.value); setPlace(''); }} required>
            <option value="">Choose…</option>
            {world.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>
          Place
          <select value={goal?.id ?? ''} onChange={(e) => setPlace(e.target.value)} disabled={!city}>
            {!city && <option value="">Choose the city first</option>}
            {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
    </ActionDialog>
  );
}

/** For a name or a sign that others should not have to read. */
function Reset({ player: { username }, truck, onClose, onChange, onDone }: Props & { truck: PlayerTruck }) {
  const [what, setWhat] = useState({ name: false, sign: false, look: false });
  const isSomething = what.name || what.sign || what.look;
  const choices = [['name', `The name, “${truck.name}”`], ['sign', truck.look.sign ? `The text on the mudguards, “${truck.look.sign}”` : 'The text on the mudguards (there is none)'], ['look', 'All paint and parts, also the text']] as const;
  return (
    <ActionDialog title={`Reset ${truck.name} of ${username}`} submit="Take it away" isDangerous reason="optional" reasonHint="The player reads it in the news." onClose={onClose}
      action={async ({ reason }) => {
        if (!isSomething) throw new Error('Choose what to take away.');
        await resetVehicle(truck.id, what, reason);
        onChange();
        onDone(`${truck.name} of ${username} is reset.`);
      }}
      effect={(reason) => (
        <>
          <p>Everybody sees the change at once.{what.look && <> <b>{username} loses the paint and parts, and does not get the money back.</b></>} {username} finds this in the news:</p>
          <Reads>{isSomething ? resetText(truck.name, what, reason) : '…'}</Reads>
        </>
      )}>
      <fieldset className="checks">
        <legend>What to take away</legend>
        {choices.map(([key, text]) => <label key={key}><input type="checkbox" checked={what[key]} onChange={(e) => setWhat((old) => ({ ...old, [key]: e.target.checked }))} /> {text}</label>)}
      </fieldset>
    </ActionDialog>
  );
}
