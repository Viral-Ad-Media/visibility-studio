"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  SearchCheck,
  Radar,
  Megaphone,
  Settings,
  History,
  Users,
  Send,
  Gift,
  ShieldAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";

const links = [
  {
    href: "/app",
    label: "Audits",
    icon: LayoutDashboard,
    tourId: "tour-nav-audits",
  },
  {
    href: "/app/new",
    label: "New audit",
    icon: SearchCheck,
    tourId: "tour-nav-new-audit",
  },
  {
    href: "/app/campaigns",
    label: "Campaigns",
    icon: Megaphone,
    tourId: "tour-nav-campaigns",
  },
  {
    href: "/app/contacts",
    label: "Contacts",
    icon: Users,
    tourId: "tour-nav-contacts",
  },
  {
    href: "/app/emails",
    label: "Emails",
    icon: Send,
    tourId: "tour-nav-emails",
  },
  {
    href: "/app/referrals",
    label: "Referrals",
    icon: Gift,
    tourId: "tour-nav-referrals",
  },
  {
    href: "/app/audit-trail",
    label: "Audit trail",
    icon: History,
    tourId: "tour-nav-audit-trail",
  },
  {
    href: "/app/settings",
    label: "Settings",
    icon: Settings,
    tourId: "tour-nav-settings",
  },
];

export default function Nav({
  isPlatformAdmin,
  mobileOpen,
  onMobileClose,
}: {
  isPlatformAdmin?: boolean;
  mobileOpen: boolean;
  onMobileClose: () => void;
}) {
  const pathname = usePathname();

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onMobileClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen, onMobileClose]);

  const navContent = (isMobile: boolean) => (
    <>
      <div className="flex h-14 items-center justify-between px-4 border-b border-ink-700 shrink-0">
        <Link
          href="/"
          onClick={isMobile ? onMobileClose : undefined}
          className="flex items-center gap-2.5"
        >
          <Radar className="w-5 h-5 text-indigo-400 shrink-0" />
          <span className="font-bold text-sm text-slate-100 tracking-tight">
            Visibility Studio
          </span>
        </Link>
        {isMobile && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onMobileClose}
            aria-label="Close navigation menu"
            className="h-9 w-9 text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </Button>
        )}
      </div>

      <div className="flex-1 p-3 space-y-0.5 overflow-y-auto overscroll-contain">
        {links.map(({ href, label, icon: Icon, tourId }) => {
          const active =
            href === "/app" ? pathname === "/app" : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              id={!isMobile ? tourId : undefined}
              aria-current={active ? "page" : undefined}
              onClick={isMobile ? onMobileClose : undefined}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors duration-150 ${
                active
                  ? "bg-ink-800 text-slate-100 font-medium"
                  : "text-slate-400 hover:bg-ink-800/60 hover:text-slate-200"
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${active ? "text-indigo-400" : "text-slate-500"}`}
              />
              {label}
            </Link>
          );
        })}
      </div>

      {isPlatformAdmin && (
        <div className="p-3 border-t border-ink-700 shrink-0">
          <Link
            href="/admin"
            onClick={isMobile ? onMobileClose : undefined}
            className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-rose-300 bg-rose-500/10 hover:bg-rose-500/15 transition-colors duration-150"
            title="Cross-tenant platform admin dashboard"
          >
            <ShieldAlert className="w-4 h-4 shrink-0" />
            Admin
          </Link>
        </div>
      )}
    </>
  );

  return (
    <>
      <nav
        id="cockpit-navigation"
        aria-label="App navigation"
        className="hidden md:flex w-56 shrink-0 border-r border-ink-700 bg-ink-900 flex-col sticky top-0 h-screen"
      >
        {navContent(false)}
      </nav>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onMobileClose}
          />
          <nav className="relative z-10 flex w-64 max-w-[80vw] h-full flex-col bg-ink-900 border-r border-ink-700 shadow-2xl">
            {navContent(true)}
          </nav>
        </div>
      )}
    </>
  );
}
