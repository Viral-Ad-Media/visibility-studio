"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Calendar,
  ChevronRight,
  MapPin,
  Megaphone,
  Search,
  Tag,
  X,
} from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";

export type AuditListItem = {
  id: number;
  query: string;
  category: string;
  location: string;
  target_count: number;
  status: "queued" | "running" | "ready" | "error";
  error: string | null;
  created_at: string;
  total_businesses: number;
  high_priority: number;
  emails_found: number;
  outreach_drafts: number;
  campaigns_count: number;
  cost_usd: number;
};

type FilterTab = "all" | "ready" | "active" | "error";

export default function AuditsList({ audits }: { audits: AuditListItem[] }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterTab>("all");

  const tabCounts = useMemo(() => {
    let ready = 0;
    let active = 0;
    let error = 0;
    for (const a of audits) {
      if (a.status === "ready") ready++;
      else if (a.status === "queued" || a.status === "running") active++;
      else if (a.status === "error") error++;
    }
    return { all: audits.length, ready, active, error };
  }, [audits]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return audits.filter((a) => {
      if (filter === "ready" && a.status !== "ready") return false;
      if (
        filter === "active" &&
        a.status !== "queued" &&
        a.status !== "running"
      ) {
        return false;
      }
      if (filter === "error" && a.status !== "error") return false;
      if (!q) return true;
      return (
        a.query.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.location.toLowerCase().includes(q)
      );
    });
  }, [audits, filter, search]);

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: "all", label: "All", count: tabCounts.all },
    { id: "ready", label: "Ready", count: tabCounts.ready },
    { id: "active", label: "In progress", count: tabCounts.active },
    { id: "error", label: "Failed", count: tabCounts.error },
  ];

  return (
    <div className="space-y-4">
      {/* Search + Status Filter Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Filter audits by niche, location, or query"
            placeholder="Filter by niche, city, or query…"
            className="w-full h-9 rounded-lg border border-ink-700 bg-ink-900 pl-9 pr-8 text-sm text-slate-200 placeholder:text-slate-500 transition-colors duration-150 hover:border-ink-600 focus:outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/25"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Filter audits by status"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1 self-start lg:self-auto"
        >
          {tabs.map((t) => {
            const active = filter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
                  active
                    ? "bg-ink-800 text-slate-100 shadow-2xs"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[11px] tabular-nums ${
                    active
                      ? "bg-indigo-500/20 text-indigo-300"
                      : "bg-ink-800/80 text-slate-500"
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filtered Empty State */}
      {filtered.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-sm font-medium text-slate-200">
            No audits match your current filter
          </p>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            Try clearing your search query or switching back to all statuses.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setSearch("");
              setFilter("all");
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <div className="card overflow-hidden divide-y divide-ink-800">
          {/* Desktop Column Header */}
          <div className="hidden lg:grid lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1.3fr)_9.5rem] lg:items-center gap-6 px-5 py-2.5 bg-ink-950/40 text-[11px] font-medium uppercase tracking-wider text-slate-500">
            <div>Audit &amp; target</div>
            <div className="grid grid-cols-4 gap-3 text-right">
              <span>Audited</span>
              <span>High prio</span>
              <span>Emails</span>
              <span>Drafts</span>
            </div>
            <div className="text-right pr-6">Status</div>
          </div>

          {filtered.map((a) => {
            const pct =
              a.target_count > 0
                ? Math.min(
                    100,
                    Math.round((a.total_businesses / a.target_count) * 100),
                  )
                : 0;
            const isRunning = a.status === "queued" || a.status === "running";

            return (
              <Link
                key={a.id}
                href={`/app/audit/${a.id}`}
                className="group block px-4 py-4 sm:px-5 hover:bg-ink-800/45 transition-colors duration-150"
              >
                <div className="flex flex-col gap-3.5 lg:grid lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1.3fr)_9.5rem] lg:items-center lg:gap-6">
                  {/* Column 1: Query, Meta, Progress */}
                  <div className="min-w-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-semibold text-sm sm:text-base text-slate-100 group-hover:text-indigo-300 transition-colors duration-150 truncate">
                          {a.query}
                        </span>
                        {a.campaigns_count > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-indigo-500/25 bg-indigo-500/10 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300 shrink-0 tabular-nums">
                            <Megaphone className="h-3 w-3" />
                            {a.campaigns_count}
                          </span>
                        )}
                      </div>
                      <StatusBadge status={a.status} className="lg:hidden" />
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Tag className="h-3 w-3 text-slate-500 shrink-0" />
                        {a.category}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3 text-slate-500 shrink-0" />
                        {a.location}
                      </span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Calendar className="h-3 w-3 text-slate-500 shrink-0" />
                        {a.created_at.slice(0, 10)}
                      </span>
                      {a.cost_usd > 0 && (
                        <span
                          className="font-mono text-[11px] text-slate-400 tabular-nums"
                          title="Estimated Anthropic API cost"
                        >
                          ~${a.cost_usd.toFixed(2)}
                        </span>
                      )}
                    </div>

                    {isRunning && (
                      <div className="mt-2.5 flex items-center gap-2.5 max-w-sm">
                        <div className="h-1.5 flex-1 rounded-full bg-ink-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-cyan-400 transition-[width] duration-300"
                            style={{ width: `${Math.max(8, pct)}%` }}
                          />
                        </div>
                        <span className="text-[11px] text-cyan-400 tabular-nums shrink-0">
                          {a.total_businesses}/{a.target_count} audited
                        </span>
                      </div>
                    )}

                    {a.status === "error" && a.error && (
                      <p className="mt-1.5 text-xs text-red-400 line-clamp-1">
                        {a.error}
                      </p>
                    )}
                  </div>

                  {/* Column 2: Yield Telemetry (Responsive Inset Grid on Mobile, Aligned Columns on Desktop) */}
                  <dl className="grid grid-cols-4 gap-2 rounded-lg border border-ink-800 bg-ink-950/50 px-3 py-2 text-center lg:border-0 lg:bg-transparent lg:p-0 lg:gap-3 lg:text-right">
                    <div>
                      <dt className="text-[11px] text-slate-500 lg:sr-only">
                        Audited
                      </dt>
                      <dd className="text-sm font-semibold text-slate-200 tabular">
                        {a.total_businesses}
                        <span className="text-xs font-normal text-slate-500">
                          /{a.target_count}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-500 lg:sr-only">
                        High prio
                      </dt>
                      <dd
                        className={`text-sm font-semibold tabular ${
                          a.high_priority > 0
                            ? "text-rose-400"
                            : "text-slate-500"
                        }`}
                      >
                        {a.high_priority}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-500 lg:sr-only">
                        Emails
                      </dt>
                      <dd className="text-sm font-semibold text-slate-200 tabular">
                        {a.emails_found}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-500 lg:sr-only">
                        Drafts
                      </dt>
                      <dd className="text-sm font-semibold text-slate-200 tabular">
                        {a.outreach_drafts}
                      </dd>
                    </div>
                  </dl>

                  {/* Column 3: Desktop Status + Chevron */}
                  <div className="hidden lg:flex items-center justify-end gap-2.5">
                    <StatusBadge status={a.status} />
                    <ChevronRight className="h-4 w-4 text-slate-500 group-hover:text-slate-200 transition-colors duration-150 shrink-0" />
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
