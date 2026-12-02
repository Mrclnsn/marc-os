import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness';
import { emptyState, type MockState, split } from './mock-firefly';

let state: MockState;
let h: Awaited<ReturnType<typeof harness>>;

beforeAll(async () => {
  state = emptyState();
  const g = (id: number, p: Parameters<typeof split>[0]) => ({ id: String(id), transactions: [split(p)] });
  // Imported before the webhook existed: none of these reached the queue.
  state.groups = [
    g(1, { transaction_journal_id: '11', date: '2026-10-02T00:00:00+02:00', amount: '40', destination_name: 'Frank Energie' }),
    g(2, { transaction_journal_id: '12', date: '2026-10-03T00:00:00+02:00', amount: '12', destination_name: 'Albert Heijn', category_name: 'Boodschappen' }),
    g(3, { transaction_journal_id: '13', date: '2026-10-04T00:00:00+02:00', amount: '25', destination_name: 'Bol.com' }),
  ];
  h = await harness(state, new Date('2026-10-20T10:00:00Z'));
  await h.ctx.db.prepare(`INSERT INTO review_item (group_id, journal_id, reason, status, tx_date) VALUES (3, 13, 'uncategorized', 'dismissed', '2026-10-04')`).run();
});
afterAll(() => h.close());

describe('review queue catch-up', () => {
  it('adds uncategorised transactions the webhook never saw, and leaves dismissed ones alone', async () => {
    const r = (await h.get('/api/review/count')).json();
    expect(r.open).toBe(1);
    const rows = await h.ctx.db.prepare('SELECT journal_id, status FROM review_item ORDER BY journal_id').all();
    expect(rows).toEqual([
      { journal_id: 11, status: 'open' },
      { journal_id: 13, status: 'dismissed' },
    ]);
  });
});
