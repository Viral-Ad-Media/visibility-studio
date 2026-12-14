import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {}, replace() {}, push() {} }),
}));

import CalendlyCard, { type CalendlyStatus } from "../components/CalendlyCard";
import CalendlyWaitingBanner from "../components/CalendlyWaitingBanner";
import {
  CALENDLY_EVENT_TYPE_GONE_MESSAGE,
  CALENDLY_NOT_CONNECTED_MESSAGE,
  CALENDLY_RECONNECT_MESSAGE,
} from "../lib/engine/errors";

const types = [
  { uri: "https://api.calendly.com/event_types/A", name: "Intro call", duration: 15 },
  { uri: "https://api.calendly.com/event_types/B", name: "Strategy", duration: 60 },
];

function card(status: CalendlyStatus, extra: Partial<Parameters<typeof CalendlyCard>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(CalendlyCard, {
      status,
      name: "Pat",
      eventTypes: types,
      chosenUri: "",
      waiting: 0,
      notice: null,
      ...extra,
    }),
  );
}

// Copy rule: no "the engine", no "automatically", no commands to run.
function expectPlainCopy(html: string) {
  expect(html).not.toMatch(/automatic|engine|npm |run-campaigns/i);
}

describe("Calendly card in Settings", () => {
  it("offers to connect, coming back to Settings, and counts waiting links", () => {
    const html = card("not_connected", { waiting: 13 });
    expect(html).toContain("13 booking links are waiting for Calendly.");
    expect(html).toContain(
      'href="/api/calendly/authorize?return_to=%2Fapp%2Fsettings%3Ftab%3Dintegrations"',
    );
    expect(html).toContain("Connect Calendly");
    expect(html).not.toContain("Disconnect");
    expectPlainCopy(html);
  });

  it("lists event types once connected, with reconnect and disconnect", () => {
    const html = card("connected", { chosenUri: types[0].uri });
    expect(html).toContain("Connected as");
    expect(html).toContain("Intro call (15 min)");
    expect(html).toContain("Every booking link uses this event type.");
    expect(html).toContain("Disconnect");
    expect(html).toContain("Reconnect");
    expectPlainCopy(html);
  });

  it("flags a chosen event type that is no longer active", () => {
    const html = card("connected", { chosenUri: "https://api.calendly.com/event_types/OLD" });
    expect(html).toContain("No longer active in Calendly");
    expect(html).toContain("Choose another one.");
  });

  it("points to Calendly when there are no event types", () => {
    const html = card("connected", { eventTypes: [] });
    expect(html).toContain("no active event types");
    expect(html).toContain("https://calendly.com/event_types/user/me");
  });

  it("asks for a reconnect when Calendly stopped accepting the connection", () => {
    const html = card("needs_reconnect");
    expect(html).toContain("Calendly stopped accepting the connection");
    expect(html).toContain("Reconnect Calendly");
    expect(html).not.toContain("<select");
    expectPlainCopy(html);
  });

  it("shows the outcome of a connection attempt", () => {
    const html = card("connected", {
      notice: { tone: "success", text: "Calendly connected. 2 waiting booking links are being created now." },
    });
    expect(html).toContain("2 waiting booking links are being created now.");
  });
});

describe("waiting notice on a campaign", () => {
  const banner = (bookingErrors: (string | null)[]) =>
    renderToStaticMarkup(
      createElement(CalendlyWaitingBanner, { campaignId: 7, bookingErrors, notice: null }),
    );

  it("connects from the campaign and comes back to it", () => {
    const html = banner([CALENDLY_NOT_CONNECTED_MESSAGE, CALENDLY_NOT_CONNECTED_MESSAGE, "Other failure"]);
    expect(html).toContain("2 booking links are waiting for Calendly.");
    expect(html).toContain('href="/api/calendly/authorize?return_to=%2Fapp%2Fcampaigns%2F7"');
    expect(html).toContain("Connect Calendly");
    expectPlainCopy(html);
  });

  it("says reconnect when the connection stopped working", () => {
    expect(banner([CALENDLY_RECONNECT_MESSAGE])).toContain("Reconnect Calendly");
  });

  it("sends event type problems to Settings", () => {
    const html = banner([CALENDLY_EVENT_TYPE_GONE_MESSAGE]);
    expect(html).toContain("1 booking link is waiting for a Calendly event type.");
    expect(html).toContain('href="/app/settings?tab=integrations"');
  });

  it("shows nothing when no link is waiting", () => {
    expect(banner(["Calendly scheduling_links failed (500)", null])).toBe("");
  });
});
