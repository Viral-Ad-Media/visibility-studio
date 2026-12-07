import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { actAs, freshDatabase } from "./support/pglite";

// The limits on free trial credit live in the database, in
// vis_start_trial_for_account. These run against a database that was upgraded
// with 006 from the shape it had before, which is what production goes through.

const UPGRADE = readFileSync("neon/006_alerts_and_signup_guard.sql", "utf8");
const TRIAL_BODY = "SELECT prosrc FROM pg_proc WHERE proname='vis_start_trial_for_account'";

let pg: PGlite;
let freshBody: string;
let serial = 0;

type Owner = { id: string; account: number };

/** A verified user who owns a new account, optionally referred by a code. */
async function newOwner(referralCode: string | null = null): Promise<Owner> {
  serial += 1;
  const id = `00000000-0000-0000-0000-${String(serial).padStart(12, "0")}`;
  await pg.exec("RESET ROLE");
  await pg.query(
    "INSERT INTO public.vis_users(id,email,email_confirmed_at) VALUES($1,$2,now())",
    [id, `owner${serial}@example.com`],
  );
  await actAs(pg, id);
  const account = Number((await pg.query<{ id: number }>(
    "SELECT vis_create_account_guarded($1::text,$2::text) id", [`Account ${serial}`, referralCode],
  )).rows[0].id);
  await pg.exec("RESET ROLE");
  return { id, account };
}

/** What the server would have recorded for this user before the trial call. */
async function seen(owner: Owner, network: string | null, mailbox: string) {
  await pg.exec("RESET ROLE");
  await pg.query(
    "INSERT INTO vis_private.trial_signals(user_id,network_key,mailbox_key) VALUES($1,$2,$3)",
    [owner.id, network, mailbox],
  );
}

async function startTrial(owner: Owner) {
  await actAs(pg, owner.id, owner.account);
  try {
    await pg.query("SELECT vis_start_trial_for_account($1)", [owner.account]);
  } finally {
    await pg.exec("RESET ROLE");
  }
}

async function one<T = Record<string, any>>(sql: string, args: unknown[] = []): Promise<T> {
  await pg.exec("RESET ROLE");
  return (await pg.query<T>(sql, args as any[])).rows[0];
}

const balance = async (account: number) =>
  Number((await one<{ usd: string }>(
    "SELECT coalesce(sum(delta_usd),0) usd FROM vis_credits_ledger WHERE account_id=$1", [account],
  )).usd);
const onTrial = async (account: number) =>
  (await one<{ active: boolean }>("SELECT trial_ends_at IS NOT NULL AS active FROM vis_accounts WHERE id=$1", [account])).active;
const setLimits = (sql: string) => one(`UPDATE vis_private.trial_limits SET ${sql} RETURNING id`);

beforeAll(async () => {
  pg = await freshDatabase();
  freshBody = (await one<{ prosrc: string }>(TRIAL_BODY)).prosrc;
  // Back to the shape of a database from before this change.
  await pg.exec(`
    DROP TABLE public.vis_operator_alerts, vis_private.rate_limits,
      vis_private.trial_signals, vis_private.trial_limits;
    ALTER TABLE public.vis_trial_claims DROP COLUMN network_key, DROP COLUMN mailbox_key;
    ALTER TABLE public.vis_referrals DROP COLUMN ineligible_reason;
  `);
  await pg.exec(UPGRADE);
});
afterAll(async () => { await pg?.close(); });
beforeEach(async () => {
  await pg.exec(`RESET ROLE;
    DELETE FROM vis_trial_claims; DELETE FROM vis_credits_ledger;
    DELETE FROM vis_private.trial_signals;
    UPDATE vis_private.trial_limits SET trials_per_network=5, network_window_days=30,
      daily_free_credit_usd=200, referral_rewards_per_referrer=20, referral_rewards_per_day=5;`);
});

it("upgrades an older database to the same function as a fresh install, and can be re-run", async () => {
  expect((await one<{ prosrc: string }>(TRIAL_BODY)).prosrc).toBe(freshBody);
  await setLimits("daily_free_credit_usd=75");
  await pg.exec(UPGRADE);
  // Re-running keeps the operator's own limits.
  expect(await one("SELECT daily_free_credit_usd, trials_per_network FROM vis_private.trial_limits"))
    .toEqual({ daily_free_credit_usd: "75", trials_per_network: 5 });
  expect((await one<{ n: number }>("SELECT count(*)::int n FROM vis_private.trial_limits")).n).toBe(1);
});

it("keeps the limits, signals and alerts out of reach of a signed-in user", async () => {
  const owner = await newOwner();
  await actAs(pg, owner.id, owner.account);
  for (const sql of [
    "SELECT * FROM vis_private.trial_limits",
    "UPDATE vis_private.trial_limits SET daily_free_credit_usd=100000",
    "SELECT * FROM vis_private.trial_signals",
    "INSERT INTO vis_private.trial_signals(user_id,mailbox_key) VALUES(gen_random_uuid(),'x')",
    "SELECT * FROM vis_private.rate_limits",
    "DELETE FROM vis_private.rate_limits",
    "SELECT * FROM public.vis_operator_alerts",
    "UPDATE public.vis_operator_alerts SET resolved_at=now()",
    "SELECT network_key FROM public.vis_trial_claims",
  ]) await expect(pg.query(sql), sql).rejects.toThrow("permission denied");
  await pg.exec("RESET ROLE");
});

