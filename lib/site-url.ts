export function getSiteUrl(fallbackOrigin = "http://localhost:3300"): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return fallbackOrigin.replace(/\/+$/, "");
  try {
    const url = new URL(raw);
    return url.origin;
  } catch {
    return fallbackOrigin.replace(/\/+$/, "");
  }
}
