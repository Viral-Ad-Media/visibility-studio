import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { wrapPglite } from "./support/pglite";
import type { Db } from "../lib/db";

const h = vi.hoisted(() => ({
  db: null as unknown as Db,
  create: vi.fn(),
}));
// Only serviceDb is replaced: the in-memory wrapper needs the real Db class.
vi.mock("../lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db")>()),
  serviceDb: {
    prepare: (sql: string) => h.db.prepare(sql),
    transaction: (fn: any) => h.db.transaction(fn),
  },
}));
vi.mock("../lib/engine/anthropic", () => ({
  ENGINE_MODEL: "test-model",
  estimateCost: () => 0.001,
  getAnthropic: () => ({ messages: { create: h.create } }),
}));

import {
  calendlyConnectHref,
  calendlyNotice,
  safeReturnPath,
  withCalendlyOutcome,
} from "../lib/calendly-connect";
import { createHash } from "node:crypto";
import {
  calendlyAuthorizeUrl,
  createPkcePair,
  disconnectCalendly,
  listEventTypes,
  refreshAccessToken,
  saveConnection,
} from "../lib/engine/calendly";
import { createBookingLink } from "../lib/engine/booking";
import {
  CALENDLY_EVENT_TYPE_GONE_MESSAGE,
  CALENDLY_NO_EVENT_TYPES_MESSAGE,
  CALENDLY_NOT_CONNECTED_MESSAGE,
  CALENDLY_RECONNECT_MESSAGE,
  CalendlyAuthError,
  PermanentJobError,
} from "../lib/engine/errors";

describe("return path after connecting", () => {
  it("keeps cockpit paths with their query", () => {
    expect(safeReturnPath("/app/campaigns/12")).toBe("/app/campaigns/12");
    expect(safeReturnPath("/app/settings?tab=integrations")).toBe(
      "/app/settings?tab=integrations",
    );
    expect(safeReturnPath("/app")).toBe("/app");
  });

  it("drops the outcome of an earlier attempt", () => {
    expect(
      safeReturnPath("/app/campaigns/3?calendly_error=failed&queued=2&x=1"),
    ).toBe("/app/campaigns/3?x=1");
  });

  it.each([
    null,
    "",
    "//evil.example",
    "https://evil.example/app",
    "/login",
    "/application",
    "/app@evil.example",
    "/app/../login",
    "javascript:alert(1)",
    "/app/" + "a".repeat(400),
  ])("refuses %s", (raw) => {
    expect(safeReturnPath(raw)).toBeNull();
  });

  it("keeps an encoded path on this site", () => {
    // Not decoded, so it stays a (missing) cockpit page on the same site.
    expect(safeReturnPath("/app/..%2f..%2flogin")).toBe("/app/..%2f..%2flogin");
    expect(safeReturnPath("/app\\evil.example")).toBe("/app/evil.example");
  });

  it("builds the connect link and the outcome", () => {
    expect(calendlyConnectHref("/app/campaigns/9")).toBe(
      "/api/calendly/authorize?return_to=%2Fapp%2Fcampaigns%2F9",
    );
    expect(calendlyConnectHref("https://evil.example")).toBe(
      "/api/calendly/authorize",
    );
    expect(
      withCalendlyOutcome("/app/campaigns/9", { connected: true, queued: 3 }),
    ).toBe("/app/campaigns/9?calendly_connected=1&queued=3");
    expect(
      withCalendlyOutcome("/app/settings?tab=integrations", { error: "cancelled" }),
    ).toBe("/app/settings?tab=integrations&calendly_error=cancelled");
  });
});

describe("outcome messages", () => {
  it("never shows text from the address bar", () => {
    const notice = calendlyNotice({ calendly_error: "Your account is locked, call 555" });
    expect(notice?.tone).toBe("error");
    expect(notice?.text).not.toContain("555");
  });

  it("says how many waiting links were queued", () => {
    expect(calendlyNotice({ calendly_connected: "1", queued: "13" })?.text).toBe(
      "Calendly connected. 13 waiting booking links are being created now.",
    );
    expect(calendlyNotice({ calendly_connected: "1", queued: "zzz" })?.text).toBe(
      "Calendly connected.",
    );
    expect(calendlyNotice({})).toBeNull();
  });
});

// ---------------------------------------------------------------------------

let pg: PGlite;
const fetchMock = vi.fn();
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const eventType = (n: number, name = `Call ${n}`) => ({
  uri: `https://api.calendly.com/event_types/ET${n}`,
  name,
  active: true,
  duration: 30,
  description_plain: null,
});

beforeEach(async () => {
  process.env.CALENDLY_CLIENT_ID = "client-id";
  process.env.CALENDLY_CLIENT_SECRET = "client-secret";
  pg = new PGlite();
  await pg.exec(`
    CREATE TABLE vis_settings (account_id bigint, key text, value text, PRIMARY KEY (account_id, key));
    CREATE TABLE vis_calendly_connections (
      account_id bigint PRIMARY KEY, access_token text NOT NULL, refresh_token text NOT NULL,
      token_expires_at timestamptz NOT NULL, calendly_user_uri text NOT NULL,
      calendly_organization_uri text, calendly_name text,
      created_at text NOT NULL DEFAULT now()::text, updated_at text NOT NULL DEFAULT now()::text);
    INSERT INTO vis_calendly_connections (account_id, access_token, refresh_token, token_expires_at, calendly_user_uri, calendly_name)
      VALUES (2, 'access', 'refresh', now() + interval '1 hour', 'https://api.calendly.com/users/U1', 'Pat');
  `);
  h.db = wrapPglite(pg);
  h.create.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await pg.close();
});

