import crypto from 'node:crypto';
import { and, eq, gt, inArray, ne, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { orders } from '../db/schema.ts';
import type { PaymentDetails } from './checkout.ts';
import { availableGateways, simulationAllowed, type PaymentGateway } from './gateways.ts';
import { canPayBalance, isAdvanceOrder } from '../utils/advance.ts';
import { notifyBalancePayment, notifyOrderConfirmed, notifyRefunded } from './notify.ts';
import { expireOrder, historyEvent, recordBalancePayment, recordPayment, UNPAID_HOLD_MS, UserFacingError, type Order } from './orders.ts';
import {
  createPhonePePayment,
  PhonePeError,
  phonePePaymentState,
  phonePeRefundState,
  startPhonePeRefund,
} from './phonepe.ts';
import { createRazorpayPaymentOrder, existingPaymentOrder } from './razorpay.ts';

const SIMULATED_PREFIX = 'order_test_';
/** A payment can still be in progress at PhonePe for a while after the hold ends. */
const PENDING_GRACE_MS = 15 * 60_000;
/** When PhonePe can't be reached, an order is not cancelled before this age, since it may be paid. */
const UNREACHABLE_LIMIT_MS = 24 * 60 * 60_000;

/** An order is paid at once or in two parts: the advance, then the balance. */
export type PaymentPart = 'first' | 'balance';

/** PhonePe gets its own id for each attempt. The mark tells which part it was for, also when it is paid late. */
const BALANCE_MARK = '-BAL-';

export function partOfRef(ord: Order, ref: string): PaymentPart {
  return ref !== '' && (ref === ord.balancePaymentRef || ref.includes(BALANCE_MARK)) ? 'balance' : 'first';
}

/** What has to be paid online: the full amount, the advance, or the balance of an advance booking. */
export function dueOnline(ord: Pick<Order, 'paymentMethod' | 'totalInr' | 'codBalanceInr'>, part: PaymentPart = 'first'): number {
  if (part === 'balance') return ord.codBalanceInr;
  return ord.paymentMethod === 'cod' || isAdvanceOrder(ord) ? ord.totalInr - ord.codBalanceInr : ord.totalInr;
}

/** The gateway can send back at most the first payment by itself, because the balance is a payment of its own. */
export const refundableAtGateway = (ord: Order) => ord.refundAmountInr <= Math.min(ord.advancePaidInr, dueOnline(ord));

/** Records a payment that the gateway has confirmed and tells the customer and the shop, once. */
export async function recordVerifiedPayment(ord: Order, part: PaymentPart, paymentId: string): Promise<Order> {
  if (part === 'balance') {
    const { order, result } = await recordBalancePayment(ord.id, paymentId);
    if (result !== 'duplicate') notifyBalancePayment(order, result);
    return order;
  }
  const { order, firstTime } = await recordPayment(ord.id, paymentId);
  if (firstTime && order.orderStatus !== 'cancelled') notifyOrderConfirmed(order);
  return order;
}

export function isAwaitingOnlinePayment(ord: Order): boolean {
  return ['pending', 'cod_advance_pending'].includes(ord.paymentStatus) && ord.orderStatus === 'new' && Boolean(ord.razorpayOrderId);
}

function requireGateway(gateway: PaymentGateway) {
  if (!availableGateways().includes(gateway)) {
    throw new UserFacingError('This payment option is not available right now. Please choose another one or contact us.', 503);
  }
}

/** Opens a payment at the gateway. `ref` is stored on the order as its payment reference. */
export async function openPayment(
  gateway: PaymentGateway,
  p: { orderNumber: string; amountInr: number; holdEndsAt: number; baseUrl: string; part?: PaymentPart },
): Promise<{ ref: string; paymentUrl: string; payment: PaymentDetails }> {
  requireGateway(gateway);
  if (gateway === 'razorpay') {
    const created = await createRazorpayPaymentOrder(p.amountInr, p.part === 'balance' ? `${p.orderNumber}-BAL` : p.orderNumber);
    return {
      ref: created.razorpayOrderId,
      paymentUrl: '',
      payment: { gateway, amountInr: p.amountInr, ...created },
    };
  }
  // The random part makes each attempt unique and can't be guessed, because the return page shows the order it belongs to.
  const id = `${p.orderNumber}${p.part === 'balance' ? BALANCE_MARK : '-'}${crypto.randomBytes(6).toString('hex')}`;
  if (simulationAllowed()) {
    const ref = SIMULATED_PREFIX + id;
    return { ref, paymentUrl: '', payment: phonePeDetails(ref, '', p.amountInr) };
  }
  try {
    const paymentUrl = await createPhonePePayment({
      merchantOrderId: id,
      amountInr: p.amountInr,
      expireAfterSec: (p.holdEndsAt - Date.now()) / 1000,
      returnUrl: `${p.baseUrl}/payment-return?ref=${id}`,
    });
    return { ref: id, paymentUrl, payment: phonePeDetails(id, paymentUrl, p.amountInr) };
  } catch (err) {
    console.error('PhonePe payment could not be started:', err);
    throw new UserFacingError('PhonePe payment could not be started. Try again, or choose another payment option.', 502);
  }
}

function phonePeDetails(merchantOrderId: string, redirectUrl: string, amountInr: number): PaymentDetails {
  return { gateway: 'phonepe', mode: redirectUrl ? 'live' : 'test', amountInr, merchantOrderId, redirectUrl };
}

/**
 * Payment details for an order that was left unpaid, or for the balance of an advance booking. A second PhonePe attempt starts only after the first one has
 * failed for good, so a customer can't pay twice. `payment` is null when the order turns out to be paid already.
 */
export async function resumePayment(ord: Order, baseUrl: string): Promise<{ order: Order; payment: PaymentDetails | null }> {
  const part: PaymentPart = canPayBalance(ord) ? 'balance' : 'first';
  if (part === 'first' && !isAwaitingOnlinePayment(ord)) throw new UserFacingError('This order can no longer be paid online.', 409);
  const gateway = ord.paymentGateway as PaymentGateway;
  requireGateway(gateway);
  const amountInr = dueOnline(ord, part);
  const [oldRef, oldUrl] = part === 'balance' ? [ord.balancePaymentRef, ord.balancePaymentUrl] : [ord.razorpayOrderId, ord.paymentUrl];
  // An order placed before the gateway had keys carries a simulated reference that the gateway doesn't know
  const stale = oldRef.startsWith(SIMULATED_PREFIX) && !simulationAllowed();
  if (oldRef && !stale) {
    if (gateway === 'razorpay') {
      return { order: ord, payment: { gateway, amountInr, ...existingPaymentOrder(oldRef, amountInr) } };
    }
    if (simulationAllowed()) return { order: ord, payment: phonePeDetails(oldRef, '', amountInr) };
    const { state, order } = await settlePhonePe(ord, oldRef);
    if (state === 'COMPLETED') return { order, payment: null };
    if (state === 'PENDING') return { order, payment: phonePeDetails(oldRef, oldUrl, amountInr) };
  }
  const { ref, paymentUrl, payment } = await openPayment(gateway, {
    orderNumber: ord.orderNumber,
    amountInr,
    holdEndsAt: (part === 'balance' ? Date.now() : ord.createdAt.getTime()) + UNPAID_HOLD_MS,
    baseUrl,
    part,
  });
  // Two tabs may both get here; only one attempt may be handed out.
  const [updated] = await db
    .update(orders)
    .set({
      ...(part === 'balance' ? { balancePaymentRef: ref, balancePaymentUrl: paymentUrl } : { razorpayOrderId: ref, paymentUrl }),
      updatedAt: new Date(),
    })
    .where(
      part === 'balance'
        ? and(eq(orders.id, ord.id), eq(orders.balancePaymentRef, oldRef), eq(orders.paymentStatus, 'balance_pending'))
        : and(eq(orders.id, ord.id), eq(orders.razorpayOrderId, oldRef), eq(orders.orderStatus, 'new')),
    )
    .returning();
  if (!updated) throw new UserFacingError('This order was changed in another window. Please try again.', 409);
  return { order: updated, payment };
}

export async function orderByPhonePeRef(ref: string): Promise<Order | undefined> {
  if (!ref) return undefined;
  const [ord] = await db
    .select()
    .from(orders)
    .where(and(or(eq(orders.razorpayOrderId, ref), eq(orders.balancePaymentRef, ref)), eq(orders.paymentGateway, 'phonepe')))
    .limit(1);
  return ord;
}

/** Asks PhonePe for the state of a payment and records it when the money has arrived. Safe to call again. */
export async function settlePhonePe(ord: Order, ref: string): Promise<{ state: string; order: Order }> {
  const part = partOfRef(ord, ref);
  const state = await phonePePaymentState(ref, dueOnline(ord, part));
  if (state !== 'COMPLETED') return { state, order: ord };
  return { state, order: await recordVerifiedPayment(ord, part, ref) };
}

export async function settleSimulatedPhonePe(ord: Order, ref: string): Promise<Order> {
  if (!simulationAllowed() || !ref.startsWith(SIMULATED_PREFIX)) {
    throw new UserFacingError('Payment verification failed.');
  }
  return recordVerifiedPayment(ord, partOfRef(ord, ref), `pay_test_${crypto.randomBytes(6).toString('hex')}`);
}

// ---------- PhonePe refunds ----------

/** Starts the refund. PhonePe finishes it later, so the order stays on "refund_processing" until `settlePhonePeRefund`. */
export async function refundThroughPhonePe(ord: Order): Promise<Order> {
  const refundId = `RF-${ord.orderNumber}-${crypto.randomBytes(4).toString('hex')}`;
  // The id is saved first: if the answer gets lost, the refund can still be looked up instead of being sent again.
  const [started] = await db
    .update(orders)
    .set({ paymentStatus: 'refund_processing', refundReference: refundId, updatedAt: new Date() })
    .where(and(eq(orders.id, ord.id), eq(orders.paymentStatus, 'refund_pending')))
    .returning();
  if (!started) throw new UserFacingError('This refund was already started.', 409);
  try {
    await startPhonePeRefund(refundId, ord.razorpayPaymentId, ord.refundAmountInr);
  } catch (err) {
    console.error('PhonePe refund error:', err);
    if (err instanceof PhonePeError && err.rejected) {
      await refundFailed(started);
      throw new UserFacingError('PhonePe refused this refund. Check the balance and the payment in the PhonePe dashboard, then try again.', 502);
    }
    throw new UserFacingError('PhonePe did not answer. The refund is checked again automatically in a few minutes, so do not pay it another way yet.', 502);
  }
  return settlePhonePeRefund(started).catch((err) => {
    console.error('PhonePe refund check failed:', err);
    return started;
  });
}

const sameRefund = (ord: Order) =>
  and(eq(orders.id, ord.id), eq(orders.paymentStatus, 'refund_processing'), eq(orders.refundReference, ord.refundReference));

async function refundFailed(ord: Order): Promise<Order> {
  const [updated] = await db
    .update(orders)
    .set({ paymentStatus: 'refund_pending', refundReference: '', updatedAt: new Date() })
    .where(sameRefund(ord))
    .returning();
  return updated ?? ord;
}

/** Brings a started refund up to date with PhonePe. */
export async function settlePhonePeRefund(ord: Order): Promise<Order> {
  const state = await phonePeRefundState(ord.refundReference);
  // A refund that was only just sent may not be visible yet.
  const tooEarly = Date.now() - ord.updatedAt.getTime() < 5 * 60_000;
  if (state === 'PENDING' || (state === 'NOT_FOUND' && tooEarly)) return ord;
  if (state !== 'COMPLETED') {
    console.error(`PhonePe refund ${ord.refundReference} for ${ord.orderNumber}: ${state}`);
    return refundFailed(ord);
  }
  const [done] = await db
    .update(orders)
    .set({
      paymentStatus: 'refunded',
      trackingHistory: [
        ...ord.trackingHistory,
        historyEvent('Refund Issued', 'Accounts', `₹${ord.refundAmountInr.toLocaleString('en-IN')} refunded.`),
      ],
      updatedAt: new Date(),
    })
    .where(sameRefund(ord))
    .returning();
  if (done) notifyRefunded(done);
  return done ?? ord;
}

// ---------- Webhook and regular check ----------

/** The webhook only tells us where to look. The state always comes from PhonePe's own API. */
export async function handlePhonePeEvent(payload: { merchantOrderId?: unknown; merchantRefundId?: unknown }): Promise<void> {
  if (payload.merchantRefundId) {
    const [ord] = await db.select().from(orders).where(eq(orders.refundReference, String(payload.merchantRefundId))).limit(1);
    if (ord?.paymentGateway === 'phonepe' && ord.paymentStatus === 'refund_processing') await settlePhonePeRefund(ord);
    return;
  }
  const ref = String(payload.merchantOrderId || '');
  // Found by order number, so that an earlier attempt that is paid late still reaches its order
  const orderNumber = /^(.+?)(?:-BAL)?-[0-9a-f]{12}$/.exec(ref)?.[1];
  if (!orderNumber) return;
  const [ord] = await db.select().from(orders).where(eq(orders.orderNumber, orderNumber)).limit(1);
  if (ord?.paymentGateway === 'phonepe') await settlePhonePe(ord, ref);
}

let checking = false;

/** Catches payments and refunds whose webhook never came, and frees the stock of PhonePe orders that were not paid. */
export async function reconcilePhonePe(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    const unpaid = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.paymentGateway, 'phonepe'),
          eq(orders.orderStatus, 'new'),
          inArray(orders.paymentStatus, ['pending', 'cod_advance_pending']),
          ne(orders.razorpayOrderId, ''),
        ),
      );
    for (const ord of unpaid) {
      const age = Date.now() - ord.createdAt.getTime();
      try {
        let limit = UNPAID_HOLD_MS;
        if (!ord.razorpayOrderId.startsWith(SIMULATED_PREFIX)) {
          const { state } = await settlePhonePe(ord, ord.razorpayOrderId);
          if (state === 'COMPLETED') continue;
          if (state === 'PENDING') limit += PENDING_GRACE_MS;
        }
        if (age > limit) await expireOrder(ord.id, ord.razorpayOrderId);
      } catch (err) {
        console.error(`PhonePe check failed for ${ord.orderNumber}:`, err);
        if (age > UNREACHABLE_LIMIT_MS) await expireOrder(ord.id, ord.razorpayOrderId);
      }
    }
    // An attempt to pay a balance ends at PhonePe after 30 minutes, so older ones need no check
    const balances = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.paymentGateway, 'phonepe'),
          eq(orders.paymentStatus, 'balance_pending'),
          ne(orders.balancePaymentRef, ''),
          gt(orders.updatedAt, new Date(Date.now() - 2 * 60 * 60_000)),
        ),
      );
    for (const ord of balances) {
      if (ord.balancePaymentRef.startsWith(SIMULATED_PREFIX)) continue;
      await settlePhonePe(ord, ord.balancePaymentRef).catch((err) => console.error(`PhonePe check failed for ${ord.orderNumber}:`, err));
    }
    const refunds = await db
      .select()
      .from(orders)
      .where(and(eq(orders.paymentGateway, 'phonepe'), eq(orders.paymentStatus, 'refund_processing'), ne(orders.refundReference, '')));
    for (const ord of refunds) {
      await settlePhonePeRefund(ord).catch((err) => console.error(`PhonePe refund check failed for ${ord.orderNumber}:`, err));
    }
  } finally {
    checking = false;
  }
}
