// Shared by the connect routes and the screens that start or report a
// connection. Nothing here touches the server, so client components can use it.

export const CALENDLY_SETTINGS_PATH = "/app/settings?tab=integrations";

/** httpOnly cookies that live for the ten minutes a connection may take. */
export const STATE_COOKIE = "calendly_oauth_state";
export const RETURN_COOKIE = "calendly_oauth_return";
/** The PKCE verifier; only its hash goes to Calendly with the sign-in request. */
export const VERIFIER_COOKIE = "calendly_oauth_verifier";

/**
 * Where to send someone back after Calendly: a cockpit path only, so the
 * connect flow can never be used to bounce a visitor to another site.
 */
export function safeReturnPath(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 300 || !raw.startsWith("/app")) return null;
  const base = "https://return.invalid";
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.origin !== base) return null;
  if (url.pathname !== "/app" && !url.pathname.startsWith("/app/")) return null;
  // The outcome of this attempt is added on the way back; drop an old one.
  for (const key of ["calendly_connected", "calendly_error", "queued"]) {
    url.searchParams.delete(key);
  }
  return url.pathname + url.search;
}

/** Starts the connection and comes back to `returnTo` when it is done. */
export function calendlyConnectHref(returnTo?: string): string {
  const path = safeReturnPath(returnTo);
  return path
    ? `/api/calendly/authorize?return_to=${encodeURIComponent(path)}`
    : "/api/calendly/authorize";
}

/** Adds the outcome to the return path. */
export function withCalendlyOutcome(
  path: string,
  outcome: { connected: true; queued: number } | { error: CalendlyErrorCode },
): string {
  const url = new URL(path, "https://return.invalid");
  if ("error" in outcome) {
    url.searchParams.set("calendly_error", outcome.error);
  } else {
    url.searchParams.set("calendly_connected", "1");
    if (outcome.queued > 0) url.searchParams.set("queued", String(outcome.queued));
  }
  return url.pathname + url.search;
}

const ERROR_TEXT = {
  cancelled: "Calendly wasn't connected: access wasn't approved. Nothing changed.",
  expired:
    "That connection attempt expired or was started in another tab. Please connect again.",
  workspace_changed:
    "You switched workspace while connecting. Please connect again from this workspace.",
  failed: "Calendly didn't accept the connection. Please try again.",
  not_configured:
    "Connecting Calendly isn't available right now. Please try again later.",
} as const;

export type CalendlyErrorCode = keyof typeof ERROR_TEXT;

export type CalendlyNotice = { tone: "success" | "error"; text: string };

/**
 * The message for an outcome in the address bar. Only known codes are shown:
 * the address can be edited by anyone, so its text is never displayed as is.
 */
export function calendlyNotice(params: {
  calendly_connected?: string;
  calendly_error?: string;
  queued?: string;
}): CalendlyNotice | null {
  if (params.calendly_error) {
    const text =
      ERROR_TEXT[params.calendly_error as CalendlyErrorCode] ??
      "Calendly couldn't be connected. Please try again.";
    return { tone: "error", text };
  }
  if (params.calendly_connected) {
    const queued = Number(params.queued);
    const waiting =
      Number.isSafeInteger(queued) && queued > 0
        ? ` ${queued} waiting booking link${queued === 1 ? " is" : "s are"} being created now.`
        : "";
    return { tone: "success", text: `Calendly connected.${waiting}` };
  }
  return null;
}
