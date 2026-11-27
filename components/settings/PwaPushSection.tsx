"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Bell,
  BellOff,
  CheckCircle2,
  Download,
  ExternalLink,
  HardDriveDownload,
  RefreshCw,
  Send,
  Trash2,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/field";
import { triggerOfflineHtmlDownload } from "@/lib/offline/export-html";
import {
  clearOfflineStorage,
  loadOfflineSnapshot,
  type OfflineSnapshot,
  syncWorkspaceForOffline,
} from "@/lib/offline/idb";
import {
  type BrowserPushState,
  getBrowserPushState,
  sendTestPush,
  subscribeDeviceToPush,
  unsubscribeDeviceFromPush,
} from "@/lib/offline/push-client";

export default function PwaPushSection({
  accountId,
  initialAccountSubscribedCount,
}: {
  accountId: number;
  initialAccountSubscribedCount: number;
}) {
  const [pushState, setPushState] = useState<BrowserPushState | null>(null);
  const [subscribedDevices, setSubscribedDevices] = useState(
    initialAccountSubscribedCount,
  );
  const [pushBusy, setPushBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);

  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineNotice, setOfflineNotice] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);

  useEffect(() => {
    getBrowserPushState()
      .then(setPushState)
      .catch(() =>
        setPushState({
          supported: false,
          permission: "unsupported",
          subscribed: false,
          endpoint: null,
        }),
      );
    loadOfflineSnapshot(accountId)
      .then(setSnapshot)
      .catch(() => {});
  }, [accountId]);

  async function togglePush() {
    setPushBusy(true);
    setPushNotice(null);
    try {
      if (pushState?.subscribed) {
        const next = await unsubscribeDeviceFromPush();
        setPushState(next);
        setSubscribedDevices((n) => Math.max(0, n - 1));
        setPushNotice({
          tone: "success",
          text: "Push notifications disabled on this device.",
        });
      } else {
        const next = await subscribeDeviceToPush();
        setPushState(next);
        setSubscribedDevices((n) => n + 1);
        setPushNotice({
          tone: "success",
          text: "Push notifications enabled on this device.",
        });
      }
    } catch (err) {
      setPushNotice({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "Could not update push subscription.",
      });
    } finally {
      setPushBusy(false);
    }
  }

  async function handleTestPush() {
    setTestBusy(true);
    setPushNotice(null);
    try {
      await sendTestPush();
      setPushNotice({
        tone: "success",
        text: "Test push notification dispatched — check your system notifications.",
      });
    } catch (err) {
      setPushNotice({
        tone: "error",
        text:
          err instanceof Error ? err.message : "Failed to send test push.",
      });
    } finally {
      setTestBusy(false);
    }
  }

  async function handleSyncOffline() {
    setOfflineBusy(true);
    setOfflineNotice(null);
    try {
      const fresh = await syncWorkspaceForOffline();
      setSnapshot(fresh);
      setOfflineNotice({
        tone: "success",
        text: `Synced ${fresh.stats.totalAudits} audits and ${fresh.stats.totalBusinesses} scored businesses to IndexedDB + Service Worker cache.`,
      });
    } catch (err) {
      setOfflineNotice({
        tone: "error",
        text:
          err instanceof Error ? err.message : "Failed to sync offline data.",
      });
    } finally {
      setOfflineBusy(false);
    }
  }

  async function handleExportHtml() {
    setOfflineBusy(true);
    setOfflineNotice(null);
    try {
      const target = snapshot ?? (await syncWorkspaceForOffline());
      if (!snapshot) setSnapshot(target);
      triggerOfflineHtmlDownload(target);
      setOfflineNotice({
        tone: "success",
        text: "Downloaded self-contained offline HTML pack.",
      });
    } catch (err) {
      setOfflineNotice({
        tone: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to generate offline HTML download.",
      });
    } finally {
      setOfflineBusy(false);
    }
  }

  async function handleClearOffline() {
    setOfflineBusy(true);
    setOfflineNotice(null);
    try {
      await clearOfflineStorage();
      setSnapshot(null);
      setOfflineNotice({
        tone: "success",
        text: "Cleared local IndexedDB and cached offline pages on this device.",
      });
    } finally {
      setOfflineBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
      {/* Web Push Notifications Card */}
      <section className="card p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Push notifications
            </h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Receive native mobile and desktop alerts when visibility audits
              finish scoring or campaign mockups &amp; booking links are ready.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium shrink-0 ${
              pushState?.subscribed
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-ink-700 bg-ink-800 text-slate-400"
            }`}
          >
            {pushState?.subscribed ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                Active
              </>
            ) : (
              "Inactive"
            )}
          </span>
        </div>

        <div className="rounded-xl border border-ink-800 bg-ink-950/50 p-4 space-y-2 text-xs text-slate-400">
          <div className="flex items-center justify-between">
            <span>Browser permission</span>
            <span className="font-medium text-slate-200 capitalize">
              {pushState?.permission ?? "checking…"}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Subscribed workspace devices</span>
            <span className="font-medium text-slate-200 tabular-nums">
              {subscribedDevices}
            </span>
          </div>
        </div>

        {pushNotice && (
          <FormMessage tone={pushNotice.tone}>{pushNotice.text}</FormMessage>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <Button
            type="button"
            variant={pushState?.subscribed ? "outline" : "default"}
            disabled={pushBusy || (pushState !== null && !pushState.supported)}
            onClick={togglePush}
          >
            {pushState?.subscribed ? (
              <>
                <BellOff className="h-4 w-4" />
                {pushBusy ? "Disabling…" : "Disable on this device"}
              </>
            ) : (
              <>
                <Bell className="h-4 w-4" />
                {pushBusy ? "Enabling…" : "Enable push notifications"}
              </>
            )}
          </Button>

          {pushState?.subscribed && (
            <Button
              type="button"
              variant="secondary"
              disabled={testBusy}
              onClick={handleTestPush}
            >
              <Send className="h-4 w-4" />
              {testBusy ? "Sending…" : "Send test push"}
            </Button>
          )}
        </div>

        {pushState && !pushState.supported && (
          <p className="text-xs text-amber-300/90 leading-relaxed">
            On iPhone or iPad, add Visibility Studio to your Home Screen first
            (Safari Share &rarr; Add to Home Screen) to unlock iOS Web Push.
          </p>
        )}
      </section>

      {/* Offline Storage & PWA Download Card */}
      <section className="card p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Offline mode &amp; downloadable pack
            </h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Caches app routes with a Service Worker, stores audits and
              prospects in IndexedDB, and exports a standalone offline HTML
              viewer.
            </p>
          </div>
          <HardDriveDownload className="h-5 w-5 text-indigo-400 shrink-0" />
        </div>

        <div className="rounded-xl border border-ink-800 bg-ink-950/50 p-4 space-y-2 text-xs text-slate-400">
          <div className="flex items-center justify-between">
            <span>IndexedDB workspace snapshot</span>
            <span className="font-medium text-slate-200 tabular-nums">
              {snapshot
                ? `${snapshot.stats.totalAudits} audits · ${snapshot.stats.totalBusinesses} prospects`
                : "Not synced on this device"}
            </span>
          </div>
          {snapshot && (
            <div className="flex items-center justify-between">
              <span>Last synced</span>
              <span className="text-slate-300 tabular-nums">
                {new Date(snapshot.syncedAt).toLocaleString()}
              </span>
            </div>
          )}
        </div>

        {offlineNotice && (
          <FormMessage tone={offlineNotice.tone}>
            {offlineNotice.text}
          </FormMessage>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <Button
            type="button"
            disabled={offlineBusy}
            onClick={handleSyncOffline}
          >
            <RefreshCw
              className={`h-4 w-4 ${offlineBusy ? "animate-spin" : ""}`}
            />
            Sync workspace offline
          </Button>

          <Button
            type="button"
            variant="secondary"
            disabled={offlineBusy}
            onClick={handleExportHtml}
          >
            <Download className="h-4 w-4" />
            Download offline HTML
          </Button>

          <Link
            href="/offline"
            className={buttonVariants({ variant: "outline" })}
          >
            Open offline cockpit
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>

          {snapshot && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={offlineBusy}
              onClick={handleClearOffline}
              className="text-slate-400 hover:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear cache
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
