import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, expect, it, vi } from "vitest";
import {
  AuthConfigurationError,
  authSettingsFromEnv,
  isAuthConfigured,
  validateAuthConfig,
  validateAuthSettings,
} from "../lib/auth-config";
import { config, proxy } from "../proxy";

const sdk = vi.hoisted(() => ({ process: vi.fn() }));
vi.mock("@neon/auth/server", () => ({ processAuthMiddleware: sdk.process }));

const FIXTURE_BASE_URL = "https://ep-fixture.neonauth.example.com/neondb/auth";
const FIXTURE_SECRET = "fixture-cookie-secret-0123456789-abcdef";
const DATABASE_URL = "postgresql://postgres:fixture@db.example.com:5432/postgres";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sdk.process.mockReset();
});

it.each([
  ["/login", true],
  ["/signup", true],
  ["/verify-email", true],
  ["/app", true],
  ["/api/audits/report.json", true],
  ["/_next/static/chunks/app.js", false],
  ["/favicon.ico", false],
])("routes %s through the auth proxy: %s", (url, expected) => {
  expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(expected);
});

it("validates the auth settings without leaking the secret", () => {
  expect(validateAuthSettings(` ${FIXTURE_BASE_URL}/ `, FIXTURE_SECRET)).toEqual({
    provider: "better-auth",
    baseUrl: FIXTURE_BASE_URL,
    issuer: FIXTURE_BASE_URL,
    cookieSecret: FIXTURE_SECRET,
  });
  expect(validateAuthSettings("http://localhost:4000/auth", FIXTURE_SECRET).baseUrl).toBe("http://localhost:4000/auth");

  expect(() => validateAuthSettings("", FIXTURE_SECRET)).toThrow("Missing NEON_AUTH_BASE_URL");
  expect(() => validateAuthSettings("not a url", FIXTURE_SECRET)).toThrow("Invalid NEON_AUTH_BASE_URL");
  expect(() => validateAuthSettings("http://auth.example.com/auth", FIXTURE_SECRET)).toThrow("must use https");
  expect(() => validateAuthSettings("https://user:pass@auth.example.com/auth", FIXTURE_SECRET)).toThrow("Invalid NEON_AUTH_BASE_URL");
  expect(() => validateAuthSettings(`${FIXTURE_BASE_URL}?x=1`, FIXTURE_SECRET)).toThrow("Invalid NEON_AUTH_BASE_URL");
  expect(() => validateAuthSettings(FIXTURE_BASE_URL, "")).toThrow("Missing NEON_AUTH_COOKIE_SECRET");
  try {
    validateAuthSettings(FIXTURE_BASE_URL, "too-short-secret");
    expect.unreachable();
  } catch (error) {
    expect(String(error)).toContain("at least 32 characters");
    expect(String(error)).not.toContain("too-short-secret");
  }
  expect(() => validateAuthConfig({})).toThrow(AuthConfigurationError);
});

it("reads the base URL from the Neon integration's prefixed variable", () => {
  expect(authSettingsFromEnv({ vs_NEON_AUTH_BASE_URL: FIXTURE_BASE_URL }).baseUrl).toBe(FIXTURE_BASE_URL);
  expect(authSettingsFromEnv({ NEON_AUTH_BASE_URL: " ", vs_NEON_AUTH_BASE_URL: FIXTURE_BASE_URL }).baseUrl).toBe(FIXTURE_BASE_URL);
  expect(authSettingsFromEnv({ NEON_AUTH_BASE_URL: "https://own.example.com/auth", vs_NEON_AUTH_BASE_URL: FIXTURE_BASE_URL }).baseUrl).toBe("https://own.example.com/auth");
  // The cookie secret is the app's own: nothing stands in for it.
  expect(authSettingsFromEnv({ vs_NEON_AUTH_BASE_URL: FIXTURE_BASE_URL }).cookieSecret).toBeUndefined();
});

