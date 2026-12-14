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

/**
 * Stored on a booking job when the account has no Calendly connection. Rows
 * already in the database carry this exact text, so it must not change.
 */
export const CALENDLY_NOT_CONNECTED_MESSAGE =
  "Calendly is not connected for this account — connect it in Settings.";

/** The stored connection no longer works: revoked in Calendly, or expired. */
export const CALENDLY_RECONNECT_MESSAGE =
  "Calendly stopped accepting the connection for this account — reconnect it in Settings.";

export const CALENDLY_NO_EVENT_TYPES_MESSAGE =
  "Your Calendly account has no active event types — create one in Calendly, then choose it in Settings.";

export const CALENDLY_EVENT_TYPE_GONE_MESSAGE =
  "The Calendly event type chosen in Settings is no longer active — choose another in Settings.";

export const CALENDLY_NO_SUITABLE_EVENT_TYPE_MESSAGE =
  "None of your Calendly event types looks like a short discovery call — create one in Calendly, then choose it in Settings.";

/** Fixed by connecting or reconnecting Calendly. */
export const CALENDLY_CONNECTION_MESSAGES = [
  CALENDLY_NOT_CONNECTED_MESSAGE,
  CALENDLY_RECONNECT_MESSAGE,
];

/** Fixed by choosing (or creating) an event type. */
export const CALENDLY_EVENT_TYPE_MESSAGES = [
  CALENDLY_NO_EVENT_TYPES_MESSAGE,
  CALENDLY_EVENT_TYPE_GONE_MESSAGE,
  CALENDLY_NO_SUITABLE_EVENT_TYPE_MESSAGE,
];

/**
 * Booking links that stopped for a reason the account fixes in Calendly or in
 * Settings. They are shown as waiting rather than failed, and are queued again
 * when the connection or the event type changes.
 */
export const CALENDLY_WAITING_MESSAGES = [
  ...CALENDLY_CONNECTION_MESSAGES,
  ...CALENDLY_EVENT_TYPE_MESSAGES,
];

/** The stored Calendly connection was refused: the account must reconnect. */
export class CalendlyAuthError extends PermanentJobError {
  constructor() {
    super(CALENDLY_RECONNECT_MESSAGE);
    this.name = "CalendlyAuthError";
  }
}
