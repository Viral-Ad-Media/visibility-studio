import type { Metadata } from "next";
import { redirect } from "next/navigation";
import AuthUnavailable from "@/components/AuthUnavailable";
import SubmitButton from "@/components/SubmitButton";
import { Field, FormMessage, inputClass as input } from "@/components/ui/field";
import { getSessionState } from "@/lib/auth";
import { isAuthConfigured } from "@/lib/auth-config";
import { authErrorMessage, authNoticeMessage, authUrl, safeNextPath } from "@/lib/auth-forms";
import { recallPendingEmail } from "@/lib/auth-pending-email";
import { resendVerificationCode, startOver, verifyEmail } from "../actions";

export const metadata: Metadata = { title: "Confirm your email" };
export const dynamic = "force-dynamic";

export default async function VerifyEmailPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ next?: string; error?: string; notice?: string }>;
}) {
  if (!isAuthConfigured()) return <AuthUnavailable />;
  const searchParams = await searchParamsPromise;
  const next = safeNextPath(searchParams.next, "/onboarding");
  const state = await getSessionState();
  if (state.status === "signed_in") redirect(next);
  if (state.status === "blocked") redirect("/login");
  const email =
    (await recallPendingEmail("verify")) ?? (state.status === "unverified" ? state.email : null);
  if (!email) redirect(authUrl("/login", { next }));

  const error = authErrorMessage(searchParams.error);
  const notice = authNoticeMessage(searchParams.notice);
  return (
    <div className="card p-6 space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-100">Confirm your email</h1>
        <p className="text-sm text-slate-400 mt-1">
          Enter the code we emailed to{" "}
          <span className="text-slate-200 break-all">{email}</span>. It can
          take a minute to arrive, and may land in spam.
        </p>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {notice && !error && <FormMessage tone="success">{notice}</FormMessage>}
      <form action={verifyEmail} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <Field label="Code">
          <input
            className={`${input} font-mono tracking-[0.3em]`}
            type="text"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            maxLength={12}
            required
            autoFocus
          />
        </Field>
        <SubmitButton size="lg" className="w-full" pendingLabel="Checking…">
          Confirm email
        </SubmitButton>
      </form>
      <div className="flex items-center justify-between text-sm">
        <form action={resendVerificationCode}>
          <input type="hidden" name="next" value={next} />
          <SubmitButton
            variant="link"
            className="h-auto p-0 text-indigo-400 hover:text-indigo-300"
            pendingLabel="Sending…"
          >
            Send a new code
          </SubmitButton>
        </form>
        <form action={startOver}>
          <SubmitButton
            variant="link"
            className="h-auto p-0 text-slate-400 hover:text-slate-200"
          >
            Use a different email
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}
