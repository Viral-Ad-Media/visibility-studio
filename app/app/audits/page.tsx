import { SearchCheck } from "lucide-react";
import AutoRefresh from "@/components/AutoRefresh";
import AuditsList, { type AuditListItem } from "@/components/AuditsList";
import NewAuditModal from "@/components/NewAuditModal";
import Pagination from "@/components/Pagination";
import db, { type Audit } from "@/lib/db";
import { PAGE_SIZE, pageNumber } from "@/lib/pagination";

export const dynamic = "force-dynamic";

type SummaryStats = {
  total_audits: number;
  ready_audits: number;
  active_audits: number;
  total_businesses: number;
  high_priority: number;
  verified_emails: number;
  outreach_drafts: number;
  avg_opportunity: number | null;
};

export default async function AuditsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; new?: string }>;
}) {
  const sp = await searchParams;
  const page = pageNumber(sp.page);
  const offset = (page - 1) * PAGE_SIZE;
  const openNewModal = sp.new === "1";

  const [audits, auditSummary, bizSummary] = await Promise.all([
    db
      .prepare("SELECT * FROM vis_audits ORDER BY id DESC LIMIT 51 OFFSET ?")
      .all(offset) as Promise<Audit[]>,
    db
      .prepare(
        `SELECT COUNT(*)::int AS total_audits,
                COALESCE(SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END), 0)::int AS ready_audits,
                COALESCE(SUM(CASE WHEN status IN ('queued', 'running') THEN 1 ELSE 0 END), 0)::int AS active_audits
         FROM vis_audits`,
      )
      .get() as Promise<
      Pick<SummaryStats, "total_audits" | "ready_audits" | "active_audits">
    >,
    db
      .prepare(
        `SELECT COUNT(*)::int AS total_businesses,
                COALESCE(SUM(CASE WHEN priority = 'High' THEN 1 ELSE 0 END), 0)::int AS high_priority,
                COALESCE(SUM(CASE WHEN email IS NOT NULL AND email != 'not found' THEN 1 ELSE 0 END), 0)::int AS verified_emails,
                COALESCE(SUM(CASE WHEN outreach_email IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS outreach_drafts,
                ROUND(AVG(opportunity_score))::int AS avg_opportunity
         FROM vis_businesses`,
      )
      .get() as Promise<
      Pick<
        SummaryStats,
        | "total_businesses"
        | "high_priority"
        | "verified_emails"
        | "outreach_drafts"
        | "avg_opportunity"
      >
    >,
  ]);

  const hasMore = audits.length > PAGE_SIZE;
  audits.splice(PAGE_SIZE);
  const auditIds = audits.map((a) => a.id);

  const [counts, campaigns, costs] =
    auditIds.length === 0
      ? [[], [], []]
      : await Promise.all([
          db
            .prepare(
              `SELECT audit_id,
                      COUNT(*)::int AS total,
                      COALESCE(SUM(CASE WHEN priority = 'High' THEN 1 ELSE 0 END), 0)::int AS high,
                      COALESCE(SUM(CASE WHEN email IS NOT NULL AND email != 'not found' THEN 1 ELSE 0 END), 0)::int AS emails,
                      COALESCE(SUM(CASE WHEN outreach_email IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS outreach
               FROM vis_businesses
               WHERE audit_id = ANY(?)
               GROUP BY audit_id`,
            )
            .all([auditIds]) as Promise<
            {
              audit_id: number;
              total: number;
              high: number;
              emails: number;
              outreach: number;
            }[]
          >,
          db
            .prepare(
              `SELECT audit_id, COUNT(*)::int AS campaigns_count
               FROM vis_campaigns
               WHERE audit_id = ANY(?)
               GROUP BY audit_id`,
            )
            .all([auditIds]) as Promise<
            { audit_id: number; campaigns_count: number }[]
          >,
          db
            .prepare(
              `SELECT (payload::json->>'audit_id')::bigint AS audit_id,
                      SUM(COALESCE((result::json->>'estimated_cost_usd')::numeric, 0)) AS cost
               FROM vis_jobs
               WHERE type IN ('run_audit', 'audit_business')
                 AND status = 'done'
                 AND result LIKE '{%'
                 AND (payload::json->>'audit_id')::bigint = ANY(?)
               GROUP BY 1`,
            )
            .all([auditIds]) as Promise<{ audit_id: number; cost: number }[]>,
        ]);

  const byAudit = new Map(counts.map((c) => [c.audit_id, c]));
  const campaignsByAudit = new Map(
    campaigns.map((c) => [c.audit_id, c.campaigns_count]),
  );
  const costByAudit = new Map(costs.map((c) => [c.audit_id, Number(c.cost)]));

  const items: AuditListItem[] = audits.map((a) => {
    const c = byAudit.get(a.id);
    return {
      id: a.id,
      query: a.query,
      category: a.category,
      location: a.location,
      target_count: a.target_count,
      status: a.status,
      error: a.error,
      created_at: a.created_at,
      total_businesses: c?.total ?? 0,
      high_priority: c?.high ?? 0,
      emails_found: c?.emails ?? 0,
      outreach_drafts: c?.outreach ?? 0,
      campaigns_count: campaignsByAudit.get(a.id) ?? 0,
      cost_usd: costByAudit.get(a.id) ?? 0,
    };
  });

  const totalAudits = auditSummary?.total_audits ?? 0;
  const totalBusinesses = bizSummary?.total_businesses ?? 0;
  const highPriority = bizSummary?.high_priority ?? 0;
  const highPct =
    totalBusinesses > 0 ? Math.round((highPriority / totalBusinesses) * 100) : 0;

  return (
    <div className="w-full space-y-6">
      {audits.some((a) => ["queued", "running"].includes(a.status)) && (
        <AutoRefresh />
      )}

      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Audits</h1>
          <p className="text-sm text-slate-500 mt-1">
            Discover local businesses by niche and city, score their visibility
            gaps, and turn top opportunities into outreach campaigns.
          </p>
        </div>
        <div className="shrink-0">
          <NewAuditModal defaultOpen={openNewModal} />
        </div>
      </div>

      {/* Workspace Audit Yield Strip */}
      {totalAudits > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="card p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Audits run
            </div>
            <div className="mt-1.5 text-2xl font-bold text-slate-100 tabular">
              {totalAudits}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {auditSummary?.active_audits ? (
                <span className="text-cyan-400">
                  {auditSummary.active_audits} in progress
                </span>
              ) : (
                <span>{auditSummary?.ready_audits ?? 0} completed</span>
              )}
            </div>
          </div>

          <div className="card p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Prospects scored
            </div>
            <div className="mt-1.5 text-2xl font-bold text-slate-100 tabular">
              {totalBusinesses}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {bizSummary?.avg_opportunity != null
                ? `Avg opportunity ${bizSummary.avg_opportunity}/100`
                : "Across all niches"}
            </div>
          </div>

          <div className="card p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              High priority
            </div>
            <div className="mt-1.5 text-2xl font-bold text-rose-400 tabular">
              {highPriority}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {totalBusinesses > 0
                ? `${highPct}% of scored businesses`
                : "Weakest local websites"}
            </div>
          </div>

          <div className="card p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Reachable contacts
            </div>
            <div className="mt-1.5 text-2xl font-bold text-slate-100 tabular">
              {bizSummary?.verified_emails ?? 0}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {bizSummary?.outreach_drafts ?? 0} outreach drafts ready
            </div>
          </div>
        </div>
      )}

      {/* Empty State or Interactive List */}
      {audits.length === 0 && page === 1 ? (
        <div className="card p-10 sm:p-12 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-ink-700 bg-ink-800">
            <SearchCheck className="h-5 w-5 text-indigo-400" />
          </div>
          <h2 className="text-base font-semibold text-slate-100 mb-1.5">
            No audits yet
          </h2>
          <p className="mx-auto max-w-md text-sm text-slate-400 mb-6">
            Launch your first visibility audit with a niche and a city — the
            engine discovers local businesses, scores their websites, finds
            public emails, and drafts outreach automatically.
          </p>
          <NewAuditModal
            defaultOpen={openNewModal}
            triggerLabel="Queue your first audit"
          />
        </div>
      ) : (
        <>
          <AuditsList audits={items} />
          <Pagination page={page} hasMore={hasMore} path="/app/audits" />
        </>
      )}
    </div>
  );
}
