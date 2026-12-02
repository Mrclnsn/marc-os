import type { DB } from '../db/index';
import { getSetting, setSetting } from '../db/index';
import type { FireflyClient } from '../firefly/client';

export const WEBHOOK_TITLE = 'Huishoudboekje-backend';
const TRIGGERS = ['STORE_TRANSACTION', 'UPDATE_TRANSACTION', 'DESTROY_TRANSACTION'];

/**
 * Makes sure Firefly has exactly one webhook pointing at this backend and stores its secret.
 * Firefly generates the secret itself; it cannot be set from outside.
 */
export async function ensureWebhook(ff: FireflyClient, db: DB, url: string): Promise<{ id: string; created: boolean }> {
  const hooks = await ff.listWebhooks();
  const mine = hooks.filter((h) => h.attributes.title === WEBHOOK_TITLE);
  const matching = mine.find(
    (h) =>
      h.attributes.url === url &&
      h.attributes.active &&
      TRIGGERS.every((t) => h.attributes.triggers.includes(t)) &&
      h.attributes.responses.includes('TRANSACTIONS'),
  );
  if (matching) {
    await setSetting(db, 'webhook_id', matching.id);
    await setSetting(db, 'webhook_secret', matching.attributes.secret);
    return { id: matching.id, created: false };
  }
  // Outdated definitions (other URL or triggers) are replaced.
  for (const h of mine) await ff.deleteWebhook(h.id);
  const created = await ff.createWebhook({
    title: WEBHOOK_TITLE,
    url,
    triggers: TRIGGERS,
    responses: ['TRANSACTIONS'],
    deliveries: ['JSON'],
  });
  await setSetting(db, 'webhook_id', created.id);
  await setSetting(db, 'webhook_secret', created.attributes.secret);
  return { id: created.id, created: true };
}

export async function webhookSecret(db: DB): Promise<string | undefined> {
  return await getSetting(db, 'webhook_secret');
}
