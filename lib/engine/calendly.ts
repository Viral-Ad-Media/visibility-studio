import { createHash, randomBytes } from "crypto";
import { serviceDb as db } from "../db";
import { getSiteUrl } from "../site-url";
import {
  CALENDLY_NOT_CONNECTED_MESSAGE,
  CalendlyAuthError,
  PermanentJobError,
} from "./errors";

const CALENDLY_AUTH_BASE = "https://auth.calendly.com";
const CALENDLY_API_BASE = "https://api.calendly.com";

function requireCalendlyOAuthConfig(): {
  clientId: string;
  clientSecret: string;
} {
  const clientId = process.env.CALENDLY_CLIENT_ID?.trim();
  const clientSecret = process.env.CALENDLY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error("Calendly OAuth credentials are not configured");
  }
  return { clientId, clientSecret };
}

export function calendlyRedirectUri(): string {
  return `${getSiteUrl()}/api/calendly/callback`;
}

// Scopes must also be enabled for the OAuth app itself in the Calendly
// developer portal (My Apps → app settings) — this request-time parameter
// can't grant access to anything not already allowed there.
const CALENDLY_SCOPES = "users:read event_types:read scheduling_links:write";

/**
 * Calendly requires PKCE with S256 for every OAuth app, server apps included:
 * the sign-in request carries a challenge, and the code exchange sends the
 * verifier it was made from. A sign-in request without a challenge gets
 * "The authorization server encountered an unexpected condition" on
 * Calendly's page instead of its consent screen. The verifier is 32 random
 * bytes (43 characters), kept in an httpOnly cookie until the callback.
 */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function calendlyAuthorizeUrl(state: string, codeChallenge: string): string {
  const { clientId } = requireCalendlyOAuthConfig();
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: calendlyRedirectUri(),
    scope: CALENDLY_SCOPES,
    state,
    code_challenge_method: "S256",
    code_challenge: codeChallenge,
  });
  return `${CALENDLY_AUTH_BASE}/oauth/authorize?${params}`;
}

/**
 * The token endpoint takes a server app's credentials as HTTP Basic
 * authentication (client ID as user name, secret as password), with the
 * client ID also in the body. Revoking takes them in the body instead.
 */
function tokenRequestHeaders(clientId: string, clientSecret: string) {
  return {
    "Content-Type": "application/x-www-form-urlencoded",
    Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
  };
}

type TokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
};

/**
 * Calendly's error bodies are JSON (`{error}` from the token endpoint,
 * `{title, message}` from the API). Only a short, single-line summary is kept:
 * it ends up in job errors that the account and the operator read.
 */
async function readFailure(
  res: Response,
): Promise<{ code: string; summary: string }> {
  let code = "";
  let detail = "";
  try {
    const body = (await res.json()) as Record<string, unknown>;
    code = typeof body.error === "string" ? body.error : "";
    detail = [body.title, body.message, body.error_description]
      .filter((part): part is string => typeof part === "string" && !!part)
      .join(": ");
  } catch {
    // Not JSON: the status alone says enough.
  }
  const summary = `${res.status}${detail || code ? ` ${detail || code}` : ""}`
    .replace(/\s+/g, " ")
    .slice(0, 200);
  return { code, summary };
}

async function exchangeCode(
  code: string,
  codeVerifier: string,
): Promise<TokenResponse> {
  const { clientId, clientSecret } = requireCalendlyOAuthConfig();
  const res = await fetch(`${CALENDLY_AUTH_BASE}/oauth/token`, {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: tokenRequestHeaders(clientId, clientSecret),
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: calendlyRedirectUri(),
      code_verifier: codeVerifier,
    }),
  });
  if (!res.ok)
    throw new Error(
      `Calendly token exchange failed (${(await readFailure(res)).summary})`,
    );
  return res.json();
}

