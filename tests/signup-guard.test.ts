import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ db: null as any }));
vi.mock("../lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db")>()),
  serviceDb: { prepare: (sql: string) => state.db.prepare(sql) },
}));

import { LIMITS, pruneRateLimits, withinLimit } from "../lib/rate-limit";
import {
  clientAddress,
  isDisposableEmail,
  mailboxKey,
  networkKey,
  networkOf,
  normalizeMailbox,
  recordTrialSignal,
  trialRefusal,
} from "../lib/signup-guard";
import { freshDatabase, wrapPglite } from "./support/pglite";

const SECRET = "test-secret-that-is-long-enough-000000";
const from = (address: string) => new Headers({ "x-forwarded-for": address });

describe("which network a request came from", () => {
  it("reads the address the platform reports, first hop only", () => {
    expect(clientAddress(new Headers({
      "x-vercel-forwarded-for": "203.0.113.7",
      "x-real-ip": "198.51.100.1",
      "x-forwarded-for": "192.0.2.9",
    }))).toBe("203.0.113.7");
    expect(clientAddress(from("203.0.113.7, 10.0.0.1"))).toBe("203.0.113.7");
    expect(clientAddress(from("fe80::1%eth0"))).toBe("fe80::1");
    expect(clientAddress(from("not-an-address"))).toBeNull();
    expect(clientAddress(new Headers())).toBeNull();
  });

  it("treats one IPv6 subscriber as one network and ignores private ranges", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("2001:0DB8:00a1:0002:1111:2222:3333:4444")).toBe("2001:db8:a1:2::/64");
    expect(networkOf("2001:db8:a1:2::99")).toBe("2001:db8:a1:2::/64");
    expect(networkOf("2001:db8:a1:3::99")).toBe("2001:db8:a1:3::/64");
    for (const local of [
      "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.0.5",
      "::1", "fe80::1", "fd12:3456::1", "fc00::1", "::ffff:10.0.0.1", "", null,
    ]) expect(networkOf(local), String(local)).toBeNull();
    expect(networkOf("172.32.0.1")).toBe("172.32.0.1");
  });

  it("stores a keyed hash, never the address", () => {
    const key = networkKey(from("203.0.113.7"), SECRET);
    expect(key).toMatch(/^[0-9a-f]{40}$/);
    expect(networkKey(from("203.0.113.7"), SECRET)).toBe(key);
    expect(networkKey(from("203.0.113.8"), SECRET)).not.toBe(key);
    expect(networkKey(from("203.0.113.7"), "another-secret-that-is-long-enough-0")).not.toBe(key);
    expect(networkKey(from("2001:db8:a1:2::1"), SECRET)).toBe(networkKey(from("2001:db8:a1:2:ffff::9"), SECRET));
    // Nothing to count against: a local request, or no secret configured.
    expect(networkKey(from("127.0.0.1"), SECRET)).toBeNull();
    expect(networkKey(from("203.0.113.7"), "")).toBeNull();
  });
});

describe("which mailbox an address really is", () => {
  it("maps every spelling of one inbox to one key", () => {
    expect(normalizeMailbox(" Jane.Doe+trial2@GoogleMail.com ")).toBe("janedoe@gmail.com");
    expect(normalizeMailbox("j.a.n.e.doe@gmail.com")).toBe("janedoe@gmail.com");
    expect(normalizeMailbox("jane.doe+news@example.com")).toBe("jane.doe@example.com");
    expect(normalizeMailbox("not-an-address")).toBe("not-an-address");
    expect(mailboxKey("Jane.Doe+a@gmail.com")).toBe(mailboxKey("janedoe@googlemail.com"));
    expect(mailboxKey("jane.doe@example.com")).not.toBe(mailboxKey("janedoe@example.com"));
    expect(mailboxKey("jane@example.com")).toMatch(/^[0-9a-f]{40}$/);
  });

  it("recognises throwaway inboxes", () => {
    expect(isDisposableEmail("someone@mailinator.com")).toBe(true);
    expect(isDisposableEmail("Someone@YOPmail.com ")).toBe(true);
    expect(isDisposableEmail("someone@gmail.com")).toBe(false);
    expect(isDisposableEmail("someone@notmailinator.com")).toBe(false);
  });
});

