import {
  AuthConfigurationError,
  authSettingsFromEnv,
  validateAuthConfig,
  validateAuthSettings,
} from "./auth-config-validation.mjs";

export {
  AuthConfigurationError,
  authSettingsFromEnv,
  validateAuthConfig,
  validateAuthSettings,
};

export type AuthConfig = {
  provider: "better-auth";
  /** Base URL of the managed Better Auth service (Neon Auth). */
  baseUrl: string;
  /** Stored with every identity, so users of one auth service never map onto another's. */
  issuer: string;
  cookieSecret: string;
};

/**
 * How long a signed copy of the session may be trusted before the auth
 * service is asked again. It bounds how long a session revoked elsewhere
 * (sign-out on another device, a ban) keeps working here.
 */
export const SESSION_DATA_TTL_SECONDS = 60;

export function getAuthConfig(): AuthConfig {
  return validateAuthConfig(process.env) as AuthConfig;
}

/** True when sign-in can work at all. Pages use it to say so instead of failing. */
export function isAuthConfigured(): boolean {
  try {
    getAuthConfig();
    return true;
  } catch (error) {
    if (error instanceof AuthConfigurationError) return false;
    throw error;
  }
}
