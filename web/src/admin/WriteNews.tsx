import { type FormEvent, useState } from 'react';
import type { News } from '../api';
import { useLoaded } from '../hooks/useLoaded';
import { Icon } from '../Icon';
import { NewsLine } from '../news/NewsCard';
import { Trouble } from '../panels/Trouble';
import { ActionDialog, SubmitButton } from './ActionDialog';
import { announce, getPlannedNews, removeNews } from './api';
import { useOutcome } from './Outcome';
import { useAction } from './useAction';
import { when } from './when';

const longest = 300;
const empty = { text: '', startsAt: '', endsAt: '', isLater: false, hasEnd: false, reason: '' };

/** Messages for all players: what they see now, what is planned, and a new one. */
export function WriteNews({ now }: { now: number }) {
  const { data, error: failure, reload } = useLoaded(getPlannedNews);
  const { outcome, say, clear } = useOutcome();
  const [form, setForm] = useState(empty);
  const [ending, setEnding] = useState<News | null>(null);
  const { run, isBusy, error } = useAction();
  const set = (part: Partial<typeof empty>) => setForm((old) => ({ ...old, ...part }));
  const starts = form.isLater && form.startsAt ? new Date(form.startsAt).getTime() : 0;
  const isPlanned = starts > now;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async (key) => {
      await announce(form.text, starts, form.hasEnd ? new Date(form.endsAt).getTime() : null, form.reason, key);
      setForm(empty); // so that another click cannot send it again
      reload();
      say(isPlanned ? `The message is planned. Players see it from ${when(starts)}.` : 'All players see the message now.');
    });
  };
  return (
    <div className="scroll">
      {outcome}
      <div className="columns">
        <section>
          <h2>Write to all players</h2>
          <form className="fields" onSubmit={submit}>
            <label>
              Message
              <textarea value={form.text} onChange={(e) => set({ text: e.target.value })} required minLength={3} maxLength={longest} rows={4} />
              <small>{form.text.length} of {longest} characters</small>
            </label>
            <div className="pair">
              <label>
                Players see it
                <select value={form.isLater ? 'later' : 'now'} onChange={(e) => set({ isLater: e.target.value === 'later' })}>
                  <option value="now">At once</option>
                  <option value="later">Later</option>
                </select>
              </label>
              {form.isLater && <label>From<input type="datetime-local" value={form.startsAt} onChange={(e) => set({ startsAt: e.target.value })} required /></label>}
            </div>
            <div className="pair">
              <label>
                It stays
                <select value={form.hasEnd ? 'until' : 'always'} onChange={(e) => set({ hasEnd: e.target.value === 'until' })}>
                  <option value="always">Until you end it</option>
                  <option value="until">Until a time</option>
                </select>
              </label>
              {form.hasEnd && <label>Until<input type="datetime-local" value={form.endsAt} onChange={(e) => set({ endsAt: e.target.value })} required /></label>}
            </div>
            <label>
              Reason (optional)
              <input value={form.reason} onChange={(e) => set({ reason: e.target.value })} maxLength={200} autoComplete="off" />
              <small>Only for the log.</small>
            </label>
            <div className="effect">
              <p>Every player finds this on the page Home, and a number at its switch until they have read it:</p>
              <ul className="sample"><NewsLine news={{ text: form.text.trim() || '…', personal: false, startsAt: isPlanned ? starts : now }} /></ul>
            </div>
            {error && <p className="notice" role="alert"><b>{error.title}</b> {error.text}</p>}
            <div className="buttons"><SubmitButton isBusy={isBusy}>{isPlanned ? 'Plan the message' : 'Send to all players'}</SubmitButton></div>
          </form>
        </section>
        <section>
          <h2>Now and planned</h2>
          {failure && <Trouble what="The list" isOld={data !== null} error={failure} onRetry={reload} />}
          {!data && !failure && <p className="hint" role="status">Loading the news…</p>}
          {data?.length === 0 && <p className="hint">There are no messages for all players.</p>}
          <ul className="rows">
            {data?.map((n) => (
              <li key={n.id} className="offer-row">
                <div>
                  <p>{n.text}</p>
                  <p className="hint">{n.startsAt > now ? <><b className="tag">Planned</b> From {when(n.startsAt)}</> : `Players see it since ${when(n.startsAt)}`}, {n.endsAt === null ? 'until you end it' : `until ${when(n.endsAt)}`}.</p>
                </div>
                <button type="button" className="plain" onClick={() => { clear(); setEnding(n); }}><Icon name="close" /><span>{n.startsAt > now ? 'Cancel' : 'End'}<span className="sr-only"> the message "{n.text}"</span></span></button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {ending && (
        <ActionDialog title={ending.startsAt > now ? 'Cancel this message' : 'End this message'} submit={ending.startsAt > now ? 'Do not send it' : 'End the message'} reason="optional" reasonHint="Only for the log." onClose={() => setEnding(null)}
          action={async ({ reason }) => {
            await removeNews(ending.id, reason);
            setEnding(null);
            reload();
            say(ending.startsAt > now ? 'The message is cancelled. No player has seen it.' : 'The message is gone. Players stop seeing it within a few minutes.');
          }}
          effect={() => (
            <>
              <p>{ending.startsAt > now ? 'No player will ever see this:' : 'It disappears from the page of every player, also for those who have not read it:'}</p>
              <blockquote>{ending.text}</blockquote>
            </>
          )} />
      )}
    </div>
  );
}
