import { beforeEach, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => new Map<string, { value: string; options: Record<string, unknown> }>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const cookie = jar.get(name);
      return cookie && cookie.value ? { name, value: cookie.value } : undefined;
    },
    set: (name: string, value: string, options: Record<string, unknown>) => {
      jar.set(name, { value, options });
    },
  }),
}));

import {
  forgetPendingEmail,
  recallPendingEmail,
  rememberPendingEmail,
} from "../lib/auth-pending-email";

beforeEach(() => jar.clear());

it("keeps the address out of reach of scripts and only for a few minutes", async () => {
  await rememberPendingEmail("owner@example.invalid", "verify");
  expect(jar.get("vis_auth_email")?.options).toMatchObject({
    httpOnly: true, sameSite: "lax", path: "/", maxAge: 900,
  });
  await forgetPendingEmail();
  expect(jar.get("vis_auth_email")).toMatchObject({ value: "", options: { maxAge: 0 } });
  expect(await recallPendingEmail()).toBeNull();
});

it("opens the code screen only for an address this browser registered or signed in to", async () => {
  // Typing an address into the sign-in, sign-up or reset form is not enough:
  // confirming it would approve an account whose password someone else set.
  for (const step of ["sign-in", "sign-up", "reset"] as const) {
    await rememberPendingEmail("owner@example.invalid", step);
    expect(await recallPendingEmail("verify")).toBeNull();
    // Any step may refill a form.
    expect(await recallPendingEmail()).toBe("owner@example.invalid");
  }
  await rememberPendingEmail("owner@example.invalid", "verify");
  expect(await recallPendingEmail("verify")).toBe("owner@example.invalid");
  // And a code screen never doubles as the reset screen.
  expect(await recallPendingEmail("reset")).toBeNull();
  await rememberPendingEmail("owner@example.invalid", "reset");
  expect(await recallPendingEmail("reset")).toBe("owner@example.invalid");
});

it("ignores a value it did not write", async () => {
  for (const value of [
    "", "owner@example.invalid", ":owner@example.invalid", "admin:owner@example.invalid",
    "verify:", "verify:not an address", "verify", "constructor:owner@example.invalid",
  ]) {
    jar.set("vis_auth_email", { value, options: {} });
    expect(await recallPendingEmail()).toBeNull();
    expect(await recallPendingEmail("verify")).toBeNull();
  }
  // An address may itself contain the separator.
  jar.set("vis_auth_email", { value: "verify:a:b@example.invalid", options: {} });
  expect(await recallPendingEmail("verify")).toBe("a:b@example.invalid");
});
