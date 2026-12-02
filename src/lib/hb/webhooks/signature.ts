import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Firefly III signs each webhook with header `Signature: t=<unix>,v1=<hex>`,
 * where hex = HMAC-SHA3-256(secret, `${t}.${rawBody}`) (see Sha3SignatureGenerator in Firefly 6.7).
 * The HMAC must be computed over the exact raw request body.
 */
export type SignatureResult = { ok: true; timestamp: number } | { ok: false; reason: string };

export function signBody(secret: string, timestamp: number, rawBody: string): string {
  return createHmac('sha3-256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifySignature(
  header: string | undefined,
  rawBody: string,
  secret: string,
  toleranceSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): SignatureResult {
  if (!header) return { ok: false, reason: 'missing Signature header' };
  const parts = new Map<string, string[]>();
  for (const piece of header.split(',')) {
    const i = piece.indexOf('=');
    if (i <= 0) continue;
    const k = piece.slice(0, i).trim();
    const v = piece.slice(i + 1).trim();
    parts.set(k, [...(parts.get(k) ?? []), v]);
  }
  const t = Number(parts.get('t')?.[0]);
  if (!Number.isInteger(t)) return { ok: false, reason: 'missing timestamp' };
  if (Math.abs(nowSeconds - t) > toleranceSeconds) return { ok: false, reason: 'timestamp outside tolerance' };
  const candidates = parts.get('v1') ?? [];
  if (candidates.length === 0) return { ok: false, reason: 'missing v1 signature' };

  const expected = Buffer.from(signBody(secret, t, rawBody), 'hex');
  for (const c of candidates) {
    if (!/^[0-9a-f]+$/i.test(c)) continue;
    const got = Buffer.from(c, 'hex');
    if (got.length === expected.length && timingSafeEqual(got, expected)) return { ok: true, timestamp: t };
  }
  return { ok: false, reason: 'signature mismatch' };
}
