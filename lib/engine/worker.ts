import { serviceDb as db, type Db } from "../db";
import { PRIORITY_ORDER, type Business } from "../shared";
import { discoverCandidates } from "./discover";
import { runAuditBusiness } from "./auditBusiness";
import { generateRedesign } from "./redesign";
import { createBookingLink } from "./booking";
import { safeLogAuditEvent as logAuditEvent } from "../auditLog";
import { finishJob } from "./finish-job";
import { upsertBusinessInTransaction } from "../business-upsert";
import { sendAccountPushNotification } from "../web-push";
import { alertJobFailed } from "../alerts";
import { PermanentJobError } from "./errors";

const MAX_ATTEMPTS = 2;
const AUDIT_COMPLETED_USAGE_BUDGET_USD = 5;

type JobRow = {
  id: number;
  type:
    | "run_audit"
    | "audit_business"
    | "build_redesign"
    | "create_booking_link"
    | string;
  payload: string;
  status: string;
  attempts: number;
  account_id: number;
};

async function claimJob(): Promise<JobRow | null> {
  const job = (await db
    .prepare("SELECT * FROM vis_claim_job_v2()")
    .get()) as JobRow | null;
  return job && job.id != null ? job : null;
}

function buildSummary(businesses: Business[]): string {
  const emailsFound = businesses.filter(
    (b) => b.email && b.email !== "not found",
  ).length;
  const outreachDrafted = businesses.filter((b) => b.outreach_email).length;
  const byPriority = { High: 0, Medium: 0, Low: 0 } as Record<string, number>;
  for (const b of businesses) {
    if (b.priority && b.priority in byPriority) byPriority[b.priority]++;
  }
  const top3 = [...businesses]
    .sort(
      (a, b) =>
        (PRIORITY_ORDER[a.priority ?? ""] ?? 3) -
          (PRIORITY_ORDER[b.priority ?? ""] ?? 3) ||
        (b.opportunity_score ?? 0) - (a.opportunity_score ?? 0),
    )
    .slice(0, 3);

  return [
    `**${businesses.length} businesses audited**. Emails found for ${emailsFound} of ${businesses.length}; ${outreachDrafted} outreach drafts generated (${byPriority.High} High, ${byPriority.Medium} Medium).`,
    "",
    "### Top opportunities",
    ...top3.map(
      (b, i) =>
        `${i + 1}. **${b.name}** (${b.priority ?? "unscored"}) — opportunity score ${b.opportunity_score ?? "n/a"}`,
    ),
  ].join("\n");
}

// If nothing is left pending/running for this audit's businesses, the audit is
// done — build the deterministic summary and mark it ready. Safe to call
// after every audit_business completion; a harmless no-op if not actually done
// yet, and idempotent if two completions race to finalize at once.
async function maybeFinalizeAudit(auditId: number) {
  const remaining = (await db
    .prepare(
      `SELECT COUNT(*)::int AS n FROM vis_jobs
       WHERE type = 'audit_business' AND status IN ('pending','running')
         AND (payload::json->>'audit_id')::bigint = ?`,
    )
    .get(auditId)) as { n: number };
  if (remaining.n > 0) return;

  const businesses = (await db
    .prepare("SELECT * FROM vis_businesses WHERE audit_id = ? ORDER BY id")
    .all(auditId)) as Business[];
  const summary = buildSummary(businesses);
  const updated = (await db
    .prepare(
      `UPDATE vis_audits SET status='ready', error=NULL, summary_md=?, updated_at=now()::text
       WHERE id = ? AND status = 'running'
       RETURNING account_id, query`,
    )
    .get(summary, auditId)) as
    { account_id: number; query: string } | undefined;

  // Only log once, on the actual pending->ready transition — this UPDATE is a
  // harmless no-op on repeat calls (two audit_business completions racing to
  // finalize), which would otherwise double-log the same audit.
  if (updated) {
    const { cost } = (await db
      .prepare(
        `SELECT SUM(COALESCE((result::json->>'estimated_cost_usd')::numeric, 0)) AS cost
         FROM vis_jobs
         WHERE type IN ('run_audit','audit_business') AND status = 'done' AND result LIKE '{%'
           AND (payload::json->>'audit_id')::bigint = ?`,
      )
      .get(auditId)) as { cost: string | null };
    await logAuditEvent(
      updated.account_id,
      "audit_completed",
      `Audit "${updated.query}" completed — ${businesses.length} businesses audited`,
      null,
      Number(cost) || 0,
    );
    const emailsFound = businesses.filter(
      (b) => b.email && b.email !== "not found",
    ).length;
    await sendAccountPushNotification(updated.account_id, {
      title: `Audit ready: ${updated.query}`,
      body: `${businesses.length} businesses scored · ${emailsFound} verified email${emailsFound === 1 ? "" : "s"} found.`,
      url: `/app/audit/${auditId}`,
      tag: `vs-audit-${auditId}`,
    });
  }
}

