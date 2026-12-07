import { validateAuthConfig } from "../lib/auth-config-validation.mjs";
import { databaseUrlFromEnv, validateDatabaseUrl } from "../lib/database-config-validation.mjs";

// A Vercel preview may run without sign-in: the proxy then refuses every
// protected route, so branch code cannot reach account data. Production, and
// any build outside Vercel, must have a complete configuration.
const signInOptional = process.env.VERCEL_ENV === "preview";

try {
  validateDatabaseUrl(databaseUrlFromEnv(process.env));
  try {
    validateAuthConfig(process.env);
    console.log(
      "Authentication and PostgreSQL deployment configuration is present.",
    );
  } catch (error) {
    if (!signInOptional) throw error;
    console.log(
      `PostgreSQL deployment configuration is present. Sign-in is off for this preview: ${error.message}.`,
    );
  }
} catch (error) {
  console.error(
    `Deployment configuration error: ${error.message}. Set these variables for the Vercel deployment environment and rebuild.`,
  );
  process.exitCode = 1;
}
