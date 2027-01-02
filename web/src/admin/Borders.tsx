import { useState } from 'react';
import type { Border } from '../api';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { Trouble } from '../panels/Trouble';
import { ActionDialog } from './ActionDialog';
import { getAdminBorders, openBorder, setBorderGoal, startBorder } from './api';
import { when } from './when';
import '../border/border.css';

const stateName: Record<Border['state'], string> = { waiting: 'Waits for the new map', soon: 'In the news', building: 'Now', open: 'Open' };

/** The closed borders of an old world. A new world has none, and then there is nothing here. */
export function Borders({ say }: { say: (text: string) => void }) {
  const { data, error, reload } = useLoaded(getAdminBorders);
  const [changing, setChanging] = useState<{ border: Border; how: 'start' | 'goal' | 'open' } | null>(null);
  const [goal, setGoal] = useState('');
  if (!data?.length && !error) return null;
  const close = () => setChanging(null);
  const done = (text: string) => { close(); reload(); say(text); };
  const b = changing?.border;
  return (
    <section className="border-admin">
      <h2>Borders</h2>
      {error && <Trouble what="The list" isOld={data !== null} error={error} onRetry={reload} />}
      <ul className="rows">
        {data?.map((b) => (
          <li key={b.region}>
            <p><b>To {b.name}</b> <span className="tag">{stateName[b.state]}</span></p>
            <p>{momentText(b)}</p>
            {b.goalTonnes > 0 && <p className="hint">{b.tonnes} of {b.goalTonnes} t delivered{b.helpers.length > 0 && `. Most by ${b.helpers[0]!.company}`}.</p>}
            {(b.state === 'soon' || b.state === 'building') && (
              <div className="buttons">
                {b.state === 'soon' && <button type="button" className="plain" onClick={() => setChanging({ border: b, how: 'start' })}>Start now</button>}
                <button type="button" className="plain" onClick={() => { setGoal(String(b.goalTonnes)); setChanging({ border: b, how: 'goal' }); }}>Change the goal</button>
                <button type="button" className="danger" onClick={() => setChanging({ border: b, how: 'open' })}><Icon name="warning" />Open it now</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {b && changing.how === 'start' && (
        <ActionDialog title={`Start at the border to ${b.name}`} submit="Start now" reason="optional" reasonHint="Only for the log." onClose={close}
          action={async ({ reason }) => { await startBorder(b.region, reason); done('The cities send for material now.'); }}
          effect={() => <p>The first loads come on the market at once. Every player sees on Home how much is still missing.</p>} />
      )}
      {b && changing.how === 'goal' && (
        <ActionDialog title="Change the goal" submit="Save the goal" reason="optional" reasonHint="Only for the log." onClose={close}
          action={async ({ reason }) => { await setBorderGoal(b.region, Number(goal), reason); done('The new goal is saved.'); }}
          effect={() => <p>{b.tonnes} t have arrived so far. If that is enough for the new goal, the border opens at once.</p>}>
          <label>Tonnes<input type="number" min={1} step={1} value={goal} onChange={(e) => setGoal(e.target.value)} required /></label>
        </ActionDialog>
      )}
      {b && changing.how === 'open' && (
        <ActionDialog title={`Open the border to ${b.name}`} submit="Open it now" isDangerous reason="optional" reasonHint="Only for the log." onClose={close}
          action={async ({ reason }) => { await openBorder(b.region, reason); done('The border is open.'); }}
          effect={() => <p>The barrier goes up for all players, and it cannot be closed again. Those who have helped stand on the sign.</p>} />
      )}
    </section>
  );
}

function momentText(b: Border): string {
  switch (b.state) {
    case 'waiting': return 'The server still has the old map, so nothing can begin.';
    case 'soon': return `The first loads come ${b.startsAt === null ? 'soon' : when(b.startsAt)}.`;
    case 'building': return `It opens by itself ${b.opensAt === null ? 'later' : when(b.opensAt)}.`;
    case 'open': return `Opened ${b.openedAt === null ? '' : when(b.openedAt)}.`;
  }
}
