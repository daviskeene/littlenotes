import type { ErrorCode } from '../src/core/remote.js';

/** Error codes the server sends; `unavailable` is also what any unexpected failure becomes. */
export type ServerErrorCode = ErrorCode;

const STATUS: Record<ServerErrorCode, number> = {
  invalid: 400,
  wrong_passcode: 401,
  forbidden: 403,
  challenge_failed: 403,
  not_found: 404,
  too_large: 413,
  locked_out: 429,
  rate_limited: 429,
  unavailable: 503,
};

/** Thrown inside route code to end the request with a contract error response. */
export class ApiError extends Error {
  readonly code: ServerErrorCode;
  readonly status: number;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: ServerErrorCode, message: string, options: { status?: number; retryAfterSeconds?: number } = {}) {
    super(message);
    this.code = code;
    this.status = options.status ?? STATUS[code];
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

/**
 * Headers on every API response. A letter link is the only secret protecting
 * a link-visibility letter, so nothing may leak it through a Referer or let a
 * search engine index it.
 */
export const BASE_HEADERS: Readonly<Record<string, string>> = {
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
};

export function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...BASE_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extra,
    },
  });
}

export function errorResponse(error: ApiError): Response {
  const body: { code: ServerErrorCode; message: string; retryAfterSeconds?: number } = {
    code: error.code,
    message: error.message,
  };
  const extra: Record<string, string> = {};
  if (error.retryAfterSeconds !== undefined) {
    body.retryAfterSeconds = error.retryAfterSeconds;
    extra['Retry-After'] = String(error.retryAfterSeconds);
  }
  return json(error.status, { error: body }, extra);
}

/**
 * Reads the request body into memory, refusing with `too_large` as soon as
 * more than `limit` bytes have arrived. A declared Content-Length over the
 * limit is refused before reading anything, but the count of bytes actually
 * received is what is enforced.
 */
export async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = request.headers.get('Content-Length');
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > limit) {
    throw new ApiError('too_large', 'The request body is too large.');
  }
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ApiError('too_large', 'The request body is too large.');
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * Reads a JSON object body of at most `limit` bytes. The request must say it
 * is JSON, which also means a cross-site form cannot submit it without a
 * CORS preflight that this API never approves.
 */
export async function readJson(request: Request, limit: number): Promise<Record<string, unknown>> {
  const type = (request.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new ApiError('invalid', 'Expected a JSON body.');
  const bytes = await readBody(request, limit);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new ApiError('invalid', 'The body is not valid JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError('invalid', 'Expected a JSON object.');
  }
  return value as Record<string, unknown>;
}
