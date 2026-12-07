import { initBotId } from "botid/client/core";
import { BOT_CHECKED_REQUESTS, sendWithoutProofOnFailure } from "@/lib/bot-check-fetch";

// Runs in the browser before the app starts. BotID adds proof of a real
// browser to the sign-up request, and the sign-up action checks it
// (lib/bot-check.ts).
//
// BOT_CHECK is set at build time, on Vercel only (next.config.mjs). The script
// that produces the proof is served by Vercel, so anywhere else this would
// break the form it is meant to protect.
if (process.env.BOT_CHECK) {
  const plainFetch = window.fetch.bind(window);
  initBotId({ protect: BOT_CHECKED_REQUESTS });
  window.fetch = sendWithoutProofOnFailure(window.fetch, plainFetch);
}
