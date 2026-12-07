import { serviceDb } from "./db";
import { sendOperatorPushNotification } from "./web-push";

/**
 * Operator alerts: problems the people who run the platform need to hear
 * about without a tenant reporting them first. Each alert is one row in
 * `vis_operator_alerts`, keyed by the kind of problem. A repeat raises the
 * row's count and reopens it; devices are notified again only after the
 * alert's cooldown, so a queue of failing jobs cannot flood a phone.
 *
 * Shown on /admin. Pushed to every device a platform operator has turned
 * notifications on for. Nothing here ever throws into the flow that raised
 * the alert.
 */

export type OperatorAlert = {
  /** Groups alerts on the admin page: "job", "provider", "queue", "signup". */
  kind: string;
  /** Identifies the problem. The same key always lands on the same row. */
  key: string;
  title: string;
  detail?: string | null;
  /** Minutes before the same alert is pushed to devices again. */
  cooldownMinutes?: number;
};

export type OperatorAlertRow = {
  id: number;
  kind: string;
  title: string;
  detail: string | null;
  occurrences: number;
  first_seen_at: Date | string;
  last_seen_at: Date | string;
};

const DEFAULT_COOLDOWN_MINUTES = 60;
const ADMIN_URL = "/admin";

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Records the alert and, unless it was pushed recently, notifies operators. */
export async function raiseOperatorAlert(alert: OperatorAlert): Promise<boolean> {
  try {
    const title = clip(alert.title, 140);
    const detail = alert.detail ? clip(alert.detail, 600) : null;
    const row = await serviceDb
      .prepare(
        `INSERT INTO public.vis_operator_alerts (kind, alert_key, title, detail, url)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (alert_key) DO UPDATE SET
           kind = EXCLUDED.kind, title = EXCLUDED.title, detail = EXCLUDED.detail,
           url = EXCLUDED.url,
           occurrences = public.vis_operator_alerts.occurrences + 1,
           last_seen_at = now(), resolved_at = NULL
         RETURNING id`,
      )
      .get(alert.kind, alert.key, title, detail, ADMIN_URL);
    if (!row) return false;

    // Claiming the notification in one statement keeps two concurrent raises
    // of the same alert from both pushing it.
    const due = await serviceDb
      .prepare(
        `UPDATE public.vis_operator_alerts SET notified_at = now()
         WHERE id = ? AND (notified_at IS NULL
           OR notified_at < now() - make_interval(mins => ?::int))
         RETURNING id`,
      )
      .get(row.id, alert.cooldownMinutes ?? DEFAULT_COOLDOWN_MINUTES);
    if (!due) return false;

    await sendOperatorPushNotification({
      title,
      body: detail ? clip(detail, 180) : "Open the admin page for details.",
      url: ADMIN_URL,
      tag: `vs-alert-${row.id}`,
    });
    return true;
  } catch (err) {
    console.error("Operator alert could not be recorded", {
      key: alert.key,
      error: err instanceof Error ? err.message : "unknown",
    });
    return false;
  }
}

/** Open alerts, most recent first. Empty when the table is not there yet. */
export async function listOperatorAlerts(limit = 20): Promise<OperatorAlertRow[]> {
  try {
    return (await serviceDb
      .prepare(
        `SELECT id, kind, title, detail, occurrences, first_seen_at, last_seen_at
         FROM public.vis_operator_alerts
         WHERE resolved_at IS NULL
         ORDER BY last_seen_at DESC
         LIMIT ?`,
      )
      .all(limit)) as OperatorAlertRow[];
  } catch {
    return [];
  }
}

/**
 * Closes an alert. Clearing `notified_at` means a recurrence after this is
 * pushed straight away instead of waiting out the old cooldown.
 */
export async function resolveOperatorAlert(id: number): Promise<void> {
  await serviceDb
    .prepare(
      `UPDATE public.vis_operator_alerts SET resolved_at = now(), notified_at = NULL
       WHERE id = ? AND resolved_at IS NULL`,
    )
    .run(id);
}

async function resolveOperatorAlertByKey(key: string): Promise<void> {
  await serviceDb
    .prepare(
      `UPDATE public.vis_operator_alerts SET resolved_at = now(), notified_at = NULL
       WHERE alert_key = ? AND resolved_at IS NULL`,
    )
    .run(key);
}

// ── Failed jobs ────────────────────────────────────────────────────────────

export type JobFailureClass =
  | "provider_key"
  | "provider_funds"
  | "provider_capacity"
  | "other";

/**
 * Sorts a job's failure message by what an operator has to do about it. The
 * research provider reports failures as "<status> <json>", so the status and
 * the error type are both in the text.
 */
