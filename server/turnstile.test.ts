import { describe, expect, it } from 'vitest';
import { CloudflareTurnstile, TURNSTILE_VERIFY_URL } from './turnstile.js';

describe('CloudflareTurnstile', () => {
  it('verifies a valid token against siteverify and includes remoteip when present', async () => {
    let seenUrl = '';
    let seenBody: Record<string, string> = {};
    const verifier = new CloudflareTurnstile('secret-key', async (input, init) => {
      const req = new Request(input, init);
      seenUrl = req.url;
      seenBody = JSON.parse(await req.text()) as Record<string, string>;
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    });

    expect(await verifier.verify('tok-123', '203.0.113.5')).toBe(true);
    expect(seenUrl).toBe(TURNSTILE_VERIFY_URL);
    expect(seenBody).toEqual({ secret: 'secret-key', response: 'tok-123', remoteip: '203.0.113.5' });
  });

  it('rejects empty tokens, failed verification, HTTP errors, and network failures', async () => {
    const rejecting = new CloudflareTurnstile('secret', async () => new Response(JSON.stringify({ success: false })));
    expect(await rejecting.verify('')).toBe(false);
    expect(await rejecting.verify('bad')).toBe(false);

    const serverDown = new CloudflareTurnstile('secret', async () => new Response('err', { status: 500 }));
    expect(await serverDown.verify('tok')).toBe(false);

    const networkError = new CloudflareTurnstile('secret', async () => {
      throw new TypeError('offline');
    });
    expect(await networkError.verify('tok')).toBe(false);
  });
});
