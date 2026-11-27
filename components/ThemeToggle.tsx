"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Moon, Sun } from "lucide-react";
import { THEME_STORAGE_KEY, type Theme } from "@/lib/theme";

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  // Suppress color transitions during the theme swap so surfaces don't smear.
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(style);

  root.classList.remove("light", "dark");
  root.classList.add(theme);
  void window.getComputedStyle(root).opacity;
  requestAnimationFrame(() => {
    style.remove();
  });

  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Private mode / blocked storage: the switch still applies for this page view.
  }
}

export default function ThemeToggle({
  variant = "icon",
  size = "default",
  className = "",
}: {
  variant?: "icon" | "row";
  size?: "default" | "sm";
  className?: string;
}) {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    setTheme(
      document.documentElement.classList.contains("light") ? "light" : "dark",
    );
  }, []);

  const next: Theme = theme === "light" ? "dark" : "light";
  const label = `Switch to ${next} mode`;

  const icon =
    theme === null ? (
      <span className="w-4 h-4 shrink-0" />
    ) : theme === "light" ? (
      <Moon className="w-4 h-4 shrink-0" />
    ) : (
      <Sun className="w-4 h-4 shrink-0" />
    );

  const iconBoxClass = size === "sm" ? "w-9 h-9" : "w-11 h-11";

  return (
    <Button
      variant="ghost"
      type="button"
      onClick={() => {
        const target: Theme = document.documentElement.classList.contains(
          "light",
        )
          ? "dark"
          : "light";
        applyTheme(target);
        setTheme(target);
      }}
      aria-label={label}
      title={label}
      className={
        variant === "row"
          ? `h-auto justify-start w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-slate-400 hover:bg-ink-800 hover:text-slate-200 ${className}`
          : `inline-flex items-center justify-center ${iconBoxClass} p-0 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-ink-800 transition-colors ${className}`
      }
    >
      {icon}
      {variant === "row" &&
        (theme === null
          ? "Theme"
          : theme === "light"
            ? "Dark mode"
            : "Light mode")}
    </Button>
  );
}
