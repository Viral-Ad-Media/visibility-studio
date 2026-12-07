import Pagination from "@/components/Pagination";
import { pageNumber, PAGE_SIZE } from "@/lib/pagination";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  ShieldAlert,
  Users,
  Rocket,
  DollarSign,
  AlertTriangle,
  BellRing,
  Clock,
  UserCheck,
} from "lucide-react";
import { requireUser } from "@/lib/auth";
import { serviceDb } from "@/lib/db";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { checkQueueHealth, listOperatorAlerts } from "@/lib/alerts";
import { logout } from "@/app/(auth)/actions";
import { resolveAlert } from "./actions";

export const dynamic = "force-dynamic";

type SignupProtection = {
  trials_24h: number;
  free_credit_24h: number;
  daily_free_credit_usd: number | null;
  trials_per_network: number | null;
  network_window_days: number | null;
};

const ALERT_KIND_LABELS: Record<string, string> = {
  job: "Job",
  provider: "Provider",
  queue: "Queue",
  signup: "Sign-up",
};

type Stats = {
  total_accounts: number;
  accounts_with_access: number;
  accounts_on_trial: number;
  jobs_pending: number;
  jobs_running: number;
  jobs_error: number;
  total_credit_balance: number;
  total_estimated_spend: number;
};

type AccountRow = {
  id: number;
  name: string;
  created_at: Date | string;
  access_granted: boolean;
  trial_ends_at: Date | string | null;
  member_count: number;
  audit_count: number;
  campaign_count: number;
  credit_balance: number;
};

type ErroredJob = {
  id: number;
  type: string;
  attempts: number;
  result: string | null;
  updated_at: Date | string;
  account_name: string;
};