// A refresh token works once: Calendly revokes it as soon as it hands out the
// next one. `invalid_grant` therefore means the connection is gone for good
// (revoked in Calendly, or a refresh whose result was never saved), and only
// reconnecting fixes it. Anything else (rate limit, outage, our own client
// credentials) is left as an ordinary failure, retried and seen by the operator.
export async function refreshAccessToken(
  refreshToken: string,
): Promise<TokenResponse> {
  const { clientId, clientSecret } = requireCalendlyOAuthConfig();
  const res = await fetch(`${CALENDLY_AUTH_BASE}/oauth/token`, {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: tokenRequestHeaders(clientId, clientSecret),
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: refreshToken,
    }),
  });
  if (!res.ok) {
    const failure = await readFailure(res);
    if (failure.code === "invalid_grant") throw new CalendlyAuthError();
    throw new Error(`Calendly token refresh failed (${failure.summary})`);
  }
  return res.json();
}

/**
 * Calls the Calendly API with a stored token. A 401 means Calendly no longer
 * accepts that token (revoked or expired), which only reconnecting fixes.
 */
async function callApi(
  accessToken: string,
  path: string,
  what: string,
  init: RequestInit = {},
): Promise<any> {
  const res = await fetch(`${CALENDLY_API_BASE}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15000),
    headers: {
      ...(init.headers as Record<string, string> | undefined),
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (res.status === 401) throw new CalendlyAuthError();
  if (!res.ok)
    throw new Error(`Calendly ${what} failed (${(await readFailure(res)).summary})`);
  return res.json();
}

async function getCurrentUser(
  accessToken: string,
): Promise<{ uri: string; name: string; current_organization: string | null }> {
  const { resource } = await callApi(accessToken, "/users/me", "users/me");
  return resource;
}

// Called by app/api/calendly/callback/route.ts right after a user connects
// their own Calendly account through the OAuth flow.
export async function saveConnection(
  accountId: number,
  code: string,
  codeVerifier: string,
): Promise<{ calendlyName: string }> {
  const tokens = await exchangeCode(code, codeVerifier);
  const user = await getCurrentUser(tokens.access_token);
  const expiresAt = new Date(
    Date.now() + tokens.expires_in * 1000,
  ).toISOString();

  // Explicit RETURNING account_id — lib/db.ts auto-appends "RETURNING id" to
  // any bare INSERT, but this table's primary key is account_id, not id.
  await db
    .prepare(
      `INSERT INTO vis_calendly_connections
         (account_id, access_token, refresh_token, token_expires_at, calendly_user_uri, calendly_organization_uri, calendly_name, updated_at)
       VALUES (@account_id, @access_token, @refresh_token, @token_expires_at, @calendly_user_uri, @calendly_organization_uri, @calendly_name, now()::text)
       ON CONFLICT (account_id) DO UPDATE SET
         access_token=@access_token, refresh_token=@refresh_token, token_expires_at=@token_expires_at,
         calendly_user_uri=@calendly_user_uri, calendly_organization_uri=@calendly_organization_uri,
         calendly_name=@calendly_name, updated_at=now()::text
       RETURNING account_id`,
    )
    .run({
      account_id: accountId,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      token_expires_at: expiresAt,
      calendly_user_uri: user.uri,
      calendly_organization_uri: user.current_organization ?? null,
      calendly_name: user.name,
    });

  return { calendlyName: user.name };
}

export async function getConnectionStatus(
  accountId: number,
): Promise<{ connected: boolean; name: string | null }> {
  const row = (await db
    .prepare(
      "SELECT calendly_name FROM vis_calendly_connections WHERE account_id = ?",
    )
    .get(accountId)) as { calendly_name: string | null } | undefined;
  return { connected: !!row, name: row?.calendly_name ?? null };
}

// Refreshes the stored token if it's near expiry (and persists the refresh),
// then returns a usable access token + the connected user's URI. Returns
// null if this account has never connected Calendly. The row stays locked
// for the refresh, so two jobs never spend the same single-use refresh token.
export async function getValidToken(
  accountId: number,
): Promise<{ accessToken: string; userUri: string } | null> {
  return db.transaction(async (tx) => {
    const row = (await tx
      .prepare(
        "SELECT access_token, refresh_token, token_expires_at, calendly_user_uri FROM vis_calendly_connections WHERE account_id = ? FOR UPDATE",
      )
      .get(accountId)) as
      | {
          access_token: string;
          refresh_token: string;
          token_expires_at: string;
          calendly_user_uri: string;
        }
      | undefined;
    if (!row) return null;

    const expiresAt = new Date(row.token_expires_at).getTime();
    if (expiresAt - Date.now() > 5 * 60 * 1000) {
      return { accessToken: row.access_token, userUri: row.calendly_user_uri };
    }

    const tokens = await refreshAccessToken(row.refresh_token);
    const newExpiresAt = new Date(
      Date.now() + tokens.expires_in * 1000,
    ).toISOString();
    await tx
      .prepare(
        "UPDATE vis_calendly_connections SET access_token=@access_token, refresh_token=@refresh_token, token_expires_at=@token_expires_at, updated_at=now()::text WHERE account_id=@account_id",
      )
      .run({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        token_expires_at: newExpiresAt,
        account_id: accountId,
      });

    return { accessToken: tokens.access_token, userUri: row.calendly_user_uri };
  });
}

export type CalendlyEventType = {
  uri: string;
  name: string;
  active: boolean;
  duration: number;
  description_plain: string | null;
};

// Calendly pages this list (20 by default). An account rarely has more than a
// page of 100; the cap only keeps a runaway loop from hanging a request.
const EVENT_TYPE_PAGE_SIZE = 100;
const EVENT_TYPE_MAX_PAGES = 5;

export async function listEventTypes(
  accountId: number,
): Promise<CalendlyEventType[]> {
  const conn = await getValidToken(accountId);
  if (!conn)
    throw new PermanentJobError(CALENDLY_NOT_CONNECTED_MESSAGE);
  const all: CalendlyEventType[] = [];
  let pageToken: string | null = null;
  for (let page = 0; page < EVENT_TYPE_MAX_PAGES; page++) {
    const params = new URLSearchParams({
      user: conn.userUri,
      active: "true",
      count: String(EVENT_TYPE_PAGE_SIZE),
      sort: "name:asc",
    });
    if (pageToken) params.set("page_token", pageToken);
    const body = await callApi(
      conn.accessToken,
      `/event_types?${params}`,
      "event_types",
    );
    for (const et of body.collection ?? []) {
      all.push({
        uri: et.uri,
        name: et.name ?? "Untitled event type",
        active: et.active,
        duration: et.duration,
        description_plain: et.description_plain ?? null,
      });
    }
    pageToken = body.pagination?.next_page_token ?? null;
    if (!pageToken) break;
  }
  return all;
}

export async function createSingleUseSchedulingLink(
  accountId: number,
  eventTypeUri: string,
): Promise<string> {
  const conn = await getValidToken(accountId);
  if (!conn)
    throw new PermanentJobError(CALENDLY_NOT_CONNECTED_MESSAGE);
  const { resource } = await callApi(
    conn.accessToken,
    "/scheduling_links",
    "scheduling_links",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        max_event_count: 1,
        owner: eventTypeUri,
        owner_type: "EventType",
      }),
    },
  );
  return resource.booking_url;
}

/**
 * Removes an account's Calendly connection and asks Calendly to revoke its
 * tokens. Links already created belong to the Calendly account and keep
 * working. Revoking is best effort: the connection is gone from this app
 * either way. The caller has already checked the account is the user's own.
 */
export async function disconnectCalendly(
  accountId: number,
): Promise<{ calendlyName: string | null } | null> {
  const row = (await db
    .prepare(
      "DELETE FROM vis_calendly_connections WHERE account_id = ? RETURNING access_token, refresh_token, calendly_name",
    )
    .get(accountId)) as
    | { access_token: string; refresh_token: string; calendly_name: string | null }
    | undefined;
  if (!row) return null;
  await db
    .prepare(
      "DELETE FROM vis_settings WHERE account_id = ? AND key = 'calendly_event_type_uri'",
    )
    .run(accountId);

  let config: { clientId: string; clientSecret: string } | null = null;
  try {
    config = requireCalendlyOAuthConfig();
  } catch {
    config = null;
  }
  if (config) {
    for (const token of [row.refresh_token, row.access_token]) {
      try {
        const res = await fetch(`${CALENDLY_AUTH_BASE}/oauth/revoke`, {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            token,
          }),
        });
        if (!res.ok)
          console.error("Calendly token revoke refused", { status: res.status });
      } catch (err) {
        console.error("Calendly token revoke failed", {
          type: err instanceof Error ? err.name : "unknown",
        });
      }
    }
  }
  return { calendlyName: row.calendly_name };
}
