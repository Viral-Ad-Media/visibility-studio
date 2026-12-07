import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(), signOut: vi.fn(), prepare: vi.fn(), run: vi.fn(), provision: vi.fn(),
  cookieSet: vi.fn(), redirect: vi.fn((url: string) => { throw new Error(`redirect:${url}`); }),
}));
vi.mock("react", () => ({ cache: (fn: any) => fn }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [
      { name: "__Secure-neon-auth.session_token", value: "token" },
      { name: "__Secure-neon-auth.local.session_data", value: "copy" },
      { name: "vis_account_id", value: "2" },
    ],
    set: mocks.cookieSet,
  }),
}));
vi.mock("@neon/auth/server", () => ({ NEON_AUTH_COOKIE_PREFIX: "__Secure-neon-auth" }));
vi.mock("../lib/auth-config", () => ({
  getAuthConfig: () => ({ provider: "better-auth", issuer: "https://auth.example.com/db/auth" }),
}));
vi.mock("../lib/auth-server", () => ({
  getAuth: () => ({ getSession: mocks.getSession, signOut: mocks.signOut }),
}));
vi.mock("../lib/db", () => ({ serviceDb: { prepare: mocks.prepare } }));
vi.mock("../lib/auth-provisioning", () => ({ provisionVerifiedUser: mocks.provision }));

import {
  getAuthenticatedUser,
  getSessionState,
  readSessionIdentity,
  requireUser,
  signOutCurrentUser,
} from "../lib/auth";

const HOUR = 3_600_000;
const CONFIRMED = new Date("2026-10-01T00:00:00.000Z");

function session(overrides: { user?: Record<string, unknown>; session?: Record<string, unknown> } = {}) {
  const now = Date.now();
  return {
    data: {
      user: {
        id: "auth-user-a", email: "Owner@Example.invalid", emailVerified: true,
        createdAt: new Date(now - 2 * HOUR), updatedAt: new Date(now - 2 * HOUR),
        ...overrides.user,
      },
      session: {
        id: "sess-a", userId: "auth-user-a",
        createdAt: new Date(now - HOUR), expiresAt: new Date(now + HOUR),
        ...overrides.session,
      },
    },
    error: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSession.mockResolvedValue(session());
  mocks.signOut.mockResolvedValue({ data: { success: true }, error: null });
  mocks.run.mockResolvedValue({ changes: 1 });
  mocks.prepare.mockReturnValue({
    get: async () => ({ id: "stable-uuid", email: "owner@example.invalid", email_confirmed_at: CONFIRMED }),
    run: mocks.run,
  });
});

it("treats a missing, failed, expired, banned or mismatched session as signed out before any database access", async () => {
  const cases = [
    { data: null, error: { message: "upstream", status: 502 } },
    { data: { session: null, user: null }, error: null },
    session({ session: { expiresAt: new Date(Date.now() - 1000) } }),
    session({ session: { expiresAt: "not a date" } }),
    session({ user: { banned: true } }),
    session({ session: { userId: "auth-user-b" } }),
  ];
  for (const result of cases) {
    mocks.getSession.mockResolvedValue(result);
    expect(await getSessionState()).toEqual({ status: "signed_out" });
    expect(await getAuthenticatedUser()).toBeNull();
  }
  expect(mocks.prepare).not.toHaveBeenCalled();
});

it("refuses a session that began before the address was proven", async () => {
  // Opened by whoever registered the address first; the record changed when
  // its real owner verified it or reset the password.
  mocks.getSession.mockResolvedValue(session({
    user: { updatedAt: new Date(Date.now() - 60_000) },
    session: { createdAt: new Date(Date.now() - HOUR) },
  }));
  expect(await getSessionState()).toEqual({ status: "signed_out" });
  expect(mocks.prepare).not.toHaveBeenCalled();

  // The session issued by the verification itself is written moments later.
  const verifiedAt = Date.now() - 60_000;
  mocks.getSession.mockResolvedValue(session({
    user: { updatedAt: new Date(verifiedAt) },
    session: { createdAt: new Date(verifiedAt + 5) },
  }));
  expect((await getSessionState()).status).toBe("signed_in");
});