it("fails closed without configuration and gates every protected route", async () => {
  vi.stubEnv("NEON_AUTH_BASE_URL", FIXTURE_BASE_URL);
  vi.stubEnv("vs_NEON_AUTH_BASE_URL", "");
  vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(isAuthConfigured()).toBe(false);

  // Missing configuration never lets a protected request through.
  const unavailable = await proxy(new NextRequest("https://example.com/app"));
  expect(unavailable.status).toBe(503);
  expect(unavailable.headers.get("cache-control")).toBe("no-store");
  expect((await proxy(new NextRequest("https://example.com/api/audits"))).status).toBe(503);
  // Public pages and the two server-to-server endpoints never need a session.
  expect((await proxy(new NextRequest("https://example.com/pricing"))).status).toBe(200);
  expect((await proxy(new NextRequest("https://example.com/login"))).status).toBe(200);
  expect((await proxy(new NextRequest("https://example.com/api/engine/run"))).status).toBe(200);
  expect((await proxy(new NextRequest("https://example.com/api/billing/webhook"))).status).toBe(200);
  expect(sdk.process).not.toHaveBeenCalled();

  vi.stubEnv("NEON_AUTH_COOKIE_SECRET", FIXTURE_SECRET);
  expect(isAuthConfigured()).toBe(true);
  const expired = "__Secure-neon-auth.local.session_data=; Max-Age=0; Path=/; Secure; HttpOnly";
  sdk.process.mockResolvedValue({
    action: "redirect_login",
    redirectUrl: new URL("https://example.com/login"),
    cookies: [expired],
  });

  const api = await proxy(new NextRequest("https://example.com/api/audits"));
  expect(api.status).toBe(401);
  expect(await api.json()).toEqual({ error: "unauthorized" });
  expect(api.headers.getSetCookie()).toEqual([expired]);

  // A cookie the auth service does not recognise establishes nothing.
  const page = await proxy(new NextRequest("https://example.com/app/audit/7?tab=2", {
    headers: { cookie: "__session=legacy-token" },
  }));
  expect(page.status).toBe(307);
  // The visitor returns to the same place, query included.
  expect(page.headers.get("location")).toBe("https://example.com/login?next=%2Fapp%2Faudit%2F7%3Ftab%3D2");
  expect(sdk.process).toHaveBeenLastCalledWith(expect.objectContaining({
    pathname: "/app/audit/7",
    skipRoutes: [],
    baseUrl: FIXTURE_BASE_URL,
    cookieSecret: FIXTURE_SECRET,
    sessionDataTtl: 60,
  }));
  const prefetch = await proxy(new NextRequest("https://example.com/app/audits?_rsc=abc12"));
  expect(prefetch.headers.get("location")).toBe("https://example.com/login?next=%2Fapp%2Faudits");

  const refreshed = "__Secure-neon-auth.local.session_data=fresh; Max-Age=60; Path=/; Secure; HttpOnly";
  sdk.process.mockResolvedValue({ action: "allow", cookies: [refreshed] });
  for (const path of ["/app", "/admin", "/billing", "/onboarding", "/api/audits"]) {
    const allowed = await proxy(new NextRequest(`https://example.com${path}`));
    expect(allowed.status).toBe(200);
    expect(allowed.headers.getSetCookie()).toEqual([refreshed]);
  }
});

it("requires sign-in settings to deploy production and tolerates a preview without them", () => {
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, ["scripts/check-deploy-env.mjs"], {
      env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", DATABASE_URL, ...env },
      encoding: "utf8",
    });

  const ready = run({ NEON_AUTH_BASE_URL: FIXTURE_BASE_URL, NEON_AUTH_COOKIE_SECRET: FIXTURE_SECRET, VERCEL_ENV: "production" });
  expect(ready.status).toBe(0);
  expect(ready.stdout).toContain("Authentication and PostgreSQL deployment configuration is present.");
  expect(ready.stdout + ready.stderr).not.toContain(FIXTURE_SECRET);

  const production = run({ vs_NEON_AUTH_BASE_URL: FIXTURE_BASE_URL, VERCEL_ENV: "production" });
  expect(production.status).toBe(1);
  expect(production.stderr).toContain("Missing NEON_AUTH_COOKIE_SECRET");
  expect(run({ vs_NEON_AUTH_BASE_URL: FIXTURE_BASE_URL }).status).toBe(1);

  const preview = run({ vs_NEON_AUTH_BASE_URL: FIXTURE_BASE_URL, VERCEL_ENV: "preview" });
  expect(preview.status).toBe(0);
  expect(preview.stdout).toContain("Sign-in is off for this preview");
  // A preview still needs its database.
  expect(run({ VERCEL_ENV: "preview", DATABASE_URL: "" }).status).toBe(1);
});

it("executes the Neon schema and rehearsal checks in PGlite", async () => {
  const pg = new PGlite();
  await pg.exec(readFileSync("neon/001_visibility_schema.sql", "utf8"));
  await pg.exec(readFileSync("neon/002_rehearsal_checks.sql", "utf8"));
  await pg.close();
});
