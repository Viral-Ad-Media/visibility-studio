import { NextResponse } from "next/server";
import { apiRoute } from "@/lib/api";
import db, { getCurrentAccountId } from "@/lib/db";
import { disconnectCalendly } from "@/lib/engine/calendly";
import { getAuthenticatedUser } from "@/lib/auth";
import { safeLogAuditEvent as logAuditEvent } from "@/lib/auditLog";

export const dynamic = "force-dynamic";

// Disconnects the account's Calendly. The ownership read runs on the signed-in
// user's connection, so RLS decides; the delete and the token revoke then run
// on serviceDb, scoped by that account, because members cannot read tokens.
async function DELETEHandler() {
  const accountId = await getCurrentAccountId();
  const own = await db
    .prepare("SELECT account_id FROM vis_calendly_connections WHERE account_id = ?")
    .get(accountId);
  if (!own) return NextResponse.json({ ok: true, disconnected: false });

  const removed = await disconnectCalendly(accountId);
  if (removed) {
    const actorEmail = (await getAuthenticatedUser())?.email ?? null;
    await logAuditEvent(
      accountId,
      "calendly_disconnected",
      `${actorEmail ?? "Someone"} disconnected Calendly account "${removed.calendlyName ?? "unknown"}"`,
      actorEmail,
    );
  }
  return NextResponse.json({ ok: true, disconnected: !!removed });
}

export const DELETE = apiRoute(DELETEHandler, true);
