import { checkBotId } from "botid/server";
import type { OperatorAlert } from "./alerts";

/**
 * The bot check on sign-up (Vercel BotID). There is no puzzle to solve: the
 * browser adds proof that it is a real one to the sign-up request
 * (instrumentation-client.ts), and the sign-up action asks Vercel to judge it
 * here, before an account is created or a code is emailed.
 *
 * It only exists on Vercel. `BOT_CHECK` is set at build time (next.config.mjs)
 * and both halves read it, so the server never asks for proof that the browser
 * was not built to send.
 */

/** Whether sign-ups are checked. `SIGNUP_BOT_CHECK=off` turns the check off. */
export function botCheckEnabled(): boolean {
  return Boolean(process.env.BOT_CHECK) && process.env.SIGNUP_BOT_CHECK !== "off";
}

export type BotCheckOutcome = {
  /** True when the sign-up must not go ahead. */
  refused: boolean;
  /** What the operator should hear about, if anything. */
  alert: OperatorAlert | null;
};

const PASSED: BotCheckOutcome = { refused: false, alert: null };

export async function checkSignUpForBot(): Promise<BotCheckOutcome> {
  if (!botCheckEnabled()) return PASSED;

  let isBot: boolean;
  try {
    ({ isBot } = await checkBotId());
  } catch (error) {
    // A check that cannot run must not close sign-up to everyone. This one
    // goes through, the operator is told, and the limits on free credit
    // still apply.
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`bot check: could not run (${reason})`);
    return {
      refused: false,
      alert: {
        kind: "signup",
        key: "signup:bot_check_unavailable",
        title: "The sign-up bot check is not running",
        detail: `Sign-ups are going through unchecked. ${reason}`,
        cooldownMinutes: 180,
      },
    };
  }
  if (!isBot) return PASSED;

  return {
    refused: true,
    alert: {
      kind: "signup",
      key: "signup:bot_refused",
      title: "The bot check turned away a sign-up",
      detail:
        "A sign-up arrived without proof of a real browser. Nothing to do unless real " +
        "customers say they cannot sign up; then set SIGNUP_BOT_CHECK=off and redeploy.",
      cooldownMinutes: 24 * 60,
    },
  };
}
