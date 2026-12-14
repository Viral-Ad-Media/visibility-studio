export class DatabaseConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "DatabaseConfigurationError";
  }
}

/** @param {string | undefined} value */
export function validateDatabaseUrl(value) {
  const connectionString = value?.trim();
  if (!connectionString) {
    throw new DatabaseConfigurationError("Missing DATABASE_URL: configure the server PostgreSQL connection string");
  }
  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new DatabaseConfigurationError("Invalid DATABASE_URL: expected a PostgreSQL connection string");
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new DatabaseConfigurationError("Invalid DATABASE_URL: expected a PostgreSQL connection string");
  }
  return connectionString;
}

/**
 * The connection string as given to `pg`, without `sslmode`. The pool sets
 * `ssl` itself (certificate and hostname checked, see lib/db.ts), but `pg`
 * lets SSL settings parsed from the string replace that option, and since
 * pg-connection-string 2.10 `sslmode=require` (Neon's default) also logs a
 * SECURITY WARNING on every cold start. Without it, the pool's own `ssl` is
 * the one in force: the same full verification, a working DATABASE_CA_CERT,
 * and a DATABASE_SSL=disable that really disables.
 * @param {string} connectionString
 */
export function withoutSslMode(connectionString) {
  const q = connectionString.indexOf("?");
  if (q < 0) return connectionString;
  const params = connectionString
    .slice(q + 1)
    .split("&")
    .filter((p) => p && !/^sslmode=/i.test(p));
  const base = connectionString.slice(0, q);
  return params.length ? `${base}?${params.join("&")}` : base;
}

/**
 * The connection string to use: DATABASE_URL, else the Neon Vercel
 * integration's `vs_DATABASE_URL` (the integration was installed with a
 * `vs_` prefix, so it never writes DATABASE_URL itself).
 * @param {Record<string, string | undefined>} env
 */
export function databaseUrlFromEnv(env) {
  return env.DATABASE_URL?.trim() || env.vs_DATABASE_URL;
}
