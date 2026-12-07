import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

/** Shown on the sign-in screens of a deployment that has no auth settings. */
export default function AuthUnavailable() {
  return (
    <div className="card p-6 space-y-4">
      <h1 className="text-lg font-semibold text-slate-100">
        Sign-in is unavailable here
      </h1>
      <p className="text-sm text-slate-400">
        This copy of Visibility Studio isn&apos;t set up for accounts. Use the
        main site to sign in.
      </p>
      <Link href="/" className={buttonVariants({ variant: "outline", className: "w-full" })}>
        Back to the home page
      </Link>
    </div>
  );
}
