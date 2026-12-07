import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ db: null as any, push: vi.fn() }));
vi.mock("../lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/db")>()),
  serviceDb: {
    prepare: (sql: string) => state.db.prepare(sql),
    transaction: (fn: any) => state.db.transaction(fn),
  },
}));
vi.mock("../lib/web-push", () => ({ sendOperatorPushNotification: state.push }));

import {
  alertJobFailed,
  checkQueueHealth,
  classifyJobFailure,
  listOperatorAlerts,
  queueHealthCheckDue,
  raiseOperatorAlert,
  resolveOperatorAlert,
} from "../lib/alerts";
import { freshDatabase, wrapPglite } from "./support/pglite";

let pg: PGlite;
let good: any;
let auditId: number;

const alertRow = async (key: string) =>
  (await pg.query<Record<string, any>>(
    "SELECT * FROM vis_operator_alerts WHERE alert_key=$1", [key],
  )).rows[0];

async function addJob(status: string, minutesAgo: number, attempts = 0) {
  await pg.query(
    `INSERT INTO vis_jobs(type,payload,status,attempts,updated_at)
     VALUES('audit_business',$1,$2,$3,(now()-make_interval(mins => $4::int))::text)`,
    [JSON.stringify({ audit_id: auditId, name: "Business" }), status, attempts, minutesAgo],
  );
}

beforeAll(async () => {
  pg = await freshDatabase();
  good = wrapPglite(pg);
  await pg.exec("INSERT INTO vis_accounts(name) VALUES('Harbor Dental')");
  auditId = Number((await pg.query<{ id: number }>(
    "INSERT INTO vis_audits(account_id,query,category,location) VALUES(1,'dentists in Boston','dentist','Boston') RETURNING id",
  )).rows[0].id);
});
afterAll(async () => { await pg?.close(); });
beforeEach(async () => {
  state.db = good;
  state.push.mockReset();
  await pg.exec("DELETE FROM vis_operator_alerts; DELETE FROM vis_jobs;");
});

it("keeps one row per problem and pushes it once per cooldown", async () => {
  const alert = { kind: "job", key: "job:run_audit", title: "An audit failed", detail: "Job 1", cooldownMinutes: 60 };
  expect(await raiseOperatorAlert(alert)).toBe(true);
  expect(await raiseOperatorAlert({ ...alert, detail: "Job 2" })).toBe(false);
  expect(state.push).toHaveBeenCalledOnce();
  expect(state.push.mock.calls[0][0]).toMatchObject({ title: "An audit failed", body: "Job 1", url: "/admin" });
  expect(await alertRow("job:run_audit")).toMatchObject({ occurrences: 2, detail: "Job 2", resolved_at: null });

  // The cooldown has passed: the next occurrence reaches the operator again.
  await pg.exec("UPDATE vis_operator_alerts SET notified_at = now() - interval '2 hours'");
  expect(await raiseOperatorAlert(alert)).toBe(true);
  expect(state.push).toHaveBeenCalledTimes(2);
  expect((await alertRow("job:run_audit")).occurrences).toBe(3);
});

it("drops a resolved alert from the list and reopens it straight away when it recurs", async () => {
  const alert = { kind: "provider", key: "provider:key", title: "Key rejected" };
  await raiseOperatorAlert(alert);
  const [open] = await listOperatorAlerts();
  expect(open).toMatchObject({ kind: "provider", title: "Key rejected", occurrences: 1 });

  await resolveOperatorAlert(open.id);
  expect(await listOperatorAlerts()).toEqual([]);

  // Resolving ends the cooldown, so a recurrence is not held back by it.
  expect(await raiseOperatorAlert(alert)).toBe(true);
  expect(await listOperatorAlerts()).toHaveLength(1);
  expect(state.push).toHaveBeenCalledTimes(2);
});

it("trims long text and never lets a broken alert store reach the caller", async () => {
  await raiseOperatorAlert({ kind: "job", key: "long", title: "t".repeat(400), detail: "line one\n\n  " + "d".repeat(2000) });
  const row = await alertRow("long");
  expect(row.title).toHaveLength(140);
  expect(row.detail).toHaveLength(600);
  expect(row.detail.startsWith("line one d")).toBe(true);
  expect(state.push.mock.calls[0][0].body.length).toBeLessThanOrEqual(180);

  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  state.db = { prepare: () => { throw new Error("relation does not exist"); } };
  expect(await raiseOperatorAlert({ kind: "job", key: "x", title: "x" })).toBe(false);
  expect(await listOperatorAlerts()).toEqual([]);
  expect(await checkQueueHealth()).toEqual({ stalled: false, waiting: 0 });
  await expect(alertJobFailed({ id: 1, type: "run_audit", account_id: 1 }, "boom")).resolves.toBeUndefined();
  expect(logged).toHaveBeenCalled();
  logged.mockRestore();
});

