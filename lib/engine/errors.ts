/**
 * A failure that a retry cannot fix (a missing connection, nothing suitable to
 * pick from). The worker marks the job `error` straight away instead of
 * putting it back in the queue for another attempt.
 */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

/** Stored on a booking job when the account has no Calendly connection. */
export const CALENDLY_NOT_CONNECTED_MESSAGE =
  "Calendly is not connected for this account — connect it in Settings.";
