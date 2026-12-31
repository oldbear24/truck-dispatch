import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Lines } from './api';

const getLines = vi.hoisted(() => vi.fn<() => Promise<Lines | null>>());
vi.mock('./api', () => ({ getLines }));
const { forgetLines, linesChanged, reloadLines } = await import('./useLines');
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('the question about the own trains', () => {
  beforeEach(() => { vi.useFakeTimers(); getLines.mockReset().mockResolvedValue({ lines: [] }); });
  afterEach(() => { forgetLines(); vi.useRealTimers(); });

  it('is never asked where the live connection knows no lines', async () => {
    linesChanged(null);
    await reloadLines();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getLines).not.toHaveBeenCalled();
  });

  it('is asked once for each new number', async () => {
    linesChanged(1);
    linesChanged(1);
    await settle();
    expect(getLines).toHaveBeenCalledTimes(1);
    linesChanged(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getLines).toHaveBeenCalledTimes(2);
  });

  it('is asked again after a failure', async () => {
    getLines.mockRejectedValueOnce(new Error('no'));
    linesChanged(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(getLines).toHaveBeenCalledTimes(2);
  });

  it('is asked again for the next player', async () => {
    linesChanged(4);
    await settle();
    forgetLines();
    linesChanged(4);
    await settle();
    expect(getLines).toHaveBeenCalledTimes(2);
  });
});
