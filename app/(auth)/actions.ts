"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { raiseOperatorAlert } from "@/lib/alerts";
import { readSessionIdentity, signOutCurrentUser } from "@/lib/auth";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  authErrorCode,
  authUrl,
  normalizeEmail,
  safeNextPath,
  type AuthErrorCode,
} from "@/lib/auth-forms";
import {
  forgetPendingEmail,
  recallPendingEmail,
  rememberPendingEmail,
} from "@/lib/auth-pending-email";
import { getAuth, getEmailCodes } from "@/lib/auth-server";
import { checkSignUpForBot } from "@/lib/bot-check";
import db from "@/lib/db";
import { LIMITS, withinLimit } from "@/lib/rate-limit";
import { isDisposableEmail, mailboxKey, networkKey } from "@/lib/signup-guard";

// Every call to the auth service happens here, on the server. Outcomes go
// back to the page as a short code in the query string (see lib/auth-forms).

function passwordProblem(password: string): AuthErrorCode | null {
  if (password.length < PASSWORD_MIN_LENGTH) return "password_short";
  if (password.length > PASSWORD_MAX_LENGTH) return "password_long";
  return null;
}

/** The caller's network as a keyed hash, for the request limits. */
async function callerNetwork(): Promise<string | null> {
  return networkKey(await headers());
}

/**
 * An emailed code costs a message and lands in someone's inbox, so both ends
 * are limited: how many one network may ask for, and how many one mailbox may
 * be sent, whoever asks. Returns the problem to show, or null once sent.
 */
async function sendCode(
  email: string,
  type: "email-verification" | "forget-password",
): Promise<AuthErrorCode | null> {
  if (
    !(await withinLimit(LIMITS.code, await callerNetwork())) ||
    !(await withinLimit(LIMITS.codeTo, mailboxKey(email)))
  ) return "limit";
  const { error } = await getEmailCodes().sendVerificationOtp({ email, type });
  if (error) console.error(`auth: could not send a ${type} code (${error.code ?? error.status})`);
  return error ? "send" : null;
}

/**
 * Ends every session of this user except the one just issued. Called after
 * an address is proven or a password is reset, so a session someone else
 * opened on the account beforehand cannot outlive that moment.
 */
async function endOtherSessions() {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await getAuth().revokeOtherSessions();
    if (!error) return;
    if (attempt === 1) console.error(`auth: could not end other sessions (${error.code ?? error.status})`);
  }
}

export async function logout() {
  await signOutCurrentUser();
  redirect("/");
}

/** Leaves a half-finished sign-in (wrong address, unproven address) behind. */
export async function startOver() {
  await signOutCurrentUser();
  await forgetPendingEmail();
  redirect("/login");
}

export async function signIn(formData: FormData) {
  const email = normalizeEmail(formData.get("email"));
  const password = String(formData.get("password") ?? "");
  const next = safeNextPath(formData.get("next"));
  if (!email || !password) redirect(authUrl("/login", { error: "missing", next }));
  if (!(await withinLimit(LIMITS.signIn, await callerNetwork())))
    redirect(authUrl("/login", { error: "limit", next }));

  const { data, error } = await getAuth().signIn.email({ email, password });
  if (error && error.code !== "email_not_confirmed") {
    // Kept so the form can be shown again with the address filled in.
    await rememberPendingEmail(email, "sign-in");
    redirect(authUrl("/login", { error: authErrorCode(error), next }));
  }
  // Signed in but the address is unproven (or sign-in was refused for that
  // reason): send a code and finish on the verification screen.
  if (error || !data?.user?.emailVerified) {
    // The password was right, so this browser may confirm the address.
    await rememberPendingEmail(email, "verify");
    const problem = await sendCode(email, "email-verification");
    redirect(authUrl("/verify-email", { next, error: problem }));
  }
  await forgetPendingEmail();
  redirect(next);
}

export async function signUp(formData: FormData) {
  const rawEmail = String(formData.get("email") ?? "");
  const email = normalizeEmail(rawEmail);
  const password = String(formData.get("password") ?? "");
  const ref = String(formData.get("ref") ?? "").trim().slice(0, 64) || null;
  if (!email) redirect(authUrl("/signup", { error: rawEmail.trim() ? "email" : "missing", ref }));
  await rememberPendingEmail(email, "sign-up");
  const problem = password ? passwordProblem(password) : "missing";
  if (problem) redirect(authUrl("/signup", { error: problem, ref }));
  // Asked before anything that costs: a request with no proof of a real
  // browser stops here and does not use up its network's sign-up allowance.
  const botCheck = await checkSignUpForBot();
  if (botCheck.alert) {
    const { alert } = botCheck;
    after(() => raiseOperatorAlert(alert));
  }
  if (botCheck.refused) redirect(authUrl("/signup", { error: "bot", ref }));
  // A throwaway inbox is the cheapest way to take the free trial twice.
  if (isDisposableEmail(email)) redirect(authUrl("/signup", { error: "email_disposable", ref }));
  if (!(await withinLimit(LIMITS.signUp, await callerNetwork())))
    redirect(authUrl("/signup", { error: "limit", ref }));

  const { error } = await getAuth().signUp.email({
    email, password, name: email.split("@")[0],
  });
  if (error) redirect(authUrl("/signup", { error: authErrorCode(error), ref }));

  // The workspace is only created once the address is proven. The referral
  // code rides along to onboarding.
  await rememberPendingEmail(email, "verify");
  const codeProblem = await sendCode(email, "email-verification");
  redirect(authUrl("/verify-email", {
    next: authUrl("/onboarding", { ref }), error: codeProblem,
  }));
}

