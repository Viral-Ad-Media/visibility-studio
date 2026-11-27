"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  HardDriveDownload,
  RefreshCw,
  Share,
  Smartphone,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { triggerOfflineHtmlDownload } from "@/lib/offline/export-html";
import {
  flushOfflineOutbox,
  listOutboxMutations,
  loadOfflineSnapshot,
  type OfflineSnapshot,
  syncWorkspaceForOffline,
} from "@/lib/offline/idb";
import { registerServiceWorker } from "@/lib/offline/push-client";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export default function PwaControlMenu({
  accountId,
  open,
  onToggle,
  onClose,
}: {
  accountId: number;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const [online, setOnline] = useState(true);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIosSafari, setIsIosSafari] = useState(false);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);
  const [pendingOutbox, setPendingOutbox] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [downloadingHtml, setDownloadingHtml] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setOnline(navigator.onLine);
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);

    const ua = navigator.userAgent || "";
    const ios =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setIsIosSafari(ios && !standalone);

    registerServiceWorker();

    let mounted = true;
    (async () => {
      const cached = await loadOfflineSnapshot(accountId).catch(() => null);
      if (mounted && cached) setSnapshot(cached);
      const queued = await listOutboxMutations().catch(() => []);
      if (mounted) setPendingOutbox(queued.length);

      // Background auto-sync once per browser session so IndexedDB is ready offline.
      const sessionKey = `vs_offline_autosync_${accountId}`;
      if (navigator.onLine && !sessionStorage.getItem(sessionKey)) {
        sessionStorage.setItem(sessionKey, "1");
        const fresh = await syncWorkspaceForOffline().catch(() => null);
        if (mounted && fresh) setSnapshot(fresh);
      }
    })();

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
    };
    const onOnline = async () => {
      setOnline(true);
      const res = await flushOfflineOutbox().catch(() => ({
        flushed: 0,
        remaining: 0,
      }));
      setPendingOutbox(res.remaining);
    };
    const onOffline = () => setOnline(false);

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      mounted = false;
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [accountId]);

  async function handleInstallClick() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setDeferredPrompt(null);
    }
  }

  async function handleSyncOffline() {
    setSyncing(true);
    setStatusMsg(null);
    try {
      const fresh = await syncWorkspaceForOffline();
      setSnapshot(fresh);
      const queued = await listOutboxMutations();
      setPendingOutbox(queued.length);
      setStatusMsg(
        `Saved ${fresh.stats.totalAudits} audits & ${fresh.stats.totalBusinesses} prospects for offline use.`,
      );
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : "Failed to sync offline pack.",
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleDownloadHtml() {
    setDownloadingHtml(true);
    setStatusMsg(null);
    try {
      const target =
        snapshot ??
        (navigator.onLine ? await syncWorkspaceForOffline() : null);
      if (!target) {
        setStatusMsg("Connect once to generate your offline HTML download.");
        return;
      }
      if (!snapshot) setSnapshot(target);
      triggerOfflineHtmlDownload(target);
      setStatusMsg("Downloaded portable offline HTML file.");
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : "Failed to export offline HTML.",
      );
    } finally {
      setDownloadingHtml(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={online ? "Offline sync & install app" : "Offline mode active"}
        title={online ? "Offline sync & install app" : "Offline mode active"}
        className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors duration-150 ${
          !online
            ? "border border-amber-500/40 bg-amber-500/15 text-amber-300"
            : deferredPrompt
              ? "border border-indigo-500/30 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/15"
              : "text-slate-300 hover:bg-ink-800 hover:text-slate-100"
        }`}
      >
        {!online ? (
          <>
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>Offline</span>
          </>
        ) : (
          <>
            <HardDriveDownload className="h-4 w-4 shrink-0" />
            <span className="hidden xl:inline">
              {deferredPrompt ? "Install" : "Offline"}
            </span>
          </>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Mobile app & offline storage"
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-ink-700 bg-ink-900 p-4 shadow-xl z-50 space-y-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-sm font-semibold text-slate-100">
                Offline &amp; Mobile App
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Service Worker + IndexedDB offline cache &amp; portable pack.
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                online
                  ? "bg-emerald-500/10 text-emerald-400"
                  : "bg-amber-500/15 text-amber-300"
              }`}
            >
              {online ? "Online" : "Offline"}
            </span>
          </div>

          {/* Install PWA Banner */}
          {deferredPrompt && !isStandalone && (
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                  <Smartphone className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                  Install Visibility Studio
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Add to your home screen or dock with full offline support.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={handleInstallClick}
                className="shrink-0 h-8 text-xs"
              >
                Install
              </Button>
            </div>
          )}

          {isIosSafari && (
            <div className="rounded-xl border border-ink-700 bg-ink-950/60 p-3 text-xs text-slate-300 space-y-1">
              <div className="font-medium text-slate-100 flex items-center gap-1.5">
                <Share className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                Install on iPhone / iPad
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Tap Safari&apos;s <strong className="text-slate-200">Share</strong>{" "}
                icon and choose{" "}
                <strong className="text-slate-200">Add to Home Screen</strong>{" "}
                for standalone mobile mode and push alerts.
              </p>
            </div>
          )}

          {/* IndexedDB Status */}
          <div className="rounded-xl border border-ink-800 bg-ink-950/60 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">IndexedDB cache</span>
              {snapshot ? (
                <span className="inline-flex items-center gap-1 text-emerald-400 font-medium tabular-nums">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {snapshot.stats.totalAudits} audits ·{" "}
                  {snapshot.stats.totalBusinesses} prospects
                </span>
              ) : (
                <span className="text-slate-500">Not synced yet</span>
              )}
            </div>
            {snapshot && (
              <div className="text-[11px] text-slate-500 tabular-nums">
                Synced {new Date(snapshot.syncedAt).toLocaleString()}
                {pendingOutbox > 0 && ` · ${pendingOutbox} queued offline edit(s)`}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!online || syncing}
                onClick={handleSyncOffline}
                className="w-full text-xs"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
                />
                {syncing ? "Syncing…" : "Sync offline"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={downloadingHtml}
                onClick={handleDownloadHtml}
                className="w-full text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                Download HTML
              </Button>
            </div>
          </div>

          {statusMsg && (
            <p className="text-[11px] text-indigo-300 leading-relaxed">
              {statusMsg}
            </p>
          )}

          <div className="flex items-center justify-between pt-1 border-t border-ink-800 text-xs">
            <Link
              href="/offline"
              onClick={onClose}
              className="inline-flex items-center gap-1 text-slate-300 hover:text-slate-100"
            >
              Open offline cockpit
              <ExternalLink className="h-3 w-3 text-slate-500" />
            </Link>
            <Link
              href="/app/settings?tab=app"
              onClick={onClose}
              className="text-indigo-400 hover:underline"
            >
              App &amp; push settings
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
