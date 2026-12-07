import { processAuthMiddleware } from "@neon/auth/server";
import { NextResponse, type NextRequest } from "next/server";
import {
  AuthConfigurationError,
  SESSION_DATA_TTL_SECONDS,
  getAuthConfig,
} from "./lib/auth-config";

const NO_STORE = { "Cache-Control": "no-store" };

function withCookies(response: NextResponse, cookies: readonly string[] | undefined) {
  for (const cookie of cookies ?? []) response.headers.append("Set-Cookie", cookie);
  return response;
}

// The session gate for /app/* (the cockpit), /api/*, /admin, /billing and
// /onboarding: no session, no entry. Who the session belongs to is decided
// after this, in lib/auth.ts, which pages and the database layer both go
// through, so a session with an unproven address gets past here and still
// reaches no data. Marketing pages under /(marketing) and the /(auth) pages
// themselves pass straight through.
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // The automated-engine endpoint is called server-to-server (the app's own
  // dispatch and the Vercel cron backstop), never by a logged-in browser —
  // there's no browser session to check. It has its own secret check.
  // The Stripe webhook is the same shape: called server-to-server by Stripe,
  // no browser session, verified by its own signature check instead.
  if (pathname === "/api/engine/run" || pathname === "/api/billing/webhook") {
    return NextResponse.next();
  }

  const protectedPath = /^\/(app|api|admin|billing|onboarding)(\/|$)/.test(pathname);
  if (!protectedPath) return NextResponse.next();

  let config;
  try {
    config = getAuthConfig();
  } catch (error) {
    if (!(error instanceof AuthConfigurationError)) throw error;
    console.error(error.message);
    // Fail closed: missing configuration must never bypass authentication.
    return NextResponse.json(
      { error: "Authentication is temporarily unavailable" },
      { status: 503, headers: NO_STORE },
    );
  }

  // Checks the session with the auth service (or its short-lived signed
  // copy) and returns a decision plus any refreshed cookies.
  const result = await processAuthMiddleware({
    request,
    pathname,
    skipRoutes: [],
    loginUrl: "/login",
    baseUrl: config.baseUrl,
    cookieSecret: config.cookieSecret,
    sessionDataTtl: SESSION_DATA_TTL_SECONDS,
  });

  if (result.action === "allow") {
    const headers = new Headers(request.headers);
    for (const [name, value] of Object.entries(result.headers ?? {})) headers.set(name, value);
    return withCookies(NextResponse.next({ request: { headers } }), result.cookies);
  }
  if (result.action === "redirect_oauth") {
    return withCookies(NextResponse.redirect(result.redirectUrl), result.cookies);
  }
  if (pathname.startsWith("/api/")) {
    return withCookies(
      NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE }),
      result.cookies,
    );
  }
  // Come back to the same place after sign-in, query included (minus the
  // router's own cache parameter).
  const query = new URLSearchParams(request.nextUrl.search);
  query.delete("_rsc");
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("next", query.size ? `${pathname}?${query}` : pathname);
  return withCookies(NextResponse.redirect(loginUrl), result.cookies);
}

export const config = {
  matcher: ["/((?!_next|.*\\..*).*)", "/api/:path*"],
};
