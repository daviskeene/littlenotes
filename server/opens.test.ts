import { describe, expect, it } from 'vitest';
import { MemoryOpenCounter, OPEN_DEBOUNCE_MS, UpstashOpenCounter } from './opens.js';

describe('MemoryOpenCounter', () => {
  it('starts at zero, increments on open, and debounces repeat opens from the same visitor', async () => {
    let now = 1_000_000;
    const counter = new MemoryOpenCounter(() => now);

    expect(await counter.getOpens('a')).toBe(0);
    expect(await counter.recordOpen('a', 'visitor-1', 60_000)).toBe(true);
    expect(await counter.getOpens('a')).toBe(1);

    // Same visitor within the debounce window is ignored.
    now += 30_000;
    expect(await counter.recordOpen('a', 'visitor-1', 60_000)).toBe(false);
    expect(await counter.getOpens('a')).toBe(1);

    // Another visitor counts right away.
    expect(await counter.recordOpen('a', 'visitor-2', 60_000)).toBe(true);
    expect(await counter.getOpens('a')).toBe(2);

    // Original visitor counts again once the debounce window expires.
    now += 30_000;
    expect(await counter.recordOpen('a', 'visitor-1', 60_000)).toBe(true);
    expect(await counter.getOpens('a')).toBe(3);

    // Missing visitor key counts without debouncing.
    expect(await counter.recordOpen('a', null, 60_000)).toBe(true);
    expect(await counter.getOpens('a')).toBe(4);
  });

  it('reads counts in batch and deletes them cleanly', async () => {
    const counter = new MemoryOpenCounter();
    await counter.recordOpen('a', 'v1');
    await counter.recordOpen('a', 'v2');
    await counter.recordOpen('b', 'v1');

    expect(await counter.getOpensMany([])).toEqual({});
    expect(await counter.getOpensMany(['a', 'b', 'c'])).toEqual({ a: 2, b: 1, c: 0 });

    await counter.deleteOpens('a');
    expect(await counter.getOpens('a')).toBe(0);
    expect(await counter.getOpens('b')).toBe(1);
    // Debounce state for 'a' is also cleared.
    expect(await counter.recordOpen('a', 'v1')).toBe(true);
  });
});

describe('UpstashOpenCounter', () => {
  it('sends atomic EVAL, INCR, GET, MGET, and DEL commands over the REST API', async () => {
    const calls: { url: string; auth: string | null; body: unknown[] }[] = [];
    const responses: unknown[] = [1, 0, 2, '5', ['5', null, 2], 1];
    const fake: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      calls.push({
        url: req.url,
        auth: req.headers.get('Authorization'),
        body: JSON.parse(await req.text()) as unknown[],
      });
      return new Response(JSON.stringify({ result: responses.shift() }), { status: 200 });
    };

    const counter = new UpstashOpenCounter({ url: 'https://redis.upstash.io/', token: 'tok' }, fake);

    expect(await counter.recordOpen('letter1', 'iphash')).toBe(true);
    expect(await counter.recordOpen('letter1', 'iphash')).toBe(false);
    expect(await counter.recordOpen('letter1', null)).toBe(true);
    expect(await counter.getOpens('letter1')).toBe(5);
    expect(await counter.getOpensMany([])).toEqual({});
    expect(await counter.getOpensMany(['letter1', 'letter2', 'letter3'])).toEqual({
      letter1: 5,
      letter2: 0,
      letter3: 2,
    });
    await counter.deleteOpens('letter1');

    expect(calls).toHaveLength(6);
    expect(calls[0].url).toBe('https://redis.upstash.io/');
    expect(calls[0].auth).toBe('Bearer tok');
    expect(calls[0].body[0]).toBe('EVAL');
    expect(calls[0].body.slice(2)).toEqual([2, 'notes:opens:letter1', 'notes:od:letter1:iphash', OPEN_DEBOUNCE_MS]);
    expect(calls[2].body).toEqual(['INCR', 'notes:opens:letter1']);
    expect(calls[3].body).toEqual(['GET', 'notes:opens:letter1']);
    expect(calls[4].body).toEqual(['MGET', 'notes:opens:letter1', 'notes:opens:letter2', 'notes:opens:letter3']);
    expect(calls[5].body).toEqual(['DEL', 'notes:opens:letter1']);
  });
});
