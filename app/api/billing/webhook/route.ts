import { NextResponse } from "next/server";
import { getStripe, ACCESS_FEE_CENTS } from "@/lib/stripe";
import { serviceDb as db } from "@/lib/db";
import { safeLogAuditEvent as logAuditEvent } from "@/lib/auditLog";

export const dynamic = "force-dynamic";

// Stripe webhook — the ONLY place that grants access or adds credits.
// Verifies the Stripe signature (never trust an unsigned request), then
// writes via serviceDb since this runs with no browser session.
export async function POST(req: Request) {
  const signature = req.headers.get("stripe-signature");
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!signature || !secret) {
    return NextResponse.json(
      { error: "missing signature/secret" },
      { status: 400 },
    );
  }

  const rawBody = await req.text();
  const stripe = getStripe();

  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  if (
    event.type !== "checkout.session.completed" &&
    event.type !== "checkout.session.async_payment_succeeded"
  ) {
    return NextResponse.json({ ok: true, ignored: event.type });
  }

  const session = event.data.object as {
    id: string;
    amount_total: number | null;
    currency?: string | null;
    payment_status: string | null;
    metadata: Record<string, string> | null;
  };
  if (session.payment_status !== "paid") {
    return NextResponse.json({
      ok: true,
      ignored: `payment_status=${session.payment_status}`,
    });
  }
  if (session.currency && session.currency.toLowerCase() !== "usd") {
    return NextResponse.json({ error: "Invalid currency" }, { status: 400 });
  }

  const accountId = Number(session.metadata?.account_id);
  const type = session.metadata?.type;
  if (
    !Number.isSafeInteger(accountId) ||
    accountId <= 0 ||
    (type !== "access" && type !== "credits")
  ) {
    return NextResponse.json({ error: "missing metadata" }, { status: 400 });
  }

  const amountUsd = Number(session.metadata?.amount_usd ?? 0);
  if (type === "access" && session.amount_total !== ACCESS_FEE_CENTS) {
    return NextResponse.json(
      { error: "Invalid access payment amount" },
      { status: 400 },
    );
  }
  if (
    type === "credits" &&
    (!Number.isFinite(amountUsd) ||
      amountUsd <= 0 ||
      Math.round(amountUsd * 100) !== session.amount_total)
  ) {
    return NextResponse.json(
      { error: "Invalid credit amount" },
      { status: 400 },
    );
  }

  try {
    await db.transaction(async (tx) => {
      await tx
        .prepare(
          `INSERT INTO vis_payments (account_id, stripe_session_id, type, amount_cents)
           VALUES (@account_id, @stripe_session_id, @type, @amount_cents)`,
        )
        .run({
          account_id: accountId,
          stripe_session_id: session.id,
          type,
          amount_cents: session.amount_total ?? 0,
        });

      if (type === "access") {
        await tx
          .prepare(
            "UPDATE vis_accounts SET access_granted = true, updated_at = now() WHERE id = ?",
          )
          .run(accountId);
      } else if (amountUsd > 0) {
        await tx
          .prepare(
            "INSERT INTO vis_credits_ledger (account_id, delta_usd, reason) VALUES (@account_id, @delta_usd, @reason)",
          )
          .run({
            account_id: accountId,
            delta_usd: amountUsd,
            reason: `stripe:${session.id}`,
          });
      }
    });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "23505") return NextResponse.json({ ok: true, deduped: true });
    console.error("Stripe webhook fulfillment failed", {
      type: err instanceof Error ? err.name : "unknown",
    });
    return NextResponse.json(
      { error: "Webhook processing failed" },
      { status: 500 },
    );
  }

  if (type === "access") {
    await logAuditEvent(
      accountId,
      "access_granted",
      "Software access unlocked via one-time payment",
    );
  } else if (amountUsd > 0) {
    await logAuditEvent(
      accountId,
      "credits_purchased",
      `$${amountUsd} credit purchased`,
    );
  }

  return NextResponse.json({ ok: true });
}
