import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import AuthUnavailable from "@/components/AuthUnavailable";
import SubmitButton from "@/components/SubmitButton";
import { Field, FormMessage, inputClass as input } from "@/components/ui/field";
import { isAuthConfigured } from "@/lib/auth-config";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, authErrorMessage } from "@/lib/auth-forms";
import { recallPendingEmail } from "@/lib/auth-pending-email";
import { resetPassword } from "../actions";

export const metadata: Metadata = { title: "Choose a new password" };
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (!isAuthConfigured()) return <AuthUnavailable />;
  const searchParams = await searchParamsPromise;
  const email = await recallPendingEmail("reset");
  if (!email) redirect("/forgot-password");
  const error = authErrorMessage(searchParams.error);
  return (
    <form action={resetPassword} className="card p-6 space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-100">Choose a new password</h1>
        <p className="text-sm text-slate-400 mt-1">
          If <span className="text-slate-200 break-all">{email}</span> has an
          account, we&apos;ve emailed it a code. Enter it here with your new
          password.
        </p>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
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
      <Field label="New password" hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}>
        <input
          className={input}
          type="password"
          name="password"
          autoComplete="new-password"
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          required
        />
      </Field>
      <SubmitButton size="lg" className="w-full" pendingLabel="Saving…">
        Save new password
      </SubmitButton>
      <p className="text-sm text-slate-400">
        No code?{" "}
        <Link href="/forgot-password" className="text-indigo-400 hover:text-indigo-300">
          Send a new one
        </Link>
      </p>
    </form>
  );
}
