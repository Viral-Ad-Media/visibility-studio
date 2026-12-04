import { it, expect, vi, afterEach } from "vitest";
import { apiFetch } from "../lib/client-request";
import { idList, auditInput, parseBody, parseId } from "../lib/api";
import { safeExternalUrl } from "../lib/shared";
import { getSiteUrl } from "../lib/site-url";
import { serviceDb } from "../lib/db";
import { isPlatformAdmin } from "../lib/platform-admin";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it("rejects failed HTTP and network mutations", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: "Not enough credits" }), {
          status: 402,
        }),
      ),
  );
  await expect(apiFetch("/api/audits")).rejects.toThrow("Not enough credits");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  await expect(apiFetch("/api/audits")).rejects.toThrow("offline");
});
it("keeps successful response bodies readable", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: 3 })));
  expect(await (await apiFetch("/api/audits")).json()).toEqual({ id: 3 });
});
it("bounds IDs, batches and audit inputs without coercing malformed types", async () => {
  expect(() => parseId("NaN")).toThrow("Invalid ID");
  expect(() => parseId("9007199254740992")).toThrow("Invalid ID");
  expect(idList.parse([1, 1, 2])).toEqual([1, 2]);
  expect(idList.safeParse(Array(101).fill(1)).success).toBe(false);
  expect(
    auditInput.safeParse({ category: "", location: "x", target_count: "50" })
      .success,
  ).toBe(false);
  await expect(
    parseBody(
      new Request("https://example.com", { method: "POST", body: "{broken" }),
      auditInput,
    ),
  ).rejects.toThrow("Invalid JSON");
});
it("sanitizes untrusted external URLs and normalizes site origins", () => {
  expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
  expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
  expect(safeExternalUrl("vbscript:msgbox(1)")).toBeNull();
  expect(safeExternalUrl("not found")).toBeNull();
  expect(safeExternalUrl("")).toBeNull();
  expect(safeExternalUrl("acme-dental.com")).toBe("https://acme-dental.com/");
  expect(safeExternalUrl("https://www.acme.com/about")).toBe(
    "https://www.acme.com/about",
  );

  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://visibility.example.com/subpath/");
  expect(getSiteUrl()).toBe("https://visibility.example.com");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "not-a-valid-url");
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
  expect(getSiteUrl("http://localhost:3300/")).toBe("http://localhost:3300");

  // A Vercel deployment that never set NEXT_PUBLIC_SITE_URL must not publish
  // localhost links: it falls back to the project's production domain.
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "visibility.example.app");
  expect(getSiteUrl()).toBe("https://visibility.example.app");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://visibility.example.com");
  expect(getSiteUrl()).toBe("https://visibility.example.com");
});
it("grants bootstrap superadmin only to verified viraladmediacontent@gmail.com", async () => {
  const getMock = vi.fn().mockResolvedValue(undefined);
  const runMock = vi.fn().mockResolvedValue({ changes: 1 });
  vi.spyOn(serviceDb, "prepare").mockReturnValue({
    get: getMock,
    run: runMock,
  } as any);

  // Unverified email is rejected even if email matches
  expect(
    await isPlatformAdmin({
      id: "00000000-0000-0000-0000-000000000099",
      email: "viraladmediacontent@gmail.com",
      emailConfirmedAt: null,
    }),
  ).toBe(false);
  expect(runMock).not.toHaveBeenCalled();

  // Verified email auto-provisions into vis_platform_admins
  expect(
    await isPlatformAdmin({
      id: "00000000-0000-0000-0000-000000000099",
      email: "ViralAdMediaContent@gmail.com",
      emailConfirmedAt: "2026-11-27T00:00:00.000Z",
    }),
  ).toBe(true);
  expect(runMock).toHaveBeenCalledOnce();
});
