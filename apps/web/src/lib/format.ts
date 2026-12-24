export function formatBytes(bytes: number): string {
  if (bytes < 1e6) return `${Math.ceil(bytes / 1e3)} KB`;
  const [amount, unit] = bytes >= 1e9 ? [bytes / 1e9, 'GB'] : [bytes / 1e6, 'MB'];
  return `${Math.round(amount * 10) / 10} ${unit}`;
}

export function formatPhotos(count: number): string {
  return count === 1 ? '1 photo' : `${count} photos`;
}

export const hoursUntil = (moment: string) => (new Date(moment).getTime() - Date.now()) / 3_600_000;

/** Rounded down, so it never promises more time than there is. */
export function formatTimeLeft(moment: string): string {
  const hours = Math.floor(hoursUntil(moment));
  if (hours < 1) return 'less than 1 hour left';
  if (hours < 48) return hours === 1 ? '1 hour left' : `${hours} hours left`;
  return `${Math.floor(hours / 24)} days left`;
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
