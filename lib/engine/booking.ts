import type Anthropic from "@anthropic-ai/sdk";
import { getAnthropic, ENGINE_MODEL, estimateCost } from "./anthropic";
import { serviceDb as db } from "../db";
import { listEventTypes, createSingleUseSchedulingLink, type CalendlyEventType } from "./calendly";
import {
  CALENDLY_EVENT_TYPE_GONE_MESSAGE,
  CALENDLY_NO_EVENT_TYPES_MESSAGE,
  CALENDLY_NO_SUITABLE_EVENT_TYPE_MESSAGE,
  PermanentJobError,
} from "./errors";

export const EVENT_TYPE_SETTING = "calendly_event_type_uri";

// Ported from .claude/skills/run-campaigns/SKILL.md's event-type selectivity
// rule: don't just grab the first active event type — a real account can
// have event types built for a completely different funnel (e.g. an
// investment-qualifying coaching call), which would be actively wrong to
// hand to a cold local-business prospect.
async function pickEventType(
  eventTypes: CalendlyEventType[]
): Promise<{ picked: CalendlyEventType | null; estimatedCostUsd: number }> {
  if (eventTypes.length === 0) return { picked: null, estimatedCostUsd: 0 };
  if (eventTypes.length === 1) return { picked: eventTypes[0], estimatedCostUsd: 0 };

  const anthropic = getAnthropic();
  const listing = eventTypes
    .map((et, i) => `${i}. "${et.name}" (${et.duration}min) — ${et.description_plain ?? "no description"}`)
    .join("\n");
  // Thinking is off: the reply is a single number, and thinking tokens would
  // otherwise be spent out of this small token allowance before any answer.
  const response = await anthropic.messages.create({
    model: ENGINE_MODEL,
    max_tokens: 64,
    thinking: { type: "disabled" },
    system: `You are picking which Calendly event type to use for a cold-outreach discovery call
with a local-business prospect. Prefer a short (15-30 min), simple, generic event type with no
more than a name/email/phone-style custom question. Reject event types built for a different
funnel entirely (e.g. investment-qualifying calls, coaching/mastermind screening, internal team
meetings). Respond with ONLY the number of the best match, or the word "none" if nothing in the
list is suitable for a generic prospect discovery call.`,
    messages: [{ role: "user", content: listing }],
  });
  const estimatedCostUsd = estimateCost(response.usage);
  const text = response.content
    .find((b): b is Anthropic.Messages.TextBlock => b.type === "text")
    ?.text?.trim()
    .toLowerCase();
  const match = text && !text.includes("none") ? text.match(/\d+/) : null;
  const picked = match ? (eventTypes[Number(match[0])] ?? null) : null;
  return { picked, estimatedCostUsd };
}

async function chosenEventTypeUri(accountId: number): Promise<string> {
  const row = (await db
    .prepare("SELECT value FROM vis_settings WHERE account_id = ? AND key = ?")
    .get(accountId, EVENT_TYPE_SETTING)) as { value: string } | undefined;
  return row?.value ?? "";
}

/**
 * Keeps the best-match pick as the account's event type, so every booking
 * link of a campaign uses the same one, later links skip the pick, and
 * Settings shows which one is in use. Links made at the same time can each
 * pick; the first one saved wins and the others use it too.
 */
async function rememberPick(
  accountId: number,
  picked: CalendlyEventType,
  eventTypes: CalendlyEventType[],
): Promise<CalendlyEventType> {
  await db
    .prepare(
      `INSERT INTO vis_settings (account_id, key, value) VALUES (@account_id, @key, @value)
       ON CONFLICT (account_id, key) DO UPDATE SET value = EXCLUDED.value WHERE vis_settings.value = ''
       RETURNING account_id`,
    )
    .run({ account_id: accountId, key: EVENT_TYPE_SETTING, value: picked.uri });
  const saved = await chosenEventTypeUri(accountId);
  return eventTypes.find((et) => et.uri === saved) ?? picked;
}

export async function createBookingLink(
  accountId: number
): Promise<{ bookingLink: string; eventTypeName: string; estimatedCostUsd: number }> {
  const [eventTypes, chosenUri] = await Promise.all([
    listEventTypes(accountId),
    chosenEventTypeUri(accountId),
  ]);
  if (eventTypes.length === 0) {
    throw new PermanentJobError(CALENDLY_NO_EVENT_TYPES_MESSAGE);
  }

  let eventType: CalendlyEventType;
  let estimatedCostUsd = 0;
  if (chosenUri) {
    const chosen = eventTypes.find((et) => et.uri === chosenUri);
    // Turned off or deleted in Calendly since it was chosen. Picking another
    // one here could hand prospects a meeting the account never meant to offer.
    if (!chosen) throw new PermanentJobError(CALENDLY_EVENT_TYPE_GONE_MESSAGE);
    eventType = chosen;
  } else {
    const { picked, estimatedCostUsd: pickCost } = await pickEventType(eventTypes);
    estimatedCostUsd += pickCost;
    if (!picked) throw new PermanentJobError(CALENDLY_NO_SUITABLE_EVENT_TYPE_MESSAGE);
    eventType = await rememberPick(accountId, picked, eventTypes);
  }

  const bookingLink = await createSingleUseSchedulingLink(accountId, eventType.uri);
  return { bookingLink, eventTypeName: eventType.name, estimatedCostUsd };
}
