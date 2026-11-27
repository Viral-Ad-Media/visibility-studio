import type { AuthenticatedUser } from "./auth";
import { serviceDb } from "./db";

export const BOOTSTRAP_SUPERADMIN_EMAILS: ReadonlySet<string> = new Set([
  "viraladmediacontent@gmail.com",
]);

/**
 * Checks whether the authenticated user is a platform superadmin.
 * Checks `public.vis_platform_admins` first, and if a designated bootstrap
 * superadmin signs in with a verified email address, persists their UUID into
 * `vis_platform_admins` automatically. Never grants access to unverified emails.
 */
export async function isPlatformAdmin(
  user: Pick<AuthenticatedUser, "id" | "email" | "emailConfirmedAt"> | null | undefined,
): Promise<boolean> {
  if (!user?.id) return false;

  const existing = await serviceDb
    .prepare("SELECT user_id FROM vis_platform_admins WHERE user_id = ?")
    .get(user.id);
  if (existing) return true;

  const normalizedEmail = user.email?.trim().toLowerCase();
  if (
    normalizedEmail &&
    Boolean(user.emailConfirmedAt) &&
    BOOTSTRAP_SUPERADMIN_EMAILS.has(normalizedEmail)
  ) {
    await serviceDb
      .prepare(
        "INSERT INTO vis_platform_admins (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING RETURNING user_id",
      )
      .run(user.id);
    return true;
  }

  return false;
}
