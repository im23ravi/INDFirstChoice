import type { SiteSettings } from '../types.ts';

/*
 * Advance booking: a larger order is booked with a part of the price online, and the rest is paid before dispatch.
 * The order keeps its gateway as payment method, and the rest is in codBalanceInr.
 */

type AdvanceSettings = Partial<Pick<SiteSettings, 'advanceEnabled' | 'advancePercent' | 'advanceAboveInr'>>;

export function advanceRule(s: AdvanceSettings): { percent: number; aboveInr: number } | null {
  const percent = Number(s.advancePercent ?? 30);
  const aboveInr = Number(s.advanceAboveInr ?? 10000);
  if (s.advanceEnabled === false || !(percent >= 1 && percent <= 99) || !(aboveInr >= 0)) return null;
  return { percent, aboveInr };
}

/** What is paid now and later, or null when this order has to be paid in full. */
export function advanceSplit(s: AdvanceSettings, totalInr: number): { percent: number; advanceInr: number; balanceInr: number } | null {
  const rule = advanceRule(s);
  if (!rule || totalInr <= rule.aboveInr) return null;
  const advanceInr = Math.round((totalInr * rule.percent) / 100);
  if (advanceInr < 1 || advanceInr >= totalInr) return null;
  return { percent: rule.percent, advanceInr, balanceInr: totalInr - advanceInr };
}

interface PaidOrder {
  paymentMethod: string;
  codBalanceInr?: number;
}

/** Booked online with an advance. Business orders on credit also have a balance, but no online gateway. */
export const isAdvanceOrder = (o: PaidOrder) => ['razorpay', 'phonepe'].includes(o.paymentMethod) && (o.codBalanceInr ?? 0) > 0;

/** The customer can pay the rest online now. */
export const canPayBalance = (o: PaidOrder & { paymentStatus: string; orderStatus: string }) =>
  o.paymentStatus === 'balance_pending' && ['confirmed', 'packing', 'ready_to_dispatch'].includes(o.orderStatus);
