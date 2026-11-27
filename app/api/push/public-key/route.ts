import { NextResponse } from "next/server";
import { apiRoute } from "@/lib/api";
import { getRequestAccount, serviceDb } from "@/lib/db";
import { ensurePushTables, getVapidKeys } from "@/lib/web-push";

export const dynamic = "force-dynamic";

export const GET = apiRoute(async () => {
  const { userId, accountId } = await getRequestAccount();
  if (!accountId) {
    return NextResponse.json({ publicKey: null, subscribedCount: 0 });
  }
  await ensurePushTables();
  const [vapid, row] = await Promise.all([
    getVapidKeys(),
    serviceDb
      .prepare(
        `SELECT COUNT(*)::int AS count
         FROM public.vis_push_subscriptions
         WHERE account_id = ? AND user_id = ?`,
      )
      .get(accountId, userId) as Promise<{ count: number } | undefined>,
  ]);
  return NextResponse.json({
    publicKey: vapid.publicKey,
    subscribedCount: row?.count ?? 0,
  });
}, false);
