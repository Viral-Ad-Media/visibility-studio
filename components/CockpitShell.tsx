"use client";

import { useState, type ReactNode } from "react";
import Nav from "@/components/Nav";
import MobileBottomNav from "@/components/MobileBottomNav";
import TopBar, {
  type NotificationItem,
  type WorkspaceInvite,
  type WorkspaceOption,
} from "@/components/TopBar";
import ProductTour from "@/components/ProductTour";

export default function CockpitShell({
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
  isPlatformAdmin,
  children,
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
  isPlatformAdmin: boolean;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-screen w-full bg-ink-950">
      <Nav
        isPlatformAdmin={isPlatformAdmin}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
      />
      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          accountId={accountId}
          accountName={accountName}
          role={role}
          userEmail={userEmail}
          accounts={accounts}
          invites={invites}
          notifications={notifications}
          creditBalance={creditBalance}
          onTrial={onTrial}
          trialDaysLeft={trialDaysLeft}
          onMobileMenuOpen={() => setMobileOpen(true)}
        />
        <main
          id="main"
          className="flex-1 w-full min-w-0 px-4 pt-6 pb-20 sm:px-6 md:pb-6 lg:px-8"
        >
          {children}
        </main>
      </div>
      <MobileBottomNav />
      <ProductTour />
    </div>
  );
}
