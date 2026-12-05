/**
 * Sanitization of free-text fields before persisting.
 * Collapses multiple spaces and removes control characters.
 */

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Normalized free text (single line, no extra spaces). */
export function sanitizeText(value: unknown, max = 500): string {
  if (typeof value !== "string") return "";
  const cleaned = collapseWhitespace(value)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .slice(0, max);
  return cleaned;
}

/** Long text (textarea) that keeps line breaks but removes control chars. */
export function sanitizeParagraph(value: unknown, max = 2000): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
  return cleaned.slice(0, max);
}

/** Normalizes an email to lowercase and without spaces. */
export function sanitizeEmail(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase();
}

/** Phone: only digits and common symbols (+ - space). */
export function sanitizePhone(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/[^\d+ ()-]/g, "").trim().slice(0, 20);
}

/** Returns `null` for empty values, clean text otherwise. */
export function optionalText(value: unknown, max = 500): string | null {
  const cleaned = sanitizeText(value, max);
  return cleaned === "" ? null : cleaned;
}