const setting = async () =>
  (
    await pg.query<{ value: string }>(
      "SELECT value FROM vis_settings WHERE account_id = 2 AND key = 'calendly_event_type_uri'",
    )
  ).rows[0]?.value;

const basicAuth = `Basic ${Buffer.from("client-id:client-secret").toString("base64")}`;
const sentForm = (call: unknown[]) =>
  new URLSearchParams(String((call[1] as RequestInit).body));
const sentHeaders = (call: unknown[]) =>
  (call[1] as RequestInit).headers as Record<string, string>;

describe("Calendly sign-in with PKCE", () => {
  it("makes a fresh S256 pair each time", () => {
    const a = createPkcePair();
    const b = createPkcePair();
    expect(a.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a.challenge).toBe(
      createHash("sha256").update(a.verifier).digest("base64url"),
    );
    expect(b.verifier).not.toBe(a.verifier);
  });

  it("sends the challenge, not the verifier, with the sign-in request", () => {
    const { verifier, challenge } = createPkcePair();
    const url = new URL(calendlyAuthorizeUrl("2:abc", challenge));
    expect(url.origin + url.pathname).toBe("https://auth.calendly.com/oauth/authorize");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(challenge);
    expect(url.searchParams.get("client_id")).toBe("client-id");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("2:abc");
    expect(url.search).not.toContain(verifier);
  });

  it("exchanges the code with the verifier and Basic authentication", async () => {
    fetchMock
      .mockResolvedValueOnce(
        json(200, { access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200 }),
      )
      .mockResolvedValueOnce(
        json(200, {
          resource: {
            uri: "https://api.calendly.com/users/U9",
            name: "Robin",
            current_organization: "https://api.calendly.com/organizations/O1",
          },
        }),
      );

    await expect(saveConnection(3, "the-code", "the-verifier")).resolves.toEqual({
      calendlyName: "Robin",
    });

    const [tokenCall] = fetchMock.mock.calls;
    expect(tokenCall[0]).toBe("https://auth.calendly.com/oauth/token");
    expect(sentHeaders(tokenCall).Authorization).toBe(basicAuth);
    const form = sentForm(tokenCall);
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("the-code");
    expect(form.get("code_verifier")).toBe("the-verifier");
    expect(form.get("client_id")).toBe("client-id");
    expect(form.has("client_secret")).toBe(false);

    const saved = await pg.query<{ access_token: string; calendly_name: string }>(
      "SELECT access_token, calendly_name FROM vis_calendly_connections WHERE account_id = 3",
    );
    expect(saved.rows[0]).toEqual({ access_token: "new-access", calendly_name: "Robin" });
  });

  it("saves nothing when Calendly refuses the code", async () => {
    fetchMock.mockResolvedValueOnce(
      json(400, { error: "invalid_grant", error_description: "The provided authorization grant is invalid" }),
    );
    const err = await saveConnection(3, "the-code", "wrong-verifier").catch((e) => e);
    expect(err.message).toContain("400");
    const saved = await pg.query("SELECT 1 FROM vis_calendly_connections WHERE account_id = 3");
    expect(saved.rows).toHaveLength(0);
  });

  it("refreshes with Basic authentication and no secret in the body", async () => {
    fetchMock.mockResolvedValueOnce(
      json(200, { access_token: "a2", refresh_token: "r2", expires_in: 7200 }),
    );
    await refreshAccessToken("old");
    const [call] = fetchMock.mock.calls;
    expect(sentHeaders(call).Authorization).toBe(basicAuth);
    const form = sentForm(call);
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe("old");
    expect(form.has("client_secret")).toBe(false);
  });
});

