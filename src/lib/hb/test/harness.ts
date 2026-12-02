import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { loadConfig } from '../config';
import type { AppContext } from '../context';
import { openTestDb } from '../db/pglite';
import { FireflyClient } from '../firefly/client';
import { invalidateLedger } from '../ledger/cache';
import { type MockState, startMockFirefly } from './mock-firefly';

export const ORIGIN = 'https://app.localhost:8443';

/** App + mock Firefly + a logged-in session, for route tests. */
export async function harness(state: MockState, now: Date, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hb-h-'));
  const mock = await startMockFirefly(state);
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    DATA_DIR: dir,
    FIREFLY_URL: mock.url,
    FIREFLY_III_ACCESS_TOKEN: state.token,
    LEDGER_START: '2026-10-01',
    ANTHROPIC_API_KEY_FILE: join(dir, 'anthropic.key'),
    ...env,
  } as NodeJS.ProcessEnv);
  const db = await openTestDb();
  const ctx: AppContext = { config, db, ff: new FireflyClient({ baseUrl: mock.url, token: state.token }), now: () => now };
  const app: FastifyInstance = await buildApp(ctx, { logger: false });
  invalidateLedger();
  const headers = { origin: ORIGIN };
  return {
    app,
    ctx,
    dir,
    headers,
    get: (url: string) => app.inject({ method: 'GET', url, headers }),
    send: (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
      app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) }),
    close: async () => {
      await app.close();
      await mock.app.close();
      await db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
