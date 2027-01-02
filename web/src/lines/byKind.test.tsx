import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Cities } from '../cities';
import type { Carrier, Line } from './api';
import { CarrierListRow } from './CarrierRow';
import { OthersPanel } from './OthersPanel';
import { byKind } from './words';

// With nine lines or more, a list has one heading for each kind, and the line stands beside a name only where it is needed.

const cities = new Map(['prague', 'hamburg', 'vienna', 'nuremberg', 'linz', 'bratislava'].map((id) => [id, { id, name: id.toUpperCase(), places: [] }])) as unknown as Parameters<typeof Cities>[0]['value'];
const show = (node: React.ReactNode) => renderToStaticMarkup(<Cities value={cities}>{node}</Cities>);
const line = (id: string, kind: string, from: string, to: string) => ({ id, kind, stops: [{ id: from, city: from, name: from }, { id: to, city: to, name: to }], carriers: [], orders: [], offers: [], models: [], points: [], meters: 1000 }) as unknown as Line;
const [rail, rail2, river, sea] = [line('rail', 'train', 'prague', 'hamburg'), line('rail-2', 'train', 'nuremberg', 'vienna'), line('river', 'boat', 'linz', 'bratislava'), line('sea-1', 'ship', 'hamburg', 'vienna')];

describe('the lines of a company by their kind', () => {
  it('keep their order, and a kind that is new has a heading of its own', () => {
    expect(byKind([rail!, river!, rail2!, sea!]).map(({ kind, lines, hasMore }) => [kind, lines.map((l) => l.id), hasMore])).toEqual([['train', ['rail', 'rail-2'], true], ['boat', ['river'], false], ['ship', ['sea-1'], false]]);
    expect(byKind([])).toEqual([]);
  });
  it('say the line beside a name only if there is more than one', () => {
    const carrier = { id: 1, number: 1, name: 'Klara', stop: 'prague', trip: null, model: 'rail_1' } as unknown as Carrier;
    const row = (hasLane: boolean) => show(<CarrierListRow line={rail!} carrier={carrier} now={0} isChosen={false} hasLane={hasLane} />);
    expect(row(true)).toContain('Klara<small> PRAGUE to HAMBURG</small>');
    expect(row(false)).not.toContain('to HAMBURG');
  });
  it('are sorted in the same way in the list of all others on the lines', () => {
    const html = show(<OthersPanel lines={[rail!, rail2!, river!]} traffic={new Map()} other={undefined} isGone={false} quick={4} now={0} />).replace(/<svg.*?<\/svg>/g, '');
    expect(html.match(/<h3[^>]*>[^<]*<\/h3>/g)).toEqual(['<h3 class="fleet-kind">Trains</h3>']);
    expect(html.match(/<summary>.*?<\/summary>/g)?.map((s) => s.replace(/<[^>]*>/g, ''))).toEqual(['PRAGUE to HAMBURG 0', 'NUREMBERG to VIENNA 0', 'Boats 0']);
  });
});