it("sorts failures by what the operator has to do about them", () => {
  const cases: Array<[string, string]> = [
    ['401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}', "provider_key"],
    ["ANTHROPIC_API_KEY is not set", "provider_key"],
    ['403 {"type":"error","error":{"type":"permission_error"}}', "provider_key"],
    ['400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}', "provider_funds"],
    ['429 {"type":"error","error":{"type":"rate_limit_error"}}', "provider_capacity"],
    ['529 {"type":"error","error":{"type":"overloaded_error"}}', "provider_capacity"],
    ["Request timed out.", "provider_capacity"],
    ["Connection error.", "provider_capacity"],
    ["Provider retry limit reached", "other"],
    ["Audit does not belong to this account", "other"],
    ["Model returned no submit_business tool call", "other"],
  ];
  for (const [message, expected] of cases) expect(classifyJobFailure(message), message).toBe(expected);
});

it("raises one provider alert for many failed jobs, and one alert per job type otherwise", async () => {
  const dead = '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}';
  await alertJobFailed({ id: 11, type: "audit_business", account_id: 1 }, dead);
  await alertJobFailed({ id: 12, type: "run_audit", account_id: 1 }, dead);
  const provider = await alertRow("provider:key");
  expect(provider).toMatchObject({ kind: "provider", occurrences: 2 });
  expect(provider.detail).toContain("Job 12 (run_audit) for Harbor Dental");
  expect(state.push).toHaveBeenCalledOnce();

  await alertJobFailed({ id: 13, type: "build_redesign", account_id: 1 }, "Model returned an empty page");
  const job = await alertRow("job:build_redesign");
  expect(job).toMatchObject({ kind: "job", title: "A redesign mockup failed", occurrences: 1 });
  expect(job.detail).toBe("Job 13 (build_redesign) for Harbor Dental: Model returned an empty page");
  // An account that no longer exists still produces a readable alert.
  await alertJobFailed({ id: 14, type: "create_booking_link", account_id: 999 }, "boom");
  expect((await alertRow("job:create_booking_link")).detail).toContain("for account 999");
});

it("alerts when queued work has stopped moving and closes the alert once it moves", async () => {
  expect(await checkQueueHealth()).toEqual({ stalled: false, waiting: 0 });

  // Waiting, but another job finished a moment ago: a long audit, not a stall.
  await addJob("pending", 30);
  await addJob("done", 1);
  expect(await checkQueueHealth()).toEqual({ stalled: false, waiting: 1 });
  expect(await alertRow("queue:stalled")).toBeUndefined();

  // Nothing has started, finished or failed for over ten minutes.
  await pg.exec("UPDATE vis_jobs SET updated_at = (now() - interval '25 minutes')::text WHERE status = 'done'");
  expect(await checkQueueHealth()).toEqual({ stalled: true, waiting: 1 });
  expect(await alertRow("queue:stalled")).toMatchObject({ kind: "queue", occurrences: 1, resolved_at: null });
  expect(state.push.mock.calls[0][0].body).toContain("1 job has been waiting");
  await checkQueueHealth();
  expect(state.push).toHaveBeenCalledOnce();

  // A running job whose worker died counts as waiting; one out of attempts does not.
  await pg.exec("DELETE FROM vis_jobs WHERE status = 'pending'");
  await addJob("running", 20, 1);
  await addJob("running", 20, 5);
  expect(await checkQueueHealth()).toEqual({ stalled: true, waiting: 1 });

  await pg.exec("UPDATE vis_jobs SET status = 'done', updated_at = now()::text WHERE attempts = 1");
  expect(await checkQueueHealth()).toEqual({ stalled: false, waiting: 0 });
  expect((await alertRow("queue:stalled")).resolved_at).not.toBeNull();
});

it("asks for a queue check at most once every five minutes", () => {
  const start = Date.now();
  expect(queueHealthCheckDue(start)).toBe(true);
  expect(queueHealthCheckDue(start + 60_000)).toBe(false);
  expect(queueHealthCheckDue(start + 5 * 60_000)).toBe(true);
  expect(queueHealthCheckDue(start + 5 * 60_000 + 1)).toBe(false);
});
