export function formatBytes(bytes: number): string {
  if (bytes < 1e6) return `${Math.ceil(bytes / 1e3)} KB`;
  const [amount, unit] = bytes >= 1e9 ? [bytes / 1e9, 'GB'] : [bytes / 1e6, 'MB'];
  return `${Math.round(amount * 10) / 10} ${unit}`;
}

export function formatDays(days: number): string {
  return days === 1 ? '1 day' : `${days} days`;
}

/** Formats a calendar date such as 2027-01-01 without shifting it into the local time zone. */
export function formatDate(date: string): string {
  return new Date(date).toLocaleDateString(undefined, { dateStyle: 'long', timeZone: 'UTC' });
}

/** Formats a moment such as an expiry time in the user's time zone. */
export function formatDateTime(moment: string): string {
  return new Date(moment).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
