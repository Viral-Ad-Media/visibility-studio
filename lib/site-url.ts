function originOf(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * The site's public origin, used for the Calendly redirect, referral links,
 * the sitemap and share metadata.
 *
 * NEXT_PUBLIC_SITE_URL wins when it is set. Otherwise, on Vercel, the
 * project's production domain is used (Vercel sets
 * VERCEL_PROJECT_PRODUCTION_URL on every deployment), so a deployment that
 * never set the variable does not publish localhost links. The fallback is
 * only for local development.
 */
export function getSiteUrl(fallbackOrigin = "http://localhost:3300"): string {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return (
    originOf(process.env.NEXT_PUBLIC_SITE_URL) ??
    originOf(vercelHost ? `https://${vercelHost}` : undefined) ??
    fallbackOrigin.replace(/\/+$/, "")
  );
}
