import { timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { apiRoute } from "@/lib/api";
import db, { getCurrentAccountId } from "@/lib/db";
import { saveConnection } from "@/lib/engine/calendly";
import { CALENDLY_NOT_CONNECTED_MESSAGE } from "@/lib/engine/errors";
import { enqueueJob, wakeEngineAfterResponse } from "@/lib/jobs";
import { getAuthenticatedUser } from "@/lib/auth";
import { safeLogAuditEvent as logAuditEvent } from "@/lib/auditLog";

export const dynamic = "force-dynamic";

function statesMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

async function GETHandler(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookieState = req.cookies.get("calendly_oauth_state")?.value;

  if (!code || !state || !cookieState || !statesMatch(state, cookieState)) {
    const res = NextResponse.redirect(
      new URL("/app/settings?calendly_error=invalid_state", req.url),
    );
    res.cookies.delete("calendly_oauth_state");
    return res;
  }

  const accountId = await getCurrentAccountId();
  const stateAccountPrefix = Number(state.split(":")[0]);
  if (
    Number.isSafeInteger(stateAccountPrefix) &&
    stateAccountPrefix !== accountId
  ) {
    const res = NextResponse.redirect(
      new URL(
        "/app/settings?calendly_error=" +
          encodeURIComponent(
            "Active workspace changed during connection — please try again",
          ),
        req.url,
      ),
    );
    res.cookies.delete("calendly_oauth_state");
    return res;
  }

  let calendlyName: string;
  try {
    ({ calendlyName } = await saveConnection(accountId, code));
  } catch (err) {
    console.error("Calendly OAuth callback failed", {
      type: err instanceof Error ? err.name : "unknown",
    });
    const res = NextResponse.redirect(
      new URL(
        "/app/settings?calendly_error=" +
          encodeURIComponent("Authorization failed — please try reconnecting"),
        req.url,
      ),
    );
    res.cookies.delete("calendly_oauth_state");
    return res;
  }

  const actorEmail = (await getAuthenticatedUser())?.email ?? null;
  await logAuditEvent(
    accountId,
    "calendly_connected",
    `${actorEmail ?? "Someone"} connected Calendly account "${calendlyName}"`,
    actorEmail,
  );

  const requeued = await requeueWaitingBookingLinks();
  if (requeued > 0) wakeEngineAfterResponse(requeued);

  const res = NextResponse.redirect(
    new URL("/app/settings?calendly_connected=1", req.url),
  );
  res.cookies.delete("calendly_oauth_state");
  return res;
}

// Booking links that stopped because no Calendly account was connected can be
// created now. Runs as the signed-in user, so RLS keeps it to their account,
// and each job goes through the same guarded enqueue as a manual retry. A
// refusal (credits, queue limit) leaves the rest for the row's Retry button.
async function requeueWaitingBookingLinks(): Promise<number> {
  let requeued = 0;
  try {
    const waiting = (await db
      .prepare(
        `SELECT id FROM vis_campaign_businesses
         WHERE booking_status = 'error' AND booking_error = ?
         ORDER BY id LIMIT 100`,
      )
      .all(CALENDLY_NOT_CONNECTED_MESSAGE)) as { id: number }[];
    for (const row of waiting) {
      await enqueueJob(db, "create_booking_link", row.id);
      requeued++;
    }
  } catch (err) {
    console.error("Requeue of waiting booking links stopped early", {
      type: err instanceof Error ? err.message : "unknown",
    });
  }
  return requeued;
}

export const GET = apiRoute(GETHandler, true);