async function beginJob(
  job: JobRow,
  update: (tx: Db) => Promise<void>,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const row = await tx
      .prepare(
        "SELECT status, attempts, account_id FROM vis_jobs WHERE id = ? FOR UPDATE",
      )
      .get(job.id);
    if (
      !row ||
      row.status !== "running" ||
      row.attempts !== job.attempts ||
      row.account_id !== job.account_id
    )
      return false;
    await update(tx);
    return true;
  });
}

async function processRunAudit(job: JobRow) {
  const payload = JSON.parse(job.payload || "{}");
  const auditId = Number(payload.audit_id);
  if (!auditId)
    throw new Error(`run_audit job ${job.id} has no audit_id in its payload`);

  if (
    !(await beginJob(job, async (tx) => {
      const owned = await tx
        .prepare("SELECT id FROM vis_audits WHERE id = ? AND account_id = ?")
        .get(auditId, job.account_id);
      if (!owned) throw new Error("Audit does not belong to this account");
      await tx
        .prepare(
          "UPDATE vis_audits SET status='running', error=NULL, updated_at=now()::text WHERE id = ?",
        )
        .run(auditId);
    }))
  )
    return;

  const { candidates, searchCallCount, estimatedCostUsd } =
    await discoverCandidates(auditId);

  await finishJob(
    db,
    job,
    {
      search_call_count: searchCallCount,
      candidates: candidates.length,
      estimated_cost_usd: estimatedCostUsd,
    },
    async (tx) => {
      if (!candidates.length) {
        await tx
          .prepare(
            "UPDATE vis_audits SET status='error', error=?, updated_at=now()::text WHERE id = ? AND account_id = ?",
          )
          .run(
            "No candidate businesses found for this niche + location",
            auditId,
            job.account_id,
          );
        return;
      }
      for (const c of candidates) {
        await tx
          .prepare(
            "INSERT INTO vis_jobs (type, payload, reserved_usd) VALUES ('audit_business', ?, 1)",
          )
          .run(
            JSON.stringify({
              audit_id: auditId,
              name: c.name,
              website: c.website ?? null,
              parent_job_id: job.id,
            }),
          );
      }
    },
  );
}

async function processAuditBusiness(job: JobRow) {
  const payload = JSON.parse(job.payload || "{}");
  const auditId = Number(payload.audit_id);
  if (!auditId)
    throw new Error(
      `audit_business job ${job.id} has no audit_id in its payload`,
    );

  const audit = await db
    .prepare("SELECT id FROM vis_audits WHERE id=? AND account_id=?")
    .get(auditId, job.account_id);
  if (!audit) throw new Error("Audit does not belong to this account");
  const { meta, searchCallCount, estimatedCostUsd } = await runAuditBusiness({
    audit_id: auditId,
    name: payload.name,
    website: payload.website ?? null,
  });

  const result = {
    business_id: 0,
    created: false,
    search_call_count: searchCallCount,
    estimated_cost_usd: estimatedCostUsd,
  };
  const completed = await finishJob(db, job, result, async (tx) => {
    const saved = await upsertBusinessInTransaction(auditId, meta, tx);
    result.business_id = saved.id;
    result.created = saved.created;
  });
  if (!completed) return;
  try {
    await maybeFinalizeAudit(auditId);
  } catch {
    console.error("Audit finalization needs retry", { auditId });
  }
}

