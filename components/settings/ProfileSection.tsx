import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

// Password, email and sign-in methods are managed by Clerk on /app/security.
export default function ProfileSection({ email }: { email: string }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <div className="card p-6 space-y-2">
        <h2 className="text-base font-semibold text-slate-100">Account email</h2>
        <p className="text-xs text-slate-500">
          Used for signing in and receiving workspace invitations.
        </p>
        <div className="pt-1 text-sm font-medium text-slate-200">{email}</div>
      </div>

      <div className="card p-6 space-y-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Password &amp; security
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Update your password, connected sign-in methods, and active
            sessions.
          </p>
        </div>
        <Link
          className={buttonVariants({ variant: "outline" })}
          href="/app/security"
        >
          <ShieldCheck className="w-4 h-4" />
          Manage password and account security
        </Link>
      </div>
    </div>
  );
}
