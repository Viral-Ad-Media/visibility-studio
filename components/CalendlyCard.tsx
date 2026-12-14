"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck2, CheckCircle2, ExternalLink } from "lucide-react";
import { apiFetch } from "@/lib/client-request";
import {
  CALENDLY_SETTINGS_PATH,
  calendlyConnectHref,
  type CalendlyNotice,
} from "@/lib/calendly-connect";
import { Button } from "@/components/ui/button";
import { FormMessage, inputClass } from "@/components/ui/field";

export type CalendlyStatus =
  | "not_connected"
  | "connected"
  | "needs_reconnect"
  | "unavailable";

type EventTypeOption = { uri: string; name: string; duration: number };

export function NoticeBox({ notice }: { notice: CalendlyNotice | null }) {
  if (!notice) return null;
  return (
    <p
      role="status"
      className={
        notice.tone === "success"
          ? "text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2"
          : "text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2"
      }
    >
      {notice.text}
    </p>
  );
}

export default function CalendlyCard({
  status,
  name,
  eventTypes,
  chosenUri,
  waiting,
  notice,
}: {
  status: CalendlyStatus;
  name: string | null;
  eventTypes: EventTypeOption[];
  chosenUri: string;
  waiting: number;
  notice: CalendlyNotice | null;
}) {
  const router = useRouter();
  const [choice, setChoice] = useState(chosenUri);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);

  const connectHref = calendlyConnectHref(CALENDLY_SETTINGS_PATH);
  const chosenKnown = !choice || eventTypes.some((et) => et.uri === choice);

  async function choose(uri: string) {
    const previous = choice;
    setChoice(uri);
    setSaving(true);
    setSaved(null);
    setError(null);
    try {
      const res = await apiFetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ calendly_event_type_uri: uri }),
      });
      const { queued } = (await res.json()) as { queued?: number };
      setSaved(
        queued
          ? `Saved. ${queued} waiting booking link${queued === 1 ? " is" : "s are"} being created now.`
          : "Saved.",
      );
      router.refresh();
    } catch (err) {
      setChoice(previous);
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function disconnect() {
    if (
      !window.confirm(
        "Disconnect Calendly? Booking links you already have keep working. New ones wait until you connect again.",
      )
    )
      return;
    setDisconnecting(true);
    setError(null);
    try {
      await apiFetch("/api/calendly/connection", { method: "DELETE" });
      router.replace(CALENDLY_SETTINGS_PATH);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't disconnect. Please try again.");
    } finally {
      setDisconnecting(false);
    }
  }

  return (
    <div className="card p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-slate-200 inline-flex items-center gap-2">
            <CalendarCheck2 className="h-4 w-4 text-indigo-400" /> Calendly
          </h2>
          <p className="text-xs text-slate-500 mt-1 max-w-prose">
            Each business in a campaign gets its own single-use link to book a
            call on your Calendly. Nothing is booked or sent for you.
          </p>
        </div>
        {status === "connected" && (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-400 shrink-0">
            <CheckCircle2 className="h-3.5 w-3.5" /> Connected
          </span>
        )}
      </div>

      <NoticeBox notice={notice} />

      {status === "not_connected" && (
        <div className="space-y-3">
          {waiting > 0 && (
            <p className="text-sm text-amber-300">
              {waiting} booking link{waiting === 1 ? " is" : "s are"} waiting
              for Calendly.
            </p>
          )}
          <Button asChild>
            <a href={connectHref}>Connect Calendly</a>
          </Button>
          <p className="text-xs text-slate-500">
            You&apos;ll sign in to Calendly, approve access, and come straight
            back here.
          </p>
        </div>
      )}

      {status === "needs_reconnect" && (
        <div className="space-y-3">
          <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
            Calendly stopped accepting the connection
            {name ? (
              <>
                {" "}for <span className="font-medium">{name}</span>
              </>
            ) : null}
            . This happens when access is removed in Calendly. Reconnect to keep
            creating booking links.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild>
              <a href={connectHref}>Reconnect Calendly</a>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-slate-400"
              disabled={disconnecting}
              onClick={disconnect}
            >
              {disconnecting ? "Disconnecting…" : "Disconnect"}
            </Button>
          </div>
        </div>
      )}

      {(status === "connected" || status === "unavailable") && (
        <div className="space-y-4">
          <p className="text-sm text-slate-300">
            Connected as{" "}
            <span className="font-medium text-slate-100">{name ?? "your Calendly account"}</span>.
          </p>

          {status === "unavailable" ? (
            <p className="text-sm text-slate-400">
              Your Calendly event types couldn&apos;t be loaded just now. Reload
              the page to try again.
            </p>
          ) : eventTypes.length === 0 ? (
            <div className="text-sm text-slate-400 space-y-2">
              <p>
                Your Calendly account has no active event types. Create one in
                Calendly (a 15–30 minute call works best), then reload this
                page.
              </p>
              <a
                href="https://calendly.com/event_types/user/me"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:underline"
              >
                Open Calendly <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ) : (
            <label className="block">
              <span className="block text-xs font-medium text-slate-300 mb-1.5">
                Event type for booking links
              </span>
              <select
                className={inputClass}
                value={choice}
                disabled={saving}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="">Best match</option>
                {!chosenKnown && (
                  <option value={choice}>No longer active in Calendly</option>
                )}
                {eventTypes.map((et) => (
                  <option key={et.uri} value={et.uri}>
                    {et.name} ({et.duration} min)
                  </option>
                ))}
              </select>
              <span className="block text-xs text-slate-500 mt-1.5 max-w-prose">
                {choice
                  ? chosenKnown
                    ? "Every booking link uses this event type."
                    : "This event type was turned off or deleted in Calendly. Choose another one."
                  : "The event type that best fits a short discovery call is chosen when the first link is made, then used for every link after it."}
              </span>
              <span className="block text-xs mt-1 min-h-4" aria-live="polite">
                {saving ? (
                  <span className="text-slate-500">Saving…</span>
                ) : saved ? (
                  <span className="text-emerald-400">{saved}</span>
                ) : null}
              </span>
            </label>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <a href={connectHref}>Reconnect</a>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-slate-400"
              disabled={disconnecting}
              onClick={disconnect}
            >
              {disconnecting ? "Disconnecting…" : "Disconnect"}
            </Button>
          </div>
        </div>
      )}

      {error && <FormMessage>{error}</FormMessage>}
    </div>
  );
}
