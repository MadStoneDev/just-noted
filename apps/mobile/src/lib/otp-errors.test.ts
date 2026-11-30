import { describe, expect, it } from "vitest";
import { otpErrorMessage } from "./otp-errors";

describe("otpErrorMessage", () => {
  it("maps captcha failures", () => {
    expect(otpErrorMessage("captcha verification process failed", "send")).toMatch(/complete the check/);
  });
  it("maps rate limits on either stage", () => {
    expect(otpErrorMessage("Email rate limit exceeded", "send")).toMatch(/Too many attempts/);
    expect(otpErrorMessage("For security purposes... too many requests", "verify")).toMatch(/Too many attempts/);
  });
  it("maps an expired or wrong code", () => {
    expect(otpErrorMessage("Token has expired or is invalid", "verify")).toMatch(/expired/);
    expect(otpErrorMessage("Invalid OTP", "verify")).toMatch(/isn't right/);
  });
  it("maps network failures", () => {
    expect(otpErrorMessage("Network request failed", "send")).toMatch(/connection/);
  });
  it("never echoes the raw message", () => {
    expect(otpErrorMessage("database exploded: secret detail", "send")).toBe("Authentication failed. Please try again.");
    expect(otpErrorMessage(undefined, "verify")).toBe("Verification failed. Please try again.");
  });
});
