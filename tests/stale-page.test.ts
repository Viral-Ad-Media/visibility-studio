import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { unstable_isUnrecognizedActionError } from "next/navigation";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";

// app/error.tsx uses this check to tell a page that is older than the release
// it talks to apart from a real failure. It is an `unstable_` export of
// Next.js, so an upgrade that changes it should fail here first.
it("recognises the error a page from before a release gets when it sends a form", () => {
  expect(unstable_isUnrecognizedActionError(new UnrecognizedActionError("gone"))).toBe(true);
  for (const other of [new Error("gone"), new TypeError("Failed to fetch"), "gone", null, undefined]) {
    expect(unstable_isUnrecognizedActionError(other)).toBe(false);
  }
});

it("answers that error with a reload, which a retry cannot replace", () => {
  const page = readFileSync("app/error.tsx", "utf8");
  expect(page).toContain("unstable_isUnrecognizedActionError");
  expect(page).toContain("window.location.reload()");
  expect(page).toContain("This page is out of date");
});
