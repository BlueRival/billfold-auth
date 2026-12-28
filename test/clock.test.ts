import { describe, expect, it } from 'vitest';
import { SYSTEM_CLOCK } from '../src/clock';

describe('SYSTEM_CLOCK', () => {
  it('tells the time in milliseconds', () => {
    expect(new Date(SYSTEM_CLOCK.now()).getFullYear()).toBeGreaterThan(2025);
  });

  it('sleeps, and wakes at once when it is told to stop', async () => {
    await SYSTEM_CLOCK.sleep(0, new AbortController().signal);
    const stop = new AbortController();
    const sleep = SYSTEM_CLOCK.sleep(1e9, stop.signal);
    stop.abort();
    await sleep;
    await SYSTEM_CLOCK.sleep(1e9, stop.signal);
  });
});
