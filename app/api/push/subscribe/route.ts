import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, apiRoute, parseBody } from "@/lib/api";
import { getRequestAccount, serviceDb } from "@/lib/db";
import {
  ensurePushTables,
  fromBase64Url,
  validatePushEndpoint,
} from "@/lib/web-push";

export const dynamic = "force-dynamic";

const subscribeSchema = z.object({
  endpoint: z.string().trim().min(12).max(2048),
  keys: z.object({
    p256dh: z.string().trim().min(20).max(256),
    auth: z.string().trim().min(16).max(128),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.string().trim().min(12).max(2048),
});

export const POST = apiRoute(async (req: Request) => {
  const { userId, accountId } = await getRequestAccount();
  if (!accountId) throw new ApiError("Complete workspace onboarding first", 403);

  const body = await parseBody(req, subscribeSchema);
  let endpoint: string;
  try {
    endpoint = validatePushEndpoint(body.endpoint);
  } catch (err) {
    throw new ApiError(
      err instanceof Error ? err.message : "Invalid push endpoint",
      400,
    );
  }

  const p256dhBytes = fromBase64Url(body.keys.p256dh);
  const authBytes = fromBase64Url(body.keys.auth);
  if (p256dhBytes.length !== 65 || p256dhBytes[0] !== 0x04) {
    throw new ApiError("Invalid p256dh key", 400);
  }
  if (authBytes.length < 16) {
    throw new ApiError("Invalid auth secret", 400);
  }

  await ensurePushTables();
  const userAgent = (req.headers.get("user-agent") ?? "").slice(0, 300) || null;

  await serviceDb
    .prepare(
      `INSERT INTO public.vis_push_subscriptions (account_id, user_id, endpoint, p256dh, auth, user_agent, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, now())
       ON CONFLICT (user_id, endpoint) DO UPDATE
       SET account_id = EXCLUDED.account_id,
           p256dh = EXCLUDED.p256dh,
           auth = EXCLUDED.auth,
           user_agent = EXCLUDED.user_agent,
           updated_at = now()
       RETURNING id`,
    )
    .run(accountId, userId, endpoint, body.keys.p256dh, body.keys.auth, userAgent);

  return NextResponse.json({ ok: true });
}, false);

export const DELETE = apiRoute(async (req: Request) => {
  const { userId } = await getRequestAccount();
  const body = await parseBody(req, unsubscribeSchema);

  await ensurePushTables();
  await serviceDb
    .prepare(
      `DELETE FROM public.vis_push_subscriptions
       WHERE user_id = ? AND endpoint = ?`,
    )
    .run(userId, body.endpoint);

  return NextResponse.json({ ok: true });
}, false);
