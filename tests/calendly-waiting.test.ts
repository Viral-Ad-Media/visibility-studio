import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { wrapPglite } from "./support/pglite";

const m = vi.hoisted(() => ({ enqueue: vi.fn() }));
vi.mock("../lib/jobs", () => ({ enqueueJob: m.enqueue }));

import {
  countWaitingBookingLinks,
  requeueWaitingBookingLinks,
} from "../lib/calendly-waiting";
import {
  CALENDLY_CONNECTION_MESSAGES,
  CALENDLY_EVENT_TYPE_GONE_MESSAGE,
  CALENDLY_EVENT_TYPE_MESSAGES,
  CALENDLY_NOT_CONNECTED_MESSAGE,
  CALENDLY_RECONNECT_MESSAGE,
  CALENDLY_WAITING_MESSAGES,
} from "../lib/engine/errors";

// The real Db class over Postgres, so a list bound to ANY(?) is bound the way
// production binds it.
let pg: PGlite;
const db = () => wrapPglite(pg);

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE TABLE vis_campaign_businesses (id bigint PRIMARY KEY, booking_status text, booking_error text);
  `);
  await pg.query(
    `INSERT INTO vis_campaign_businesses VALUES
       (1, 'error', $1), (2, 'error', $1), (3, 'error', $2), (4, 'error', $3),
       (5, 'done', NULL), (6, 'error', 'Calendly API 500'), (7, 'pending', $1)`,
    [CALENDLY_NOT_CONNECTED_MESSAGE, CALENDLY_RECONNECT_MESSAGE, CALENDLY_EVENT_TYPE_GONE_MESSAGE],
  );
  m.enqueue.mockReset();
  m.enqueue.mockResolvedValue(1);
});
afterEach(async () => {
  await pg.close();
});

describe("booking links waiting on Calendly", () => {
  it("counts the links waiting on each kind of fix", async () => {
    expect(await countWaitingBookingLinks(db(), CALENDLY_CONNECTION_MESSAGES)).toBe(3);
    expect(await countWaitingBookingLinks(db(), CALENDLY_EVENT_TYPE_MESSAGES)).toBe(1);
    expect(await countWaitingBookingLinks(db(), CALENDLY_WAITING_MESSAGES)).toBe(4);
  });

  it("queues again every link waiting on Calendly, and nothing else", async () => {
    expect(await requeueWaitingBookingLinks(db(), CALENDLY_WAITING_MESSAGES)).toBe(4);
    expect(m.enqueue.mock.calls.map((c) => [c[1], Number(c[2])])).toEqual([
      ["create_booking_link", 1],
      ["create_booking_link", 2],
      ["create_booking_link", 3],
      ["create_booking_link", 4],
    ]);
  });

  it("queues only the links a new event type fixes", async () => {
    expect(await requeueWaitingBookingLinks(db(), CALENDLY_EVENT_TYPE_MESSAGES)).toBe(1);
    expect(Number(m.enqueue.mock.calls[0][2])).toBe(4);
  });

  it("stops at the first refusal and says how many were queued", async () => {
    m.enqueue.mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("insufficient_credits"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await requeueWaitingBookingLinks(db(), CALENDLY_WAITING_MESSAGES)).toBe(1);
    expect(m.enqueue).toHaveBeenCalledTimes(2);
  });
});
