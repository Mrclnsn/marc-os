import { createSign, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Minimal Enable Banking API client (https://enablebanking.com/docs/api/reference/).
 * Requests are signed with a short-lived JWT (RS256) made from the application's private key.
 * Only the backend talks to Enable Banking; the browser is only redirected to the bank's login.
 */

export class EnableBankingError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export interface EbSession {
  session_id?: string;
  status?: string;
  accounts?: { uid: string; account_id?: { iban?: string | null } | null; name?: string | null; cash_account_type?: string }[];
  accounts_data?: { uid: string; identification_hash?: string }[];
  access?: { valid_until?: string };
  aspsp?: { name: string; country: string };
}

export interface EbTransaction {
  entry_reference?: string | null;
  transaction_id?: string | null;
  transaction_amount: { amount: string; currency?: string };
  credit_debit_indicator: 'CRDT' | 'DBIT';
  status?: string;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  creditor?: { name?: string | null } | null;
  creditor_account?: { iban?: string | null } | null;
  debtor?: { name?: string | null } | null;
  debtor_account?: { iban?: string | null } | null;
  remittance_information?: string[] | null;
  balance_after_transaction?: { amount: string } | null;
}

export interface EbAspsp {
  name: string;
  country: string;
  maximum_consent_validity?: number; // seconds
  psu_types?: string[];
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

export function makeJwt(appId: string, pem: string, now = Date.now()): string {
  const header = { typ: 'JWT', alg: 'RS256', kid: appId };
  const iat = Math.floor(now / 1000);
  const payload = { iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + 3600 };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = createSign('RSA-SHA256').update(input).sign(pem);
  return `${input}.${b64url(sig)}`;
}

export class EnableBanking {
  constructor(
    private readonly opts: { appId: string; keyFile: string; baseUrl: string; fetchImpl?: typeof fetch },
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const pem = readFileSync(this.opts.keyFile, 'utf8');
    const res = await (this.opts.fetchImpl ?? fetch)(this.opts.baseUrl.replace(/\/+$/, '') + path, {
      method,
      headers: { Authorization: `Bearer ${makeJwt(this.opts.appId, pem)}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 300);
      try {
        const j = JSON.parse(text) as { message?: string; detail?: unknown };
        msg = j.message ?? (typeof j.detail === 'string' ? j.detail : msg);
      } catch {
        /* keep text */
      }
      throw new EnableBankingError(`Enable Banking ${res.status}: ${msg}`, res.status);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  aspsps(country = 'NL') {
    return this.call<{ aspsps: EbAspsp[] }>('GET', `/aspsps?country=${encodeURIComponent(country)}&psu_type=personal`);
  }

  /** Starts the bank login; returns the URL to send the browser to. */
  startAuth(p: { aspsp: { name: string; country: string }; validUntil: string; redirectUrl: string; state: string }) {
    return this.call<{ url: string; authorization_id?: string }>('POST', '/auth', {
      access: { valid_until: p.validUntil },
      aspsp: p.aspsp,
      state: p.state,
      redirect_url: p.redirectUrl,
      psu_type: 'personal',
    });
  }

  createSession(code: string) {
    return this.call<EbSession>('POST', '/sessions', { code });
  }

  /** Booked and pending transactions of a session account; follows continuation keys. */
  async accountTransactions(uid: string, dateFrom: string, dateTo?: string): Promise<EbTransaction[]> {
    const out: EbTransaction[] = [];
    let key: string | undefined;
    for (let page = 0; page < 200; page++) {
      const q = new URLSearchParams({ date_from: dateFrom, ...(dateTo ? { date_to: dateTo } : {}), ...(key ? { continuation_key: key } : {}) });
      const r = await this.call<{ transactions?: EbTransaction[]; continuation_key?: string | null }>('GET', `/accounts/${encodeURIComponent(uid)}/transactions?${q}`);
      out.push(...(r.transactions ?? []));
      if (!r.continuation_key) break;
      key = r.continuation_key;
    }
    return out;
  }

  accountBalances(uid: string) {
    return this.call<{ balances?: { balance_amount: { amount: string; currency?: string }; balance_type?: string; reference_date?: string }[] }>('GET', `/accounts/${encodeURIComponent(uid)}/balances`);
  }

  getSession(id: string) {
    return this.call<EbSession>('GET', `/sessions/${encodeURIComponent(id)}`);
  }
}

/**
 * State for a bank login started from the app. The "hb" prefix lets Caddy tell our returns apart from
 * the importer's own on the shared redirect URL (/eb-callback on the importer host).
 */
export const newState = () => 'hb' + randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
