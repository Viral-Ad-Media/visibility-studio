import type { Db } from "./db";
import { enqueueJob } from "./jobs";

/**
 * Queues again the booking links that stopped for one of `messages` (see
 * CALENDLY_WAITING_MESSAGES), after the account fixed the cause: connected
 * Calendly, or chose an event type. Runs on the signed-in user's connection,
 * so RLS keeps it to their account, and each job goes through the same guarded
 * enqueue as the Retry button. A refusal (credits, queue limit) stops early and
 * leaves the rest waiting, where Retry still works.
 */
export async function requeueWaitingBookingLinks(
  db: Db,
  messages: string[],
): Promise<number> {
  let requeued = 0;
  try {
    const waiting = (await db
      .prepare(
        `SELECT id FROM vis_campaign_businesses
         WHERE booking_status = 'error' AND booking_error = ANY(?)
         ORDER BY id LIMIT 100`,
      )
      // Wrapped: lib/db.ts reads a lone array as the whole parameter list.
      .all([messages])) as { id: number }[];
    for (const row of waiting) {
      await enqueueJob(db, "create_booking_link", row.id);
      requeued++;
    }
  } catch (err) {
    console.error("Requeue of waiting booking links stopped early", {
      type: err instanceof Error ? err.message : "unknown",
    });
  }
  return requeued;
}

/** How many of the account's booking links are waiting on each kind of fix. */
export async function countWaitingBookingLinks(
  db: Db,
  messages: string[],
): Promise<number> {
  try {
    const row = (await db
      .prepare(
        `SELECT COUNT(*)::int AS n FROM vis_campaign_businesses
         WHERE booking_status = 'error' AND booking_error = ANY(?)`,
      )
      .get([messages])) as { n: number } | undefined;
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}
