"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  HardDriveDownload,
  Mail,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
} from "lucide-react";
import StatusBadge from "@/components/StatusBadge";
import { Button, buttonVariants } from "@/components/ui/button";
import { triggerOfflineHtmlDownload } from "@/lib/offline/export-html";
import {
  applyLocalBusinessStatus,
  flushOfflineOutbox,
  listOutboxMutations,
  loadOfflineSnapshot,
  type OfflineSnapshot,
  queueOfflineMutation,
  syncWorkspaceForOffline,
} from "@/lib/offline/idb";
import { CRM_STATUSES, safeExternalUrl } from "@/lib/shared";

type OfflineTab = "prospects" | "audits" | "campaigns";

export default function OfflineCockpit() {
  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [tab, setTab] = useState<OfflineTab>("prospects");
  const [search, setSearch] = useState("");
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setOnline(navigator.onLine);
    let active = true;

    async function init() {
      try {
        const cached = await loadOfflineSnapshot();
        if (active && cached) setSnapshot(cached);
        const queued = await listOutboxMutations();
        if (active) setPendingCount(queued.length);

        if (navigator.onLine && !cached) {
          const fresh = await syncWorkspaceForOffline();
          if (active) setSnapshot(fresh);
        }
      } catch {
        // Offline without prior snapshot or unauthenticated session.
      } finally {
        if (active) setLoading(false);
      }
    }

    init();

    const onOnline = async () => {
      setOnline(true);
      const res = await flushOfflineOutbox().catch(() => ({
        flushed: 0,
        remaining: 0,
      }));
      setPendingCount(res.remaining);
      if (res.flushed > 0) {
        setMessage(
          `Synced ${res.flushed} offline change${res.flushed === 1 ? "" : "s"} to your workspace.`,
        );
      }
    };
    const onOffline = () => setOnline(false);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  async function handleSyncNow() {
    setSyncing(true);
    setMessage(null);
    try {
      const fresh = await syncWorkspaceForOffline();
      setSnapshot(fresh);
      const queued = await listOutboxMutations();
      setPendingCount(queued.length);
      setMessage("Offline workspace pack updated.");
    } catch (err) {
      setMessage(
        err instanceof Error
          ? err.message
          : "Could not sync — verify you are signed in and online.",
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleCrmChange(businessId: number, crmStatus: string) {
    if (!snapshot) return;
    await applyLocalBusinessStatus(snapshot.account.id, businessId, crmStatus);
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            businesses: prev.businesses.map((b) =>
              b.id === businessId ? { ...b, crm_status: crmStatus } : b,
            ),
          }
        : prev,
    );
    await queueOfflineMutation({
      accountId: snapshot.account.id,
      type: "update_business_crm",
      targetId: businessId,
      payload: { crm_status: crmStatus },
    });

    if (navigator.onLine) {
      const res = await flushOfflineOutbox().catch(() => ({
        flushed: 0,
        remaining: 1,
      }));
      setPendingCount(res.remaining);
    } else {
      const queued = await listOutboxMutations();
      setPendingCount(queued.length);
    }
  }

  async function copyDraft(id: number, subject: string | null, body: string) {
    const text = subject ? `Subject: ${subject}\n\n${body}` : body;
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
  }

  const q = search.trim().toLowerCase();

  const filteredBusinesses = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.businesses.filter(
      (b) =>
        !q ||
        b.name.toLowerCase().includes(q) ||
        (b.category ?? "").toLowerCase().includes(q) ||
        (b.location ?? "").toLowerCase().includes(q) ||
        (b.email ?? "").toLowerCase().includes(q),
    );
  }, [snapshot, q]);

  const filteredAudits = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.audits.filter(
      (a) =>
        !q ||
        a.query.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.location.toLowerCase().includes(q),
    );
  }, [snapshot, q]);

  const filteredCampaigns = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.campaigns.filter(
      (c) => !q || c.name.toLowerCase().includes(q),
    );
  }, [snapshot, q]);

  return (
    <div className="min-h-screen bg-ink-950 text-slate-200 px-4 py-6 sm:px-6 lg:px-8">
      <div className="w-full space-y-6">
        {/* Top Banner */}
        <div
          className={`rounded-xl border px-4 py-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between ${
            online
              ? "border-emerald-500/30 bg-emerald-500/5"
              : "border-amber-500/30 bg-amber-500/10"
          }`}
        >
          <div className="flex items-center gap-2.5 text-xs sm:text-sm">
            {online ? (
              <Wifi className="h-4 w-4 text-emerald-400 shrink-0" />
            ) : (
              <WifiOff className="h-4 w-4 text-amber-400 shrink-0" />
            )}
            <span className="text-slate-200">
              {online
                ? "Connection active — viewing your cached offline workspace pack."
                : "You're offline — browsing cached IndexedDB workspace data."}
              {pendingCount > 0 && (
                <span className="ml-2 text-amber-300 font-medium tabular-nums">
                  ({pendingCount} edit{pendingCount === 1 ? "" : "s"} queued to
                  sync)
                </span>
              )}
            </span>
          </div>
          {online && (
            <Link
              href="/app"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400 hover:underline shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to live cockpit
            </Link>
          )}
        </div>

        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-100">
              {snapshot
                ? `${snapshot.account.name} · Offline Cockpit`
                : "Offline Cockpit"}
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              {snapshot
                ? `Last synced ${new Date(snapshot.syncedAt).toLocaleString()}`
                : "Sync your workspace once while online to read audits and copy outreach offline."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {online && (
              <Button
                type="button"
                variant="outline"
                onClick={handleSyncNow}
                disabled={syncing}
              >
                <RefreshCw
                  className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`}
                />
                {syncing ? "Syncing…" : "Sync offline copy"}
              </Button>
            )}
            {snapshot && (
              <Button
                type="button"
                onClick={() => triggerOfflineHtmlDownload(snapshot)}
              >
                <Download className="h-4 w-4" />
                Download offline HTML
              </Button>
            )}
          </div>
        </div>

        {message && (
          <p
            role="status"
            className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2 text-xs text-indigo-300"
          >
            {message}
          </p>
        )}

        {loading ? (
          <div className="card p-10 text-center text-sm text-slate-400">
            Loading cached workspace from IndexedDB…
          </div>
        ) : !snapshot ? (
          <div className="card p-10 sm:p-12 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-ink-700 bg-ink-800">
              <HardDriveDownload className="h-5 w-5 text-indigo-400" />
            </div>
            <h2 className="text-base font-semibold text-slate-100 mb-1.5">
              No offline workspace pack saved yet
            </h2>
            <p className="mx-auto max-w-md text-sm text-slate-400 mb-5">
              Sign in while connected to download your audits, prospects,
              scores, and outreach drafts into IndexedDB for offline access.
            </p>
            {online && (
              <Link href="/app" className={buttonVariants()}>
                Open live workspace
              </Link>
            )}
          </div>
        ) : (
          <>
            {/* KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="card p-4">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Cached audits
                </div>
                <div className="mt-1.5 text-2xl font-bold text-slate-100 tabular">
                  {snapshot.stats.totalAudits}
                </div>
              </div>
              <div className="card p-4">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Prospects scored
                </div>
                <div className="mt-1.5 text-2xl font-bold text-slate-100 tabular">
                  {snapshot.stats.totalBusinesses}
                </div>
              </div>
              <div className="card p-4">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  High priority
                </div>
                <div className="mt-1.5 text-2xl font-bold text-rose-400 tabular">
                  {snapshot.stats.highPriority}
                </div>
              </div>
              <div className="card p-4">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Emails &amp; drafts
                </div>
                <div className="mt-1.5 text-2xl font-bold text-cyan-400 tabular">
                  {snapshot.stats.verifiedEmails}
                  <span className="text-sm font-normal text-slate-500">
                    {" "}
                    / {snapshot.stats.outreachDrafts} drafts
                  </span>
                </div>
              </div>
            </div>

            {/* Filter & Tabs */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div
                role="tablist"
                aria-label="Offline workspace views"
                className="inline-flex items-center gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1 self-start"
              >
                {(
                  [
                    [
                      "prospects",
                      "Prospects & Emails",
                      snapshot.businesses.length,
                    ],
                    ["audits", "Audits", snapshot.audits.length],
                    ["campaigns", "Campaigns", snapshot.campaigns.length],
                  ] as const
                ).map(([key, label, count]) => {
                  const active = tab === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTab(key)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 ${
                        active
                          ? "bg-ink-800 text-slate-100"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <span>{label}</span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search offline records…"
                  aria-label="Search offline records"
                  className="w-full h-9 rounded-lg border border-ink-700 bg-ink-900 pl-9 pr-3 text-sm text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-indigo-400"
                />
              </div>
            </div>

            {/* Tab Panels */}
            {tab === "prospects" && (
              <div className="space-y-3">
                {filteredBusinesses.length === 0 ? (
                  <div className="card p-8 text-center text-sm text-slate-500">
                    No cached prospects match your search.
                  </div>
                ) : (
                  filteredBusinesses.map((b) => {
                    const hasEmail = b.email && b.email !== "not found";
                    const safeSite = safeExternalUrl(b.website);
                    return (
                      <div key={b.id} className="card p-4 sm:p-5 space-y-3">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-semibold text-slate-100">
                                {b.name}
                              </h3>
                              {b.priority && (
                                <StatusBadge
                                  status={b.priority}
                                  label={`${b.priority}${
                                    b.opportunity_score != null
                                      ? ` · ${b.opportunity_score}/100`
                                      : ""
                                  }`}
                                />
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                              {b.category && <span>{b.category}</span>}
                              {b.location && <span>{b.location}</span>}
                              {hasEmail && (
                                <span className="text-slate-300">{b.email}</span>
                              )}
                              {b.phone && <span>{b.phone}</span>}
                              {safeSite && (
                                <a
                                  href={safeSite}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-indigo-400 hover:underline"
                                >
                                  Website
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                          </div>

                          <label className="flex items-center gap-2 shrink-0 text-xs text-slate-400">
                            <span>Stage:</span>
                            <select
                              value={b.crm_status}
                              onChange={(e) =>
                                handleCrmChange(b.id, e.target.value)
                              }
                              className="rounded-lg border border-ink-700 bg-ink-800 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-400"
                            >
                              {CRM_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        {b.visibility_issues && (
                          <p className="text-xs text-slate-400 leading-relaxed">
                            <strong className="text-slate-300">
                              Key gaps:{" "}
                            </strong>
                            {b.visibility_issues}
                          </p>
                        )}

                        {b.outreach_email && (
                          <div className="rounded-lg border border-ink-800 bg-ink-950/60 p-3.5 space-y-2.5">
                            {b.outreach_subject && (
                              <div className="text-xs font-medium text-slate-200">
                                Subject: {b.outreach_subject}
                              </div>
                            )}
                            <p className="text-xs text-slate-400 whitespace-pre-wrap leading-relaxed">
                              {b.outreach_email}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  copyDraft(
                                    b.id,
                                    b.outreach_subject,
                                    b.outreach_email!,
                                  )
                                }
                              >
                                {copiedId === b.id ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                {copiedId === b.id ? "Copied" : "Copy outreach"}
                              </Button>
                              {hasEmail && (
                                <a
                                  href={`mailto:${encodeURIComponent(
                                    b.email!,
                                  )}?subject=${encodeURIComponent(
                                    b.outreach_subject ?? "",
                                  )}&body=${encodeURIComponent(
                                    b.outreach_email,
                                  )}`}
                                  className={buttonVariants({
                                    variant: "outline",
                                    size: "sm",
                                  })}
                                >
                                  <Mail className="h-3.5 w-3.5" />
                                  Compose email
                                </a>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {tab === "audits" && (
              <div className="space-y-3">
                {filteredAudits.map((a) => (
                  <div key={a.id} className="card p-4 sm:p-5 space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div className="font-semibold text-slate-100">
                        {a.query}
                      </div>
                      <StatusBadge status={a.status} />
                    </div>
                    <div className="text-xs text-slate-500">
                      {a.category} · {a.location} · target {a.target_count} ·{" "}
                      {a.created_at.slice(0, 10)}
                    </div>
                    {a.summary_md && (
                      <p className="text-xs text-slate-400 whitespace-pre-wrap pt-1">
                        {a.summary_md}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {tab === "campaigns" && (
              <div className="space-y-3">
                {filteredCampaigns.length === 0 ? (
                  <div className="card p-8 text-center text-sm text-slate-500">
                    No cached campaigns yet.
                  </div>
                ) : (
                  filteredCampaigns.map((c) => (
                    <div key={c.id} className="card p-4 sm:p-5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold text-slate-100">
                          {c.name}
                        </span>
                        <span className="text-xs text-emerald-400 font-medium tabular-nums">
                          {c.booked_or_won} booked/won
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {c.mockups_ready}/{c.total} mockups · {c.links_ready}/
                        {c.total} booking links · Created{" "}
                        {c.created_at.slice(0, 10)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
