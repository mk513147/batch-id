import type { Plan } from '@batch-id/contracts';

export type Currency = keyof Plan['prices'];
export type Period = keyof Plan['prices']['inr'];

/** Rupees for computers set to Indian time, dollars for all others. The user can switch. */
export function likelyCurrency(): Currency {
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  return timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta' ? 'inr' : 'usd';
}

export function formatPrice(amount: number, currency: Currency): string {
  return currency === 'inr' ? `₹${amount.toLocaleString('en-IN')}` : `$${amount.toLocaleString('en-US')}`;
}

/** Percent saved by paying once a year instead of 12 times. Rounded down, so it never promises too much. */
export const yearlySaving = ({ month, year }: { month: number; year: number }): number =>
  month > 0 ? Math.max(0, Math.floor((1 - year / (12 * month)) * 100)) : 0;

/** Opens the user's mail program or WhatsApp with the request filled in, or else the plain contact address. */
export function upgradeLink(contactUrl: string, request: string): string {
  const address = contactUrl.split('?')[0]!;
  const text = encodeURIComponent(request);
  if (address.startsWith('mailto:')) return `${address}?subject=${encodeURIComponent('Batch ID plan')}&body=${text}`;
  if (address.startsWith('https://wa.me/')) return `${address}?text=${text}`;
  return contactUrl;
}
