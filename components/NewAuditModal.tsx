"use client";

import { useEffect, useId, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { SearchCheck, Sparkles, X } from "lucide-react";
import { apiFetch } from "@/lib/client-request";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Field, FormMessage, inputClass as input } from "@/components/ui/field";

const QUICK_EXAMPLES = [
  { label: "Dentists · Dallas", category: "dentists", location: "Dallas, TX" },
  {
    label: "Roofing · Atlanta",
    category: "roofing companies",
    location: "Atlanta, GA",
  },
  { label: "Med Spas · Miami", category: "med spas", location: "Miami, FL" },
  {
    label: "HVAC · Phoenix",
    category: "HVAC contractors",
    location: "Phoenix, AZ",
  },
] as const;

const COUNT_PRESETS = [10, 20, 35, 50] as const;

export default function NewAuditModal({
  defaultOpen = false,
  triggerLabel = "New audit",
  variant = "default",
  size = "default",
  className,
  id,
}: {
  defaultOpen?: boolean;
  triggerLabel?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  id?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const titleId = useId();
  const descId = useId();

  const [open, setOpen] = useState(defaultOpen);
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState("");
  const [count, setCount] = useState(10);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);

  function closeModal() {
    if (busy) return;
    setOpen(false);
    setError(null);
    if (typeof window !== "undefined" && window.location.search.includes("new=1")) {
      const next = new URLSearchParams(window.location.search);
      next.delete("new");
      const qs = next.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    }
  }

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch("/api/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: category.trim(),
          location: location.trim(),
          target_count: count,
          notes: notes.trim(),
        }),
      });
      const { id: auditId } = await res.json();
      setOpen(false);
      router.push(`/app/audit/${auditId}`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Operation failed. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        id={id}
        type="button"
        variant={variant}
        size={size}
        className={className}
        onClick={() => setOpen(true)}
      >
        <SearchCheck />
        {triggerLabel}
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/65 backdrop-blur-xs p-4 sm:p-6 overflow-y-auto overscroll-contain"
          onClick={closeModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-2xl border border-ink-700 bg-ink-900 shadow-2xl shadow-black/50 my-auto overflow-hidden"
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-4 sm:px-6 sm:pt-6 border-b border-ink-800">
              <div className="flex items-start gap-3 min-w-0">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-indigo-500/25 bg-indigo-500/10 text-indigo-400">
                  <SearchCheck className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <h2
                    id={titleId}
                    className="text-base font-semibold text-slate-100"
                  >
                    New visibility audit
                  </h2>
                  <p
                    id={descId}
                    className="text-xs text-slate-400 mt-0.5 leading-relaxed"
                  >
                    Discover local businesses, score their SEO &amp; conversion
                    gaps, find public emails, and draft personalized outreach.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={busy}
                onClick={closeModal}
                aria-label="Close new audit dialog"
                className="h-8 w-8 shrink-0 text-slate-400 hover:text-slate-100 -mr-1 -mt-1"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {/* Modal Form */}
            <form onSubmit={submit} className="p-5 sm:p-6 space-y-5">
              {/* Quick-fill examples */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 mr-1">
                  <Sparkles className="h-3 w-3 text-indigo-400" />
                  Try:
                </span>
                {QUICK_EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => {
                      setCategory(ex.category);
                      setLocation(ex.location);
                    }}
                    className="rounded-md border border-ink-700 bg-ink-800/70 hover:bg-ink-800 hover:border-ink-600 px-2 py-1 text-[11px] text-slate-300 transition-colors duration-150"
                  >
                    {ex.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Niche / category">
                  <input
                    className={input}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="dentists, roofing companies, med spas…"
                    required
                    autoFocus
                  />
                </Field>
                <Field label="Location">
                  <input
                    className={input}
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Dallas, TX · London · Atlanta…"
                    required
                  />
                </Field>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor={`${titleId}-count`}
                    className="text-xs font-medium text-slate-300"
                  >
                    Target businesses{" "}
                    <span className="font-normal text-slate-500">(1–50)</span>
                  </label>
                  <div className="flex items-center gap-1">
                    {COUNT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCount(preset)}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors duration-150 ${
                          count === preset
                            ? "bg-indigo-500/20 text-indigo-300 border border-indigo-500/40"
                            : "bg-ink-800 text-slate-400 border border-ink-700 hover:text-slate-200"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id={`${titleId}-count`}
                  type="number"
                  min={1}
                  max={50}
                  required
                  className={input + " tabular-nums"}
                  value={count}
                  onChange={(e) =>
                    setCount(
                      Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                    )
                  }
                />
              </div>

              <Field label="Notes for the engine" optional>
                <textarea
                  className={input + " h-24 resize-y"}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. prioritize businesses with outdated mobile sites or no online booking…"
                />
              </Field>

              {error && <FormMessage>{error}</FormMessage>}

              <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:items-center sm:justify-between pt-2 border-t border-ink-800">
                <p className="text-xs text-slate-500">
                  Results stream in live as each business is scored.
                </p>
                <div className="flex items-center justify-end gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={closeModal}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={busy}>
                    <SearchCheck />
                    {busy ? "Queuing…" : "Queue audit"}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