it("gives one trial per mailbox, however the address is spelled", async () => {
  const first = await newOwner();
  const second = await newOwner();
  await seen(first, "net-1", "box-1");
  await seen(second, "net-2", "box-1");
  await startTrial(first);
  await expect(startTrial(second)).rejects.toThrow("trial_already_used");

  // A refusal changes nothing, so the account can still unlock access or retry.
  expect(await onTrial(second.account)).toBe(false);
  expect(await balance(second.account)).toBe(0);
  expect(await one("SELECT user_id FROM vis_trial_claims WHERE user_id=$1", [second.id])).toBeUndefined();

  // The first user asking again is a no-op, not a refusal and not more credit.
  await startTrial(first);
  expect(await balance(first.account)).toBe(20);
  expect(await one("SELECT network_key, mailbox_key FROM vis_trial_claims WHERE user_id=$1", [first.id]))
    .toEqual({ network_key: "net-1", mailbox_key: "box-1" });
});

it("caps trials from one network inside the window", async () => {
  await setLimits("trials_per_network=2");
  const owners = [await newOwner(), await newOwner(), await newOwner()];
  for (let i = 0; i < owners.length; i++) await seen(owners[i], "net-shared", `box-n${i}`);
  await startTrial(owners[0]);
  await startTrial(owners[1]);
  await expect(startTrial(owners[2])).rejects.toThrow("trial_network_limit");

  // Another network is not affected, and an unknown network is not counted.
  const elsewhere = await newOwner();
  await seen(elsewhere, "net-other", "box-e");
  await startTrial(elsewhere);
  const unknown = await newOwner();
  await seen(unknown, null, "box-u");
  await startTrial(unknown);

  // Once the earlier trials fall outside the window there is room again.
  await one("UPDATE vis_trial_claims SET claimed_at = now() - interval '31 days' WHERE network_key='net-shared' RETURNING user_id");
  await startTrial(owners[2]);
  expect(await onTrial(owners[2].account)).toBe(true);
});

it("stops handing out free credit once the day's budget is spent", async () => {
  await setLimits("daily_free_credit_usd=40");
  const owners = [await newOwner(), await newOwner(), await newOwner()];
  await startTrial(owners[0]);
  await startTrial(owners[1]);
  await expect(startTrial(owners[2])).rejects.toThrow("trial_daily_limit");
  expect(await onTrial(owners[2].account)).toBe(false);

  // Credit granted more than 24 hours ago no longer counts against today.
  await one("UPDATE vis_credits_ledger SET created_at = (now() - interval '25 hours')::text RETURNING id");
  await startTrial(owners[2]);
  expect(await balance(owners[2].account)).toBe(20);

  // Paid credit and usage never count towards the free budget.
  await one("INSERT INTO vis_credits_ledger(account_id,delta_usd,reason) VALUES($1,250,'credit_pack') RETURNING id", [owners[0].account]);
  await one("INSERT INTO vis_credits_ledger(account_id,delta_usd,reason) VALUES($1,-3,'job:1') RETURNING id", [owners[0].account]);
  const next = await newOwner();
  await startTrial(next);
  expect(await onTrial(next.account)).toBe(true);
});

it("starts a trial with no recorded signal, under the daily budget alone", async () => {
  const owner = await newOwner();
  await startTrial(owner);
  expect(await balance(owner.account)).toBe(20);
  expect(await one("SELECT network_key, mailbox_key FROM vis_trial_claims WHERE user_id=$1", [owner.id]))
    .toEqual({ network_key: null, mailbox_key: null });
});

it("rewards a referral once per referred account and caps what one referrer can earn", async () => {
  const referrer = await newOwner();
  const { code } = await one<{ code: string }>("SELECT referral_code code FROM vis_accounts WHERE id=$1", [referrer.account]);
  const referral = (account: number) =>
    one("SELECT status, ineligible_reason FROM vis_referrals WHERE referred_account_id=$1", [account]);

  await setLimits("referral_rewards_per_day=1");
  const first = await newOwner(code);
  await startTrial(first);
  expect(await referral(first.account)).toEqual({ status: "rewarded", ineligible_reason: null });
  expect(await balance(first.account)).toBe(30);
  expect(await balance(referrer.account)).toBe(10);

  // Over the referrer's daily cap: the trial still starts, with no reward.
  const second = await newOwner(code);
  await startTrial(second);
  expect(await referral(second.account)).toEqual({ status: "pending", ineligible_reason: "referrer_daily_limit" });
  expect(await balance(second.account)).toBe(20);
  expect(await balance(referrer.account)).toBe(10);

  // Over the referrer's lifetime cap.
  await setLimits("referral_rewards_per_day=5, referral_rewards_per_referrer=1");
  const third = await newOwner(code);
  await startTrial(third);
  expect(await referral(third.account)).toEqual({ status: "pending", ineligible_reason: "referrer_limit" });
  expect(await balance(referrer.account)).toBe(10);

  // With room under both caps the next one is rewarded.
  await setLimits("referral_rewards_per_referrer=20");
  const fourth = await newOwner(code);
  await startTrial(fourth);
  expect(await referral(fourth.account)).toEqual({ status: "rewarded", ineligible_reason: null });
  expect(await balance(referrer.account)).toBe(20);
});
