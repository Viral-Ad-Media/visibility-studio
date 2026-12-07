import { createHash, createHmac } from "node:crypto";
import { isIP } from "node:net";
import { serviceDb } from "./db";
import type { OperatorAlert } from "./alerts";

/**
 * Signals used to limit free trial credit and unauthenticated requests: which
 * network a request came from, and which mailbox an address really is. Only
 * hashes are stored. The limits themselves are enforced in the database
 * (`vis_start_trial_for_account`, `vis_private.trial_limits`).
 *
 * What this bounds: another spelling of a mailbox is not a second trial, one
 * network cannot start trials without end, and the platform never hands out
 * more free credit in a day than its budget. None of it verifies who a person
 * is; the daily budget is the backstop for what the other limits miss.
 */

type HeaderReader = { get(name: string): string | null };

/** The address the platform reports for the caller, or null. */
export function clientAddress(headers: HeaderReader): string | null {
  // Vercel sets all three and overwrites what the caller sent. The first is
  // the one a proxy placed in front of the deployment cannot change.
  const raw =
    headers.get("x-vercel-forwarded-for") ||
    headers.get("x-real-ip") ||
    headers.get("x-forwarded-for");
  // Drop an IPv6 zone ("%eth0"), which is not part of the address.
  const first = raw?.split(",")[0]?.trim().replace(/%.*$/, "");
  return first && isIP(first) ? first : null;
}

function expandIpv6(address: string): string[] | null {
  // An embedded IPv4 tail other than the mapped form is not worth decoding.
  if (address.includes(".")) return null;
  const [head, tail, extra] = address.split("::");
  if (extra !== undefined) return null;
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? left.length !== 8 : missing < 1) return null;
  return [...left, ...Array<string>(tail === undefined ? 0 : missing).fill("0"), ...right].map(
    (group) => group.toLowerCase().replace(/^0+(?=.)/, ""),
  );
}

