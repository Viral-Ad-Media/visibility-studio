import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { apiRoute } from "@/lib/api";
import { getCurrentAccountId } from "@/lib/db";
import { calendlyAuthorizeUrl, createPkcePair } from "@/lib/engine/calendly";
import {
  CALENDLY_SETTINGS_PATH,
  RETURN_COOKIE,
  STATE_COOKIE,
  VERIFIER_COOKIE,
  safeReturnPath,
  withCalendlyOutcome,
} from "@/lib/calendly-connect";

export const dynamic = "force-dynamic";

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  maxAge: 600,
  path: "/",
};

// Starts the per-tenant Calendly OAuth flow, from Settings or from a campaign
// whose booking links are waiting (`return_to` brings the person back there).
// Binds the CSRF state token to the active account_id so switching workspaces
// in another tab mid-flow cannot attach tokens to the wrong tenant. The PKCE
// verifier stays in this browser; Calendly only sees its hash until the
// callback exchanges the code.
async function GETHandler(req: Request) {
  const returnTo =
    safeReturnPath(new URL(req.url).searchParams.get("return_to")) ??
    CALENDLY_SETTINGS_PATH;
  const accountId = await getCurrentAccountId();
  const state = `${accountId}:${randomBytes(16).toString("hex")}`;
  const pkce = createPkcePair();
  let authorizeUrl: string;
  try {
    authorizeUrl = calendlyAuthorizeUrl(state, pkce.challenge);
  } catch {
    return NextResponse.redirect(
      new URL(withCalendlyOutcome(returnTo, { error: "not_configured" }), req.url),
    );
  }

  const res = NextResponse.redirect(authorizeUrl);
  res.cookies.set(STATE_COOKIE, state, cookieOptions);
  res.cookies.set(RETURN_COOKIE, returnTo, cookieOptions);
  res.cookies.set(VERIFIER_COOKIE, pkce.verifier, cookieOptions);
  return res;
}

export const GET = apiRoute(GETHandler, true);
