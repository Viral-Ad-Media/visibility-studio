export class AuthConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

// The SDK refuses a shorter secret; checking here gives a clear message at
// build time instead of a crash on the first request.
const MIN_COOKIE_SECRET_LENGTH = 32;

/**
 * Validates the Better Auth (Neon Auth) settings: the auth service's base URL
 * and the secret that signs the local session cookie.
 * Never includes the secret in thrown error messages.
 * @param {string | undefined} baseUrlValue
 * @param {string | undefined} cookieSecretValue
 */
export function validateAuthSettings(baseUrlValue, cookieSecretValue) {
  const rawBaseUrl = baseUrlValue?.trim();
  const cookieSecret = cookieSecretValue?.trim();

  if (!rawBaseUrl) {
    throw new AuthConfigurationError("Missing NEON_AUTH_BASE_URL");
  }
  let url;
  try {
    url = new URL(rawBaseUrl);
  } catch {
    throw new AuthConfigurationError("Invalid NEON_AUTH_BASE_URL");
  }
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(isLocal && url.protocol === "http:")) {
    throw new AuthConfigurationError("NEON_AUTH_BASE_URL must use https");
  }
  if (!url.hostname || url.username || url.password || url.search || url.hash) {
    throw new AuthConfigurationError("Invalid NEON_AUTH_BASE_URL");
  }

  if (!cookieSecret) {
    throw new AuthConfigurationError("Missing NEON_AUTH_COOKIE_SECRET");
  }
  if (cookieSecret.length < MIN_COOKIE_SECRET_LENGTH) {
    throw new AuthConfigurationError(
      `NEON_AUTH_COOKIE_SECRET must be at least ${MIN_COOKIE_SECRET_LENGTH} characters`,
    );
  }

  // One spelling of the URL, so the issuer stored with each identity does not
  // change with a trailing slash.
  const baseUrl = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  return {
    provider: /** @type {const} */ ("better-auth"),
    baseUrl,
    issuer: baseUrl,
    cookieSecret,
  };
}

/**
 * The auth settings to use: NEON_AUTH_BASE_URL, else the Neon Vercel
 * integration's `vs_NEON_AUTH_BASE_URL` (the integration was installed with a
 * `vs_` prefix). The cookie secret is the app's own and has no fallback.
 * @param {Record<string, string | undefined>} env
 */
export function authSettingsFromEnv(env) {
  return {
    baseUrl: env.NEON_AUTH_BASE_URL?.trim() || env.vs_NEON_AUTH_BASE_URL,
    cookieSecret: env.NEON_AUTH_COOKIE_SECRET,
  };
}

/**
 * Validates the deployment's authentication configuration.
 * @param {Record<string, string | undefined>} [env]
 */
export function validateAuthConfig(env = process.env) {
  const { baseUrl, cookieSecret } = authSettingsFromEnv(env);
  return validateAuthSettings(baseUrl, cookieSecret);
}
