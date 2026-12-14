import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NoticeBox } from "@/components/CalendlyCard";
import {
  CALENDLY_SETTINGS_PATH,
  calendlyConnectHref,
  type CalendlyNotice,
} from "@/lib/calendly-connect";
import {
  CALENDLY_CONNECTION_MESSAGES,
  CALENDLY_EVENT_TYPE_MESSAGES,
  CALENDLY_RECONNECT_MESSAGE,
} from "@/lib/engine/errors";

function plural(n: number) {
  return `${n} booking link${n === 1 ? " is" : "s are"}`;
}

/**
 * One line at the top of a campaign when its booking links are waiting on
 * something the account fixes, with the button that fixes it. Connecting from
 * here comes back to this campaign.
 */
export default function CalendlyWaitingBanner({
  campaignId,
  bookingErrors,
  notice,
}: {
  campaignId: number;
  bookingErrors: (string | null)[];
  notice: CalendlyNotice | null;
}) {
  const connection = bookingErrors.filter(
    (e) => e && CALENDLY_CONNECTION_MESSAGES.includes(e),
  );
  const eventType = bookingErrors.filter(
    (e) => e && CALENDLY_EVENT_TYPE_MESSAGES.includes(e),
  ).length;
  const reconnect = connection.includes(CALENDLY_RECONNECT_MESSAGE);
  if (!notice && connection.length === 0 && eventType === 0) return null;

  return (
    <div className="mt-4 space-y-2">
      <NoticeBox notice={notice} />
      {connection.length > 0 && (
        <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-300 inline-flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-amber-400 shrink-0" />
            {plural(connection.length)} waiting for Calendly.{" "}
            {reconnect
              ? "Reconnect it and they'll be created right away."
              : "Connect it and they'll be created right away."}
          </p>
          <Button asChild size="sm">
            <a href={calendlyConnectHref(`/app/campaigns/${campaignId}`)}>
              {reconnect ? "Reconnect Calendly" : "Connect Calendly"}
            </a>
          </Button>
        </div>
      )}
      {eventType > 0 && (
        <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-300 inline-flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-amber-400 shrink-0" />
            {plural(eventType)} waiting for a Calendly event type.
          </p>
          <Button asChild size="sm" variant="outline">
            <Link href={CALENDLY_SETTINGS_PATH}>Choose an event type</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
