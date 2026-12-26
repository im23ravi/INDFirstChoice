import crypto from 'node:crypto';
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { counters, coupons, orders, products, type OrderItemRecord } from '../db/schema.ts';

export type Order = typeof orders.$inferSelect;
export type Coupon = typeof coupons.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** An error whose message is safe to show to the person using the site. */
export class UserFacingError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** How long an unpaid online order holds its stock. */
export const UNPAID_HOLD_MS = 30 * 60_000;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** e.g. IFC-2026-7KQ4MX. Random, so order numbers can't be guessed on the tracking page. */
export function newReference(prefix: string): string {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return `${prefix}-${istDate().slice(0, 4)}-${code}`;
}

/** Today's date in India as YYYY-MM-DD. */
export function istDate(at = new Date()): string {
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export function historyEvent(status: string, location: string, description: string) {
  const ist = new Date(Date.now() + 330 * 60_000).toISOString();
  return { status, location, description, timestamp: ist.slice(0, 16).replace('T', ' ') };
}

function financialYear(at = new Date()): string {
  const [y, m] = istDate(at).split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Next number in a series, e.g. IFC/26-27/00001. Call inside the transaction that stores it, so no number is skipped. */
export async function nextSerial(tx: Tx, series: 'IFC' | 'DC'): Promise<string> {
  const key = `${series}/${financialYear()}`;
  const [row] = await tx
    .insert(counters)
    .values({ key, value: 1 })
    .onConflictDoUpdate({ target: counters.key, set: { value: sql`${counters.value} + 1` } })
    .returning();
  return `${key}/${String(row.value).padStart(5, '0')}`;
}

export async function lockOrder(tx: Tx, id: number): Promise<Order> {
  const [ord] = await tx.select().from(orders).where(eq(orders.id, id)).for('update').limit(1);
  if (!ord) throw new UserFacingError('Order not found.', 404);
  return ord;
}

// ---------- Coupons ----------

/** Explains why a coupon can't be used, or returns null when it can. */
export function couponProblem(c: Coupon | undefined, eligibleInr: number): string | null {
  if (!c || !c.isActive) return 'Invalid or inactive coupon code.';
  if (c.expiresAt && c.expiresAt.slice(0, 10) < istDate()) return 'This coupon has expired.';
  if (c.usedCount >= c.usageLimit) return 'Coupon usage limit reached.';
  if (eligibleInr < c.minOrderInr) {
    return `Minimum order of ₹${c.minOrderInr.toLocaleString('en-IN')} required for ${c.code}.`;
  }
  return null;
}

export function couponDiscount(c: Coupon, eligibleInr: number): number {
  const raw = c.discountType === 'percent' ? Math.round((eligibleInr * c.discountValue) / 100) : c.discountValue;
  return Math.min(raw, c.maxDiscountInr, eligibleInr);
}

export async function redeemCoupon(tx: Tx, code: string): Promise<void> {
  const used = await tx
    .update(coupons)
    .set({ usedCount: sql`${coupons.usedCount} + 1` })
    .where(and(eq(coupons.code, code), lt(coupons.usedCount, coupons.usageLimit)))
    .returning({ id: coupons.id });
  if (used.length === 0) throw new UserFacingError('Coupon usage limit reached.');
}

// ---------- Stock ----------

type StockItem = Pick<OrderItemRecord, 'productId' | 'qty' | 'name'>;

function qtyByProduct(items: StockItem[]): Array<{ productId: number; qty: number; name: string }> {
  const map = new Map<number, { productId: number; qty: number; name: string }>();
  for (const i of items) {
    if (!i.productId) continue;
    const row = map.get(i.productId);
    if (row) row.qty += i.qty;
    else map.set(i.productId, { productId: i.productId, qty: i.qty, name: i.name });
  }
  // A fixed order keeps two simultaneous orders from deadlocking.
  return [...map.values()].sort((a, b) => a.productId - b.productId);
}

/** Moves stock from available to reserved, or fails if someone else just bought it. */
export async function reserveStock(tx: Tx, items: StockItem[]): Promise<void> {
  for (const { productId, qty, name } of qtyByProduct(items)) {
    const ok = await tx
      .update(products)
      .set({
        stockAvailable: sql`${products.stockAvailable} - ${qty}`,
        stockReserved: sql`${products.stockReserved} + ${qty}`,
        updatedAt: new Date(),
      })
      .where(and(eq(products.id, productId), gte(products.stockAvailable, qty)))
      .returning({ id: products.id });
    if (ok.length === 0) throw new UserFacingError(`Insufficient stock for ${name}.`);
  }
}

async function settleReservation(tx: Tx, items: StockItem[], backToShelf: boolean): Promise<void> {
  for (const { productId, qty } of qtyByProduct(items)) {
    await tx
      .update(products)
      .set({
        ...(backToShelf ? { stockAvailable: sql`${products.stockAvailable} + ${qty}` } : {}),
        stockReserved: sql`greatest(0, ${products.stockReserved} - ${qty})`,
        updatedAt: new Date(),
      })
      .where(eq(products.id, productId));
  }
}

// ---------- Order state changes ----------

export function amountReceived(ord: Order): number {
  if (ord.paymentStatus === 'paid') return ord.advancePaidInr || ord.totalInr;
  if (ord.paymentStatus === 'cod_pending') return ord.advancePaidInr;
  if (ord.paymentStatus === 'cod_settled') return ord.totalInr;
  return 0;
}

/** Cancels an order: returns its stock and coupon use, and queues a refund if money was received. */
export async function cancelOrder(tx: Tx, ord: Order, title: string, reason: string): Promise<Order> {
  if (ord.stockState === 'reserved') await settleReservation(tx, ord.items, true);
  const received = amountReceived(ord);
  const neverPaid = ['pending', 'cod_advance_pending', 'failed'].includes(ord.paymentStatus);
  if (ord.couponCode && neverPaid) {
    await tx
      .update(coupons)
      .set({ usedCount: sql`greatest(0, ${coupons.usedCount} - 1)` })
      .where(eq(coupons.code, ord.couponCode));
  }
  const [updated] = await tx
    .update(orders)
    .set({
      orderStatus: 'cancelled',
      stockState: ord.stockState === 'reserved' ? 'released' : ord.stockState,
      ...(received > 0
        ? { paymentStatus: 'refund_pending', refundAmountInr: received }
        : { paymentStatus: 'failed' }),
      trackingHistory: [...ord.trackingHistory, historyEvent(title, ord.shippingAddress.city, reason)],
      updatedAt: new Date(),
    })
    .where(eq(orders.id, ord.id))
    .returning();
  return updated;
}

/** Fields to store when goods leave: takes them out of reserved stock and issues the invoice number. */
export async function shipmentPatch(tx: Tx, ord: Order): Promise<Partial<typeof orders.$inferInsert>> {
  if (['pending', 'cod_advance_pending', 'failed'].includes(ord.paymentStatus) && ['razorpay', 'cod'].includes(ord.paymentMethod)) {
    throw new UserFacingError('Payment is not received for this order yet. Mark it paid before dispatch.', 409);
  }
  if (ord.stockState === 'reserved') await settleReservation(tx, ord.items, false);
  return {
    ...(ord.stockState === 'reserved' ? { stockState: 'shipped' } : {}),
    ...(await invoicePatch(tx, ord)),
  };
}

export async function invoicePatch(tx: Tx, ord: Order): Promise<Partial<typeof orders.$inferInsert>> {
  if (ord.invoiceNumber) return {};
  return { invoiceNumber: await nextSerial(tx, 'IFC'), invoiceDate: new Date() };
}

/** Records a verified online payment. Safe to call twice (browser and webhook both report it). */
export async function recordPayment(orderId: number, paymentId: string): Promise<{ order: Order; firstTime: boolean }> {
  return db.transaction(async (tx) => {
    const ord = await lockOrder(tx, orderId);
    if (!['pending', 'cod_advance_pending', 'failed'].includes(ord.paymentStatus)) return { order: ord, firstTime: false };

    const isCod = ord.paymentMethod === 'cod';
    const received = isCod ? ord.totalInr - ord.codBalanceInr : ord.totalInr;

    // The hold ran out and the stock went back before the money arrived.
    if (ord.orderStatus === 'cancelled') {
      const [late] = await tx
        .update(orders)
        .set({
          paymentStatus: 'refund_pending',
          refundAmountInr: received,
          advancePaidInr: received,
          razorpayPaymentId: paymentId,
          trackingHistory: [
            ...ord.trackingHistory,
            historyEvent('Payment Received After Cancellation', 'Online Gateway', 'Refund will be processed.'),
          ],
          updatedAt: new Date(),
        })
        .where(eq(orders.id, ord.id))
        .returning();
      return { order: late, firstTime: true };
    }

    const [paid] = await tx
      .update(orders)
      .set({
        paymentStatus: isCod ? 'cod_pending' : 'paid',
        orderStatus: ord.orderStatus === 'new' ? 'confirmed' : ord.orderStatus,
        advancePaidInr: received,
        razorpayPaymentId: paymentId,
        trackingHistory: [
          ...ord.trackingHistory,
          historyEvent(
            isCod ? '10% COD Advance Verified' : 'Payment Verified',
            'Online Gateway',
            isCod
              ? `Advance of ₹${received.toLocaleString('en-IN')} received. Remaining ₹${ord.codBalanceInr.toLocaleString('en-IN')} due on delivery.`
              : 'Payment received. Ready for packing.',
          ),
        ],
        updatedAt: new Date(),
      })
      .where(eq(orders.id, ord.id))
      .returning();
    return { order: paid, firstTime: true };
  });
}

/** Frees stock held by online orders that were never paid. */
export async function expireUnpaidOrders(): Promise<void> {
  const stale = await db
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        eq(orders.orderStatus, 'new'),
        inArray(orders.paymentStatus, ['pending', 'cod_advance_pending']),
        lt(orders.createdAt, new Date(Date.now() - UNPAID_HOLD_MS)),
      ),
    );
  for (const { id } of stale) {
    await db.transaction(async (tx) => {
      const ord = await lockOrder(tx, id);
      if (ord.orderStatus !== 'new' || !['pending', 'cod_advance_pending'].includes(ord.paymentStatus)) return;
      await cancelOrder(tx, ord, 'Order Expired', 'Payment was not completed in time, so the order was cancelled.');
    });
  }
}
