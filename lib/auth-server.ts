import { cookies, headers } from "next/headers";
import {
  createAuthServer,
  NEON_AUTH_COOKIE_PREFIX,
  type RequestContext,
} from "@neon/auth/server";
import { SESSION_DATA_TTL_SECONDS, getAuthConfig } from "./auth-config";

/**
 * Authentication is Better Auth, run as a managed service by Neon (Neon Auth).
 * Users, sessions and passwords live in the `neon_auth` schema of the same
 * database; this app never calls `betterAuth()` or owns those tables.
 *
 * Every sign-in call is made from the server (Server Actions and the proxy),
 * so the browser only ever holds httpOnly cookies and no auth API is mounted
 * under /api.
 */

async function createRequestContext(): Promise<RequestContext> {
  const cookieStore = await cookies();
  const headerStore = await headers();
  return {
    // Read from the cookie store, not the raw request header: in a Server
    // Action the store also shows cookies set earlier in the same request, so
    // a call made right after sign-in or verification uses the new session.
    getCookies() {
      return cookieStore
        .getAll()
        .filter((cookie) => cookie.name.startsWith(NEON_AUTH_COOKIE_PREFIX))
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ");
    },
    setCookie(name, value, options) {
      try {
        cookieStore.set(name, value, options);
      } catch {
        // Cookies are read-only while a page renders. The proxy refreshes
        // them on the way in, so a refresh offered here can be dropped.
      }
    },
    getHeader(name) {
      return headerStore.get(name) ?? null;
    },
    getOrigin() {
      return (
        headerStore.get("origin") ||
        headerStore.get("referer")?.split("/").slice(0, 3).join("/") ||
        ""
      );
    },
    getFramework() {
      return "nextjs";
    },
  };
}

type AuthServer = ReturnType<typeof createAuthServer>;

type AuthResult<T> = {
  data: T | null;
  error: { message?: string; status: number; code?: string } | null;
};

/**
 * The email-code endpoints (Better Auth's Email OTP plugin). The SDK serves
 * them but leaves them untyped, so their shapes are stated here.
 */
export type EmailCodes = {
  sendVerificationOtp(input: {
    email: string;
    type: "email-verification" | "forget-password";
  }): Promise<AuthResult<{ success: boolean }>>;
  verifyEmail(input: { email: string; otp: string }): Promise<AuthResult<{ status: boolean }>>;
  resetPassword(input: {
    email: string;
    otp: string;
    password: string;
  }): Promise<AuthResult<{ success: boolean }>>;
};
let instance: { baseUrl: string; cookieSecret: string; server: AuthServer } | undefined;

/**
 * The server-side auth client. Built on first use so a build or a preview
 * without auth settings can still import this module; throws
 * `AuthConfigurationError` when the settings are missing.
 */
export function getAuth(): AuthServer {
  const config = getAuthConfig();
  if (
    !instance ||
    instance.baseUrl !== config.baseUrl ||
    instance.cookieSecret !== config.cookieSecret
  ) {
    instance = {
      baseUrl: config.baseUrl,
      cookieSecret: config.cookieSecret,
      server: createAuthServer({
        baseUrl: config.baseUrl,
        context: createRequestContext,
        cookieSecret: config.cookieSecret,
        sessionDataTtl: SESSION_DATA_TTL_SECONDS,
      }),
    };
  }
  return instance.server;
}

export function getEmailCodes(): EmailCodes {
  return getAuth().emailOtp as EmailCodes;
}
