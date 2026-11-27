import { z } from "zod";
import { apiRoute, parseBody, ApiError } from "@/lib/api";
import { NextResponse } from "next/server";
import db, { getCurrentAccountId } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/auth";
import { getStripe, ACCESS_FEE_CENTS, CREDIT_PACKS } from "@/lib/stripe";
import { getSiteUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

async function POSTHandler(req: Request) {
  const user = await getAuthenticatedUser();
  if (!user)
    return NextResponse.json({ error: "not signed in" }, { status: 401 });

  const accountId = await getCurrentAccountId();
  const body = await parseBody(
    req,
    z.discriminatedUnion("type", [
      z.object({ type: z.literal("access") }),
      z.object({
        type: z.literal("credits"),
        amountUsd: z.number().positive(),
      }),
    ]),
  );

  let lineItem: {
    name: string;
    cents: number;
    type: "access" | "credits";
    amountUsd?: number;
  };
  if (body.type === "access") {
    const account = (await db
      .prepare("SELECT access_granted FROM vis_accounts WHERE id = ?")
      .get(accountId)) as { access_granted: boolean } | undefined;
    if (account?.access_granted) {
      throw new ApiError(
        "Software access is already unlocked for this account",
        409,
      );
    }
    lineItem = {
      name: "Visibility Studio — Access",
      cents: ACCESS_FEE_CENTS,
      type: "access",
    };
  } else if (body.type === "credits") {
    const pack = CREDIT_PACKS.find(
      (p) => p.amountUsd === Number(body.amountUsd),
    );
    if (!pack)
      return NextResponse.json(
        { error: "unknown credit pack" },
        { status: 400 },
      );
    lineItem = {
      name: `Visibility Studio — $${pack.amountUsd} credit`,
      cents: pack.cents,
      type: "credits",
      amountUsd: pack.amountUsd,
    };
  } else {
    return NextResponse.json(
      { error: "unknown checkout type" },
      { status: 400 },
    );
  }

  const siteUrl = getSiteUrl(new URL(req.url).origin);
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: user.email ?? undefined,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: lineItem.cents,
          product_data: { name: lineItem.name },
        },
      },
    ],
    metadata: {
      account_id: String(accountId),
      type: lineItem.type,
      amount_usd: lineItem.amountUsd ? String(lineItem.amountUsd) : "",
    },
    success_url: `${siteUrl}/billing?success=1`,
    cancel_url: `${siteUrl}/billing?canceled=1`,
  });

  return NextResponse.json({ url: session.url });
}

export const POST = apiRoute(POSTHandler, false);
