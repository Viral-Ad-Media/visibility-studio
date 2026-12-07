import { ApiError, apiRoute } from "@/lib/api";
import { after, NextResponse } from "next/server";
import { raiseOperatorAlert } from "@/lib/alerts";
import { getAuthenticatedUser } from "@/lib/auth";
import db, { getRequestAccount } from "@/lib/db";
import { LIMITS, withinLimit } from "@/lib/rate-limit";
import {
  mailboxKey,
  networkKey,
  recordTrialSignal,
  trialRefusal,
} from "@/lib/signup-guard";

export const dynamic = "force-dynamic";

// vis_start_trial_for_account() is SECURITY DEFINER and resolves the caller
// from the request's claims, so it runs on the impersonated db connection,
// same pattern as vis_create_account_guarded() in app/(auth)/actions.ts.
// Self-limiting: a no-op (not an error) if a trial was already started or
// access is already granted.
//
// The function also enforces the limits on free credit (one trial per
// mailbox, a cap per network, a daily budget). It reads the signals this
// route records first, on the service connection, so nothing the caller
// sends decides whether a limit applies.
async function POSTHandler(req: Request) {
  const { userId, accountId } = await getRequestAccount();
  if (!accountId) throw new Error("No account membership for current user");
  const user = await getAuthenticatedUser();

  const network = networkKey(req.headers);
  if (!(await withinLimit(LIMITS.trial, network)))
    throw new ApiError("Too many attempts. Try again later.", 429);
  if (user?.email)
    await recordTrialSignal(userId, {
      networkKey: network,
      mailboxKey: mailboxKey(user.email),
    });

  try {
    await db
      .prepare("SELECT vis_start_trial_for_account(?::bigint)")
      .get(accountId);
  } catch (error) {
    const refusal = trialRefusal(error, accountId);
    if (!refusal) throw error;
    after(() => raiseOperatorAlert(refusal.alert));
    throw new ApiError(refusal.message, refusal.status);
  }
  return NextResponse.json({ ok: true });
}

export const POST = apiRoute(POSTHandler, false);