describe("a refused trial", () => {
  it("tells the person what to do and the operator what happened", () => {
    const used = trialRefusal(new Error("trial_already_used"), 12)!;
    expect(used.status).toBe(409);
    expect(used.alert).toMatchObject({ kind: "signup", key: "signup:trial_already_used" });
    expect(used.alert.detail).toContain("account 12");
    expect(trialRefusal(new Error("trial_network_limit"), 12)!.status).toBe(429);
    const paused = trialRefusal(new Error("trial_daily_limit"), 12)!;
    expect(paused.status).toBe(429);
    expect(paused.alert.detail).toContain("daily_free_credit_usd");
    for (const name of ["trial_already_used", "trial_network_limit", "trial_daily_limit"]) {
      const { message } = trialRefusal(new Error(name), 1)!;
      expect(message).toMatch(/unlock access/i);
      // Shown to customers: says nothing about how the product works inside.
      expect(message).not.toMatch(/engine|automatic|vis_|limit/i);
    }
    for (const other of [new Error("unauthorized"), new Error("toString"), "trial_daily_limit", null])
      expect(trialRefusal(other, 1)).toBeNull();
  });
});

describe("with a database", () => {
  let pg: PGlite;
  let good: any;
  const user = "00000000-0000-0000-0000-0000000000a1";
  const count = async (sql: string) => Number((await pg.query<{ n: number }>(sql)).rows[0].n);

  beforeAll(async () => {
    pg = await freshDatabase();
    good = wrapPglite(pg);
  });
  afterAll(async () => { await pg?.close(); });
  beforeEach(async () => {
    state.db = good;
    await pg.exec("DELETE FROM vis_private.rate_limits; DELETE FROM vis_private.trial_signals;");
  });

  it("counts requests per subject inside a window and refuses past the limit", async () => {
    const rule = { bucket: "test", limit: 3, windowSeconds: 3600 };
    for (let i = 0; i < 3; i++) expect(await withinLimit(rule, "net-a")).toBe(true);
    expect(await withinLimit(rule, "net-a")).toBe(false);
    // Someone else, and the same subject under another rule, are unaffected.
    expect(await withinLimit(rule, "net-b")).toBe(true);
    expect(await withinLimit({ ...rule, bucket: "other" }, "net-a")).toBe(true);

    // The window has passed: the count starts again.
    await pg.exec("UPDATE vis_private.rate_limits SET window_start = window_start - interval '1 hour'");
    expect(await withinLimit(rule, "net-a")).toBe(true);
  });

  it("lets a request through when there is nothing to count against or the counter is down", async () => {
    expect(await withinLimit(LIMITS.signIn, null)).toBe(true);
    expect(await withinLimit(LIMITS.signIn, "")).toBe(true);
    expect(await count("SELECT count(*)::int n FROM vis_private.rate_limits")).toBe(0);

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.db = { prepare: () => { throw new Error("relation does not exist"); } };
    expect(await withinLimit({ bucket: "test", limit: 0, windowSeconds: 60 }, "net-a")).toBe(true);
    await expect(recordTrialSignal(user, { networkKey: "n", mailboxKey: "m" })).resolves.toBeUndefined();
    await expect(pruneRateLimits()).resolves.toBeUndefined();
    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
  });

  it("clears counters whose window ended long ago", async () => {
    await withinLimit(LIMITS.code, "recent");
    await pg.exec(`INSERT INTO vis_private.rate_limits(bucket,subject,window_start,hits)
      VALUES('code','old',now() - interval '3 days',9)`);
    await pruneRateLimits();
    expect((await pg.query("SELECT subject FROM vis_private.rate_limits")).rows).toEqual([{ subject: "recent" }]);
  });

  it("keeps the latest signal the server saw for a user", async () => {
    await recordTrialSignal(user, { networkKey: "net-1", mailboxKey: "box-1" });
    await recordTrialSignal(user, { networkKey: null, mailboxKey: "box-2" });
    expect((await pg.query("SELECT user_id,network_key,mailbox_key FROM vis_private.trial_signals")).rows)
      .toEqual([{ user_id: user, network_key: null, mailbox_key: "box-2" }]);
  });
});
