import db, { getCurrentAccountId, serviceDb } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/auth";
import {
  getConnectionStatus,
  listEventTypes,
  type CalendlyEventType,
} from "@/lib/engine/calendly";
import {
  CALENDLY_CONNECTION_MESSAGES,
  CalendlyAuthError,
} from "@/lib/engine/errors";
import { calendlyNotice } from "@/lib/calendly-connect";
import { countWaitingBookingLinks } from "@/lib/calendly-waiting";
import type { CalendlyStatus } from "@/components/CalendlyCard";
import SettingsTabs from "@/components/settings/SettingsTabs";
import ProfileSection from "@/components/settings/ProfileSection";
import TeamSection from "@/components/settings/TeamSection";
import IntegrationsSection from "@/components/settings/IntegrationsSection";
import PwaPushSection from "@/components/settings/PwaPushSection";

export const dynamic = "force-dynamic";

export default async function SettingsPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{
    tab?: string;
    calendly_connected?: string;
    calendly_error?: string;
    queued?: string;
  }>;
}) {
  const [searchParams, accountId, user] = await Promise.all([
    searchParamsPromise,
    getCurrentAccountId(),
    getAuthenticatedUser(),
  ]);

  const [rows, calendly, members, pushCount, waiting] = await Promise.all([
    db
      .prepare("SELECT key, value FROM vis_settings WHERE account_id = ?")
      .all(accountId) as Promise<{ key: string; value: string }[]>,
    getConnectionStatus(accountId),
    serviceDb
      .prepare(
        `SELECT au.user_id, au.role, COALESCE(u.email, '') AS email
         FROM vis_account_users au
         JOIN public.vis_users u ON u.id = au.user_id
         WHERE au.account_id = ?
         ORDER BY au.created_at`,
      )
      .all(accountId) as Promise<
      { user_id: string; role: string; email: string }[]
    >,
    (
      serviceDb
        .prepare(
          "SELECT COUNT(*)::int AS n FROM public.vis_push_subscriptions WHERE account_id = ?",
        )
        .get(accountId) as Promise<{ n: number } | undefined>
    ).catch(() => ({ n: 0 })),
    countWaitingBookingLinks(db, CALENDLY_CONNECTION_MESSAGES),
  ]);
  const settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));

  // Loading the event types is also the check that Calendly still accepts
  // the stored connection.
  let eventTypes: CalendlyEventType[] = [];
  let calendlyStatus: CalendlyStatus = "not_connected";
  if (calendly.connected) {
    try {
      eventTypes = await listEventTypes(accountId);
      calendlyStatus = "connected";
    } catch (err) {
      calendlyStatus =
        err instanceof CalendlyAuthError ? "needs_reconnect" : "unavailable";
    }
  }

  const initialTab =
    searchParams.calendly_connected || searchParams.calendly_error
      ? "integrations"
      : searchParams.tab === "team" ||
          searchParams.tab === "integrations" ||
          searchParams.tab === "app"
        ? searchParams.tab
        : "profile";

  return (
    <div className="w-full">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-100">Settings</h1>
        <p className="text-sm text-slate-500 mt-1">
          Account, team, integrations, and mobile app &amp; push notifications.
        </p>
      </div>
      <SettingsTabs
        initialTab={initialTab}
        profile={<ProfileSection email={user?.email ?? ""} />}
        team={<TeamSection members={members} currentUserId={user?.id ?? ""} />}
        integrations={
          <IntegrationsSection
            status={calendlyStatus}
            name={calendly.name}
            eventTypes={eventTypes.map(({ uri, name, duration }) => ({
              uri,
              name,
              duration,
            }))}
            chosenUri={settings.calendly_event_type_uri ?? ""}
            waiting={waiting}
            notice={calendlyNotice(searchParams)}
          />
        }
        app={
          <PwaPushSection
            accountId={accountId}
            initialAccountSubscribedCount={pushCount?.n ?? 0}
          />
        }
      />
    </div>
  );
}