describe("Calendly connection", () => {
  it("treats a spent or revoked refresh token as a reason to reconnect", async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: "invalid_grant" }));
    await expect(refreshAccessToken("old")).rejects.toBeInstanceOf(CalendlyAuthError);
  });

  it("leaves a rate limit or outage to the normal retry", async () => {
    fetchMock.mockResolvedValueOnce(json(429, { error: "temporarily_unavailable" }));
    const err = await refreshAccessToken("old").catch((e) => e);
    expect(err).not.toBeInstanceOf(PermanentJobError);
    expect(err.message).toContain("429");
  });

  it("asks for a reconnect when Calendly refuses the stored token", async () => {
    fetchMock.mockResolvedValueOnce(
      json(401, { title: "Unauthenticated", message: "The access token was revoked" }),
    );
    const err = await listEventTypes(2).catch((e) => e);
    expect(err).toBeInstanceOf(CalendlyAuthError);
    expect(err.message).toBe(CALENDLY_RECONNECT_MESSAGE);
  });

  it("reads every page of event types", async () => {
    fetchMock
      .mockResolvedValueOnce(
        json(200, {
          collection: [eventType(1)],
          pagination: { next_page_token: "p2" },
        }),
      )
      .mockResolvedValueOnce(
        json(200, { collection: [eventType(2)], pagination: { next_page_token: null } }),
      );
    const list = await listEventTypes(2);
    expect(list.map((et) => et.name)).toEqual(["Call 1", "Call 2"]);
    const first = new URL(fetchMock.mock.calls[0][0]);
    expect(first.searchParams.get("count")).toBe("100");
    expect(first.searchParams.get("active")).toBe("true");
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get("page_token")).toBe("p2");
  });

  it("says Calendly is not connected when there is no connection", async () => {
    await pg.exec("DELETE FROM vis_calendly_connections");
    await expect(listEventTypes(2)).rejects.toThrow(CALENDLY_NOT_CONNECTED_MESSAGE);
  });

  it("disconnects, forgets the event type and revokes both tokens", async () => {
    await pg.exec(
      "INSERT INTO vis_settings VALUES (2, 'calendly_event_type_uri', 'https://api.calendly.com/event_types/ET1')",
    );
    fetchMock.mockResolvedValue(json(200, {}));
    expect(await disconnectCalendly(2)).toEqual({ calendlyName: "Pat" });
    expect((await pg.query("SELECT 1 FROM vis_calendly_connections")).rows).toHaveLength(0);
    expect(await setting()).toBeUndefined();
    const revoked = fetchMock.mock.calls.map(([url, init]) => [
      url,
      new URLSearchParams(init.body).get("token"),
    ]);
    expect(revoked).toEqual([
      ["https://auth.calendly.com/oauth/revoke", "refresh"],
      ["https://auth.calendly.com/oauth/revoke", "access"],
    ]);
  });

  it("still disconnects when Calendly can't be reached", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await disconnectCalendly(2)).toEqual({ calendlyName: "Pat" });
    expect((await pg.query("SELECT 1 FROM vis_calendly_connections")).rows).toHaveLength(0);
  });
});

describe("booking links", () => {
  const link = (url = "https://calendly.com/d/abc-123") =>
    json(201, { resource: { booking_url: url } });

  it("uses the only event type without asking the model, and keeps it", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { collection: [eventType(1, "Intro call")] }))
      .mockResolvedValueOnce(link());
    const out = await createBookingLink(2);
    expect(out).toEqual({
      bookingLink: "https://calendly.com/d/abc-123",
      eventTypeName: "Intro call",
      estimatedCostUsd: 0,
    });
    expect(h.create).not.toHaveBeenCalled();
    expect(await setting()).toBe(eventType(1).uri);
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body).toEqual({ max_event_count: 1, owner: eventType(1).uri, owner_type: "EventType" });
  });

  it("keeps the best-match pick so the next link skips it", async () => {
    h.create.mockResolvedValueOnce({
      content: [{ type: "text", text: "1" }],
      usage: {},
    });
    fetchMock
      .mockResolvedValueOnce(json(200, { collection: [eventType(1, "Coaching"), eventType(2, "Discovery")] }))
      .mockResolvedValueOnce(link())
      .mockResolvedValueOnce(json(200, { collection: [eventType(1, "Coaching"), eventType(2, "Discovery")] }))
      .mockResolvedValueOnce(link("https://calendly.com/d/second"));
    expect((await createBookingLink(2)).eventTypeName).toBe("Discovery");
    expect(await setting()).toBe(eventType(2).uri);
    const second = await createBookingLink(2);
    expect(second.eventTypeName).toBe("Discovery");
    expect(second.estimatedCostUsd).toBe(0);
    expect(h.create).toHaveBeenCalledOnce();
  });

  it("does not replace an event type someone chose", async () => {
    await pg.exec(
      `INSERT INTO vis_settings VALUES (2, 'calendly_event_type_uri', '${eventType(1).uri}')`,
    );
    fetchMock
      .mockResolvedValueOnce(json(200, { collection: [eventType(1), eventType(2)] }))
      .mockResolvedValueOnce(link());
    expect((await createBookingLink(2)).eventTypeName).toBe("Call 1");
    expect(h.create).not.toHaveBeenCalled();
  });

  it("stops, rather than swap in another, when the chosen event type is gone", async () => {
    await pg.exec(
      "INSERT INTO vis_settings VALUES (2, 'calendly_event_type_uri', 'https://api.calendly.com/event_types/OLD')",
    );
    fetchMock.mockResolvedValueOnce(json(200, { collection: [eventType(1)] }));
    const err = await createBookingLink(2).catch((e) => e);
    expect(err).toBeInstanceOf(PermanentJobError);
    expect(err.message).toBe(CALENDLY_EVENT_TYPE_GONE_MESSAGE);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("says so when the account has no active event types", async () => {
    fetchMock.mockResolvedValueOnce(json(200, { collection: [] }));
    await expect(createBookingLink(2)).rejects.toThrow(CALENDLY_NO_EVENT_TYPES_MESSAGE);
  });
});
