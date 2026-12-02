import { ledgerStart } from '../import/coverage';
import type { AppContext } from '../context';
import { tx } from '../db/index';
import { isoDate } from '../ledger/cache';
import { applySplit } from '../webhooks/handler';
import { splitRecognizer } from '../ib/recognize-ib';

/**
 * Brings the review queue in line with Firefly for the whole book. The webhook keeps it current,
 * but transactions imported before the webhook existed (or while the backend was down) never
 * reached it. Same rules as the webhook: dismissed items stay dismissed.
 */
let lastRun = 0;
let running: Promise<number> | null = null;

export function syncReviewQueue(ctx: AppContext, opts: { maxAgeMs?: number } = {}): Promise<number> {
  const maxAge = opts.maxAgeMs ?? 0;
  if (running) return running;
  if (maxAge && Date.now() - lastRun < maxAge) return Promise.resolve(0);
  running = (async () => {
    const groups = await ctx.ff.listTransactions(await ledgerStart(ctx), isoDate(ctx.now()));
    const before = (await ctx.db.prepare(`SELECT count(*) AS n FROM review_item WHERE status = 'open'`).get() as { n: number }).n;
    await tx(ctx.db, async () => {
      const recognize = await splitRecognizer(ctx);
      for (const g of groups) for (const s of g.attributes.transactions) await applySplit(ctx.db, Number(g.id), s, recognize);
    });
    const after = (await ctx.db.prepare(`SELECT count(*) AS n FROM review_item WHERE status = 'open'`).get() as { n: number }).n;
    lastRun = Date.now();
    return after - before;
  })().finally(() => {
    running = null;
  });
  return running;
}
