import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSetting } from '../db/index';
import { FireflyClient } from '../firefly/client';
import { backupProblem, latestGeldBackup } from '../purge/backup';
import { harness } from './harness';
import { emptyState } from './mock-firefly';

const now = new Date('2026-12-02T20:00:00Z');
const dir = mkdtempSync(join(tmpdir(), 'purge-'));
const file = join(dir, 'geld-2026-12-02.tar.gz.enc');
const backup = (bytes: number, at: string) => {
  writeFileSync(file, Buffer.alloc(bytes));
  utimesSync(file, new Date(at), new Date(at));
};
let h: Awaited<ReturnType<typeof harness>>;

beforeAll(async () => {
  vi.stubEnv('BACKUP_DIR', dir);
  h = await harness(emptyState(), now);
});
afterAll(async () => {
  await h.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => rmSync(file, { force: true }));

describe('back-upcontrole', () => {
  it('weigert zonder, met een oude of met een te kleine back-up', () => {
    expect(backupProblem(latestGeldBackup(dir), now)).toMatch(/nog geen/);
    backup(200_000, '2026-12-01T12:00:00Z');
    expect(backupProblem(latestGeldBackup(dir), now)).toMatch(/ouder/);
    backup(8_000, '2026-12-02T19:00:00Z');
    expect(backupProblem(latestGeldBackup(dir), now)).toMatch(/te klein/);
    backup(200_000, '2026-12-02T19:00:00Z');
    expect(backupProblem(latestGeldBackup(dir), now)).toBeNull();
  });
});

describe('opruimen', () => {
  it('roept Firefly niet aan zonder bevestiging of zonder goede back-up', async () => {
    const purge = vi.spyOn(h.ctx.ff, 'purgeDeleted').mockResolvedValue();
    expect((await h.send('POST', '/api/purge', { confirm: 'OPRUIMEN' })).statusCode).toBe(409);
    backup(200_000, '2026-12-02T19:00:00Z');
    expect((await h.send('POST', '/api/purge', { confirm: 'ja' })).statusCode).toBe(400);
    expect((await h.send('POST', '/api/purge')).statusCode).toBe(400);
    expect(purge).not.toHaveBeenCalled();
    purge.mockRestore();
  });

  it('ruimt één keer op en legt dat vast', async () => {
    const purge = vi.spyOn(h.ctx.ff, 'purgeDeleted').mockResolvedValue();
    backup(200_000, '2026-12-02T19:00:00Z');
    expect((await h.get('/api/purge')).json()).toMatchObject({ problem: null, backup: { name: 'geld-2026-12-02.tar.gz.enc' } });
    expect((await h.send('POST', '/api/purge', { confirm: 'OPRUIMEN' })).json()).toEqual({ ok: true });
    expect(purge).toHaveBeenCalledTimes(1);
    expect(JSON.parse((await getSetting(h.ctx.db, 'firefly_purge'))!)).toMatchObject({ status: 'klaar', backup: 'geld-2026-12-02.tar.gz.enc' });
    purge.mockRestore();
  });

  it('gebruikt het opruimadres van Firefly', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      calls.push(`${init.method} ${url.pathname}`);
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    await new FireflyClient({ baseUrl: 'http://ff.test', token: 'test', fetchImpl }).purgeDeleted();
    expect(calls).toEqual(['DELETE /api/v1/data/purge']);
  });
});
