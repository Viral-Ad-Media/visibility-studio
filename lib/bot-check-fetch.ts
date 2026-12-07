/**
 * The browser half of the sign-up bot check. Kept free of server imports:
 * instrumentation-client.ts loads this file into every page.
 */

/**
 * The requests that carry proof of a real browser. A form with a Server
 * Action posts to the path of the page it is on, so this is the sign-up page.
 * A request the server checks but this list misses is refused every time.
 */
export const BOT_CHECKED_REQUESTS = [{ path: "/signup", method: "POST" }];

/**
 * BotID wraps `fetch` so that a listed request first loads the script that
 * produces its proof. When that script cannot load (a content blocker, a
 * dropped connection) BotID rejects the request before sending it, with the
 * script's error event, and the form fails with no explanation. Send it
 * without proof instead: the server refuses it with a message that says what
 * to do.
 */
export function sendWithoutProofOnFailure(
  withProof: typeof fetch,
  plain: typeof fetch,
): typeof fetch {
  return async (input, init) => {
    try {
      return await withProof(input, init);
    } catch (error) {
      // A request that failed on the network rejects with an Error, not an
      // event. It was sent, or could not be: sending it again is wrong.
      if (!(error instanceof Event)) throw error;
      return plain(input, init);
    }
  };
}
