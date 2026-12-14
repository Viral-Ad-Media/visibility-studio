"use client";
import { apiFetch } from "@/lib/client-request";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  ExternalLink,
  RotateCw,
  Loader2,
} from "lucide-react";
import type { CampaignBusinessRow } from "@/lib/shared";
import { CAMPAIGN_STAGES, safeExternalUrl } from "@/lib/shared";
import StatusSelect from "@/components/StatusSelect";
import StatusBadge from "@/components/StatusBadge";
import {
  CALENDLY_CONNECTION_MESSAGES,
  CALENDLY_RECONNECT_MESSAGE,
  CALENDLY_WAITING_MESSAGES,
} from "@/lib/engine/errors";
import {
  CALENDLY_SETTINGS_PATH,
  calendlyConnectHref,
} from "@/lib/calendly-connect";


const JOB_STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-500/10 text-amber-400 border-amber-500/30",
  running: "bg-cyan-500/10 text-cyan-400 border-cyan-500/30",
  ready: "bg-emerald-500/10 text-emerald-400 border-emerald-500/30",
  error: "bg-red-500/10 text-red-400 border-red-500/30",
  waiting: "bg-slate-500/10 text-slate-300 border-slate-500/30",
};

/** A booking link held up by something fixed in Calendly or Settings. */
function bookingWait(r: CampaignBusinessRow): {
  label: string;
  href: string;
} | null {
  if (
    r.booking_status !== "error" ||
    !r.booking_error ||
    !CALENDLY_WAITING_MESSAGES.includes(r.booking_error)
  )
    return null;
  if (CALENDLY_CONNECTION_MESSAGES.includes(r.booking_error)) {
    return {
      label:
        r.booking_error === CALENDLY_RECONNECT_MESSAGE
          ? "Reconnect Calendly"
          : "Connect Calendly",
      href: calendlyConnectHref(`/app/campaigns/${r.campaign_id}`),
    };
  }
  return { label: "Open Settings", href: CALENDLY_SETTINGS_PATH };
}

