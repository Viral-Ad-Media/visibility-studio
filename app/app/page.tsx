import Link from "next/link";
import {
  Activity,
  ArrowRight,
  CalendarCheck2,
  CheckCircle2,
  Flame,
  History,
  MailCheck,
  Megaphone,
  SearchCheck,
  Send,
  Users,
} from "lucide-react";
import AutoRefresh from "@/components/AutoRefresh";
import NewAuditModal from "@/components/NewAuditModal";
import StatusBadge from "@/components/StatusBadge";
import { buttonVariants } from "@/components/ui/button";
import db from "@/lib/db";

export const dynamic = "force-dynamic";

type AuditCountsRow = {
  total_audits: number;
  ready_audits: number;
  active_audits: number;
  error_audits: number;
};

type BizCountsRow = {
  total_businesses: number;
  high_priority: number;
  emails_found: number;
  drafts_ready: number;
  avg_opportunity: number | null;
};

type CampaignCountsRow = {
  total_campaigns: number;
  campaign_leads: number;
  mockups_ready: number;
  links_ready: number;
  sent_or_beyond: number;
  engaged: number;
  booked_or_won: number;
  in_flight_assets: number;
};

type JobCountsRow = {
  active_jobs: number;
  running_jobs: number;
  total_spend_usd: number;
};

type RecentAuditRow = {
  id: number;
  query: string;
  category: string;
  location: string;
  target_count: number;
  status: "queued" | "running" | "ready" | "error";
  created_at: string;
  total_businesses: number;
  high_priority: number;
  emails_found: number;
};

type RecentCampaignRow = {
  id: number;
  name: string;
  created_at: string;
  audit_query: string | null;
  total: number;
  mockups_ready: number;
  links_ready: number;
  conversions: number;
  in_flight: number;
};

type ActivityRow = {
  id: number;
  action: string;
  description: string;
  cost_usd: string | number | null;
  created_at: string;
};

