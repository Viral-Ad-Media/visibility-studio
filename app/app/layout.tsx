import { redirect } from "next/navigation";
import { after } from "next/server";
import CockpitShell from "@/components/CockpitShell";
import type {
  NotificationItem,
  WorkspaceInvite,
  WorkspaceOption,
} from "@/components/TopBar";
import { requireUser } from "@/lib/auth";
import db, { getRequestAccount, serviceDb } from "@/lib/db";
import { checkQueueHealth, queueHealthCheckDue } from "@/lib/alerts";
import { getCreditBalance } from "@/lib/billing";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { hasAppAccess, type Account } from "@/lib/shared";
import { TooltipProvider } from "@/components/ui/tooltip";

export const dynamic = "force-dynamic";

export default async function CockpitLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // First, so a signed-out, unverified or unmatched visitor is sent to the
  // right screen instead of failing on the first database read.
  const user = await requireUser();
  const { userId, accountId, role } = await getRequestAccount();
  if (!accountId) redirect("/onboarding");

  const [account, creditBalance, admin, accounts, notifications, invites] =
    await Promise.all([
      db
        .prepare(
          "SELECT id, name, access_granted, trial_ends_at FROM vis_accounts WHERE id = ?",
        )
        .get(accountId) as Promise<Account | undefined>,
      getCreditBalance(accountId),
      isPlatformAdmin(user),
      serviceDb
        .prepare(
          `SELECT a.id, a.name, au.role
           FROM vis_accounts a
           JOIN vis_account_users au ON au.account_id = a.id
           WHERE au.user_id = ?
           ORDER BY a.id
           LIMIT 100`,
        )
        .all(userId) as Promise<WorkspaceOption[]>,
      db
        .prepare(
          `SELECT id, action, description, cost_usd, created_at
           FROM vis_audit_log
           ORDER BY id DESC
           LIMIT 8`,
        )
        .all()
        .catch(() => []) as Promise<NotificationItem[]>,
      user.emailConfirmedAt && user.email
        ? (serviceDb
            .prepare(
              `SELECT i.account_id, a.name
               FROM vis_team_invites i
               JOIN vis_accounts a ON a.id = i.account_id
               WHERE i.email = ?
               ORDER BY i.created_at DESC
               LIMIT 20`,
            )
            .all(user.email.toLowerCase()) as Promise<WorkspaceInvite[]>)
        : Promise.resolve([] as WorkspaceInvite[]),
    ]);

  if (!hasAppAccess(account)) redirect("/billing");

  // Someone using the app is the moment a stuck queue matters, and the only
  // regular traffic there is to notice it on. Runs after the response, and at
  // most once every few minutes per server instance.
  if (queueHealthCheckDue()) after(() => checkQueueHealth());

  const onTrial = !account!.access_granted && !!account!.trial_ends_at;
  const trialDaysLeft = onTrial
    ? Math.max(
        0,
        Math.ceil(
          (new Date(account!.trial_ends_at!).getTime() - Date.now()) /
            86_400_000,
        ),
      )
    : 0;

  return (
    <TooltipProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-ink-800 focus:px-4 focus:py-2 focus:text-sm focus:text-slate-100"
      >
        Skip to content
      </a>
      <CockpitShell
        accountId={accountId}
        accountName={account!.name}
        role={role ?? "member"}
        userEmail={user.email}
        accounts={accounts}
        invites={invites}
        notifications={notifications}
        creditBalance={creditBalance}
        onTrial={onTrial}
        trialDaysLeft={trialDaysLeft}
        isPlatformAdmin={!!admin}
      >
        {children}
      </CockpitShell>
    </TooltipProvider>
  );
}