// Recheck ownership before service-role campaign processing.
async function assertCampaignBusinessOwnedBy(
  campaignBusinessId: number,
  accountId: number,
) {
  const row = (await db
    .prepare(
      `SELECT cb.account_id AS cb_account, b.account_id AS b_account
       FROM vis_campaign_businesses cb JOIN vis_businesses b ON b.id = cb.business_id
       WHERE cb.id = ?`,
    )
    .get(campaignBusinessId)) as
    { cb_account: number; b_account: number } | undefined;
  if (
    !row ||
    Number(row.cb_account) !== Number(accountId) ||
    Number(row.b_account) !== Number(accountId)
  ) {
    throw new Error(
      `campaign business ${campaignBusinessId} does not belong to account ${accountId}`,
    );
  }
}

async function processBuildRedesign(job: JobRow) {
  const payload = JSON.parse(job.payload || "{}");
  const campaignBusinessId = Number(payload.campaign_business_id);
  if (!campaignBusinessId) {
    throw new Error(
      `build_redesign job ${job.id} has no campaign_business_id in its payload`,
    );
  }
  await assertCampaignBusinessOwnedBy(campaignBusinessId, job.account_id);

  if (
    !(await beginJob(job, async (tx) => {
      await tx
        .prepare(
          "UPDATE vis_campaign_businesses SET redesign_status='running', redesign_error=NULL, updated_at=now()::text WHERE id = ?",
        )
        .run(campaignBusinessId);
    }))
  )
    return;

  const { html, estimatedCostUsd } = await generateRedesign(campaignBusinessId);

  const completed = await finishJob(
    db,
    job,
    { estimated_cost_usd: estimatedCostUsd },
    async (tx) => {
      await tx
        .prepare(
          "UPDATE vis_campaign_businesses SET redesign_status='ready', redesign_error=NULL, redesign_html=?, updated_at=now()::text WHERE id = ?",
        )
        .run(html, campaignBusinessId);
    },
  );

  if (!completed) return;
  const businessName = await campaignBusinessName(campaignBusinessId).catch(
    () => `campaign business ${campaignBusinessId}`,
  );
  await logAuditEvent(
    job.account_id,
    "redesign_built",
    `Redesign mockup built for "${businessName}"`,
    null,
    estimatedCostUsd,
  );
  await maybeNotifyCampaignReady(campaignBusinessId, job.account_id);
}

async function processCreateBookingLink(job: JobRow) {
  const payload = JSON.parse(job.payload || "{}");
  const campaignBusinessId = Number(payload.campaign_business_id);
  if (!campaignBusinessId) {
    throw new Error(
      `create_booking_link job ${job.id} has no campaign_business_id in its payload`,
    );
  }
  await assertCampaignBusinessOwnedBy(campaignBusinessId, job.account_id);

  if (
    !(await beginJob(job, async (tx) => {
      await tx
        .prepare(
          "UPDATE vis_campaign_businesses SET booking_status='running', booking_error=NULL, updated_at=now()::text WHERE id = ?",
        )
        .run(campaignBusinessId);
    }))
  )
    return;

  const { bookingLink, eventTypeName, estimatedCostUsd } =
    await createBookingLink(job.account_id);

  const completed = await finishJob(
    db,
    job,
    { estimated_cost_usd: estimatedCostUsd },
    async (tx) => {
      await tx
        .prepare(
          "UPDATE vis_campaign_businesses SET booking_status='ready', booking_error=NULL, booking_link=?, booking_event_type=?, updated_at=now()::text WHERE id = ?",
        )
        .run(bookingLink, eventTypeName, campaignBusinessId);
    },
  );

  if (!completed) return;
  const businessName = await campaignBusinessName(campaignBusinessId).catch(
    () => `campaign business ${campaignBusinessId}`,
  );
  await logAuditEvent(
    job.account_id,
    "booking_link_created",
    `Booking link created for "${businessName}"`,
    null,
    estimatedCostUsd,
  );
  await maybeNotifyCampaignReady(campaignBusinessId, job.account_id);
}