it("never maps or provisions an unverified address, and confirms it with the auth service first", async () => {
  mocks.getSession.mockResolvedValue(session({ user: { emailVerified: false } }));
  expect(await getSessionState()).toEqual({ status: "unverified", email: "owner@example.invalid" });
  expect(await getAuthenticatedUser()).toBeNull();
  // Second read skips the cached copy, so a verification done a moment ago counts.
  expect(mocks.getSession).toHaveBeenNthCalledWith(1, undefined);
  expect(mocks.getSession).toHaveBeenNthCalledWith(2, { query: { disableCookieCache: "true" } });
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.provision).not.toHaveBeenCalled();

  mocks.getSession
    .mockResolvedValueOnce(session({ user: { emailVerified: false } }))
    .mockResolvedValueOnce(session());
  expect((await getSessionState()).status).toBe("signed_in");

  // No address means nothing to confirm: the sign-out screen, never the code screen.
  for (const emailVerified of [false, true]) {
    mocks.getSession.mockResolvedValue(session({ user: { email: "", emailVerified } }));
    expect(await getSessionState()).toEqual({ status: "blocked" });
  }
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
  expect(mocks.provision).not.toHaveBeenCalled();
});

it("keeps the mapped application id and the first confirmation time", async () => {
  const user = await getAuthenticatedUser();
  expect(user).toEqual({
    id: "stable-uuid", email: "owner@example.invalid", emailConfirmedAt: CONFIRMED.toISOString(),
    provider: "better-auth", providerUserId: "auth-user-a", sessionId: "sess-a",
  });
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
  expect(mocks.prepare.mock.calls[0][0]).toContain("m.provider = 'better-auth'");
  expect(mocks.provision).not.toHaveBeenCalled();
  expect(mocks.run).not.toHaveBeenCalled();
});

it("provisions an identity seen for the first time and blocks one that cannot be matched", async () => {
  const rows = [undefined, { id: "new-uuid", email: "owner@example.invalid", email_confirmed_at: CONFIRMED }];
  mocks.prepare.mockImplementation(() => ({ get: async () => rows.shift(), run: mocks.run }));
  mocks.provision.mockResolvedValue("linked");
  expect((await getAuthenticatedUser())?.id).toBe("new-uuid");
  expect(mocks.provision).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    issuer: "https://auth.example.com/db/auth", subject: "auth-user-a", email: "owner@example.invalid",
  }));

  for (const outcome of ["disabled", "needs_mapping"]) {
    mocks.prepare.mockReturnValue({ get: async () => undefined, run: mocks.run });
    mocks.provision.mockResolvedValue(outcome);
    expect(await getSessionState()).toEqual({ status: "blocked" });
  }
  // A disabled application user is already mapped, so nothing new is created.
  mocks.prepare.mockReturnValue({ get: async () => ({ id: "stable-uuid", disabled_at: new Date() }), run: mocks.run });
  mocks.provision.mockResolvedValue("exists");
  expect(await getSessionState()).toEqual({ status: "blocked" });
  expect(await getAuthenticatedUser()).toBeNull();
});

it("sends each kind of visitor to the screen that fits", async () => {
  expect((await requireUser()).id).toBe("stable-uuid");
  mocks.getSession.mockResolvedValue({ data: null, error: null });
  await expect(requireUser()).rejects.toThrow("redirect:/login");
  mocks.getSession.mockResolvedValue(session({ user: { emailVerified: false } }));
  await expect(requireUser()).rejects.toThrow("redirect:/verify-email");
  mocks.getSession.mockResolvedValue(session());
  mocks.prepare.mockReturnValue({ get: async () => undefined, run: mocks.run });
  mocks.provision.mockResolvedValue("needs_mapping");
  await expect(requireUser()).rejects.toThrow("redirect:/login?error=blocked");
});

it("ends the session at the auth service and clears only its cookies on sign-out", async () => {
  await signOutCurrentUser();
  expect(mocks.signOut).toHaveBeenCalledOnce();
  expect(mocks.cookieSet.mock.calls.map(call => call[0])).toEqual([
    "__Secure-neon-auth.session_token", "__Secure-neon-auth.local.session_data",
  ]);
  // A `__Secure-` cookie is only replaced by a Secure Set-Cookie.
  expect(mocks.cookieSet.mock.calls[0][2]).toMatchObject({ secure: true, maxAge: 0, path: "/" });
  expect(await readSessionIdentity()).not.toBeNull();

  // The browser is signed out even when the auth service cannot confirm it.
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const failure of [
    () => mocks.signOut.mockResolvedValue({ data: null, error: { status: 502, code: "fetch_failed" } }),
    () => mocks.signOut.mockRejectedValue(new Error("network")),
  ]) {
    mocks.cookieSet.mockClear();
    failure();
    await signOutCurrentUser();
    expect(mocks.cookieSet).toHaveBeenCalledTimes(2);
  }
  expect(logged).toHaveBeenCalledTimes(2);
  logged.mockRestore();
});