/**
 * The address the code screen may confirm: one this browser just registered
 * or signed in to with the right password, else the address of its own
 * session. Never an address that was only typed into a form, because
 * confirming it would hand a working account to whoever set its password.
 */
async function pendingEmail(): Promise<string | null> {
  return (await recallPendingEmail("verify")) ?? (await readSessionIdentity(true))?.email ?? null;
}

export async function verifyEmail(formData: FormData) {
  const code = String(formData.get("code") ?? "").replace(/\s+/g, "");
  const next = safeNextPath(formData.get("next"), "/onboarding");
  const email = await pendingEmail();
  if (!email) redirect(authUrl("/login", { next }));
  if (!/^\d{4,10}$/.test(code)) redirect(authUrl("/verify-email", { next, error: "code" }));

  const { error } = await getEmailCodes().verifyEmail({ email, otp: code });
  if (error) redirect(authUrl("/verify-email", { next, error: authErrorCode(error) }));

  // Verifying signs this browser in with a new session.
  if (await readSessionIdentity(true)) {
    await endOtherSessions();
    await forgetPendingEmail();
    redirect(next);
  }
  redirect(authUrl("/login", { next }));
}

export async function resendVerificationCode(formData: FormData) {
  const next = safeNextPath(formData.get("next"), "/onboarding");
  const email = await pendingEmail();
  if (!email) redirect(authUrl("/login", { next }));
  const problem = await sendCode(email, "email-verification");
  redirect(authUrl("/verify-email", { next, ...(problem ? { error: problem } : { notice: "sent" }) }));
}

export async function requestPasswordReset(formData: FormData) {
  const rawEmail = String(formData.get("email") ?? "");
  const email = normalizeEmail(rawEmail);
  if (!email) redirect(authUrl("/forgot-password", { error: rawEmail.trim() ? "email" : "missing" }));
  await rememberPendingEmail(email, "reset");
  // The answer is the same whether or not the address has an account.
  const problem = await sendCode(email, "forget-password");
  redirect(authUrl("/reset-password", { error: problem }));
}

export async function resetPassword(formData: FormData) {
  const code = String(formData.get("code") ?? "").replace(/\s+/g, "");
  const password = String(formData.get("password") ?? "");
  const email = await recallPendingEmail("reset");
  if (!email) redirect("/forgot-password");
  if (!/^\d{4,10}$/.test(code)) redirect(authUrl("/reset-password", { error: "code" }));
  const problem = passwordProblem(password);
  if (problem) redirect(authUrl("/reset-password", { error: problem }));

  const { error } = await getEmailCodes().resetPassword({ email, otp: code, password });
  if (error) redirect(authUrl("/reset-password", { error: authErrorCode(error) }));

  // Sign in with the new password straight away so every older session,
  // including one opened by somebody else, can be ended from this one.
  const { data, error: signInError } = await getAuth().signIn.email({ email, password });
  if (signInError || !data?.user?.emailVerified) redirect(authUrl("/login", { notice: "reset" }));
  await endOtherSessions();
  await forgetPendingEmail();
  redirect("/app");
}

export async function changePassword(formData: FormData) {
  const currentPassword = String(formData.get("current_password") ?? "");
  const newPassword = String(formData.get("new_password") ?? "");
  const confirm = String(formData.get("confirm_password") ?? "");
  if (!currentPassword || !newPassword) redirect(authUrl("/app/security", { error: "password_missing" }));
  const problem = passwordProblem(newPassword);
  if (problem) redirect(authUrl("/app/security", { error: problem }));
  if (newPassword !== confirm) redirect(authUrl("/app/security", { error: "mismatch" }));
  if (newPassword === currentPassword) redirect(authUrl("/app/security", { error: "password_same" }));

  const { error } = await getAuth().changePassword({
    currentPassword, newPassword, revokeOtherSessions: true,
  });
  if (error) {
    // Here a credentials failure can only mean the current password.
    const code = authErrorCode(error);
    redirect(authUrl("/app/security", { error: code === "invalid" ? "password_wrong" : code }));
  }
  redirect(authUrl("/app/security", { notice: "password" }));
}

export async function signOutOtherDevices() {
  const { error } = await getAuth().revokeOtherSessions();
  redirect(authUrl("/app/security", error ? { error: authErrorCode(error) } : { notice: "sessions" }));
}

export async function createAccount(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  if (!name || name.length > 200) {
    redirect(
      "/onboarding?error=" + encodeURIComponent("Account name is required"),
    );
  }
  const ref = String(formData.get("ref") ?? "").trim() || null;
  // Explicit cast: pg sends bare params with no type OID ("unknown"), and a
  // direct function call (unlike an INSERT/UPDATE) has no column to infer
  // the type from, so Postgres can't resolve the overload without a hint.
  // An unknown/garbage ref code is a silent no-op inside the RPC itself —
  // never blocks account creation over a bad referral link.
  //
  // The RPC caps each user at one *owned* account — stops repeat
  // $20 trial-credit farming. Someone who already owns one (e.g. revisited
  // /onboarding, or double-submitted) just lands in their existing account.
  try {
    await db
      .prepare(
        "SELECT vis_create_account_guarded(@name::text, @ref::text) AS id",
      )
      .get({ name, ref });
  } catch (err) {
    if (!(err instanceof Error && err.message === "you already own an account"))
      throw err;
  }
  redirect("/app");
}