function formatTimestamp(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const iso = value instanceof Date ? value.toISOString() : String(value);
  return iso.slice(0, 16).replace("T", " ");
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const page = pageNumber((await searchParams).page);
  const user = await requireUser();

  if (!(await isPlatformAdmin(user))) redirect("/app");

  // First, so a queue that has stopped moving is in the list read below.
  await checkQueueHealth();

  const [stats, accounts, erroredJobs, alerts, protection] = await Promise.all([
    serviceDb
      .prepare(
        `SELECT
          (SELECT count(*) FROM vis_accounts) AS total_accounts,
          (SELECT count(*) FROM vis_accounts WHERE access_granted) AS accounts_with_access,
          (SELECT count(*) FROM vis_accounts WHERE NOT access_granted AND trial_ends_at IS NOT NULL AND trial_ends_at > now()) AS accounts_on_trial,
          (SELECT count(*) FROM vis_jobs WHERE status = 'pending') AS jobs_pending,
          (SELECT count(*) FROM vis_jobs WHERE status = 'running') AS jobs_running,
          (SELECT count(*) FROM vis_jobs WHERE status = 'error') AS jobs_error,
          (SELECT COALESCE(SUM(delta_usd), 0) FROM vis_credits_ledger) AS total_credit_balance,
          (SELECT COALESCE(SUM((result::json->>'estimated_cost_usd')::numeric), 0) FROM vis_jobs WHERE status = 'done' AND result LIKE '{%') AS total_estimated_spend`,
      )
      .get() as Promise<Stats>,
    serviceDb
      .prepare(
        `SELECT a.id, a.name, a.created_at, a.access_granted, a.trial_ends_at,
                (SELECT count(*) FROM vis_account_users au WHERE au.account_id = a.id) AS member_count,
                (SELECT count(*) FROM vis_audits WHERE account_id = a.id) AS audit_count,
                (SELECT count(*) FROM vis_campaigns WHERE account_id = a.id) AS campaign_count,
                (SELECT COALESCE(SUM(delta_usd), 0) FROM vis_credits_ledger WHERE account_id = a.id) AS credit_balance
         FROM vis_accounts a
         ORDER BY a.id DESC LIMIT 51 OFFSET ?`,
      )
      .all((page - 1) * PAGE_SIZE) as Promise<AccountRow[]>,
    serviceDb
      .prepare(
        `SELECT j.id, j.type, j.attempts, j.result, j.updated_at, a.name AS account_name
         FROM vis_jobs j
         JOIN vis_accounts a ON a.id = j.account_id
         WHERE j.status = 'error'
         ORDER BY j.updated_at DESC
         LIMIT 20`,
      )
      .all() as Promise<ErroredJob[]>,
    listOperatorAlerts(),
    // Null until the sign-up limits exist in this database.
    serviceDb
      .prepare(
        `SELECT
          (SELECT count(*) FROM vis_trial_claims WHERE claimed_at > now() - interval '24 hours') AS trials_24h,
          (SELECT COALESCE(SUM(delta_usd), 0) FROM vis_credits_ledger
            WHERE (reason = 'trial_starter_credit' OR reason LIKE 'referral\\_reward:%')
              AND created_at::timestamptz > now() - interval '24 hours') AS free_credit_24h,
          l.daily_free_credit_usd, l.trials_per_network, l.network_window_days
         FROM (SELECT 1) one LEFT JOIN vis_private.trial_limits l ON true`,
      )
      .get()
      .catch(() => null) as Promise<SignupProtection | null>,
  ]);

  const hasMore = accounts.length > PAGE_SIZE;
  accounts.splice(PAGE_SIZE);
  return (
    <div className="min-h-screen bg-background px-4 py-10">
      <main className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-rose-400" />
            <div>
              <h1 className="text-2xl font-bold text-slate-100">
                Platform admin
              </h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Cross-tenant view — every account, every job. Not scoped to your
                own account.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/app"
              className="text-sm text-slate-400 hover:text-slate-200"
            >
              Back to app
            </Link>
            <form action={logout}>
              <button className="text-sm text-slate-400 hover:text-slate-200">
                Log out
              </button>
            </form>
          </div>
        </div>

        <section id="alerts" className="mb-6">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-300 mb-2">
            <BellRing className="w-4 h-4 text-rose-400" />
            Alerts
            {alerts.length > 0 && (
              <span className="text-xs px-2 py-0.5 rounded-full border bg-rose-500/10 text-rose-300 border-rose-500/30">
                {alerts.length} open
              </span>
            )}
          </h2>
          {alerts.length === 0 ? (
            <p className="text-sm text-slate-500">
              Nothing needs your attention. Failed jobs, a stalled queue and
              refused trials show up here, and on any device where you have
              turned notifications on.
            </p>
          ) : (
            <ul className="space-y-2">
              {alerts.map((alert) => (
                <li
                  key={alert.id}
                  className="card p-4 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs px-2 py-0.5 rounded-full border bg-slate-500/10 text-slate-300 border-slate-500/30">
                        {ALERT_KIND_LABELS[alert.kind] ?? alert.kind}
                      </span>
                      <span className="text-sm font-medium text-slate-100">
                        {alert.title}
                      </span>
                    </div>
                    {alert.detail && (
                      <p className="mt-1.5 text-xs text-slate-400 break-words">
                        {alert.detail}
                      </p>
                    )}
                    <p className="mt-1.5 text-xs text-slate-500">
                      {alert.occurrences === 1
                        ? "Seen once"
                        : `Seen ${alert.occurrences} times`}
                      {" · last "}
                      {formatTimestamp(alert.last_seen_at)} UTC
                    </p>
                  </div>
                  <form action={resolveAlert}>
                    <input type="hidden" name="id" value={alert.id} />
                    <button className="text-xs px-3 py-1.5 rounded-lg border border-ink-700 text-slate-300 hover:text-slate-100 hover:border-slate-500">
                      Mark resolved
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
          <StatCard icon={Users} label="Accounts" value={stats.total_accounts} />
          <StatCard
            icon={Rocket}
            label="Access / on trial"
            value={`${stats.accounts_with_access} / ${stats.accounts_on_trial}`}
          />
          <StatCard
            icon={DollarSign}
            label="Credit balance (all)"
            value={`$${Number(stats.total_credit_balance).toFixed(2)}`}
          />
          <StatCard
            icon={DollarSign}
            label="Est. spend (all-time)"
            value={`$${Number(stats.total_estimated_spend).toFixed(2)}`}
          />
        </div>

        <div className="grid sm:grid-cols-3 gap-3 mb-8">
          <StatCard
            icon={Clock}
            label="Jobs pending"
            value={stats.jobs_pending}
            tone="amber"
          />
          <StatCard
            icon={Clock}
            label="Jobs running"
            value={stats.jobs_running}
            tone="cyan"
          />
          <StatCard
            icon={AlertTriangle}
            label="Jobs errored"
            value={stats.jobs_error}
            tone="red"
          />
        </div>

        {protection && (
          <>
            <h2 className="text-sm font-semibold text-slate-300 mb-2">
              Sign-up protection
            </h2>
            <div className="grid sm:grid-cols-3 gap-3 mb-2">
              <StatCard
                icon={UserCheck}
                label="Trials started (24h)"
                value={protection.trials_24h}
              />
              <StatCard
                icon={DollarSign}
                label="Free credit granted (24h)"
                value={
                  protection.daily_free_credit_usd === null
                    ? `$${Number(protection.free_credit_24h).toFixed(0)}`
                    : `$${Number(protection.free_credit_24h).toFixed(0)} of $${Number(protection.daily_free_credit_usd).toFixed(0)}`
                }
                tone={
                  protection.daily_free_credit_usd !== null &&
                  Number(protection.free_credit_24h) + 20 >
                    Number(protection.daily_free_credit_usd)
                    ? "red"
                    : "indigo"
                }
              />
              <StatCard
                icon={ShieldAlert}
                label="Trials per network"
                value={
                  protection.trials_per_network === null
                    ? "—"
                    : `${protection.trials_per_network} per ${protection.network_window_days} days`
                }
              />
            </div>
            <p className="text-xs text-slate-500 mb-8">
              New trials are refused once the day&apos;s free credit reaches
              its budget. The limits are one row in{" "}
              <code className="text-slate-400">vis_private.trial_limits</code>.
            </p>
          </>
        )}

        <h2 className="text-sm font-semibold text-slate-300 mb-2">Accounts</h2>
        <div className="card overflow-x-auto mb-8">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-700 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2">Account</th>
                <th className="px-2 py-2">Created</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2 text-right">Members</th>
                <th className="px-2 py-2 text-right">Audits</th>
                <th className="px-2 py-2 text-right">Campaigns</th>
                <th className="px-4 py-2 text-right">Credit balance</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className="border-b border-ink-800">
                  <td className="px-4 py-2.5 text-slate-200">{a.name}</td>
                  <td className="px-2 py-2.5 text-slate-500 text-xs">
                    {new Date(a.created_at).toISOString().slice(0, 10)}
                  </td>
                  <td className="px-2 py-2.5">
                    <span
                      className={`text-xs px-2 py-0.5 rounded-full border ${
                        a.access_granted
                          ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                          : a.trial_ends_at &&
                              new Date(a.trial_ends_at) > new Date()
                            ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                            : "bg-slate-500/10 text-slate-400 border-slate-500/30"
                      }`}
                    >
                      {a.access_granted
                        ? "access"
                        : a.trial_ends_at &&
                            new Date(a.trial_ends_at) > new Date()
                          ? "trial"
                          : a.trial_ends_at
                            ? "trial expired"
                            : "no access"}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-right tabular text-slate-300">
                    {a.member_count}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular text-slate-300">
                    {a.audit_count}
                  </td>
                  <td className="px-2 py-2.5 text-right tabular text-slate-300">
                    {a.campaign_count}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular text-slate-300">
                    ${Number(a.credit_balance).toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Pagination page={page} hasMore={hasMore} path="/admin" />
        <h2 className="text-sm font-semibold text-slate-300 mb-2 mt-6">
          Recent errored jobs
        </h2>
        {erroredJobs.length === 0 ? (
          <p className="text-sm text-slate-500">
            No errored jobs — the queue is healthy.
          </p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink-700 text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-2">Account</th>
                  <th className="px-2 py-2">Type</th>
                  <th className="px-2 py-2 text-right">Attempts</th>
                  <th className="px-2 py-2">Error</th>
                  <th className="px-4 py-2">When</th>
                </tr>
              </thead>
              <tbody>
                {erroredJobs.map((j) => (
                  <tr key={j.id} className="border-b border-ink-800">
                    <td className="px-4 py-2.5 text-slate-200">
                      {j.account_name}
                    </td>
                    <td className="px-2 py-2.5 text-slate-400">{j.type}</td>
                    <td className="px-2 py-2.5 text-right tabular text-slate-300">
                      {j.attempts}
                    </td>
                    <td
                      className="px-2 py-2.5 text-red-400 text-xs max-w-md truncate"
                      title={j.result ?? ""}
                    >
                      {j.result ?? "—"}
                    </td>
                    <td className="px-4 py-2.5 text-slate-500 text-xs whitespace-nowrap">
                      {formatTimestamp(j.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  tone = "indigo",
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | number;
  tone?: "indigo" | "amber" | "cyan" | "red";
}) {
  const toneClass = {
    indigo: "text-indigo-400",
    amber: "text-amber-400",
    cyan: "text-cyan-400",
    red: "text-red-400",
  }[tone];
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Icon className={`w-3.5 h-3.5 ${toneClass}`} />
        {label}
      </div>
      <div className="text-2xl font-bold text-slate-100 mt-1 tabular">
        {value}
      </div>
    </div>
  );
}
