"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Megaphone,
  SearchCheck,
  Send,
  Users,
} from "lucide-react";

const MOBILE_TABS = [
  {
    href: "/app",
    label: "Overview",
    icon: LayoutDashboard,
    match: (p: string) => p === "/app",
  },
  {
    href: "/app/audits",
    label: "Audits",
    icon: SearchCheck,
    match: (p: string) => p === "/app/audits" || p.startsWith("/app/audit/"),
  },
  {
    href: "/app/campaigns",
    label: "Campaigns",
    icon: Megaphone,
    match: (p: string) => p.startsWith("/app/campaigns"),
  },
  {
    href: "/app/contacts",
    label: "Contacts",
    icon: Users,
    match: (p: string) => p.startsWith("/app/contacts"),
  },
  {
    href: "/app/emails",
    label: "Emails",
    icon: Send,
    match: (p: string) => p.startsWith("/app/emails"),
  },
] as const;

export default function MobileBottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Mobile quick navigation"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      className="md:hidden fixed inset-x-0 bottom-0 z-30 border-t border-ink-700 bg-ink-950/95 backdrop-blur"
    >
      <div className="grid grid-cols-5 h-14">
        {MOBILE_TABS.map(({ href, label, icon: Icon, match }) => {
          const active = match(pathname);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors duration-150 ${
                active
                  ? "text-indigo-400"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate max-w-full px-1">{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
