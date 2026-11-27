"use client";

import { useState, type ReactNode } from "react";

const TABS = [
  { key: "profile", label: "Profile" },
  { key: "team", label: "Team" },
  { key: "integrations", label: "Integrations" },
] as const;

export type TabKey = (typeof TABS)[number]["key"];

export default function SettingsTabs({
  initialTab = "profile",
  profile,
  team,
  integrations,
}: {
  initialTab?: TabKey;
  profile: ReactNode;
  team: ReactNode;
  integrations: ReactNode;
}) {
  const [active, setActive] = useState<TabKey>(initialTab);
  const panels: Record<TabKey, ReactNode> = { profile, team, integrations };

  return (
    <div>
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex gap-1 border-b border-ink-700 mb-6"
      >
        {TABS.map((t) => (
          <button
            key={t.key}
            id={`settings-tab-${t.key}`}
            type="button"
            role="tab"
            aria-selected={active === t.key}
            aria-controls={`settings-panel-${t.key}`}
            onClick={() => setActive(t.key)}
            className={`text-sm px-4 py-2 border-b-2 -mb-px transition-colors ${
              active === t.key
                ? "border-indigo-500 text-slate-100"
                : "border-transparent text-slate-500 hover:text-slate-300"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div
        id={`settings-panel-${active}`}
        role="tabpanel"
        aria-labelledby={`settings-tab-${active}`}
      >
        {panels[active]}
      </div>
    </div>
  );
}
