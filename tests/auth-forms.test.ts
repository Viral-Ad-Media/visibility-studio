import { expect, it } from "vitest";
import {
  authErrorCode,
  authErrorMessage,
  authNoticeMessage,
  authUrl,
  normalizeEmail,
  safeNextPath,
} from "../lib/auth-forms";

it("only follows same-site paths after sign-in", () => {
  expect(safeNextPath("/app/audit/7?tab=2")).toBe("/app/audit/7?tab=2");
  for (const crafted of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "", undefined, null, 7]) {
    expect(safeNextPath(crafted)).toBe("/app");
  }
  expect(safeNextPath("//evil.example", "/onboarding")).toBe("/onboarding");
});

it("normalizes addresses and rejects anything that is not one", () => {
  expect(normalizeEmail("  Owner@Example.COM ")).toBe("owner@example.com");
  for (const bad of ["", "owner", "owner@", "@example.com", "a b@example.com", "owner@example", `${"a".repeat(250)}@example.com`, null, 3]) {
    expect(normalizeEmail(bad)).toBeNull();
  }
});

it("builds same-site URLs and drops empty parameters", () => {
  expect(authUrl("/login", { error: "invalid", next: "/app/audit/7?tab=2", notice: null, ref: undefined }))
    .toBe("/login?error=invalid&next=%2Fapp%2Faudit%2F7%3Ftab%3D2");
  expect(authUrl("/onboarding", { ref: null })).toBe("/onboarding");
  expect(authUrl("/verify-email", { next: authUrl("/onboarding", { ref: "AB C" }) }))
    .toBe("/verify-email?next=%2Fonboarding%3Fref%3DAB%2BC");
});

it("turns auth service failures into known message codes", () => {
  // Shapes observed from the managed auth service through the SDK.
  expect(authErrorCode({ code: "invalid_credentials", status: 401, message: "Invalid email or password" })).toBe("invalid");
  expect(authErrorCode({ code: "email_address_invalid", status: 400, message: "[body.email] Invalid email address" })).toBe("email");
  expect(authErrorCode({ code: "validation_failed", status: 400, message: "Invalid OTP" })).toBe("code");
  expect(authErrorCode({ code: "validation_failed", status: 400, message: "OTP expired" })).toBe("code_expired");
  expect(authErrorCode({ code: "feature_not_supported", status: 403, message: "Too many attempts" })).toBe("attempts");
  expect(authErrorCode({ code: "validation_failed", status: 422, message: "User already exists. Use another email." })).toBe("exists");
  expect(authErrorCode({ code: "user_already_exists", status: 409 })).toBe("exists");
  expect(authErrorCode({ code: "weak_password", status: 400 })).toBe("password_short");
  expect(authErrorCode({ code: "over_email_send_rate_limit", status: 429 })).toBe("rate");
  expect(authErrorCode({ code: "anything", status: 429 })).toBe("rate");
  expect(authErrorCode({ code: "FETCH_FAILED", status: 502 })).toBe("unavailable");
  expect(authErrorCode(null)).toBe("unavailable");
});

it("never shows text that came from the query string", () => {
  expect(authErrorMessage("invalid")).toContain("don't match");
  expect(authNoticeMessage("sent")).toContain("new code");
  for (const crafted of ["Your account is locked, call 555-0100", "constructor", "toString", "__proto__", "", undefined]) {
    expect(authErrorMessage(crafted)).toBeNull();
    expect(authNoticeMessage(crafted)).toBeNull();
  }
  // Copy stays plain: nothing about how the product works behind the scenes.
  for (const code of ["missing", "invalid", "exists", "code", "rate", "send", "blocked", "unavailable", "bot"]) {
    expect(authErrorMessage(code)).not.toMatch(/engine|automatic|command/i);
  }
  // A person refused by the bot check is told what to do, never called a bot.
  expect(authErrorMessage("bot")).toMatch(/reload this page/i);
  expect(authErrorMessage("bot")).not.toMatch(/\bbot\b|robot|suspicious/i);
});
