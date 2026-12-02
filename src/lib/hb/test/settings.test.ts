import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness';
import { emptyState, type MockState } from './mock-firefly';

let state: MockState;
let h: Awaited<ReturnType<typeof harness>>;
const NOW = new Date('2026-10-19T10:00:00Z');

beforeAll(async () => {
  state = emptyState();
  state.categories = ['Wonen', 'Boodschappen'];
  h = await harness(state, NOW);
});
afterAll(() => h.close());

describe('settings', () => {
  it('switches the language model and the person filter', async () => {
    const r = await h.send('PUT', '/api/settings/llm', { enabled: false, skipPersons: false });
    expect(r.json().status).toMatchObject({ enabled: false, skipPersons: false, model: 'claude-haiku-5-5', limit: 50 });
    const g = (await h.get('/api/settings/llm')).json();
    expect(g.status.enabled).toBe(false);
    expect(g.log).toEqual([]);
  });

  it('creates the missing household categories in Firefly', async () => {
    const r = (await h.send('POST', '/api/settings/categories', { missing: true })).json();
    expect(r.created).toHaveLength(9);
    expect(state.categories).toContain('Sparen');
    expect((await h.send('POST', '/api/settings/categories', { missing: true })).json().created).toEqual([]);
  });
});
