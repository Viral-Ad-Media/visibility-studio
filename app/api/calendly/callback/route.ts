import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { apiRoute } from "@/lib/api";
import db, { getCurrentAccountId } from "@/lib/db";
import { listEventTypes, saveConnection } from "@/lib/engine/calendly";
import { EVENT_TYPE_SETTING } from "@/lib/engine/booking";
import { CALENDLY_WAITING_MESSAGES } from "@/lib/engine/errors";
import { wakeEngineAfterResponse } from "@/lib/jobs";
import { requeueWaitingBookingLinks } from "@/lib/calendly-waiting";
import {
  CALENDLY_SETTINGS_PATH,
  RETURN_COOKIE,
  STATE_COOKIE,
  VERIFIER_COOKIE,
  safeReturnPath,
  withCalendlyOutcome,
  type CalendlyErrorCode,
} from "@/lib/calendly-connect";
import { getAuthenticatedUser } from "@/lib/auth";
import { safeLogAuditEvent as logAuditEvent } from "@/lib/auditLog";

export const dynamic = "force-dynamic";

function statesMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

function finish(req: NextRequest, path: string): NextResponse {
  const res = NextResponse.redirect(new URL(path, req.url));
  res.cookies.delete(STATE_COOKIE);
  res.cookies.delete(RETURN_COOKIE);
  res.cookies.delete(VERIFIER_COOKIE);
  return res;
}

async function GETHandler(req: NextRequest) {
  const url = new URL(req.url);
  const returnTo =
    safeReturnPath(req.cookies.get(RETURN_COOKIE)?.value) ??
    CALENDLY_SETTINGS_PATH;
  const fail = (error: CalendlyErrorCode) =>
    finish(req, withCalendlyOutcome(returnTo, { error }));

  // OAuth sends `error` instead of `code` when access was not approved
  // (`access_denied` when the person chose not to allow it).
  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return fail(oauthError === "access_denied" ? "cancelled" : "failed");
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = req.cookies.get(STATE_COOKIE)?.value;
  const codeVerifier = req.cookies.get(VERIFIER_COOKIE)?.value;
  if (
    !code ||
    !state ||
    !cookieState ||
    !codeVerifier ||
    !statesMatch(state, cookieState)
  ) {
    return fail("expired");
  }

  const accountId = await getCurrentAccountId();
  const stateAccountPrefix = Number(state.split(":")[0]);
  if (
    Number.isSafeInteger(stateAccountPrefix) &&
    stateAccountPrefix !== accountId
  ) {
    return fail("workspace_changed");
  }

  let calendlyName: string;
  try {
    ({ calendlyName } = await saveConnection(accountId, code, codeVerifier));
  } catch (err) {
    console.error("Calendly OAuth callback failed", {
      type: err instanceof Error ? err.name : "unknown",
      message: err instanceof Error ? err.message.slice(0, 200) : undefined,
    });
    return fail("failed");
  }

  const actorEmail = (await getAuthenticatedUser())?.email ?? null;
  await logAuditEvent(
    accountId,
    "calendly_connected",
    `${actorEmail ?? "Someone"} connected Calendly account "${calendlyName}"`,
    actorEmail,
  );

  await settleEventType(accountId);
  const queued = await requeueWaitingBookingLinks(db, CALENDLY_WAITING_MESSAGES);
  if (queued > 0) wakeEngineAfterResponse(queued);

  return finish(req, withCalendlyOutcome(returnTo, { connected: true, queued }));
}

/**
 * Makes the saved event type fit the account just connected: one chosen for
 * a previous Calendly account (or since removed) is cleared, so links use the
 * best match instead of failing; and an account with a single event type gets
 * that one, with nothing left to choose. Problems are left for the booking
 * step to report on the link itself.
 */
async function settleEventType(accountId: number): Promise<void> {
  try {
    const [eventTypes, row] = await Promise.all([
      listEventTypes(accountId),
      db
        .prepare("SELECT value FROM vis_settings WHERE account_id = ? AND key = ?")
        .get(accountId, EVENT_TYPE_SETTING) as Promise<{ value: string } | undefined>,
    ]);
    const current = row?.value ?? "";
    let next = eventTypes.some((et) => et.uri === current) ? current : "";
    if (!next && eventTypes.length === 1) next = eventTypes[0].uri;
    if (next === current) return;
    // Explicit RETURNING: vis_settings has no id column for lib/db.ts to add.
    await db
      .prepare(
        `INSERT INTO vis_settings (account_id, key, value) VALUES (@account_id, @key, @value)
         ON CONFLICT (account_id, key) DO UPDATE SET value = @value
         RETURNING account_id`,
      )
      .run({ account_id: accountId, key: EVENT_TYPE_SETTING, value: next });
  } catch (err) {
    console.error("Calendly event type check after connecting failed", {
      type: err instanceof Error ? err.name : "unknown",
    });
  }
}

export const GET = apiRoute(GETHandler, true);
