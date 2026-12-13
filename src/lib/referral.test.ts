import { describe, expect, it } from "vitest";
import {
  DEFAULT_REFERRAL_DOWNLOAD_URL,
  DEFAULT_REFERRAL_INVITE_URL,
  DEFAULT_REFERRAL_MESSAGE,
  buildInvitationLink,
  buildInvitationMessage,
  normalizeReferralDownloadUrl,
  readReferralSettings,
} from "./referral";

describe("referral settings", () => {
  it("falls back to defaults when nothing is configured", () => {
    expect(readReferralSettings(null)).toEqual({
      inviteUrl: DEFAULT_REFERRAL_INVITE_URL,
      downloadUrl: DEFAULT_REFERRAL_DOWNLOAD_URL,
      message: DEFAULT_REFERRAL_MESSAGE,
    });
  });

  it("reads custom values and ignores invalid urls", () => {
    const settings = readReferralSettings({
      referral: {
        inviteUrl: "https://example.com/app",
        downloadUrl: "ftp://nope",
        message: " Hola ",
      },
    });
    expect(settings.inviteUrl).toBe("https://example.com/app");
    expect(settings.downloadUrl).toBe(DEFAULT_REFERRAL_DOWNLOAD_URL);
    expect(settings.message).toBe("Hola");
  });

  it("rejects a non-http download url", () => {
    expect(normalizeReferralDownloadUrl("javascript:alert(1)")).toBe(DEFAULT_REFERRAL_DOWNLOAD_URL);
    expect(normalizeReferralDownloadUrl("https://example.com/app.apk")).toBe(
      "https://example.com/app.apk",
    );
  });
});

describe("buildInvitationLink", () => {
  it("appends the ref code to the configured base", () => {
    expect(buildInvitationLink("https://example.com/descargar", "ABC123")).toBe(
      "https://example.com/descargar?ref=ABC123",
    );
  });

  it("keeps existing query parameters", () => {
    expect(buildInvitationLink("https://example.com/descargar?lang=es", "abc123")).toBe(
      "https://example.com/descargar?lang=es&ref=ABC123",
    );
  });

  it("supports a {code} placeholder", () => {
    expect(buildInvitationLink("https://example.com/i/{code}", "ABC123")).toBe(
      "https://example.com/i/ABC123",
    );
  });

  it("returns the base when the code is invalid", () => {
    expect(buildInvitationLink("https://example.com/descargar", "nope")).toBe(
      "https://example.com/descargar",
    );
  });
});

describe("buildInvitationMessage", () => {
  it("replaces code and link placeholders", () => {
    expect(
      buildInvitationMessage("Código {codigo}: {enlace}", "ABC123", "https://x.test?ref=ABC123"),
    ).toBe("Código ABC123: https://x.test?ref=ABC123");
  });

  it("falls back to the default template", () => {
    expect(buildInvitationMessage("", "ABC123", "link")).toBe(
      DEFAULT_REFERRAL_MESSAGE.replace("{codigo}", "ABC123").replace("{enlace}", "link"),
    );
  });
});
