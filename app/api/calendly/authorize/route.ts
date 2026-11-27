import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { apiRoute } from "@/lib/api";
import { getCurrentAccountId } from "@/lib/db";
import { calendlyAuthorizeUrl } from "@/lib/engine/calendly";

export const dynamic = "force-dynamic";

// Starts the per-tenant Calendly OAuth flow from the Settings page.
// Binds the CSRF state token to the active account_id so switching workspaces
// in another tab mid-flow cannot attach tokens to the wrong tenant.
async function GETHandler(req: Request) {
  const accountId = await getCurrentAccountId();
  const state = `${accountId}:${randomBytes(16).toString("hex")}`;
  let authorizeUrl: string;
  try {
    authorizeUrl = calendlyAuthorizeUrl(state);
  } catch {
    return NextResponse.redirect(
      new URL(
        "/app/settings?calendly_error=" +
          encodeURIComponent("Calendly integration is not configured yet"),
        req.url,
      ),
    );
  }

  const res = NextResponse.redirect(authorizeUrl);
  res.cookies.set("calendly_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/",
  });
  return res;
}

export const GET = apiRoute(GETHandler, true);
