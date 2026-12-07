import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NEON_AUTH_COOKIE_PREFIX } from "@neon/auth/server";
import { getAuthConfig } from "./auth-config";
import { provisionVerifiedUser } from "./auth-provisioning";
import { getAuth } from "./auth-server";
import { serviceDb } from "./db";

export type AuthenticatedUser = {
  id: string;
  provider: "better-auth";
  providerUserId: string;
  email: string | null;
  emailConfirmedAt: string | null;
  sessionId?: string;
};

/** What the auth service says about the browser's session, before any mapping. */
export type SessionIdentity = {
  subject: string;
  sessionId: string;
  email: string | null;
  emailVerified: boolean;
};

export type SessionState =
  | { status: "signed_out" }
  /** Signed in, but the address has not been proven yet. Never reaches the app. */
  | { status: "unverified"; email: string }
  /** Verified, but no usable application user: disabled, or needs an operator. */
  | { status: "blocked" }
  | { status: "signed_in"; user: AuthenticatedUser };

// A session and the user record it follows are written by the same service
// milliseconds apart; this only absorbs that ordering.
const SESSION_CLOCK_TOLERANCE_MS = 2_000;

export async function resolveMappedIdentity(issuer: string, subject: string) {
  const row = await serviceDb.prepare(
    `SELECT u.id, u.email, u.email_confirmed_at, u.disabled_at
     FROM vis_private.identity_map m JOIN public.vis_users u ON u.id = m.user_id
     WHERE m.provider = 'better-auth' AND m.issuer = ? AND m.subject = ?`,
  ).get(issuer, subject);
  if (!row || row.disabled_at) return null;
  return {
    id: String(row.id), email: row.email ? String(row.email) : null,
    emailConfirmedAt: row.email_confirmed_at ? new Date(row.email_confirmed_at).toISOString() : null,
  };
}

/**
 * Reads the session from the auth service. `fresh` skips the short-lived
 * signed copy kept in a cookie and asks the service directly.
 */
export async function readSessionIdentity(fresh = false): Promise<SessionIdentity | null> {
  const { data } = await getAuth().getSession(
    fresh ? { query: { disableCookieCache: "true" } } : undefined,
  );
  const user = data?.user;
  const session = data?.session;
  if (!user?.id || !session?.id) return null;
  // Set by the auth service's admin tools; not part of the SDK's user type.
  if ((user as { banned?: boolean | null }).banned) return null;
  if (session.userId && session.userId !== user.id) return null;
  const expiresAt = new Date(session.expiresAt).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  // Anyone can register an address they do not own and hold that session.
  // Proving the address updates the user record, so a session that started
  // before the record last changed is never trusted afterwards: the real
  // owner gets a new session when they verify or reset the password.
  const startedAt = new Date(session.createdAt).getTime();
  const userChangedAt = new Date(user.updatedAt).getTime();
  if (
    user.emailVerified === true &&
    Number.isFinite(startedAt) && Number.isFinite(userChangedAt) &&
    startedAt + SESSION_CLOCK_TOLERANCE_MS < userChangedAt
  ) return null;
  return {
    subject: String(user.id),
    sessionId: String(session.id),
    email: typeof user.email === "string" && user.email ? user.email.toLowerCase() : null,
    emailVerified: user.emailVerified === true,
  };
}

export const getSessionState = cache(async (): Promise<SessionState> => {
  const config = getAuthConfig();
  let identity = await readSessionIdentity();
  // The cached copy can lag behind a verification done a moment ago, and an
  // unverified session is rare, so confirm it with the service before
  // sending anyone back to the code screen.
  if (identity && !identity.emailVerified) identity = await readSessionIdentity(true);
  if (!identity) return { status: "signed_out" };
  // Every account has an address. One without it cannot be confirmed or
  // matched to anyone, so it gets the sign-out screen, not the code screen.
  if (!identity.email) return { status: "blocked" };
  // Nothing in the application is granted to an address nobody has proven
  // they own: not a user row, not an invitation, not operator access.
  if (!identity.emailVerified) return { status: "unverified", email: identity.email };

  // A known identity resolves with one read. Provisioning takes a global
  // advisory lock, so it only runs the first time an identity is seen.
  let mapped = await resolveMappedIdentity(config.issuer, identity.subject);
  if (!mapped) {
    const outcome = await provisionVerifiedUser(serviceDb, {
      subject: identity.subject, issuer: config.issuer,
      email: identity.email, verifiedAt: new Date().toISOString(),
    });
    if (outcome === "disabled" || outcome === "needs_mapping") return { status: "blocked" };
    mapped = await resolveMappedIdentity(config.issuer, identity.subject);
    if (!mapped) return { status: "blocked" };
  }

  // Keep the first confirmation time, and write only when the address or its
  // confirmation differs from what is stored.
  const emailConfirmedAt = mapped.emailConfirmedAt ?? new Date().toISOString();
  if (mapped.email !== identity.email || mapped.emailConfirmedAt !== emailConfirmedAt) {
    await serviceDb.prepare(
      `UPDATE public.vis_users SET email = ?, email_confirmed_at = ? WHERE id = ? AND disabled_at IS NULL`,
    ).run(identity.email, emailConfirmedAt, mapped.id);
  }
  return {
    status: "signed_in",
    user: {
      ...mapped, email: identity.email, emailConfirmedAt,
      provider: "better-auth", providerUserId: identity.subject, sessionId: identity.sessionId,
    },
  };
});

export const getAuthenticatedUser = cache(async (): Promise<AuthenticatedUser | null> => {
  const state = await getSessionState();
  return state.status === "signed_in" ? state.user : null;
});

/**
 * For pages that need a signed-in user: returns the user, or sends the
 * browser to the screen that fits why there is none.
 */
export async function requireUser(): Promise<AuthenticatedUser> {
  const state = await getSessionState();
  if (state.status === "signed_in") return state.user;
  if (state.status === "unverified") redirect("/verify-email");
  redirect(state.status === "blocked" ? "/login?error=blocked" : "/login");
}

/** Ends the session at the auth service and removes its cookies here. */
export async function signOutCurrentUser(): Promise<void> {
  try {
    const { error } = await getAuth().signOut();
    if (error) console.error(`auth: sign-out was not confirmed (${error.code ?? error.status})`);
  } catch {
    console.error("auth: sign-out could not reach the auth service");
  }
  // Always, so this browser is signed out even when the service is unreachable.
  const jar = await cookies();
  for (const cookie of jar.getAll()) {
    if (!cookie.name.startsWith(NEON_AUTH_COOKIE_PREFIX)) continue;
    // `__Secure-` cookies can only be changed by a Secure Set-Cookie, which
    // a plain delete does not send.
    jar.set(cookie.name, "", { path: "/", secure: true, httpOnly: true, sameSite: "lax", maxAge: 0 });
  }
}
