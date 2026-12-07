import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AuthUnavailable from "@/components/AuthUnavailable";
import SubmitButton from "@/components/SubmitButton";
import { Field, FormMessage, inputClass as input } from "@/components/ui/field";
import { getSessionState } from "@/lib/auth";
import { isAuthConfigured } from "@/lib/auth-config";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  authErrorMessage,
  authUrl,
} from "@/lib/auth-forms";
import { recallPendingEmail } from "@/lib/auth-pending-email";
import { botCheckEnabled } from "@/lib/bot-check";
import { signUp } from "../actions";

export const metadata: Metadata = { title: "Create your account" };
export const dynamic = "force-dynamic";

export default async function SignupPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ ref?: string; error?: string }>;
}) {
  if (!isAuthConfigured()) return <AuthUnavailable />;
  const searchParams = await searchParamsPromise;
  // The referral code rides through verification and onboarding to createAccount().
  const ref = searchParams.ref?.trim().slice(0, 64) || null;
  const onboarding = authUrl("/onboarding", { ref });
  const state = await getSessionState();
  if (state.status === "signed_in") redirect(onboarding);
  if (state.status === "unverified") redirect(authUrl("/verify-email", { next: onboarding }));
  if (state.status === "blocked") redirect("/login");

  const error = authErrorMessage(searchParams.error);
  const email = searchParams.error ? await recallPendingEmail("sign-up") : null;
  // With the bot check on, the form has to be sent by the page's own scripts.
  const checked = botCheckEnabled();
  return (
    <form action={signUp} className="card p-6 space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-100">Create your account</h1>
        <p className="text-sm text-slate-400 mt-1">
          Start with your email. We&apos;ll send a code to confirm it&apos;s yours.
        </p>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {ref && <input type="hidden" name="ref" value={ref} />}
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
      <Field label="Password" hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}>
        <input
          className={input}
          type="password"
          name="password"
          autoComplete="new-password"
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          required
          autoFocus={!!email}
        />
      </Field>
      {checked && (
        <noscript>
          <FormMessage>Turn on JavaScript in your browser to create an account.</FormMessage>
        </noscript>
      )}
      <SubmitButton
        size="lg"
        className="w-full"
        pendingLabel="Creating your account…"
        waitForPage={checked}
      >
        Create account
      </SubmitButton>
      <p className="text-xs text-slate-500">
        By creating an account you agree to the{" "}
        <Link href="/terms" className="text-slate-300 hover:text-slate-100 underline underline-offset-2">
          Terms
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="text-slate-300 hover:text-slate-100 underline underline-offset-2">
          Privacy Policy
        </Link>
        .
      </p>
      <p className="text-sm text-slate-400">
        Already have an account?{" "}
        <Link href="/login" className="text-indigo-400 hover:text-indigo-300">
          Sign in
        </Link>
      </p>
    </form>
  );
}
