import { NextResponse } from "next/server";
import { ApiError, apiRoute } from "@/lib/api";
import { getRequestAccount } from "@/lib/db";
import { sendAccountPushNotification } from "@/lib/web-push";

export const dynamic = "force-dynamic";

export const POST = apiRoute(async () => {
  const { userId, accountId } = await getRequestAccount();
  if (!accountId) throw new ApiError("Complete workspace onboarding first", 403);

  const result = await sendAccountPushNotification(
    accountId,
    {
      title: "Visibility Studio push active",
      body: "You will get notified as soon as visibility audits and campaign mockups finish.",
      url: "/app",
      tag: "vs-push-test",
    },
    userId,
  );

  if (result.sent === 0) {
    throw new ApiError(
      "No active push subscription responded on this account. Enable push notifications on this device first.",
      400,
    );
  }

  return NextResponse.json({ ok: true, sent: result.sent });
}, false);