export function classifyJobFailure(message: string): JobFailureClass {
  const text = message.toLowerCase();
  if (
    text.includes("credit balance is too low") ||
    text.includes("billing_error") ||
    /^402\b/.test(text)
  )
    return "provider_funds";
  if (
    text.includes("authentication_error") ||
    text.includes("permission_error") ||
    text.includes("invalid x-api-key") ||
    text.includes("anthropic_api_key is not set") ||
    /^(401|403)\b/.test(text)
  )
    return "provider_key";
  if (
    text.includes("rate_limit_error") ||
    text.includes("overloaded_error") ||
    text.includes("timed out") ||
    text.includes("timeout") ||
    text.includes("connection error") ||
    text.includes("fetch failed") ||
    /^(429|5\d\d)\b/.test(text)
  )
    return "provider_capacity";
  return "other";
}

const JOB_LABELS: Record<string, string> = {
  run_audit: "An audit",
  audit_business: "A business audit",
  build_redesign: "A redesign mockup",
  create_booking_link: "A booking link",
};

const PROVIDER_ALERTS: Record<
  Exclude<JobFailureClass, "other">,
  { key: string; title: string; advice: string; cooldownMinutes: number }
> = {
  provider_key: {
    key: "provider:key",
    title: "The research provider rejected the API key",
    advice: "Every audit and campaign job fails until ANTHROPIC_API_KEY is fixed.",
    cooldownMinutes: 60,
  },
  provider_funds: {
    key: "provider:funds",
    title: "The research provider account is out of funds",
    advice: "Every audit and campaign job fails until the provider account is topped up.",
    cooldownMinutes: 60,
  },
  provider_capacity: {
    key: "provider:capacity",
    title: "The research provider is limiting or failing requests",
    advice: "Jobs are failing on rate limits, overload or timeouts.",
    cooldownMinutes: 120,
  },
};

/** Raises the alert for a job that has ended in `error` for good. */
export async function alertJobFailed(
  job: { id: number; type: string; account_id: number },
  message: string,
): Promise<void> {
  let accountName = `account ${job.account_id}`;
  try {
    const account = await serviceDb
      .prepare("SELECT name FROM vis_accounts WHERE id = ?")
      .get(job.account_id);
    if (account?.name) accountName = String(account.name);
  } catch {
    // The account name is only for the operator's convenience.
  }
  const where = `Job ${job.id} (${job.type}) for ${accountName}`;
  const failure = classifyJobFailure(message);
  if (failure !== "other") {
    const provider = PROVIDER_ALERTS[failure];
    await raiseOperatorAlert({
      kind: "provider",
      key: provider.key,
      title: provider.title,
      detail: `${provider.advice} Latest: ${where}: ${message}`,
      cooldownMinutes: provider.cooldownMinutes,
    });
    return;
  }
  await raiseOperatorAlert({
    kind: "job",
    key: `job:${job.type}`,
    title: `${JOB_LABELS[job.type] ?? "A job"} failed`,
    detail: `${where}: ${message}`,
    cooldownMinutes: 60,
  });
}

// ── A queue that has stopped moving ────────────────────────────────────────

const QUEUE_STALLED_KEY = "queue:stalled";
const HEALTH_CHECK_INTERVAL_MS = 5 * 60_000;
let lastHealthCheckAt = 0;

/**
 * True at most once per interval per server instance, so a busy app page can
 * ask on every render without adding a query to each one.
 */
export function queueHealthCheckDue(now = Date.now()): boolean {
  if (now - lastHealthCheckAt < HEALTH_CHECK_INTERVAL_MS) return false;
  lastHealthCheckAt = now;
  return true;
}

/**
 * Work is waiting and no job has started, finished or failed for ten minutes.
 * A long audit is not a stall: its waiting jobs are old, but others keep
 * finishing. Raises the alert when stalled and closes it once work moves.
 */
export async function checkQueueHealth(): Promise<{ stalled: boolean; waiting: number }> {
  try {
    const row = await serviceDb
      .prepare(
        `SELECT
           (SELECT count(*) FROM vis_jobs WHERE attempts < 5 AND (status = 'pending'
              OR (status = 'running' AND updated_at::timestamptz < now() - interval '6 minutes')))::int AS waiting,
           COALESCE((SELECT max(updated_at::timestamptz) FROM vis_jobs)
              < now() - interval '10 minutes', false) AS quiet`,
      )
      .get();
    const waiting = Number(row?.waiting ?? 0);
    const stalled = waiting > 0 && row?.quiet === true;
    if (stalled) {
      await raiseOperatorAlert({
        kind: "queue",
        key: QUEUE_STALLED_KEY,
        title: "Queued work has stopped moving",
        detail: `${waiting} job${waiting === 1 ? " has" : "s have"} been waiting with nothing running for over ten minutes. Check ENGINE_WEBHOOK_SECRET, NEXT_PUBLIC_SITE_URL and CRON_SECRET.`,
        cooldownMinutes: 180,
      });
    } else {
      await resolveOperatorAlertByKey(QUEUE_STALLED_KEY);
    }
    return { stalled, waiting };
  } catch (err) {
    console.error("Queue health check failed", {
      error: err instanceof Error ? err.message : "unknown",
    });
    return { stalled: false, waiting: 0 };
  }
}