export default async function OverviewPage() {
  const [
    auditStats,
    bizStats,
    campaignStats,
    jobStats,
    recentAudits,
    recentCampaigns,
    recentActivity,
    calendly,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*)::int AS total_audits,
                COALESCE(SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END), 0)::int AS ready_audits,
                COALESCE(SUM(CASE WHEN status IN ('queued', 'running') THEN 1 ELSE 0 END), 0)::int AS active_audits,
                COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0)::int AS error_audits
         FROM vis_audits`,
      )
      .get() as Promise<AuditCountsRow>,
    db
      .prepare(
        `SELECT COUNT(*)::int AS total_businesses,
                COALESCE(SUM(CASE WHEN priority = 'High' THEN 1 ELSE 0 END), 0)::int AS high_priority,
                COALESCE(SUM(CASE WHEN email IS NOT NULL AND email != 'not found' THEN 1 ELSE 0 END), 0)::int AS emails_found,
                COALESCE(SUM(CASE WHEN outreach_email IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS drafts_ready,
                ROUND(AVG(opportunity_score)::numeric, 1)::float8 AS avg_opportunity
         FROM vis_businesses`,
      )
      .get() as Promise<BizCountsRow>,
    db
      .prepare(
        `SELECT (SELECT COUNT(*)::int FROM vis_campaigns) AS total_campaigns,
                COUNT(*)::int AS campaign_leads,
                COALESCE(SUM(CASE WHEN redesign_status = 'ready' THEN 1 ELSE 0 END), 0)::int AS mockups_ready,
                COALESCE(SUM(CASE WHEN booking_status = 'ready' THEN 1 ELSE 0 END), 0)::int AS links_ready,
                COALESCE(SUM(CASE WHEN stage IN ('Sent', 'Replied', 'Booked', 'Won') THEN 1 ELSE 0 END), 0)::int AS sent_or_beyond,
                COALESCE(SUM(CASE WHEN stage IN ('Replied', 'Booked', 'Won') THEN 1 ELSE 0 END), 0)::int AS engaged,
                COALESCE(SUM(CASE WHEN stage IN ('Booked', 'Won') THEN 1 ELSE 0 END), 0)::int AS booked_or_won,
                COALESCE(SUM(CASE WHEN redesign_status IN ('pending', 'running') OR booking_status IN ('pending', 'running') THEN 1 ELSE 0 END), 0)::int AS in_flight_assets
         FROM vis_campaign_businesses`,
      )
      .get() as Promise<CampaignCountsRow>,
    db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN status IN ('pending', 'running') THEN 1 ELSE 0 END), 0)::int AS active_jobs,
                COALESCE(SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END), 0)::int AS running_jobs,
                COALESCE(SUM(CASE WHEN status = 'done' AND result LIKE '{%' THEN COALESCE((result::json->>'estimated_cost_usd')::numeric, 0) ELSE 0 END), 0)::float8 AS total_spend_usd
         FROM vis_jobs`,
      )
      .get() as Promise<JobCountsRow>,
    db
      .prepare(
        `SELECT a.id, a.query, a.category, a.location, a.target_count, a.status, a.created_at,
                COUNT(b.id)::int AS total_businesses,
                COALESCE(SUM(CASE WHEN b.priority = 'High' THEN 1 ELSE 0 END), 0)::int AS high_priority,
                COALESCE(SUM(CASE WHEN b.email IS NOT NULL AND b.email != 'not found' THEN 1 ELSE 0 END), 0)::int AS emails_found
         FROM vis_audits a
         LEFT JOIN vis_businesses b ON b.audit_id = a.id
         GROUP BY a.id
         ORDER BY a.id DESC
         LIMIT 5`,
      )
      .all() as Promise<RecentAuditRow[]>,
    db
      .prepare(
        `SELECT c.id, c.name, c.created_at, a.query AS audit_query,
                COUNT(cb.id)::int AS total,
                COALESCE(SUM(CASE WHEN cb.redesign_status = 'ready' THEN 1 ELSE 0 END), 0)::int AS mockups_ready,
                COALESCE(SUM(CASE WHEN cb.booking_status = 'ready' THEN 1 ELSE 0 END), 0)::int AS links_ready,
                COALESCE(SUM(CASE WHEN cb.stage IN ('Booked', 'Won') THEN 1 ELSE 0 END), 0)::int AS conversions,
                COALESCE(SUM(CASE WHEN cb.redesign_status IN ('pending', 'running') OR cb.booking_status IN ('pending', 'running') THEN 1 ELSE 0 END), 0)::int AS in_flight
         FROM vis_campaigns c
         LEFT JOIN vis_campaign_businesses cb ON cb.campaign_id = c.id
         LEFT JOIN vis_audits a ON a.id = c.audit_id
         GROUP BY c.id, a.query
         ORDER BY c.id DESC
         LIMIT 4`,
      )
      .all() as Promise<RecentCampaignRow[]>,
    db
      .prepare(
        `SELECT id, action, description, cost_usd, created_at
         FROM vis_audit_log
         ORDER BY id DESC
         LIMIT 6`,
      )
      .all()
      .catch(() => []) as Promise<ActivityRow[]>,
    db
      .prepare(
        `SELECT calendly_name FROM vis_calendly_connections LIMIT 1`,
      )
      .get()
      .catch(() => undefined) as Promise<{ calendly_name: string | null } | undefined>,
  ]);

  const activeAudits = auditStats?.active_audits ?? 0;
  const activeJobs = jobStats?.active_jobs ?? 0;
  const inFlightAssets = campaignStats?.in_flight_assets ?? 0;
  const hasActiveWork = activeAudits > 0 || activeJobs > 0 || inFlightAssets > 0;

  const totalBusinesses = bizStats?.total_businesses ?? 0;
  const highPriority = bizStats?.high_priority ?? 0;
  const emailsFound = bizStats?.emails_found ?? 0;
  const draftsReady = bizStats?.drafts_ready ?? 0;
  const campaignLeads = campaignStats?.campaign_leads ?? 0;
  const bookedOrWon = campaignStats?.booked_or_won ?? 0;

  const funnelDenom = Math.max(totalBusinesses, 1);
  const funnelStages = [
    {
      label: "Businesses audited",
      count: totalBusinesses,
      pct: totalBusinesses > 0 ? 100 : 0,
      barClass: "bg-indigo-400",
      href: "/app/audits",
    },
    {
      label: "High-priority gaps",
      count: highPriority,
      pct: Math.round((highPriority / funnelDenom) * 100),
      barClass: "bg-rose-400",
      href: "/app/audits",
    },
    {
      label: "Verified public emails",
      count: emailsFound,
      pct: Math.round((emailsFound / funnelDenom) * 100),
      barClass: "bg-cyan-400",
      href: "/app/contacts",
    },
    {
      label: "Outreach drafts ready",
      count: draftsReady,
      pct: Math.round((draftsReady / funnelDenom) * 100),
      barClass: "bg-indigo-300",
      href: "/app/emails",
    },
    {
      label: "Added to campaigns",
      count: campaignLeads,
      pct: Math.round((campaignLeads / funnelDenom) * 100),
      barClass: "bg-amber-400",
      href: "/app/campaigns",
    },
    {
      label: "Booked or won",
      count: bookedOrWon,
      pct: Math.round((bookedOrWon / funnelDenom) * 100),
      barClass: "bg-emerald-400",
      href: "/app/campaigns",
    },
  ];

  return (
    <div className="w-full space-y-6">
      {hasActiveWork && <AutoRefresh />}

      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-slate-100">Overview</h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums ${
                hasActiveWork
                  ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-400"
                  : "border-ink-700 bg-ink-900 text-slate-400"
              }`}
            >
              <span
                aria-hidden
                className={`h-1.5 w-1.5 rounded-full ${
                  hasActiveWork ? "bg-cyan-400" : "bg-emerald-400"
                }`}
              />
              {hasActiveWork
                ? activeJobs > 0
                  ? `${activeJobs} job${activeJobs === 1 ? "" : "s"} in progress`
                  : "In progress"
                : "Up to date"}
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Live snapshot of your visibility audits, reachable prospects,
            campaign mockups, and outbound pipeline.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/app/audits"
            className={buttonVariants({ variant: "outline" })}
          >
            All audits
          </Link>
          <NewAuditModal />
        </div>
      </div>

      {/* Progress banner while work is running */}
      {hasActiveWork && (
        <div
          role="status"
          className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-center gap-2.5 text-sm text-slate-200">
            <Activity className="h-4 w-4 text-cyan-400 shrink-0" />
            <span>
              {activeAudits > 0 && (
                <>
                  <strong className="font-semibold text-slate-100 tabular-nums">
                    {activeAudits}
                  </strong>{" "}
                  audit{activeAudits === 1 ? "" : "s"} researching businesses
                </>
              )}
              {activeAudits > 0 && inFlightAssets > 0 && " · "}
              {inFlightAssets > 0 && (
                <>
                  <strong className="font-semibold text-slate-100 tabular-nums">
                    {inFlightAssets}
                  </strong>{" "}
                  campaign mockup/booking asset
                  {inFlightAssets === 1 ? "" : "s"} generating
                </>
              )}
              {activeAudits === 0 && inFlightAssets === 0 && (
                <>
                  <strong className="font-semibold text-slate-100 tabular-nums">
                    {activeJobs}
                  </strong>{" "}
                  job{activeJobs === 1 ? "" : "s"} queued
                </>
              )}
              . Results show up here as they finish.
            </span>
          </div>
          <Link
            href={activeAudits > 0 ? "/app/audits" : "/app/campaigns"}
            className="text-xs font-medium text-cyan-400 hover:underline shrink-0"
          >
            Inspect live progress &rarr;
          </Link>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Link
          href="/app/audits"
          className="card p-5 hover:border-ink-600 hover:bg-ink-800/40 transition-colors duration-150 group"
        >
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Audits &amp; discovery</span>
            <SearchCheck className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-slate-100 tabular">
              {auditStats?.total_audits ?? 0}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              ({totalBusinesses} businesses)
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
            <span>
              {auditStats?.ready_audits ?? 0} ready
              {auditStats?.error_audits
                ? ` · ${auditStats.error_audits} failed`
                : ""}
            </span>
            <span className="text-indigo-400 motion-safe:group-hover:translate-x-0.5 transition-transform duration-150">
              &rarr;
            </span>
          </div>
        </Link>

        <Link
          href="/app/audits"
          className="card p-5 hover:border-ink-600 hover:bg-ink-800/40 transition-colors duration-150 group"
        >
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>High-priority leads</span>
            <Flame className="h-4 w-4 text-rose-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-rose-400 tabular">
              {highPriority}
            </span>
            {bizStats?.avg_opportunity != null && (
              <span className="text-xs text-slate-500 tabular-nums">
                avg opportunity {Number(bizStats.avg_opportunity).toFixed(1)}/5
              </span>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
            <span>Strongest website &amp; SEO gaps</span>
            <span className="text-indigo-400 motion-safe:group-hover:translate-x-0.5 transition-transform duration-150">
              &rarr;
            </span>
          </div>
        </Link>

        <Link
          href="/app/emails"
          className="card p-5 hover:border-ink-600 hover:bg-ink-800/40 transition-colors duration-150 group"
        >
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Contacts &amp; drafts</span>
            <MailCheck className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-slate-100 tabular">
              {emailsFound}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              emails found
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
            <span className="tabular-nums">
              {draftsReady} outreach draft{draftsReady === 1 ? "" : "s"} ready to
              send
            </span>
            <span className="text-indigo-400 motion-safe:group-hover:translate-x-0.5 transition-transform duration-150">
              &rarr;
            </span>
          </div>
        </Link>

        <Link
          href="/app/campaigns"
          className="card p-5 hover:border-ink-600 hover:bg-ink-800/40 transition-colors duration-150 group"
        >
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-500">
            <span>Campaigns &amp; wins</span>
            <Megaphone className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-slate-100 tabular">
              {campaignStats?.total_campaigns ?? 0}
            </span>
            <span className="text-xs text-emerald-400 font-medium tabular-nums">
              {bookedOrWon} booked/won
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-slate-400 tabular-nums">
            <span>
              {campaignStats?.mockups_ready ?? 0} mockups ·{" "}
              {campaignStats?.links_ready ?? 0} booking links
            </span>
            <span className="text-indigo-400 motion-safe:group-hover:translate-x-0.5 transition-transform duration-150">
              &rarr;
            </span>
          </div>
        </Link>
      </div>

      {/* Main Two-Column Content */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column (7/12): Pipeline Yield Funnel + Recent Audits */}
        <div className="xl:col-span-7 space-y-6">
          {/* Pipeline Conversion Funnel */}
          <section className="card p-5 sm:p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Outbound pipeline yield
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  How discovered businesses progress from visibility audit to
                  booked calls.
                </p>
              </div>
              {(jobStats?.total_spend_usd ?? 0) > 0 && (
                <span
                  className="text-xs font-mono text-slate-400 tabular-nums shrink-0"
                  title="Estimated cost of all audits and campaigns so far"
                >
                  ~${jobStats.total_spend_usd.toFixed(2)} spent
                </span>
              )}
            </div>

            <div className="space-y-3">
              {funnelStages.map((stage) => (
                <Link
                  key={stage.label}
                  href={stage.href}
                  className="group block rounded-lg px-2.5 py-2 -mx-2.5 hover:bg-ink-800/50 transition-colors duration-150"
                >
                  <div className="flex items-center justify-between gap-3 text-xs mb-1.5">
                    <span className="font-medium text-slate-300 group-hover:text-slate-100 transition-colors duration-150">
                      {stage.label}
                    </span>
                    <span className="tabular text-slate-200 font-semibold">
                      {stage.count}{" "}
                      <span className="text-slate-500 font-normal">
                        ({stage.pct}%)
                      </span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-ink-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${stage.barClass}`}
                      style={{
                        width:
                          stage.count > 0 ? `${Math.max(3, stage.pct)}%` : "0%",
                      }}
                    />
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* Recent Audits */}
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-ink-800">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Recent audits
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Latest local-business discovery &amp; scoring batches.
                </p>
              </div>
              <Link
                href="/app/audits"
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:underline shrink-0"
              >
                View all
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {recentAudits.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm text-slate-300 font-medium mb-1">
                  No audits queued yet
                </p>
                <p className="text-xs text-slate-500 mb-4 max-w-sm mx-auto">
                  Start with any local niche and city to populate your prospect
                  pipeline.
                </p>
                <NewAuditModal triggerLabel="Queue your first audit" size="sm" />
              </div>
            ) : (
              <div className="divide-y divide-ink-800">
                {recentAudits.map((a) => (
                  <Link
                    key={a.id}
                    href={`/app/audit/${a.id}`}
                    className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between px-5 py-3.5 hover:bg-ink-800/45 transition-colors duration-150"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-100 truncate">
                        {a.query}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {a.total_businesses}/{a.target_count} audited ·{" "}
                        <span
                          className={
                            a.high_priority > 0 ? "text-rose-400" : undefined
                          }
                        >
                          {a.high_priority} high prio
                        </span>{" "}
                        · {a.emails_found} emails · {a.created_at.slice(0, 10)}
                      </div>
                    </div>
                    <StatusBadge status={a.status} className="self-start sm:self-auto" />
                  </Link>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column (5/12): Recent Campaigns + Quick Shortcuts + Activity */}
        <div className="xl:col-span-5 space-y-6">
          {/* Quick Actions & Setup Readiness */}
          <section className="card p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-100">
              Workspace shortcuts
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <Link
                href="/app/emails"
                className="flex items-center justify-between gap-2 rounded-xl border border-ink-700 bg-ink-950/50 hover:bg-ink-800/70 px-3.5 py-2.5 text-xs text-slate-200 transition-colors duration-150"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <Send className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                  Outreach queue
                </span>
                <span className="tabular font-semibold text-slate-400">
                  {draftsReady}
                </span>
              </Link>

              <Link
                href="/app/contacts"
                className="flex items-center justify-between gap-2 rounded-xl border border-ink-700 bg-ink-950/50 hover:bg-ink-800/70 px-3.5 py-2.5 text-xs text-slate-200 transition-colors duration-150"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <Users className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                  CRM contacts
                </span>
                <span className="tabular font-semibold text-slate-400">
                  {emailsFound}
                </span>
              </Link>
            </div>

            <Link
              href="/app/settings?tab=integrations"
              className="flex items-center justify-between gap-3 rounded-xl border border-ink-700 bg-ink-950/50 hover:bg-ink-800/70 px-3.5 py-2.5 text-xs transition-colors duration-150"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <CalendarCheck2
                  className={`h-4 w-4 shrink-0 ${
                    calendly ? "text-emerald-400" : "text-amber-400"
                  }`}
                />
                <span className="truncate text-slate-200 font-medium">
                  {calendly
                    ? `Calendly connected${
                        calendly.calendly_name
                          ? ` · ${calendly.calendly_name}`
                          : ""
                      }`
                    : "Connect Calendly for 1-click booking links"}
                </span>
              </span>
              {calendly ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <span className="text-indigo-400 font-medium shrink-0">
                  Set up &rarr;
                </span>
              )}
            </Link>
          </section>

          {/* Recent Campaigns */}
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-ink-800">
              <h2 className="text-base font-semibold text-slate-100">
                Campaigns
              </h2>
              <Link
                href="/app/campaigns"
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:underline shrink-0"
              >
                View all
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {recentCampaigns.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Select prospects inside any ready audit to generate homepage
                redesign mockups and personalized booking links.
              </div>
            ) : (
              <div className="divide-y divide-ink-800">
                {recentCampaigns.map((c) => (
                  <Link
                    key={c.id}
                    href={`/app/campaigns/${c.id}`}
                    className="block px-5 py-3.5 hover:bg-ink-800/45 transition-colors duration-150"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-100 truncate">
                        {c.name}
                      </span>
                      {c.in_flight > 0 ? (
                        <StatusBadge status="running" label="generating" />
                      ) : (
                        <span className="text-xs text-emerald-400 font-medium tabular-nums shrink-0">
                          {c.conversions} booked/won
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums">
                      {c.mockups_ready}/{c.total} mockups · {c.links_ready}/
                      {c.total} links
                      {c.audit_query ? ` · ${c.audit_query}` : ""}
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* Recent Activity Feed */}
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-ink-800">
              <h2 className="text-base font-semibold text-slate-100 inline-flex items-center gap-2">
                <History className="h-4 w-4 text-slate-400" />
                Recent activity
              </h2>
              <Link
                href="/app/audit-trail"
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:underline shrink-0"
              >
                Full log
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {recentActivity.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Audit completions, campaign generations, and workspace updates
                appear here.
              </div>
            ) : (
              <div className="divide-y divide-ink-800">
                {recentActivity.map((item) => {
                  const cost = Number(item.cost_usd);
                  return (
                    <div key={item.id} className="px-5 py-3 space-y-1">
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {item.description}
                      </p>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                        <span>{item.created_at.slice(0, 16).replace("T", " ")}</span>
                        {cost > 0 && (
                          <span className="font-mono text-indigo-400">
                            ~${cost.toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
