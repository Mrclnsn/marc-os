import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness';
import { emptyState } from './mock-firefly';

type Part = { key: string; before: number | null; now: number; status: string };
type Status = { migration: unknown; parts: Part[]; firefly: { ok: boolean }; steps: { key: string; doneAt: string | null }[] };

describe('Overstap van het Huishoudboekje', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    h = await harness(emptyState(), new Date('2026-12-02T10:00:00Z'));
  });
  afterAll(async () => h.close());

  it('staat open zolang er niets is overgezet', async () => {
    const s = (await h.get('/api/overstap')).json() as Status;
    expect(s.migration).toBeNull();
    expect(s.firefly.ok).toBe(true);
    expect(s.parts.every((p) => p.status === 'open' && p.before === null)).toBe(true);
  });

  it('vergelijkt met de aantallen van het overzetscript', async () => {
    await h.ctx.db.prepare("INSERT INTO savings_goal (name, account_id, target_cents) VALUES ('Vakantie', '1', 100000)").run();
    await h.ctx.db
      .prepare('INSERT INTO migration_run (source, counts) VALUES (?, ?)')
      .run('app.sqlite', JSON.stringify({ savings_goal: 1, recurring: 2 }));
    const s = (await h.get('/api/overstap')).json() as Status;
    const part = (k: string) => s.parts.find((p) => p.key === k)!;
    expect(part('sparen')).toMatchObject({ before: 1, now: 1, status: 'gelijk' });
    expect(part('vaste-lasten')).toMatchObject({ before: 2, now: 0, status: 'actie' });
  });

  it('vinkt afbouwstappen af en weer aan', async () => {
    expect((await h.send('PUT', '/api/overstap/steps/firefly', { done: true })).statusCode).toBe(200);
    let s = (await h.get('/api/overstap')).json() as Status;
    expect(s.steps.find((x) => x.key === 'firefly')?.doneAt).toBe('2026-12-02');
    await h.send('PUT', '/api/overstap/steps/firefly', { done: false });
    s = (await h.get('/api/overstap')).json() as Status;
    expect(s.steps.find((x) => x.key === 'firefly')?.doneAt).toBeNull();
    expect((await h.send('PUT', '/api/overstap/steps/bestaat-niet', { done: true })).statusCode).toBe(404);
  });
});
