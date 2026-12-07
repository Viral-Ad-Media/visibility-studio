import type { Metadata } from "next";
import SubmitButton from "@/components/SubmitButton";
import { Field, FormMessage, inputClass as input } from "@/components/ui/field";
import { changePassword, signOutOtherDevices } from "@/app/(auth)/actions";
import { requireUser } from "@/lib/auth";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  authErrorMessage,
  authNoticeMessage,
} from "@/lib/auth-forms";
import { getAuth } from "@/lib/auth-server";

export const metadata: Metadata = { title: "Security" };

type SessionRow = { id: string; device: string; startedAt: string; current: boolean };

/** A short, readable name for a browser's user-agent string. */
function describeDevice(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const browser =
    /Edg\//.test(ua) ? "Edge"
    : /OPR\//.test(ua) ? "Opera"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : null;
  const system =
    /iPhone|iPad|iPod/.test(ua) ? "iOS"
    : /Android/.test(ua) ? "Android"
    : /Mac OS X|Macintosh/.test(ua) ? "macOS"
    : /Windows/.test(ua) ? "Windows"
    : /Linux/.test(ua) ? "Linux"
    : null;
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? "Unknown device";
}

async function loadSessions(currentSessionId: string | undefined): Promise<SessionRow[]> {
  const { data } = await getAuth().listSessions();
  if (!Array.isArray(data)) return [];
  return data
    .map((session) => ({
      id: String(session.id),
      device: describeDevice(session.userAgent),
      startedAt: new Date(session.createdAt).toISOString().slice(0, 10),
      current: session.id === currentSessionId,
    }))
    .sort((a, b) => Number(b.current) - Number(a.current) || b.startedAt.localeCompare(a.startedAt));
}

export default async function SecurityPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const user = await requireUser();
  const searchParams = await searchParamsPromise;
  const error = authErrorMessage(searchParams.error);
  const notice = authNoticeMessage(searchParams.notice);
  const sessions = await loadSessions(user.sessionId);
  const others = sessions.filter((session) => !session.current).length;

  return (
    <div className="w-full">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-100">Security</h1>
        <p className="text-sm text-slate-500 mt-1">
          Change your password and see where you&apos;re signed in.
        </p>
      </div>
      {error && <FormMessage className="mb-4">{error}</FormMessage>}
      {notice && !error && (
        <FormMessage tone="success" className="mb-4">{notice}</FormMessage>
      )}

      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <form action={changePassword} className="card p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Password</h2>
            <p className="text-xs text-slate-500 mt-1">
              Changing it signs you out everywhere except this device.
            </p>
          </div>
          <Field label="Current password">
            <input
              className={input}
              type="password"
              name="current_password"
              autoComplete="current-password"
              required
            />
          </Field>
          <Field label="New password" hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}>
            <input
              className={input}
              type="password"
              name="new_password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              required
            />
          </Field>
          <Field label="Confirm new password">
            <input
              className={input}
              type="password"
              name="confirm_password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              required
            />
          </Field>
          <SubmitButton pendingLabel="Saving…">Change password</SubmitButton>
        </form>

        <div className="card p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Signed-in devices</h2>
            <p className="text-xs text-slate-500 mt-1">
              Every browser currently signed in to your account.
            </p>
          </div>
          {sessions.length === 0 ? (
            <p className="text-sm text-slate-400">
              We couldn&apos;t load your devices right now. Refresh to try again.
            </p>
          ) : (
            <ul className="divide-y divide-ink-700">
              {sessions.map((session) => (
                <li key={session.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-sm text-slate-200 truncate">{session.device}</div>
                    <div className="text-xs text-slate-500">Signed in {session.startedAt}</div>
                  </div>
                  {session.current && (
                    <span className="shrink-0 rounded-full border border-ink-700 px-2 py-0.5 text-xs text-slate-300">
                      This device
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <form action={signOutOtherDevices}>
            <SubmitButton variant="outline" disabled={others === 0} pendingLabel="Signing out…">
              Sign out of other devices
            </SubmitButton>
          </form>
        </div>
      </div>
    </div>
  );
}
