export const REFERRAL_KEY = "cupido_ref";

const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{6}$/;

export function normalizeReferralCode(value: string | null | undefined): string {
  const code = value?.trim().toUpperCase() ?? "";
  return REFERRAL_CODE_PATTERN.test(code) ? code : "";
}

export function isValidReferralCode(value: string | null | undefined): value is string {
  return Boolean(normalizeReferralCode(value));
}

export function captureReferralFromUrl(): string {
  if (typeof window === "undefined") return "";
  const code = normalizeReferralCode(new URLSearchParams(window.location.search).get("ref"));
  if (!code) return "";
  try {
    window.localStorage.setItem(REFERRAL_KEY, code);
  } catch {
    // The signup field can still keep the code in memory if storage is disabled.
  }
  return code;
}

export function getStoredReferral(): string {
  if (typeof window === "undefined") return "";
  try {
    return normalizeReferralCode(window.localStorage.getItem(REFERRAL_KEY));
  } catch {
    return "";
  }
}

export function clearStoredReferral(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(REFERRAL_KEY);
    window.localStorage.removeItem("cupido_referrer");
  } catch {
    // Storage may be disabled by the browser.
  }
}

export const DEFAULT_REFERRAL_INVITE_URL = "https://leudyia.onrender.com/descargar";
export const DEFAULT_REFERRAL_DOWNLOAD_URL = "https://apkpure.com/p/com.cupido.leudy";
export const DEFAULT_REFERRAL_MESSAGE =
  "¡Únete a Cupido Leudy y gana 50 monedas al registrarte! Usa mi código {codigo}: {enlace}";

export type ReferralSettings = {
  inviteUrl: string;
  downloadUrl: string;
  message: string;
};

function normalizeHttpUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : "";
}

export function normalizeReferralInviteUrl(value: unknown): string {
  return normalizeHttpUrl(value) || DEFAULT_REFERRAL_INVITE_URL;
}

export function normalizeReferralDownloadUrl(value: unknown): string {
  return normalizeHttpUrl(value) || DEFAULT_REFERRAL_DOWNLOAD_URL;
}

export function readReferralSettings(customSections: unknown): ReferralSettings {
  const sections =
    customSections && typeof customSections === "object" && !Array.isArray(customSections)
      ? (customSections as Record<string, unknown>)
      : {};
  const raw = sections["referral"];
  const value =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const message =
    typeof value["message"] === "string" && value["message"].trim()
      ? value["message"].trim()
      : DEFAULT_REFERRAL_MESSAGE;
  return {
    inviteUrl: normalizeReferralInviteUrl(value["inviteUrl"]),
    downloadUrl: normalizeReferralDownloadUrl(value["downloadUrl"]),
    message,
  };
}

export function buildInvitationLink(
  baseUrl: string | null | undefined,
  referralCode: string,
): string {
  const code = normalizeReferralCode(referralCode);
  const base = normalizeReferralInviteUrl(baseUrl);
  if (!code) return base;
  if (base.includes("{code}")) return base.split("{code}").join(encodeURIComponent(code));
  try {
    const url = new URL(base);
    url.searchParams.set("ref", code);
    return url.toString();
  } catch {
    return `${base}${base.includes("?") ? "&" : "?"}ref=${encodeURIComponent(code)}`;
  }
}

export function buildInvitationMessage(
  template: string | null | undefined,
  referralCode: string,
  link: string,
): string {
  const source = template && template.trim() ? template : DEFAULT_REFERRAL_MESSAGE;
  const code = normalizeReferralCode(referralCode);
  return source
    .replace(/\{codigo\}/gi, code)
    .replace(/\{code\}/gi, code)
    .replace(/\{enlace\}/gi, link)
    .replace(/\{link\}/gi, link);
}

export function invitationLink(referralCode: string, baseUrl?: string | null): string {
  return buildInvitationLink(baseUrl, referralCode);
}
