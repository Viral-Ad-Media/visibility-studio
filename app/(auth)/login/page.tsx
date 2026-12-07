import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AuthUnavailable from "@/components/AuthUnavailable";
import SubmitButton from "@/components/SubmitButton";
import { Field, FormMessage, inputClass as input } from "@/components/ui/field";
import { getSessionState } from "@/lib/auth";
import { isAuthConfigured } from "@/lib/auth-config";
import { authErrorMessage, authNoticeMessage, authUrl, safeNextPath } from "@/lib/auth-forms";
import { recallPendingEmail } from "@/lib/auth-pending-email";
import { logout, signIn } from "../actions";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ next?: string; error?: string; notice?: string }>;
}) {
  if (!isAuthConfigured()) return <AuthUnavailable />;
  const searchParams = await searchParamsPromise;
  // `next` round-trips through a query string anyone can craft, so only
  // follow same-site paths.
  const next = safeNextPath(searchParams.next);
  const state = await getSessionState();
  if (state.status === "signed_in") redirect(next);
  if (state.status === "unverified") redirect(authUrl("/verify-email", { next }));

  if (state.status === "blocked") {
    return (
      <div className="card p-6 space-y-4">
        <h1 className="text-lg font-semibold text-slate-100">We can&apos;t open your workspace</h1>
        <FormMessage>{authErrorMessage("blocked")}</FormMessage>
        <form action={logout}>
          <SubmitButton variant="outline" className="w-full" pendingLabel="Signing out…">
            Sign out
          </SubmitButton>
        </form>
      </div>
    );
  }

  const error = authErrorMessage(searchParams.error);
  const notice = authNoticeMessage(searchParams.notice);
  const email = await recallPendingEmail();
  return (
    <form action={signIn} className="card p-6 space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-100">Sign in</h1>
        <p className="text-sm text-slate-400 mt-1">
          Welcome back. Enter your details to open your workspace.
        </p>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {notice && !error && <FormMessage tone="success">{notice}</FormMessage>}
      <input type="hidden" name="next" value={next} />
      <Field label="Email">
        <input
          className={input}
          type="email"
          name="email"
          autoComplete="email"
          defaultValue={email ?? ""}
          required
          autoFocus={!email}
        />
      </Field>
      <Field label="Password">
        <input
          className={input}
          type="password"
          name="password"
          autoComplete="current-password"
          required
          autoFocus={!!email}
        />
      </Field>
      <SubmitButton size="lg" className="w-full" pendingLabel="Signing in…">
        Sign in
      </SubmitButton>
      <div className="flex items-center justify-between text-sm">
        <Link href="/forgot-password" className="text-indigo-400 hover:text-indigo-300">
          Forgot your password?
        </Link>
        <Link href="/signup" className="text-slate-400 hover:text-slate-200">
          Create an account
        </Link>
      </div>
    </form>
  );
}
