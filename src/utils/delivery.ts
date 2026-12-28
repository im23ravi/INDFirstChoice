import type { ServiceabilityResult } from '../types.ts';

/** The delivery PIN code the visitor chose, kept in the browser for the next visit. */
export interface DeliveryPin {
  pincode: string;
  city: string;
  state: string;
}

export const isPincode = (value: string) => /^[1-9]\d{5}$/.test(value);

/** Checks delivery to a PIN code. Throws an Error with a message for the visitor. */
export async function checkDelivery(
  pincode: string,
  order?: { weightKg: number; totalInr: number },
): Promise<ServiceabilityResult> {
  if (!isPincode(pincode)) throw new Error('Enter a valid 6-digit PIN code.');
  const query = new URLSearchParams({ pin: pincode });
  if (order) {
    query.set('weightKg', String(order.weightKg));
    query.set('orderTotal', String(order.totalInr));
  }
  let res: Response;
  try {
    res = await fetch(`/api/logistics/serviceability?${query}`);
  } catch {
    throw new Error('Could not check the PIN code. Please try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'Could not check the PIN code. Please try again.');
  const result = data as ServiceabilityResult;
  if (!result.located) throw new Error(`We could not find PIN code ${pincode}. Please check the number.`);
  return result;
}

/** Turns "2–3 business days" into dates such as "30 Dec – 31 Dec". Sundays are not counted. */
export function deliveryDates(estimatedDays: string, from = new Date()): string {
  const days = estimatedDays.match(/\d+/g)?.map(Number);
  if (!days) return estimatedDays;
  const dates = days.slice(0, 2).map((count) => {
    const date = new Date(from);
    for (let left = count; left > 0; ) {
      date.setDate(date.getDate() + 1);
      if (date.getDay() !== 0) left--;
    }
    return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  });
  return dates.join(' – ');
}
