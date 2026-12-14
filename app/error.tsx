"use client";

import Link from "next/link";
import { unstable_isUnrecognizedActionError as isStalePageError } from "next/navigation";
import { useEffect } from "react";

// Catches render errors below the root layout, so the page keeps the app's
// fonts and theme. Errors in the root layout itself go to global-error.tsx.
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // A form sent from a page that was opened before the last release: the
  // server no longer has the action that page asks for. "Try again" would
  // send the same request again, so the only way on is a fresh copy of the
  // page. See "Pages opened before a release" in README.md.
  // A plain boolean, so TypeScript keeps `error` usable in the other branch.
  const stalePage: boolean = isStalePageError(error);

  useEffect(() => {
    if (!stalePage) console.error(error);
  }, [error, stalePage]);

  if (stalePage) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-4 text-center">
        <h1 className="text-2xl font-semibold text-slate-100">
          This page is out of date
        </h1>
        <p className="mt-2 max-w-md text-sm text-slate-400">
          Visibility Studio was updated while you had this page open. Reload
          it and try again. Anything you typed will need to be entered again.
        </p>
        <div className="mt-6">
          <button
            onClick={() => window.location.reload()}
            className="bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium px-5 py-2.5 rounded-lg transition-colors"
          >
            Reload page
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-semibold text-slate-100">
        Something went wrong
      </h1>
      <p className="mt-2 text-sm text-slate-400">
        The page hit an unexpected error. Try again, and if it keeps happening,
        let us know.
      </p>
      {error.digest && (
        <p className="mt-2 text-xs font-mono text-slate-500">
          Reference: {error.digest}
        </p>
      )}
      <div className="mt-6 flex gap-3">
        <button
          onClick={reset}
          className="bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium px-5 py-2.5 rounded-lg transition-colors"
        >
          Try again
        </button>
        <Link
          href="/"
          className="border border-ink-700 hover:bg-ink-800 text-slate-200 text-sm font-medium px-5 py-2.5 rounded-lg transition-colors"
        >
          Go home
        </Link>
      </div>
    </div>
  );
}
