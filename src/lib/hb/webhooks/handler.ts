import type { DB } from '../db/index';
import { tx } from '../db/index';
import type { FfSplit, FfWebhookMessage } from '../firefly/types';
import { invalidateLedger } from '../ledger/cache';
import { ibHint } from '../review/hints';

export type HandleResult = 'processed' | 'duplicate' | 'ignored';

/**
 * Applies one Firefly webhook message to the review queue.
 * Idempotent per message uuid; a message that failed before is processed again.
 */
export async function handleWebhookMessage(db: DB, msg: FfWebhookMessage, recognize?: SplitRecognizer): Promise<HandleResult> {
  const groupId = msg.content?.id !== undefined ? Number(msg.content.id) : null;
  const existing = await db.prepare('SELECT id, processed_at FROM webhook_event WHERE uuid = ?').get(msg.uuid) as
    | { id: number; processed_at: string | null }
    | undefined;
  if (existing?.processed_at) return 'duplicate';
  invalidateLedger();

  const eventId =
    existing?.id ??
    Number(
      (await db.prepare('INSERT INTO webhook_event (uuid, trigger, group_id) VALUES (?, ?, ?)').run(msg.uuid, msg.trigger, groupId)).lastInsertRowid,
    );

  try {
    let result: HandleResult = 'processed';
    await tx(db, async () => {
      switch (msg.trigger) {
        case 'STORE_TRANSACTION':
        case 'UPDATE_TRANSACTION':
          for (const split of msg.content.transactions ?? []) await applySplit(db, groupId!, split, recognize);
          break;
        case 'DESTROY_TRANSACTION':
          if (groupId !== null) {
            await db.prepare(
              `UPDATE review_item SET status = 'dismissed', resolved_at = datetime('now')
               WHERE group_id = ? AND status = 'open'`,
            ).run(groupId);
          }
          break;
        default:
          result = 'ignored';
      }
      await db.prepare(`UPDATE webhook_event SET processed_at = datetime('now'), error = NULL WHERE id = ?`).run(eventId);
    });
    return result;
  } catch (err) {
    await db.prepare('UPDATE webhook_event SET error = ? WHERE id = ?').run(String(err).slice(0, 500), eventId);
    throw err;
  }
}

/** Extra recognition beyond the keywords (ANBI register, care providers, known parties); see ib/recognize-ib.ts. */
export type SplitRecognizer = (s: FfSplit) => string | null;

export async function applySplit(db: DB, groupId: number, s: FfSplit, recognize?: SplitRecognizer): Promise<void> {
  const journalId = Number(s.transaction_journal_id);
  const date = s.date?.slice(0, 10) ?? null;
  const isIncomeOrExpense = s.type === 'withdrawal' || s.type === 'deposit';

  // 1. Uncategorised income/expense goes to the queue; once categorised it leaves.
  if (isIncomeOrExpense && !s.category_name) {
    await db.prepare(
      `INSERT INTO review_item (group_id, journal_id, reason, tx_date) VALUES (?, ?, 'uncategorized', ?)
       ON CONFLICT (journal_id, reason) DO UPDATE SET
         status = CASE WHEN review_item.status = 'dismissed' THEN 'dismissed' ELSE 'open' END,
         resolved_at = CASE WHEN review_item.status = 'dismissed' THEN review_item.resolved_at ELSE NULL END,
         group_id = excluded.group_id, tx_date = excluded.tx_date`,
    ).run(groupId, journalId, date);
  } else {
    await db.prepare(
      `UPDATE review_item SET status = 'resolved', resolved_at = datetime('now')
       WHERE journal_id = ? AND reason = 'uncategorized' AND status = 'open'`,
    ).run(journalId);
  }

  // 2. Possible tax item without an ib-* tag: suggest once. A dismissed suggestion stays dismissed.
  const hasIbTag = (s.tags ?? []).some((t) => t.startsWith('ib-'));
  if (hasIbTag) {
    await db.prepare(
      `UPDATE review_item SET status = 'resolved', resolved_at = datetime('now')
       WHERE journal_id = ? AND reason = 'ib_candidate' AND status = 'open'`,
    ).run(journalId);
    return;
  }
  const hint = ibHint(s) ?? recognize?.(s) ?? null;
  if (hint) {
    await db.prepare(
      `INSERT INTO review_item (group_id, journal_id, reason, suggested_tag, tx_date) VALUES (?, ?, 'ib_candidate', ?, ?)
       ON CONFLICT (journal_id, reason) DO NOTHING`,
    ).run(groupId, journalId, hint, date);
  }
}
