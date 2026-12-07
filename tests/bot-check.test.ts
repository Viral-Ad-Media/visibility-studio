import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock("botid/server", () => ({ checkBotId: state.check }));

import { botCheckEnabled, checkSignUpForBot } from "../lib/bot-check";
import { BOT_CHECKED_REQUESTS, sendWithoutProofOnFailure } from "../lib/bot-check-fetch";

const human = { isHuman: true, isBot: false, isVerifiedBot: false, bypassed: false };
const bot = { isHuman: false, isBot: true, isVerifiedBot: false, bypassed: false };

beforeEach(() => {
  state.check.mockReset();
  vi.stubEnv("BOT_CHECK", "on");
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("the sign-up bot check", () => {
  it("only runs in a build made for Vercel, and can be switched off", async () => {
    expect(botCheckEnabled()).toBe(true);
    vi.stubEnv("SIGNUP_BOT_CHECK", "off");
    expect(botCheckEnabled()).toBe(false);
    expect(await checkSignUpForBot()).toEqual({ refused: false, alert: null });

    vi.stubEnv("SIGNUP_BOT_CHECK", "");
    vi.stubEnv("BOT_CHECK", "");
    expect(botCheckEnabled()).toBe(false);
    expect(await checkSignUpForBot()).toEqual({ refused: false, alert: null });
    // Off means the verdict is never asked for, not asked for and ignored.
    expect(state.check).not.toHaveBeenCalled();
  });

  it("lets a real browser through without a word to the operator", async () => {
    state.check.mockResolvedValue(human);
    expect(await checkSignUpForBot()).toEqual({ refused: false, alert: null });
    // A verdict service that answers with an error body has no `isBot` at all.
    state.check.mockResolvedValue({ isHuman: true });
    expect(await checkSignUpForBot()).toEqual({ refused: false, alert: null });
  });

  it("refuses a request judged to be a bot, whoever runs it", async () => {
    for (const verdict of [bot, { ...bot, isVerifiedBot: true, verifiedBotName: "an-agent" }]) {
      state.check.mockResolvedValue(verdict);
      const outcome = await checkSignUpForBot();
      expect(outcome.refused).toBe(true);
      expect(outcome.alert).toMatchObject({ kind: "signup", key: "signup:bot_refused" });
      // The operator is told how to turn it off if it ever refuses customers.
      expect(outcome.alert!.detail).toContain("SIGNUP_BOT_CHECK=off");
      // One push a day at most, however many are turned away.
      expect(outcome.alert!.cooldownMinutes).toBe(1440);
    }
  });

  it("lets sign-ups through when the check itself cannot run, and says so", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    state.check.mockRejectedValue(new Error("The 'x-vercel-oidc-token' header is missing from the request."));
    const outcome = await checkSignUpForBot();
    expect(outcome.refused).toBe(false);
    expect(outcome.alert).toMatchObject({ kind: "signup", key: "signup:bot_check_unavailable" });
    expect(outcome.alert!.detail).toContain("x-vercel-oidc-token");
    expect(logged).toHaveBeenCalledOnce();

    state.check.mockRejectedValue("not an error object");
    expect((await checkSignUpForBot()).alert!.detail).toContain("not an error object");
    logged.mockRestore();
  });
});

describe("the browser half", () => {
  it("covers the page the sign-up form is on", () => {
    // A Server Action posts to its page's own path. If the form moves and this
    // list does not, every sign-up arrives without proof and is refused.
    expect(BOT_CHECKED_REQUESTS).toEqual([{ path: "/signup", method: "POST" }]);
    expect(readFileSync("app/(auth)/signup/page.tsx", "utf8")).toContain("<form action={signUp}");
    expect(readFileSync("instrumentation-client.ts", "utf8")).toContain("protect: BOT_CHECKED_REQUESTS");
  });

  it("sends the request without proof when the proof cannot be produced", async () => {
    const response = new Response("ok");
    const plain = vi.fn().mockResolvedValue(response);
    const init = { method: "POST", body: "x" };

    // The script that makes the proof did not load: BotID rejects with its error event.
    const blocked = vi.fn().mockRejectedValue(new Event("error"));
    expect(await sendWithoutProofOnFailure(blocked, plain)("/signup", init)).toBe(response);
    expect(plain).toHaveBeenCalledExactlyOnceWith("/signup", init);

    // Proof attached and sent: nothing is sent twice.
    plain.mockClear();
    const sent = vi.fn().mockResolvedValue(response);
    expect(await sendWithoutProofOnFailure(sent, plain)("/signup", init)).toBe(response);
    expect(sent).toHaveBeenCalledExactlyOnceWith("/signup", init);

    // The network failed. The request may have reached the server, so it is not repeated.
    const offline = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(sendWithoutProofOnFailure(offline, plain)("/signup", init)).rejects.toThrow("Failed to fetch");
    expect(plain).not.toHaveBeenCalled();
  });
});
