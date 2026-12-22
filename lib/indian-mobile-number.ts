const indianMobileNumber = /^[6-9]\d{9}$/;

/**
 * Keeps international phone inputs readable while rejecting letters and other
 * characters that cannot be part of a WhatsApp number.
 */
export function sanitizePhoneInput(value: string) {
  const cleaned = String(value || "").replace(/[^\d+()\-\s]/g, "").trim();
  const hasLeadingPlus = cleaned.startsWith("+");
  return `${hasLeadingPlus ? "+" : ""}${cleaned.replace(/\+/g, "")}`.replace(/\s+/g, " ");
}

/**
 * Validates a formatted international phone number for administrative contact
 * fields. WhatsApp accepts country calling codes, so this deliberately allows
 * 7–15 digits rather than restricting suppliers and customers to India.
 */
export function isValidPhoneNumber(value: string) {
  const input = String(value || "").trim();
  const digits = input.replace(/\D/g, "");
  return input === sanitizePhoneInput(input)
    && /^\+?[\d()\-\s]+$/.test(input)
    && digits.length >= 7
    && digits.length <= 15;
}

/**
 * Keeps the POS customer field in the local 10-digit Indian mobile format.
 * A full +91 number pasted into the field is accepted as a convenience.
 */
export function normalizeIndianMobileNumber(value: string) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits.slice(0, 10);
}

export function isValidIndianMobileNumber(value: string) {
  const digits = String(value || "").replace(/\D/g, "");
  const localDigits = digits.length === 12 && digits.startsWith("91")
    ? digits.slice(2)
    : digits.length === 11 && digits.startsWith("0")
      ? digits.slice(1)
      : digits;
  return indianMobileNumber.test(localDigits);
}