async function maybeNotifyCampaignReady(
  campaignBusinessId: number,
  accountId: number,
) {
  const row = (await db
    .prepare(
      `SELECT c.id AS campaign_id, c.name AS campaign_name,
              COUNT(all_cb.id)::int AS total,
              COALESCE(SUM(CASE WHEN all_cb.redesign_status IN ('pending', 'running')
                                  OR all_cb.booking_status IN ('pending', 'running')
                                THEN 1 ELSE 0 END), 0)::int AS in_flight
       FROM vis_campaign_businesses target_cb
       JOIN vis_campaigns c ON c.id = target_cb.campaign_id
       JOIN vis_campaign_businesses all_cb ON all_cb.campaign_id = c.id
       WHERE target_cb.id = ? AND c.account_id = ?
       GROUP BY c.id, c.name`,
    )
    .get(campaignBusinessId, accountId)) as
    | {
        campaign_id: number;
        campaign_name: string;
        total: number;
        in_flight: number;
      }
    | undefined;

  if (!row || row.in_flight > 0) return;

  await sendAccountPushNotification(accountId, {
    title: `Campaign ready: ${row.campaign_name}`,
    body: `All homepage redesign mockups and booking links (${row.total} prospect${row.total === 1 ? "" : "s"}) are ready.`,
    url: `/app/campaigns/${row.campaign_id}`,
    tag: `vs-campaign-${row.campaign_id}`,
  });
}

async function campaignBusinessName(
  campaignBusinessId: number,
): Promise<string> {
  const row = (await db
    .prepare(
      `SELECT b.name FROM vis_businesses b
       JOIN vis_campaign_businesses cb ON cb.business_id = b.id
       WHERE cb.id = ?`,
    )
    .get(campaignBusinessId)) as { name: string } | undefined;
  return row?.name ?? `campaign business ${campaignBusinessId}`;
}

// `expected` marks a failure the account itself can fix or that a spending
// guard caused on purpose (no Calendly connection, an audit at its budget).
// Those are shown to the account as usual but do not alert the operator.
async function failJob(
  job: JobRow,
  message: string,
  permanent = false,
  expected = false,
) {
  const payload = (() => {
    try {
      return JSON.parse(job.payload || "{}");
    } catch {
      return {};
    }
  })();
  const auditId = Number(payload.audit_id) || null;
  const campaignBusinessId = Number(payload.campaign_business_id) || null;

  const ended = await db.transaction(async (tx) => {
    const current = await tx
      .prepare("SELECT status, attempts FROM vis_jobs WHERE id = ? FOR UPDATE")
      .get(job.id);
    if (
      !current ||
      current.status !== "running" ||
      current.attempts !== job.attempts
    )
      return false;
    if (permanent || job.attempts >= MAX_ATTEMPTS) {
      await tx
        .prepare(
          "UPDATE vis_jobs SET status='error', reserved_usd=0, result=?, updated_at=now()::text WHERE id = ? AND status='running' AND attempts = ?",
        )
        .run(message, job.id, job.attempts);
      if (job.type === "run_audit" && auditId) {
        await tx
          .prepare(
            "UPDATE vis_audits SET status='error', error=?, updated_at=now()::text WHERE id = ?",
          )
          .run(message, auditId);
      }
      // A single business permanently failing doesn't fail the whole audit: the
      // rest finish, and finalization is checked once this transaction commits.
      if (job.type === "build_redesign" && campaignBusinessId) {
        await tx
          .prepare(
            "UPDATE vis_campaign_businesses SET redesign_status='error', redesign_error=?, updated_at=now()::text WHERE id = ? AND account_id = ?",
          )
          .run(message, campaignBusinessId, job.account_id);
      }
      if (job.type === "create_booking_link" && campaignBusinessId) {
        await tx
          .prepare(
            "UPDATE vis_campaign_businesses SET booking_status='error', booking_error=?, updated_at=now()::text WHERE id = ? AND account_id = ?",
          )
          .run(message, campaignBusinessId, job.account_id);
      }
      return true;
    }
    // Leave pending (not running) so the next claim retries it.
    await tx
      .prepare(
        "UPDATE vis_jobs SET status='pending', result=?, updated_at=now()::text WHERE id = ? AND status='running' AND attempts = ?",
      )
      .run(message, job.id, job.attempts);
    return false;
  });
  if (job.type === "audit_business" && auditId && (permanent || job.attempts >= MAX_ATTEMPTS))
    await maybeFinalizeAudit(auditId);
  // Only once the job has ended in `error` for good, and only by the attempt
  // that ended it.
  if (!ended) return;
  if (!expected) await alertJobFailed(job, message);
  if (job.type === "run_audit" && auditId)
    await notifyAuditFailed(auditId, job.account_id);
}

