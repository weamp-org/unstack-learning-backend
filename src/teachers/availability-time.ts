/**
 * Valid 24-hour clock time. The boundaries are 00:00 (inclusive) and 23:59
 * (inclusive); 24:00 is not accepted, matching the frontend's input pattern and
 * the existing availability semantics (a window end is exclusive when matching).
 *
 * Keep this stricter than `\d{2}:\d{2}`: the database and the matcher compare
 * these strings lexicographically, so a value like "99:99" would silently
 * poison availability instead of being rejected.
 */
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTime(value: string): boolean {
  return TIME_PATTERN.test(value);
}
