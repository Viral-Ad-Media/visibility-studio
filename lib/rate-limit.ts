import { serviceDb } from "./db";

/**
 * Request limits for the screens anyone can reach without an account: sign-in,
 * sign-up, emailed codes and trial starts. Counters live in
 * `vis_private.rate_limits`, one row per subject per fixed window, so every
 * server instance sees the same count.
 *
 * A subject is always a keyed hash (lib/signup-guard.ts), never a raw address.
 * With no subject there is nothing to count against, so the request passes:
 * that is the case on a developer's machine, where no network is reported.
 *
 * If the counter cannot be read the request is allowed. A limiter that is down
 * must not lock every user out of signing in.
 */

export type RateLimitRule = {
  bucket: string;
  limit: number;
  windowSeconds: number;
};

export const LIMITS = {
  /** Sign-in attempts from one network. */
  signIn: { bucket: "sign-in", limit: 30, windowSeconds: 10 * 60 },
  /** New registrations from one network. */
  signUp: { bucket: "sign-up", limit: 10, windowSeconds: 60 * 60 },
  /** Emailed codes requested from one network. */
  code: { bucket: "code", limit: 15, windowSeconds: 60 * 60 },
  /** Emailed codes sent to one mailbox, whoever asks. */
  codeTo: { bucket: "code-to", limit: 6, windowSeconds: 60 * 60 },
  /** Trial start requests from one network. */
  trial: { bucket: "trial", limit: 10, windowSeconds: 24 * 60 * 60 },
} as const satisfies Record<string, RateLimitRule>;

const PRUNE_AFTER = "2 days";

/** Counts one request. False when the subject is over the rule's limit. */
export async function withinLimit(
  rule: RateLimitRule,
  subject: string | null | undefined,
): Promise<boolean> {
  if (!subject) return true;
  try {
    const row = await serviceDb
      .prepare(
        `INSERT INTO vis_private.rate_limits (bucket, subject, window_start, hits)
         VALUES (?, ?, to_timestamp(floor(extract(epoch FROM now()) / ?::int) * ?::int), 1)
         ON CONFLICT (bucket, subject, window_start)
         DO UPDATE SET hits = vis_private.rate_limits.hits + 1
         RETURNING hits`,
      )
      .get(rule.bucket, subject, rule.windowSeconds, rule.windowSeconds);
    // Old windows are cleared by the daily run; this covers a deployment
    // where that run is switched off.
    if (Math.random() < 0.005) void pruneRateLimits();
    return Number(row?.hits ?? 0) <= rule.limit;
  } catch (err) {
    console.error("Request limit could not be checked", {
      bucket: rule.bucket,
      error: err instanceof Error ? err.message : "unknown",
    });
    return true;
  }
}

/** Deletes counters whose window ended long ago. */
export async function pruneRateLimits(): Promise<void> {
  try {
    await serviceDb
      .prepare(
        `DELETE FROM vis_private.rate_limits WHERE window_start < now() - interval '${PRUNE_AFTER}'`,
      )
      .run();
  } catch {
    // Leftover rows cost a little space and nothing else.
  }
}
