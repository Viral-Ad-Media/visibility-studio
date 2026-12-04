import { provisionNewClerkUser } from "./clerk-provisioning";
import { cache } from "react";
import { cookies } from "next/headers";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { getAuthConfig } from "./auth-config";
import { serviceDb } from "./db";

export type AuthenticatedUser = {
  id: string;
  provider: "clerk";
  providerUserId: string;
  email: string | null;
  emailConfirmedAt: string | null;
  sessionId?: string;
};

export async function resolveMappedIdentity(provider: "clerk", issuer: string, subject: string) {
  const row = await serviceDb.prepare(
    `SELECT u.id, u.email, u.email_confirmed_at, u.disabled_at
     FROM vis_private.identity_map m JOIN public.vis_users u ON u.id = m.user_id
     WHERE m.provider = ? AND m.issuer = ? AND m.subject = ?`,
  ).get(provider, issuer, subject);
  if (!row || row.disabled_at) return null;
  return {
    id: String(row.id), email: row.email ? String(row.email) : null,
    emailConfirmedAt: row.email_confirmed_at ? new Date(row.email_confirmed_at).toISOString() : null,
  };
}

export const getAuthenticatedUser = cache(async (): Promise<AuthenticatedUser | null> => {
  const config = getAuthConfig();
  // Only Clerk-verified sessions are accepted. Legacy application-signed cookies
  // are intentionally ignored. Check live status to honor revocation immediately.
  const { userId, sessionId } = await auth();
  if (!userId || !sessionId) return null;
  const client = await clerkClient();
  // The live session status and the user record are independent lookups, so
  // they are fetched together; nothing is trusted until both have been checked.
  const [session, clerkUser] = await Promise.all([
    client.sessions.getSession(sessionId),
    client.users.getUser(userId),
  ]);
  if (session.status !== "active" || session.userId !== userId) return null;
  if (clerkUser.banned || clerkUser.locked) return null;
  const primary = clerkUser.emailAddresses.find(e => e.id === clerkUser.primaryEmailAddressId);
  const email = primary?.emailAddress.toLowerCase() ?? null;
  const verified = primary?.verification?.status === "verified";

  // A known identity resolves with one read. Provisioning takes a global
  // advisory lock, so it only runs the first time an identity is seen.
  let mapped = await resolveMappedIdentity("clerk", config.issuer, userId);
  if (!mapped) {
    await provisionNewClerkUser(serviceDb, {
      subject: userId, issuer: config.issuer, externalId: clerkUser.externalId,
      email, verifiedAt: verified ? new Date().toISOString() : null,
    });
    mapped = await resolveMappedIdentity("clerk", config.issuer, userId);
    if (!mapped) return null;
  }

  // Keep the first confirmation time, and write only when Clerk's email or
  // verification state differs from what is stored.
  const emailConfirmedAt = verified ? (mapped.emailConfirmedAt ?? new Date().toISOString()) : null;
  if (mapped.email !== email || mapped.emailConfirmedAt !== emailConfirmedAt) {
    await serviceDb.prepare(
      `UPDATE public.vis_users SET email = ?, email_confirmed_at = ? WHERE id = ? AND disabled_at IS NULL`,
    ).run(email, emailConfirmedAt, mapped.id);
  }
  return { ...mapped, email, emailConfirmedAt, provider: "clerk", providerUserId: userId, sessionId };
});

export async function clerkSignOutCurrentUser(): Promise<void> {
  const { sessionId } = await auth();
  if (sessionId) await (await clerkClient()).sessions.revokeSession(sessionId);
  const jar = await cookies();
  jar.delete("vis_clerk_session");
  jar.delete("__session");
}

