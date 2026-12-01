/**
 * Server-side verification for Cloudflare Turnstile tokens on `POST /api/letters`.
 *
 * Uses plain `fetch` against Cloudflare's `siteverify` endpoint so no SDK is
 * required. Only active when `TURNSTILE_SECRET_KEY` is configured.
 */

export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const MAX_TOKEN_LENGTH = 2048;

export interface TurnstileVerifier {
  verify(token: string, remoteIp?: string): Promise<boolean>;
}

export class CloudflareTurnstile implements TurnstileVerifier {
  private readonly secretKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(secretKey: string, fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
    this.secretKey = secretKey;
    this.fetchImpl = fetchImpl;
  }

  async verify(token: string, remoteIp?: string): Promise<boolean> {
    if (!token || token.length > MAX_TOKEN_LENGTH) return false;
    const body: Record<string, string> = { secret: this.secretKey, response: token };
    if (remoteIp) body.remoteip = remoteIp;

    let response: Response;
    try {
      response = await this.fetchImpl(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      return false;
    }
    if (!response.ok) return false;
    try {
      const result = (await response.json()) as { success?: unknown };
      return result.success === true;
    } catch {
      return false;
    }
  }
}
