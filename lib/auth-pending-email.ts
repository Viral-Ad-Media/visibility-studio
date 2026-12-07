import { cookies } from "next/headers";
import { normalizeEmail } from "./auth-forms";

/**
 * Remembers which address a sign-in step is about, and which step, for a few
 * minutes. It is kept in an httpOnly cookie so addresses never appear in
 * URLs, browser history or request logs.
 *
 * The step matters. The code screen confirms an address for whatever account
 * holds it, so it must only open for someone who has just created that
 * account or entered its password ("verify"), never for someone who merely
 * typed the address into the sign-in or reset form. The cookie proves nothing
 * to the auth service, which still checks every code and password itself.
 */
export type PendingStep = "sign-in" | "sign-up" | "verify" | "reset";

const COOKIE = "vis_auth_email";
const MAX_AGE_SECONDS = 15 * 60;
const STEPS: readonly PendingStep[] = ["sign-in", "sign-up", "verify", "reset"];

function options(maxAge: number) {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    maxAge,
  };
}

/** Server Actions only: cookies cannot be set while a page renders. */
export async function rememberPendingEmail(email: string, step: PendingStep): Promise<void> {
  (await cookies()).set(COOKIE, `${step}:${email}`, options(MAX_AGE_SECONDS));
}

/**
 * The remembered address. With `step`, only when it was remembered for that
 * step; without, for any step (used to refill a form, nothing more).
 */
export async function recallPendingEmail(step?: PendingStep): Promise<string | null> {
  const value = (await cookies()).get(COOKIE)?.value ?? "";
  const separator = value.indexOf(":");
  const stored = value.slice(0, separator) as PendingStep;
  if (separator < 1 || !STEPS.includes(stored)) return null;
  if (step && stored !== step) return null;
  return normalizeEmail(value.slice(separator + 1));
}

/** Server Actions only. */
export async function forgetPendingEmail(): Promise<void> {
  (await cookies()).set(COOKIE, "", options(0));
}
