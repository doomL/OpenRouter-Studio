export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;
export const HONEYPOT_FIELD = "company_website";

const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Trim, lowercase, and reject addresses that are not a single mailbox up to 254 chars. */
export function normalizeRegisterEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  if (email.length === 0 || email.length > EMAIL_MAX_LENGTH) return null;
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@")) return null;
  if (email.slice(0, at).length > 64) return null;
  if (email.includes("..")) return null;
  if (!EMAIL_RE.test(email)) return null;
  return email;
}

export function validateRegisterPassword(input: unknown): string | null {
  if (typeof input !== "string") return null;
  if (input.length < PASSWORD_MIN_LENGTH || input.length > PASSWORD_MAX_LENGTH) return null;
  return input;
}

export function normalizeRegisterName(input: unknown): string | null | "invalid" {
  if (input == null) return null;
  if (typeof input !== "string") return "invalid";
  const name = input.trim();
  if (name.length === 0) return null;
  if (name.length > 80) return "invalid";
  return name;
}

export function honeypotTripped(body: Record<string, unknown>): boolean {
  const value = body[HONEYPOT_FIELD];
  if (typeof value !== "string") return false;
  return value.trim().length > 0;
}