function JobBadge({ label, status }: { label: string; status: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full border whitespace-nowrap ${JOB_STATUS_STYLES[status]}`}
    >
      {status === "running" && (
        <Loader2 className="w-3 h-3 motion-safe:animate-spin" />
      )}
      {label}: {status}
    </span>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch (error) {
          window.alert(
            error instanceof Error
              ? error.message
              : "Operation failed. Please try again.",
          );
        }
      }}
      className="flex items-center gap-1.5 text-xs bg-ink-800 hover:bg-ink-700 border border-ink-700 text-slate-300 px-2.5 py-1.5 rounded-lg"
    >
      {copied ? (
        <Check className="w-3.5 h-3.5 text-emerald-400" />
      ) : (
        <Copy className="w-3.5 h-3.5" />
      )}
      {copied ? "Copied" : label}
    </button>
  );
}

function RequeueButton({
  campaignBusinessId,
  type,
  label,
}: {
  campaignBusinessId: number;
  type: "build_redesign" | "create_booking_link";
  label: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      disabled={busy}
      onClick={async () => {
        try {
          setBusy(true);
          await apiFetch(
            `/api/campaign-businesses/${campaignBusinessId}/requeue`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ type }),
            },
          );
          setBusy(false);
          router.refresh();
        } catch (error) {
          window.alert(
            error instanceof Error
              ? error.message
              : "Operation failed. Please try again.",
          );
        } finally {
          setBusy(false);
        }
      }}
      className="flex items-center gap-1.5 text-xs bg-ink-800 hover:bg-ink-700 border border-ink-700 text-slate-300 px-2.5 py-1.5 rounded-lg disabled:opacity-50"
    >
      <RotateCw className="w-3.5 h-3.5" />
      {label}
    </button>
  );
}

function Row({ r }: { r: CampaignBusinessRow }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const router = useRouter();

  async function setStage(stage: string) {
    try {
      setSaving(true);
      await apiFetch(`/api/campaign-businesses/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage }),
      });
      setSaving(false);
      router.refresh();
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : "Operation failed. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  const hasEmail = r.email && r.email !== "not found";
  const safeWebsite = safeExternalUrl(r.website);
  const safeMapsUrl = safeExternalUrl(r.maps_url);
  const safeBookingLink = safeExternalUrl(r.booking_link);
  const wait = bookingWait(r);
  const bookingBadge = wait ? "waiting" : r.booking_status;
  const readyToSendEmail =
    r.outreach_email &&
    (r.outreach_subject ? `Subject: ${r.outreach_subject}\n\n` : "") +
      r.outreach_email +
      (r.booking_status === "ready" && safeBookingLink
        ? `\n\nPick a time that works: ${safeBookingLink}`
        : "");

  return (
    <div className="card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 p-4 text-left hover:bg-ink-800/50"
      >
        {open ? (
          <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
        )}
        <div className="flex-1 min-w-[10rem]">
          <div className="font-medium text-slate-100 line-clamp-2 sm:truncate">{r.name}</div>
          <div className="text-xs text-slate-500 truncate">
            {[r.category, r.location].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <JobBadge label="Mockup" status={r.redesign_status} />
          <JobBadge label="Link" status={bookingBadge} />
        </div>
        {r.priority && (
          <StatusBadge status={r.priority} />
        )}
      </button>

      {open && (
        <div className="border-t border-ink-700 p-5 space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            {safeWebsite && (
              <a
                href={safeWebsite}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-xs bg-ink-800 hover:bg-ink-700 border border-ink-700 text-slate-300 px-2.5 py-1.5 rounded-lg"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Live site
              </a>
            )}
            {safeMapsUrl && (
              <a
                href={safeMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-xs bg-ink-800 hover:bg-ink-700 border border-ink-700 text-slate-300 px-2.5 py-1.5 rounded-lg"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Maps
              </a>
            )}
            {hasEmail && <CopyButton text={r.email!} label="Copy email" />}
            {r.phone && (
              <span className="text-xs text-slate-400">{r.phone}</span>
            )}
            <div className="ml-auto flex items-center gap-2">
              <span className="text-xs text-slate-500" aria-hidden>
                Stage
              </span>
              <StatusSelect
                label={`Pipeline stage for ${r.name}`}
                value={r.stage}
                options={CAMPAIGN_STAGES}
                disabled={saving}
                onChange={setStage}
              />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-ink-950 border border-ink-700 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-300">
                  Redesign mockup
                </div>
                <JobBadge label="Mockup" status={r.redesign_status} />
              </div>
              {r.redesign_status === "ready" && (
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`/api/campaign-businesses/${r.id}/redesign`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1.5 text-xs bg-ink-800 hover:bg-ink-700 border border-ink-700 text-slate-300 px-2.5 py-1.5 rounded-lg w-fit"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> View mockup
                  </a>
                </div>
              )}
              {r.redesign_status === "error" && r.redesign_error && (
                <div className="text-xs text-red-400">{r.redesign_error}</div>
              )}
              {(r.redesign_status === "error" ||
                r.redesign_status === "ready") && (
                <RequeueButton
                  campaignBusinessId={r.id}
                  type="build_redesign"
                  label={r.redesign_status === "error" ? "Retry" : "Regenerate"}
                />
              )}
            </div>

            <div className="bg-ink-950 border border-ink-700 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-300">
                  Booking link
                </div>
                <JobBadge label="Link" status={bookingBadge} />
              </div>
              {r.booking_status === "ready" && safeBookingLink && (
                <div className="flex items-center gap-2 flex-wrap">
                  <a
                    href={safeBookingLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-indigo-400 hover:underline truncate"
                  >
                    {safeBookingLink}
                  </a>
                  <CopyButton text={safeBookingLink} label="Copy link" />
                </div>
              )}
              {r.booking_event_type && (
                <div className="text-xs text-slate-500">
                  Event type: {r.booking_event_type}
                </div>
              )}
              {wait && r.booking_error && (
                <div className="text-xs text-slate-400">
                  {r.booking_error}{" "}
                  {wait.href.startsWith("/api/") ? (
                    // Leaves for Calendly, so a full page load, not a Link.
                    <a
                      href={wait.href}
                      className="text-indigo-400 underline hover:text-indigo-300"
                    >
                      {wait.label}
                    </a>
                  ) : (
                    <Link
                      href={wait.href}
                      className="text-indigo-400 underline hover:text-indigo-300"
                    >
                      {wait.label}
                    </Link>
                  )}
                </div>
              )}
              {!wait && r.booking_status === "error" && r.booking_error && (
                <div className="text-xs text-red-400">{r.booking_error}</div>
              )}
              {((r.booking_status === "error" && !wait) ||
                r.booking_status === "ready") && (
                <RequeueButton
                  campaignBusinessId={r.id}
                  type="create_booking_link"
                  label={r.booking_status === "error" ? "Retry" : "Regenerate"}
                />
              )}
            </div>
          </div>

          {readyToSendEmail && (
            <div className="bg-ink-950 border border-ink-700 rounded-lg p-4">
              <div className="flex items-center justify-between mb-2">
                <div className="text-xs font-semibold text-slate-300">
                  Ready-to-send email
                  {r.booking_status !== "ready" && (
                    <span className="text-slate-500 normal-case font-normal">
                      {" "}
                      (booking link not ready yet — will be appended once
                      generated)
                    </span>
                  )}
                </div>
                <CopyButton text={readyToSendEmail} label="Copy email" />
              </div>
              <div className="text-sm text-slate-300 whitespace-pre-wrap">
                {readyToSendEmail}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function CampaignBusinessTable({
  rows,
}: {
  rows: CampaignBusinessRow[];
}) {
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <Row key={r.id} r={r} />
      ))}
    </div>
  );
}
