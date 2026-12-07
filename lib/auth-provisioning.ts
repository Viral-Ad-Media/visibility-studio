import { randomUUID } from "node:crypto";
import type { Db } from "./db";

export type ProvisionResult =
  /** The identity was already mapped; nothing changed. */
  | "exists"
  /** A new application user was created for this identity. */
  | "created"
  /** An application user from before Better Auth was linked to this identity. */
  | "linked"
  /** The matching application user is disabled. */
  | "disabled"
  /** The address belongs to a user who already signs in with another identity. */
  | "needs_mapping";

/**
 * Maps a Better Auth identity to an application user, creating the user when
 * the address is new.
 *
 * Call only for a live session whose email the auth service reports as
 * verified. A verified address is what lets a user who predates Better Auth
 * keep their original id, accounts and data: they register again with the
 * same address, prove they own it, and are linked here. A user who already
 * has a Better Auth identity is never linked to a second one by email; that
 * needs an operator.
 */
export async function provisionVerifiedUser(db: Db, user: {
  subject: string; issuer: string; email: string; verifiedAt: string;
}): Promise<ProvisionResult> {
  if (!user.subject || !user.issuer) throw new Error("Identity is incomplete");
  if (!user.email || !user.verifiedAt) throw new Error("Verify your email before creating a workspace");
  return db.transaction(async tx => {
    // Serializes retries, concurrent first requests, and email collision checks.
    await tx.prepare("SELECT pg_advisory_xact_lock(704321)").get();
    const existing = await tx.prepare(
      "SELECT user_id FROM vis_private.identity_map WHERE provider = 'better-auth' AND issuer = ? AND subject = ?",
    ).get(user.issuer, user.subject);
    if (existing) return "exists";

    const matches = await tx.prepare(
      "SELECT id, disabled_at FROM public.vis_users WHERE lower(email) = lower(?) ORDER BY created_at LIMIT 2",
    ).all(user.email);
    // The directory does not enforce unique addresses, so refuse to guess.
    if (matches.length > 1) return "needs_mapping";

    let id: string;
    let result: ProvisionResult;
    if (matches.length === 1) {
      if (matches[0].disabled_at) return "disabled";
      id = String(matches[0].id);
      const alreadyLinked = await tx.prepare(
        "SELECT 1 AS linked FROM vis_private.identity_map WHERE provider = 'better-auth' AND user_id = ? LIMIT 1",
      ).get(id);
      if (alreadyLinked) return "needs_mapping";
      await tx.prepare(
        "UPDATE public.vis_users SET email_confirmed_at = COALESCE(email_confirmed_at, ?) WHERE id = ?",
      ).run(user.verifiedAt, id);
      result = "linked";
    } else {
      id = randomUUID();
      await tx.prepare(
        "INSERT INTO public.vis_users (id, email, email_confirmed_at) VALUES (?, ?, ?) RETURNING id",
      ).run(id, user.email, user.verifiedAt);
      result = "created";
    }
    // This table has a composite key, not an id column. Explicit RETURNING
    // prevents the compatibility layer from appending RETURNING id.
    await tx.prepare(
      `INSERT INTO vis_private.identity_map (provider, issuer, subject, user_id)
       VALUES ('better-auth', ?, ?, ?) RETURNING user_id`,
    ).run(user.issuer, user.subject, id);
    return result;
  });
}
