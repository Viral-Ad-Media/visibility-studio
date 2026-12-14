import { it, expect, vi, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { databaseUrlFromEnv, validateDatabaseUrl, withoutSslMode } from "../lib/database-config-validation.mjs";
import { parse } from "pg-connection-string";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

it("rejects missing and invalid database configuration without leaking credentials", () => {
  for (const value of [undefined, "", "  ", "https://secret@db.example.com", "postgresql:///postgres", "password-not-a-url"]) {
    expect(() => validateDatabaseUrl(value)).toThrow(/DATABASE_URL/);
    try { validateDatabaseUrl(value); } catch (error) {
      expect(String(error)).not.toContain("password-not-a-url");
      expect(String(error)).not.toContain("secret@");
    }
  }
  expect(validateDatabaseUrl(" postgresql://postgres:fixture@db.example.com:6543/postgres ")).toBe("postgresql://postgres:fixture@db.example.com:6543/postgres");
});

it("does not construct a pg pool or attempt localhost queries when DATABASE_URL is missing", async () => {
  const constructor = vi.fn();
  vi.doMock("pg", () => ({ Pool: constructor, types: { setTypeParser: vi.fn() } }));
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("vs_DATABASE_URL", "");
  const { serviceDb } = await import("../lib/db");
  expect(constructor).not.toHaveBeenCalled();
  await expect(serviceDb.prepare("SELECT 1").get()).rejects.toThrow("Missing DATABASE_URL");
  expect(constructor).not.toHaveBeenCalled();
  vi.doUnmock("pg");
});

it("blocks deployment when Auth is configured but PostgreSQL is absent", () => {
  const result = spawnSync(process.execPath, ["scripts/check-deploy-env.mjs"], {
    env: { ...process.env, NEON_AUTH_BASE_URL: "https://ep-fixture.neonauth.example.com/neondb/auth", NEON_AUTH_COOKIE_SECRET: "fixture-cookie-secret-0123456789-abcdef", DATABASE_URL: "", vs_DATABASE_URL: "" },
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Missing DATABASE_URL");
});

it("leaves SSL to the pool's own setting instead of the address", () => {
  const neon = "postgresql://u:p%40ss@ep-x-pooler.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
  expect(withoutSslMode(neon)).toBe("postgresql://u:p%40ss@ep-x-pooler.aws.neon.tech/neondb?channel_binding=require");
  expect(withoutSslMode("postgresql://h/db?channel_binding=require&SSLMODE=verify-full")).toBe("postgresql://h/db?channel_binding=require");
  expect(withoutSslMode("postgresql://h/db?sslmode=require")).toBe("postgresql://h/db");
  expect(withoutSslMode("postgresql://h/db")).toBe("postgresql://h/db");
  // With no sslmode, the parsed string sets no `ssl`, so pg keeps the pool's
  // { rejectUnauthorized: true } (full verification) rather than replacing it,
  // and nothing logs the deprecated-sslmode SECURITY WARNING.
  const warn = vi.spyOn(process, "emitWarning");
  const parsed = parse(withoutSslMode(neon)) as Record<string, unknown>;
  expect(parsed).not.toHaveProperty("ssl");
  expect(parsed.password).toBe("p@ss");
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

it("falls back to the Neon integration's vs_DATABASE_URL", () => {
  expect(databaseUrlFromEnv({ vs_DATABASE_URL: "postgresql://neon" })).toBe("postgresql://neon");
  expect(databaseUrlFromEnv({ DATABASE_URL: " ", vs_DATABASE_URL: "postgresql://neon" })).toBe("postgresql://neon");
  expect(databaseUrlFromEnv({ DATABASE_URL: "postgresql://main", vs_DATABASE_URL: "postgresql://neon" })).toBe("postgresql://main");
  expect(databaseUrlFromEnv({})).toBeUndefined();
});
