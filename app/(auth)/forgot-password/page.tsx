import type { Metadata } from "next";
import Link from "next/link";
import AuthUnavailable from "@/components/AuthUnavailable";
import SubmitButton from "@/components/SubmitButton";
import { Field, FormMessage, inputClass as input } from "@/components/ui/field";
import { isAuthConfigured } from "@/lib/auth-config";
import { authErrorMessage } from "@/lib/auth-forms";
import { recallPendingEmail } from "@/lib/auth-pending-email";
import { requestPasswordReset } from "../actions";

export const metadata: Metadata = { title: "Reset your password" };
export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (!isAuthConfigured()) return <AuthUnavailable />;
  const searchParams = await searchParamsPromise;
  const error = authErrorMessage(searchParams.error);
  const email = await recallPendingEmail();
  return (
    <form action={requestPasswordReset} className="card p-6 space-y-4">
      <div>
        <h1 className="text-lg font-semibold text-slate-100">Reset your password</h1>
        <p className="text-sm text-slate-400 mt-1">
          Enter your email and we&apos;ll send a code you can use to choose a
          new password.
        </p>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      <Field label="Email">
        <input
          className={input}
          type="email"
          name="email"
          autoComplete="email"
          defaultValue={email ?? ""}
          required
          autoFocus
        />
      </Field>
      <SubmitButton size="lg" className="w-full" pendingLabel="Sending…">
        Send reset code
      </SubmitButton>
      <p className="text-sm text-slate-400">
        Remembered it?{" "}
        <Link href="/login" className="text-indigo-400 hover:text-indigo-300">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
