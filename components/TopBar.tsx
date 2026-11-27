"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bell,
  BellRing,
  Building2,
  Check,
  ChevronsUpDown,
  Clock,
  CreditCard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Smartphone,
  UserPlus,
  Wallet,
} from "lucide-react";
import { logout } from "@/app/(auth)/actions";
import { apiFetch } from "@/lib/client-request";
import { clearOfflineStorage } from "@/lib/offline/idb";
import {
  type BrowserPushState,
  getBrowserPushState,
  sendTestPush,
  subscribeDeviceToPush,
  unsubscribeDeviceFromPush,
} from "@/lib/offline/push-client";
import PwaControlMenu from "@/components/PwaControlMenu";
import ThemeToggle from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";

export type WorkspaceOption = {
  id: number;
  name: string;
  role: string;
};

export type WorkspaceInvite = {
  account_id: number;
  name: string;
};

export type NotificationItem = {
  id: number;
  action: string;
  description: string;
  cost_usd: string | number | null;
  created_at: string;
};

const SEEN_NOTIFICATION_KEY = "vs_last_seen_notification_id";

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export default function TopBar({
  accountId,
  accountName,
  role,
  userEmail,
  accounts,
  invites,
  notifications,
  creditBalance,
  onTrial,
  trialDaysLeft,
  onMobileMenuOpen,
}: {
  accountId: number;
  accountName: string;
  role: string;
  userEmail: string | null;
  accounts: WorkspaceOption[];
  invites: WorkspaceInvite[];
  notifications: NotificationItem[];
  creditBalance: number;
  onTrial: boolean;
  trialDaysLeft: number;
  onMobileMenuOpen: () => void;
}) {
  const [openMenu, setOpenMenu] = useState<
    "workspace" | "pwa" | "notifications" | "profile" | null
  >(null);
  const [switchingBusy, setSwitchingBusy] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [seenMaxId, setSeenMaxId] = useState<number | null>(null);
  const [pushState, setPushState] = useState<BrowserPushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const latestNotificationId = notifications[0]?.id ?? 0;

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(SEEN_NOTIFICATION_KEY) ?? "0");
      setSeenMaxId(Number.isFinite(saved) ? saved : 0);
    } catch {
      setSeenMaxId(0);
    }
    getBrowserPushState()
      .then(setPushState)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  function toggleMenu(
    target: "workspace" | "pwa" | "notifications" | "profile",
  ) {
    setOpenMenu((prev) => {
      const next = prev === target ? null : target;
      if (next === "notifications") {
        setPushError(null);
        if (latestNotificationId > 0) {
          setSeenMaxId(latestNotificationId);
          try {
            localStorage.setItem(
              SEEN_NOTIFICATION_KEY,
              String(latestNotificationId),
            );
          } catch {
            // Ignore storage restrictions in private browsing.
          }
        }
      }
      return next;
    });
  }

  async function handleTogglePush() {
    setPushBusy(true);
    setPushError(null);
    try {
      const next = pushState?.subscribed
        ? await unsubscribeDeviceFromPush()
        : await subscribeDeviceToPush();
      setPushState(next);
    } catch (err) {
      setPushError(
        err instanceof Error ? err.message : "Could not update push alerts.",
      );
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestPush() {
    setPushBusy(true);
    setPushError(null);
    try {
      await sendTestPush();
    } catch (err) {
      setPushError(
        err instanceof Error ? err.message : "Could not send test push.",
      );
    } finally {
      setPushBusy(false);
    }
  }

  async function selectWorkspace(targetAccountId: number, accept = false) {
    setSwitchingBusy(true);
    setSwitchError(null);
    try {
      await apiFetch("/api/account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: targetAccountId, accept }),
      });
      window.location.assign("/app");
    } catch (err) {
      setSwitchError(
        err instanceof Error ? err.message : "Failed to switch workspace",
      );
    } finally {
      setSwitchingBusy(false);
    }
  }

  const hasUnreadNotifications =
    invites.length > 0 ||
    (seenMaxId !== null && latestNotificationId > seenMaxId);

  const userInitial = (
    userEmail?.trim()?.[0] ??
    accountName?.[0] ??
    "U"
  ).toUpperCase();

  return (
    <header
      ref={barRef}
      style={{ paddingTop: "env(safe-area-inset-top)" }}
      className="sticky top-0 z-30 min-h-14 shrink-0 border-b border-ink-700 bg-ink-950/90 backdrop-blur px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3"
    >
      {/* Left: Mobile menu trigger + Workspace switcher */}
      <div className="flex items-center gap-2 min-w-0">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onMobileMenuOpen}
          aria-label="Open navigation menu"
          className="md:hidden h-9 w-9 text-slate-300 shrink-0"
        >
          <Menu className="w-4 h-4" />
        </Button>

        <div className="relative">
          <button
            type="button"
            onClick={() => toggleMenu("workspace")}
            aria-expanded={openMenu === "workspace"}
            aria-haspopup="menu"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900 hover:bg-ink-800 px-3 text-sm font-medium text-slate-200 transition-colors duration-150 max-w-[12rem] sm:max-w-[16rem]"
          >
            <Building2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
            <span className="truncate">{accountName}</span>
            <ChevronsUpDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          </button>

          {openMenu === "workspace" && (
            <div
              role="menu"
              aria-label="Workspaces"
              className="absolute left-0 mt-2 w-64 rounded-xl border border-ink-700 bg-ink-900 p-1.5 shadow-xl z-50 overscroll-contain"
            >
              <div className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Workspaces
              </div>
              <div className="max-h-56 overflow-y-auto overscroll-contain space-y-0.5">
                {accounts.map((a) => {
                  const isCurrent = a.id === accountId;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      role="menuitem"
                      disabled={switchingBusy}
                      onClick={() =>
                        isCurrent
                          ? setOpenMenu(null)
                          : selectWorkspace(a.id, false)
                      }
                      className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors duration-150 ${
                        isCurrent
                          ? "bg-ink-800 text-slate-100 font-medium"
                          : "text-slate-300 hover:bg-ink-800/70"
                      }`}
                    >
                      <span className="truncate">{a.name}</span>
                      <span className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] text-slate-500">
                          {a.role}
                        </span>
                        {isCurrent && (
                          <Check className="w-3.5 h-3.5 text-indigo-400" />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {invites.length > 0 && (
                <div className="mt-1.5 pt-1.5 border-t border-ink-700 space-y-1">
                  <div className="px-2.5 py-1 text-[11px] font-medium uppercase tracking-wider text-amber-400">
                    Pending invitations
                  </div>
                  {invites.map((inv) => (
                    <button
                      key={inv.account_id}
                      type="button"
                      disabled={switchingBusy}
                      onClick={() => selectWorkspace(inv.account_id, true)}
                      className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-amber-300 bg-amber-500/10 hover:bg-amber-500/15 transition-colors duration-150"
                    >
                      <span className="truncate">Join {inv.name}</span>
                      <UserPlus className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              {switchError && (
                <p
                  role="alert"
                  className="mt-1.5 px-2.5 py-1.5 text-xs text-red-400"
                >
                  {switchError}
                </p>
              )}

              <div className="mt-1 pt-1 border-t border-ink-700">
                <Link
                  href="/app/settings?tab=team"
                  onClick={() => setOpenMenu(null)}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-slate-400 hover:bg-ink-800 hover:text-slate-200 transition-colors duration-150"
                >
                  Manage team members
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right: Trial + Credit balance + Offline/PWA + Notifications + Theme + Profile */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {onTrial && (
          <Link
            href="/billing"
            title="Free trial — click to manage billing"
            className="hidden lg:inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/15 px-2.5 text-xs font-medium text-amber-300 transition-colors duration-150 tabular-nums"
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>Trial · {trialDaysLeft}d left</span>
          </Link>
        )}

        <Link
          href="/billing"
          id="tour-nav-billing"
          title="Credit balance — click to top up or manage billing"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900 hover:bg-ink-800 px-2.5 text-xs text-slate-300 transition-colors duration-150"
        >
          <Wallet className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
          <span className="font-medium text-slate-100 tabular-nums">
            ${creditBalance.toFixed(2)}
          </span>
        </Link>

        {/* Offline Sync & Mobile App Install */}
        <PwaControlMenu
          accountId={accountId}
          open={openMenu === "pwa"}
          onToggle={() => toggleMenu("pwa")}
          onClose={() => setOpenMenu(null)}
        />

        {/* Notifications + Quick Push Toggle */}
        <div className="relative">
          <button
            type="button"
            onClick={() => toggleMenu("notifications")}
            aria-expanded={openMenu === "notifications"}
            aria-haspopup="dialog"
            aria-label="Notifications"
            title="Notifications"
            className="relative inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-slate-300 hover:bg-ink-800 hover:text-slate-100 transition-colors duration-150"
          >
            <span className="relative">
              <Bell className="w-4 h-4" />
              {hasUnreadNotifications && (
                <span
                  aria-hidden
                  className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-indigo-400 ring-2 ring-ink-950"
                />
              )}
            </span>
            <span className="hidden sm:inline">Notifications</span>
          </button>

          {openMenu === "notifications" && (
            <div
              role="dialog"
              aria-label="Notifications"
              className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-ink-700 bg-ink-900 shadow-xl z-50 overflow-hidden"
            >
              <div className="flex items-center justify-between px-4 py-3 border-b border-ink-700">
                <span className="text-sm font-semibold text-slate-100">
                  Notifications
                </span>
                <Link
                  href="/app/audit-trail"
                  onClick={() => setOpenMenu(null)}
                  className="text-xs text-indigo-400 hover:underline"
                >
                  View all
                </Link>
              </div>

              {/* Inline Web Push Quick Bar */}
              <div className="px-4 py-2.5 border-b border-ink-800 bg-ink-950/50 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-300 font-medium">
                    <BellRing className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                    {pushState?.subscribed
                      ? "Push alerts enabled"
                      : "Device push alerts"}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {pushState?.subscribed && (
                      <button
                        type="button"
                        disabled={pushBusy}
                        onClick={handleTestPush}
                        className="rounded-md border border-ink-700 bg-ink-800 hover:bg-ink-700 px-2 py-1 text-[11px] text-slate-300 transition-colors duration-150"
                      >
                        Test
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={
                        pushBusy || (pushState !== null && !pushState.supported)
                      }
                      onClick={handleTogglePush}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 disabled:opacity-50 ${
                        pushState?.subscribed
                          ? "border border-ink-700 bg-ink-800 text-slate-300 hover:text-slate-100"
                          : "bg-indigo-600 hover:bg-indigo-500 text-white"
                      }`}
                    >
                      {pushBusy
                        ? "Saving…"
                        : pushState?.subscribed
                          ? "Disable"
                          : "Enable"}
                    </button>
                  </div>
                </div>
                {pushError && (
                  <p className="text-[11px] text-red-400 leading-snug">
                    {pushError}
                  </p>
                )}
              </div>

              <div className="max-h-80 overflow-y-auto overscroll-contain divide-y divide-ink-800">
                {invites.map((inv) => (
                  <div
                    key={`invite-${inv.account_id}`}
                    className="px-4 py-3 bg-amber-500/5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-amber-300">
                        Workspace invitation
                      </div>
                      <div className="text-xs text-slate-300 truncate mt-0.5">
                        Invited to join {inv.name}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={switchingBusy}
                      onClick={() => selectWorkspace(inv.account_id, true)}
                      className="h-7 px-2.5 text-xs shrink-0"
                    >
                      Join
                    </Button>
                  </div>
                ))}

                {notifications.length === 0 && invites.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-500">
                    No notifications yet. Completed audits, campaigns, and team
                    updates will appear here.
                  </div>
                ) : (
                  notifications.map((n) => {
                    const cost = Number(n.cost_usd);
                    return (
                      <div key={n.id} className="px-4 py-3 space-y-1">
                        <p className="text-xs text-slate-200 leading-relaxed">
                          {n.description}
                        </p>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>{formatRelativeTime(n.created_at)}</span>
                          {!!cost && (
                            <span className="font-mono text-indigo-400 tabular-nums">
                              ~${cost.toFixed(2)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <ThemeToggle variant="icon" size="sm" />

        {/* Profile menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => toggleMenu("profile")}
            aria-expanded={openMenu === "profile"}
            aria-haspopup="menu"
            aria-label="Account profile menu"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-ink-700 bg-ink-900 hover:bg-ink-800 pl-1.5 pr-2.5 text-xs text-slate-200 transition-colors duration-150"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-500/20 text-xs font-semibold text-indigo-300">
              {userInitial}
            </span>
            <span className="hidden md:inline max-w-[10rem] truncate text-slate-300">
              {userEmail ?? accountName}
            </span>
          </button>

          {openMenu === "profile" && (
            <div
              role="menu"
              aria-label="Profile actions"
              className="absolute right-0 mt-2 w-60 rounded-xl border border-ink-700 bg-ink-900 p-1.5 shadow-xl z-50"
            >
              <div className="px-2.5 py-2 border-b border-ink-800 mb-1">
                <div className="text-xs font-medium text-slate-100 truncate">
                  {userEmail ?? "Signed in"}
                </div>
                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                  {accountName} · {role}
                </div>
              </div>

              <Link
                href="/app/settings"
                role="menuitem"
                onClick={() => setOpenMenu(null)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-300 hover:bg-ink-800 hover:text-slate-100 transition-colors duration-150"
              >
                <Settings className="w-3.5 h-3.5 text-slate-400" />
                Profile &amp; settings
              </Link>
              <Link
                href="/app/settings?tab=app"
                role="menuitem"
                onClick={() => setOpenMenu(null)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-300 hover:bg-ink-800 hover:text-slate-100 transition-colors duration-150"
              >
                <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                App, offline &amp; push
              </Link>
              <Link
                href="/app/security"
                role="menuitem"
                onClick={() => setOpenMenu(null)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-300 hover:bg-ink-800 hover:text-slate-100 transition-colors duration-150"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
                Password &amp; security
              </Link>
              <Link
                href="/billing"
                role="menuitem"
                onClick={() => setOpenMenu(null)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-slate-300 hover:bg-ink-800 hover:text-slate-100 transition-colors duration-150"
              >
                <CreditCard className="w-3.5 h-3.5 text-slate-400" />
                Billing &amp; credits
              </Link>

              <div className="mt-1 pt-1 border-t border-ink-800">
                <form
                  action={logout}
                  onSubmit={() => {
                    clearOfflineStorage().catch(() => {});
                  }}
                >
                  <button
                    type="submit"
                    role="menuitem"
                    className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-300 hover:bg-ink-800 hover:text-red-300 transition-colors duration-150"
                  >
                    <LogOut className="w-3.5 h-3.5 text-slate-400" />
                    Log out
                  </button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
