import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  saveConnection: vi.fn(),
}));

// The routes run as account 2, which has access. Everything past the token
// exchange is stubbed: these tests are about what the browser and Calendly
// are sent.
vi.mock("../lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db")>()),
  default: {
    prepare: () => ({
      get: async () => ({ access_granted: true, trial_ends_at: null }),
      run: async () => ({}),
    }),
  },
  getCurrentAccountId: async () => 2,
}));
vi.mock("../lib/engine/calendly", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine/calendly")>()),
  saveConnection: m.saveConnection,
  listEventTypes: async () => [],
}));
vi.mock("../lib/engine/anthropic", () => ({
  ENGINE_MODEL: "test-model",
  estimateCost: () => 0,
  getAnthropic: () => ({}),
}));
vi.mock("../lib/calendly-waiting", () => ({
  requeueWaitingBookingLinks: async () => 0,
}));
vi.mock("../lib/jobs", () => ({ wakeEngineAfterResponse: vi.fn() }));
vi.mock("../lib/auth", () => ({ getAuthenticatedUser: async () => null }));
vi.mock("../lib/auditLog", () => ({ safeLogAuditEvent: vi.fn() }));

import { GET as authorize } from "../app/api/calendly/authorize/route";
import { GET as callback } from "../app/api/calendly/callback/route";
import {
  RETURN_COOKIE,
  STATE_COOKIE,
  VERIFIER_COOKIE,
} from "../lib/calendly-connect";

beforeEach(() => {
  vi.stubEnv("CALENDLY_CLIENT_ID", "client-id");
  vi.stubEnv("CALENDLY_CLIENT_SECRET", "client-secret");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.com");
  m.saveConnection.mockReset();
  m.saveConnection.mockResolvedValue({ calendlyName: "Robin" });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** Starts a connection and returns what a browser would hold afterwards. */
async function startConnecting() {
  const res = await authorize(
    new Request("https://example.com/api/calendly/authorize?return_to=%2Fapp%2Fcampaigns%2F9"),
  );
  expect(res.status).toBe(307);
  const setCookies = res.headers.getSetCookie();
  for (const c of setCookies) expect(c.toLowerCase()).toContain("httponly");
  const pairs = setCookies.map((c) => c.split(";")[0]);
  const jar = Object.fromEntries(
    pairs.map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i), decodeURIComponent(p.slice(i + 1))];
    }),
  ) as Record<string, string>;
  return { location: new URL(res.headers.get("location")!), pairs, jar };
}

describe("connecting Calendly", () => {
  it("sends the hash of a verifier that stays in the browser", async () => {
    const { location, jar } = await startConnecting();
    const verifier = jar[VERIFIER_COOKIE];
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(location.origin + location.pathname).toBe(
      "https://auth.calendly.com/oauth/authorize",
    );
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("code_challenge")).toBe(
      createHash("sha256").update(verifier).digest("base64url"),
    );
    expect(location.searchParams.get("redirect_uri")).toBe(
      "https://example.com/api/calendly/callback",
    );
    expect(location.href).not.toContain(verifier);
    expect(jar[STATE_COOKIE]).toBe(location.searchParams.get("state"));
    expect(jar[RETURN_COOKIE]).toBe("/app/campaigns/9");
  });

  it("exchanges the code with that verifier and clears the cookies", async () => {
    const { location, pairs, jar } = await startConnecting();
    const state = location.searchParams.get("state")!;
    const res = await callback(
      new NextRequest(
        `https://example.com/api/calendly/callback?code=abc&state=${encodeURIComponent(state)}`,
        { headers: { cookie: pairs.join("; ") } },
      ),
    );
    expect(m.saveConnection).toHaveBeenCalledWith(2, "abc", jar[VERIFIER_COOKIE]);
    const back = new URL(res.headers.get("location")!);
    expect(back.pathname).toBe("/app/campaigns/9");
    expect(back.searchParams.get("calendly_connected")).toBe("1");
    const cleared = res.headers.getSetCookie().map((c) => c.split("=")[0]);
    expect(cleared).toEqual(
      expect.arrayContaining([STATE_COOKIE, RETURN_COOKIE, VERIFIER_COOKIE]),
    );
  });

  it("treats a return without the verifier as expired", async () => {
    const { location, pairs } = await startConnecting();
    const state = location.searchParams.get("state")!;
    const withoutVerifier = pairs.filter((p) => !p.startsWith(`${VERIFIER_COOKIE}=`));
    const res = await callback(
      new NextRequest(
        `https://example.com/api/calendly/callback?code=abc&state=${encodeURIComponent(state)}`,
        { headers: { cookie: withoutVerifier.join("; ") } },
      ),
    );
    expect(m.saveConnection).not.toHaveBeenCalled();
    const back = new URL(res.headers.get("location")!);
    expect(back.pathname).toBe("/app/campaigns/9");
    expect(back.searchParams.get("calendly_error")).toBe("expired");
  });
});