// The account hears about a finished audit; it should hear about one that
// could not finish too, instead of finding out by checking back.
async function notifyAuditFailed(auditId: number, accountId: number) {
  try {
    const audit = (await db
      .prepare("SELECT query FROM vis_audits WHERE id = ? AND account_id = ?")
      .get(auditId, accountId)) as { query: string } | undefined;
    if (!audit) return;
    await sendAccountPushNotification(accountId, {
      title: `Audit couldn't finish: ${audit.query}`,
      body: "Open the audit to see what went wrong.",
      url: `/app/audit/${auditId}`,
      tag: `vs-audit-${auditId}`,
    });
  } catch {
    console.error("Audit failure notification failed", { auditId });
  }
}

// Deliberately processes at most one job per invocation, not a loop. A
// single audit_business job (2 sequential Claude calls with web_search/
// web_fetch tool loops) can itself take up to ~3 minutes, so a second job
// started in the same invocation risks being killed by the function-duration
// limit. Concurrency comes from separate invocations instead: the route
// wakes further runs while claimable work remains (lib/engine/dispatch.ts),
// and the daily cron picks up anything left pending or stale.
export async function runWorkerLoop(): Promise<{ processed: number }> {
  const unfinished = await db
    .prepare(
      `SELECT id FROM vis_audits a WHERE status = 'running'
    AND EXISTS (SELECT 1 FROM vis_jobs j WHERE (j.payload::json->>'audit_id')::bigint = a.id AND j.type = 'audit_business')
    AND NOT EXISTS (SELECT 1 FROM vis_jobs j WHERE (j.payload::json->>'audit_id')::bigint = a.id AND j.status IN ('pending','running')) LIMIT 10`,
    )
    .all();
  for (const audit of unfinished) {
    try {
      await maybeFinalizeAudit(audit.id);
    } catch {
      console.error("Audit finalization failed", { auditId: audit.id });
    }
  }
  const job = await claimJob();
  if (!job) return { processed: 0 };

  try {
    // Do not spend on a reclaimed job that has exhausted the provider retry cap.
    if (job.attempts > MAX_ATTEMPTS) {
      await failJob(job, "Provider retry limit reached", true);
      return { processed: 0 };
    }
    if (job.type === "run_audit" || job.type === "audit_business") {
      const auditId = Number(JSON.parse(job.payload).audit_id);
      const usage = await db.prepare(`SELECT COALESCE(SUM(
        CASE WHEN status='done' THEN COALESCE((result::json->>'estimated_cost_usd')::numeric,0) ELSE 0 END
      ),0) AS spent FROM vis_jobs WHERE account_id=? AND type IN ('run_audit','audit_business')
        AND (payload::json->>'audit_id')::bigint=?`).get(job.account_id,auditId);
      if (!usage) throw new Error("Cannot verify audit usage budget");
      if (Number(usage.spent) >= AUDIT_COMPLETED_USAGE_BUDGET_USD) {
        await failJob(job, "Audit completed-usage budget reached ($5); remaining research stopped", true, true);
        return { processed: 0 };
      }
    }
    if (job.type === "run_audit") {
      await processRunAudit(job);
    } else if (job.type === "audit_business") {
      await processAuditBusiness(job);
    } else if (job.type === "build_redesign") {
      await processBuildRedesign(job);
    } else if (job.type === "create_booking_link") {
      await processCreateBookingLink(job);
    } else {
      await failJob(job, `Unknown job type: ${job.type}`);
      return { processed: 0 };
    }
    return { processed: 1 };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const permanent = err instanceof PermanentJobError;
    await failJob(job, message, permanent, permanent);
    return { processed: 0 };
  }
}
