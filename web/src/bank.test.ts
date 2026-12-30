// @ts-expect-error There are no types for Node in this project.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DriverMessage, Transaction } from './api';
import { headline } from './mail/words';
import { kindName } from './panels/Bank';

// The database decides which lines the bank has, and what a driver can write about. When it learns a new one, this test says what the page
// does not know about it yet.

const folder = '../server/internal/store/migrations';
const sources: string[] = (readdirSync(folder) as string[]).toSorted().map((file) => readFileSync(`${folder}/${file}`, 'utf8'));
/** The words in the newest check of a table. */
function kindsOf(constraint: string): string[] {
  const all = sources.flatMap((source) => [...source.matchAll(new RegExp(`ADD CONSTRAINT ${constraint} CHECK \\(kind IN \\(([^)]*)\\)`, 'g'))].map((m) => m[1]!));
  return [...(all.at(-1) ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1]!);
}

describe('the bank', () => {
  const kinds = kindsOf('money_transaction_kind_check');
  it('finds the kinds of the server', () => expect(kinds).toContain('trip_costs'));
  it.each(kinds)('has a name for "%s"', (kind) => expect(kindName[kind as Transaction['kind']]).toMatch(/^[A-Z]/));
});

/** All kinds that the page knows, each with a cause that it can have. */
const causes: Record<DriverMessage['kind'], string> = { breakdown: 'flat_tyre', trouble: 'traffic_jam', too_heavy: 'too_heavy', closed: 'strike', radio: 'check', postcard: '' };

describe('the messages', () => {
  // A check at the road is trouble for the driver, and no message. A postcard is a message without an incident.
  const kinds = kindsOf('incident_kind_check').filter((kind) => kind !== 'check');
  it('are of all kinds of the server', () => expect([...kinds, 'postcard'].toSorted()).toEqual(Object.keys(causes).toSorted()));
  it.each(Object.entries(causes))('have a headline for "%s"', (kind, cause) => {
    expect(headline({ kind: kind as DriverMessage['kind'], cause, truckName: 'Rosie', near: 'Rosie' })).toMatch(/^(?!.*(undefined|null))(?=.*Rosie)[A-Z]/);
  });
});