function isPrivateIpv4(address: string): boolean {
  const [a, b] = address.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

/**
 * The network an address belongs to: the address itself for IPv4, the /64 for
 * IPv6 (one subscriber holds a whole /64). Null for loopback and private
 * ranges, which say nothing about who is calling.
 */
export function networkOf(address: string | null): string | null {
  if (!address) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const candidate = mapped ? mapped[1] : address;
  const version = isIP(candidate);
  if (version === 4) return isPrivateIpv4(candidate) ? null : candidate;
  if (version !== 6) return null;
  const groups = expandIpv6(candidate);
  if (!groups) return null;
  const first = parseInt(groups[0], 16);
  const loopback = groups.slice(0, 7).every((g) => g === "0") && groups[7] === "1";
  // fc00::/7 is private, fe80::/10 is link-local.
  if (loopback || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) return null;
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * A keyed hash of the caller's network. The key is derived from the session
 * cookie secret, so the stored values cannot be turned back into addresses
 * by anyone who only has the database. Null when the network is unknown or
 * the secret is not configured.
 */
export function networkKey(
  headers: HeaderReader,
  secret = process.env.NEON_AUTH_COOKIE_SECRET,
): string | null {
  const network = networkOf(clientAddress(headers));
  if (!network || !secret) return null;
  return createHmac("sha256", secret).update(`vis:network:v1:${network}`).digest("hex").slice(0, 40);
}

/**
 * One value per real mailbox. Sub-addresses ("name+tag@") reach the same
 * inbox everywhere that supports them, and Gmail also ignores dots, so those
 * spellings all map to one key.
 */
export function normalizeMailbox(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at < 1) return trimmed;
  let local = trimmed.slice(0, at).split("+")[0];
  let domain = trimmed.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${domain}`;
}

export function mailboxKey(email: string): string {
  return createHash("sha256")
    .update(`vis:mailbox:v1:${normalizeMailbox(email)}`)
    .digest("hex")
    .slice(0, 40);
}

// Services that hand anyone a throwaway inbox. A short list of the common
// ones: it turns away casual repeat sign-ups, and the daily budget covers the
// rest.
const DISPOSABLE_DOMAINS: ReadonlySet<string> = new Set([
  "10minutemail.com", "10minutemail.net", "20minutemail.com", "33mail.com",
  "burnermail.io", "dispostable.com", "emailondeck.com", "fakeinbox.com",
  "getairmail.com", "getnada.com", "grr.la", "guerrillamail.biz",
  "guerrillamail.com", "guerrillamail.de", "guerrillamail.net",
  "guerrillamail.org", "guerrillamailblock.com", "inboxkitten.com",
  "maildrop.cc", "mailinator.com", "mailinator.net", "mailnesia.com",
  "mailsac.com", "minuteinbox.com", "mintemail.com", "moakt.com",
  "mohmal.com", "mytemp.email", "nada.email", "sharklasers.com",
  "spam4.me", "spamgourmet.com", "temp-mail.io", "temp-mail.org",
  "tempail.com", "tempmail.com", "tempmail.net", "tempmailo.com",
  "tempr.email", "throwawaymail.com", "trashmail.com", "trashmail.net",
  "yopmail.com", "yopmail.fr", "yopmail.net",
]);

export function isDisposableEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return DISPOSABLE_DOMAINS.has(domain);
}

/**
 * Stores what the server saw for this user, for the trial function to read.
 * Runs on the service connection: the signal is the server's observation, so
 * the user it describes must not be able to write it.
 */
export async function recordTrialSignal(
  userId: string,
  signal: { networkKey: string | null; mailboxKey: string },
): Promise<void> {
  try {
    await serviceDb
      .prepare(
        `INSERT INTO vis_private.trial_signals (user_id, network_key, mailbox_key, recorded_at)
         VALUES (?, ?, ?, now())
         ON CONFLICT (user_id) DO UPDATE SET
           network_key = EXCLUDED.network_key, mailbox_key = EXCLUDED.mailbox_key,
           recorded_at = now()
         RETURNING user_id`,
      )
      .get(userId, signal.networkKey, signal.mailboxKey);
  } catch (err) {
    console.error("Trial signal could not be recorded", {
      error: err instanceof Error ? err.message : "unknown",
    });
  }
}

export type TrialRefusal = {
  status: number;
  /** Shown to the person who asked for the trial. */
  message: string;
  alert: OperatorAlert;
};

type TrialRefusalSpec = {
  status: number;
  message: string;
  alert: Omit<OperatorAlert, "detail">;
};

/**
 * The trial function refuses by raising one of these names. Each maps to what
 * the person is told and what the operator is told.
 */
const TRIAL_REFUSALS: Record<string, TrialRefusalSpec> = {
  trial_already_used: {
    status: 409,
    message:
      "A free trial has already been used with this email address. Unlock access to keep going.",
    alert: {
      kind: "signup",
      key: "signup:trial_already_used",
      title: "A second trial for the same mailbox was refused",
      cooldownMinutes: 360,
    },
  },
  trial_network_limit: {
    status: 429,
    message:
      "Several free trials have started from your network recently, so we can't start another right now. Try again later, or unlock access to start today.",
    alert: {
      kind: "signup",
      key: "signup:trial_network_limit",
      title: "A trial was refused: too many from one network",
      cooldownMinutes: 360,
    },
  },
  trial_daily_limit: {
    status: 429,
    message:
      "Free trials are paused for today. Try again tomorrow, or unlock access to start today.",
    alert: {
      kind: "signup",
      key: "signup:trial_daily_limit",
      title: "Free trials are paused: today's free-credit budget is used up",
      cooldownMinutes: 720,
    },
  },
};

/** The refusal a failed trial start stands for, or null for any other error. */
export function trialRefusal(error: unknown, accountId: number): TrialRefusal | null {
  const name = error instanceof Error ? error.message : "";
  if (!Object.hasOwn(TRIAL_REFUSALS, name)) return null;
  const refusal = TRIAL_REFUSALS[name];
  const detail =
    name === "trial_daily_limit"
      ? `New trials are refused until older grants pass out of the 24-hour window. To allow more, raise daily_free_credit_usd in vis_private.trial_limits. Latest request: account ${accountId}.`
      : `Latest request: account ${accountId}. Limits are in vis_private.trial_limits.`;
  return { ...refusal, alert: { ...refusal.alert, detail } };
}
