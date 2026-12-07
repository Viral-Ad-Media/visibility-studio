/**
 * Shared by the sign-in screens and their server actions. Outcomes travel in
 * the query string as short codes and are turned into text here, so a crafted
 * link can never put its own words on a sign-in page.
 */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const ERRORS = {
  missing: "Enter your email and password.",
  email: "Enter a valid email address.",
  email_disposable: "Use a permanent email address. Temporary inboxes can't be used to sign up.",
  invalid: "That email and password don't match. Try again, or reset your password.",
  exists: "There's already an account for that email. Sign in instead.",
  password_short: `Use a password of at least ${PASSWORD_MIN_LENGTH} characters.`,
  password_long: `Use a password of at most ${PASSWORD_MAX_LENGTH} characters.`,
  password_same: "Choose a new password that differs from your current one.",
  password_wrong: "Your current password isn't right.",
  password_missing: "Enter your current password and a new one.",
  mismatch: "Those passwords don't match.",
  code: "That code isn't right. Use the code from the most recent email.",
  code_expired: "That code has expired. Send a new one.",
  attempts: "Too many wrong codes. Send a new one and try again.",
  rate: "Too many attempts. Wait a minute, then try again.",
  limit: "Too many attempts. Try again later.",
  bot: "We couldn't verify your browser. Reload this page and try again. If you use a content blocker, turn it off for this site first.",
  send: "We couldn't send the code. Wait a minute, then send a new one.",
  blocked: "This sign-in can't be matched to a workspace. Contact support for help.",
  unavailable: "Something went wrong on our side. Try again in a moment.",
} as const;

const NOTICES = {
  sent: "We sent a new code. It can take a minute to arrive.",
  reset: "Your password is updated.",
  password: "Your password is updated. Other devices have been signed out.",
  sessions: "Other devices have been signed out.",
} as const;

export type AuthErrorCode = keyof typeof ERRORS;
export type AuthNoticeCode = keyof typeof NOTICES;

export function authErrorMessage(code: string | undefined): string | null {
  return code && Object.hasOwn(ERRORS, code) ? ERRORS[code as AuthErrorCode] : null;
}

export function authNoticeMessage(code: string | undefined): string | null {
  return code && Object.hasOwn(NOTICES, code) ? NOTICES[code as AuthNoticeCode] : null;
}

/** Only same-site paths: `next` round-trips through a query string anyone can craft. */
export function safeNextPath(value: unknown, fallback = "/app"): string {
  const raw = typeof value === "string" ? value : "";
  return raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\") ? raw : fallback;
}

export function normalizeEmail(value: unknown): string | null {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** Builds a same-site URL, leaving out empty parameters. */
export function authUrl(path: string, params: Record<string, string | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const suffix = query.toString();
  return suffix ? `${path}?${suffix}` : path;
}

/**
 * Maps an auth service failure to one of the messages above.
 *
 * The SDK reports failures with its own lower-case codes. Email-code failures
 * have no code of their own (they arrive as a plain validation error), so the
 * service's message tells them apart; that text is only matched, never shown.
 */
export function authErrorCode(
  error: { code?: string; status?: number; message?: string } | null | undefined,
): AuthErrorCode {
  if (!error) return "unavailable";
  if (
    error.status === 429 ||
    error.code === "over_request_rate_limit" ||
    error.code === "over_email_send_rate_limit"
  ) return "rate";
  const message = (error.message ?? "").toLowerCase();
  if (message.includes("otp expired")) return "code_expired";
  if (message.includes("too many attempts")) return "attempts";
  if (message.includes("invalid otp")) return "code";
  if (message.includes("already exists")) return "exists";
  switch (error.code) {
    case "invalid_credentials":
      return "invalid";
    case "email_address_invalid":
      return "email";
    case "user_already_exists":
    case "email_exists":
      return "exists";
    case "weak_password":
      return "password_short";
    default:
      return "unavailable";
  }
}
