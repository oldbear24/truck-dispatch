import type { AddProtocolAction } from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patient, pauses } from './patientTiles';

describe('the tiles of the flat map', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const answer = { data: new Uint8Array([1]) };
  /** As the library: what it knows of the beginning of the file stays, also if that is only a failure. */
  const setUp = () => {
    const server = { isDown: true, opened: 0, asked: 0 };
    const ask = patient(() => { server.opened++; const head = server.isDown ? 'broken' : 'ok'; return (async () => { server.asked++; if (head === 'broken' || server.isDown) throw new Error('502'); return answer; }) as AddProtocolAction; });
    return { server, ask: (abort = new AbortController()) => ask({ url: 'pmtiles://x/1/1/1', type: 'arrayBuffer' }, abort) };
  };

  it('come as soon as the server is there again, also if the very first request has failed', async () => {
    const { server, ask } = setUp();
    const tile = ask();
    await vi.advanceTimersByTimeAsync(5000);
    server.isDown = false;
    await vi.advanceTimersByTimeAsync(pauses.at(-1)!);
    await expect(tile).resolves.toBe(answer);
    const before = server.opened;
    await expect(ask()).resolves.toBe(answer);
    expect(server.opened).toBe(before);
  });
  it('come again after a failure in the middle', async () => {
    const { server, ask } = setUp();
    server.isDown = false;
    await ask();
    server.isDown = true;
    const tile = ask();
    await vi.advanceTimersByTimeAsync(500);
    server.isDown = false;
    await vi.advanceTimersByTimeAsync(pauses[0]!);
    await expect(tile).resolves.toBe(answer);
  });
  it('are not asked for any more when the map has moved on, and never in a hurry', async () => {
    const { server, ask } = setUp();
    const abort = new AbortController();
    const tile = ask(abort);
    const failed = expect(tile).rejects.toThrow('502');
    await vi.advanceTimersByTimeAsync(60_000);
    const asked = server.asked;
    expect(asked).toBeLessThan(12);
    abort.abort();
    await failed;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.asked).toBe(asked);
  });
});
