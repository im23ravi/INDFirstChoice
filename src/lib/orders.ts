import crypto from 'node:crypto';
import { and, eq, inArray, lt, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { counters, coupons, orders, products, type OrderItemRecord, type ProductVariant } from '../db/schema.ts';
import { isAdvanceOrder } from '../utils/advance.ts';
import { reportPurchase } from './ad-events.ts';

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
export async function nextSerial(tx: Tx, series: 'IFC' | 'DC' | 'CN'): Promise<string> {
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

type StockItem = Pick<OrderItemRecord, 'productId' | 'variantId' | 'qty' | 'name' | 'variantLabel'>;
type StockProduct = Pick<typeof products.$inferSelect, 'stockAvailable' | 'variants'>;

/** The variant a buyer picked, or the first one when none was named. Undefined for a product without variants. */
export function pickVariant(
  prod: { name: string; variants: ProductVariant[] },
  variantId: string,
): ProductVariant | undefined {
  if (prod.variants.length === 0) return undefined;
  const variant = variantId ? prod.variants.find((v) => v.id === variantId) : prod.variants[0];
  if (!variant) {
    throw new UserFacingError(`The selected option of ${prod.name} is no longer sold. Remove it from the cart and choose again.`);
  }
  return variant;
}

export function assertInStock(prod: StockProduct, variant: ProductVariant | undefined, item: StockItem): void {
  const available = Math.max(0, variant ? Math.min(variant.stock, prod.stockAvailable) : prod.stockAvailable);
  if (available >= item.qty) return;
  const label = variant ? `${item.name} (${variant.label})` : item.name;
  throw new UserFacingError(
    available === 0 ? `${label} is out of stock.` : `Only ${available} left in stock for ${label}.`,
  );
}

function itemsByProduct(items: StockItem[]): Array<[number, StockItem[]]> {
  const map = new Map<number, StockItem[]>();
  for (const i of items) {
    if (i.productId) map.set(i.productId, [...(map.get(i.productId) ?? []), i]);
  }
  // A fixed order keeps two simultaneous orders from deadlocking.
  return [...map.entries()].sort(([a], [b]) => a - b);
}

/** Moves stock from available to reserved, or fails if someone else just bought it. */
export async function reserveStock(tx: Tx, items: StockItem[]): Promise<void> {
  for (const [productId, lines] of itemsByProduct(items)) {
    const [prod] = await tx.select().from(products).where(eq(products.id, productId)).for('update').limit(1);
    if (!prod) throw new UserFacingError(`${lines[0].name} is no longer available.`);
    let { stockAvailable, variants } = prod;
    for (const item of lines) {
      const variant = item.variantId ? variants.find((v) => v.id === item.variantId) : undefined;
      assertInStock({ stockAvailable, variants }, variant, item);
      stockAvailable -= item.qty;
      variants = variants.map((v) => (v === variant ? { ...v, stock: v.stock - item.qty } : v));
    }
    await tx
      .update(products)
      .set({
        stockAvailable,
        variants,
        stockReserved: prod.stockReserved + (prod.stockAvailable - stockAvailable),
        updatedAt: new Date(),
      })
      .where(eq(products.id, productId));
  }
}

/** Takes an order's items out of reserved stock and/or puts them back on the shelf or in the damaged count. */
async function releaseStock(
  tx: Tx,
  items: StockItem[],
  { fromReserved, to }: { fromReserved: boolean; to: 'shelf' | 'damaged' | null },
): Promise<void> {
  for (const [productId, lines] of itemsByProduct(items)) {
    const [prod] = await tx.select().from(products).where(eq(products.id, productId)).for('update').limit(1);
    if (!prod) continue; // deleted from the catalog since
    const qty = lines.reduce((sum, i) => sum + i.qty, 0);
    const backTo = (id: string) => lines.filter((i) => i.variantId === id).reduce((sum, i) => sum + i.qty, 0);
    await tx
      .update(products)
      .set({
        ...(to === 'shelf'
          ? {
              stockAvailable: prod.stockAvailable + qty,
              variants: prod.variants.map((v) => ({ ...v, stock: v.stock + backTo(v.id) })),
            }
          : {}),
        ...(to === 'damaged' ? { stockDamaged: prod.stockDamaged + qty } : {}),
        ...(fromReserved ? { stockReserved: Math.max(0, prod.stockReserved - qty) } : {}),
        updatedAt: new Date(),
      })
      .where(eq(products.id, productId));
  }
}

/** Books goods that came back from a customer, once per order. */
export async function receiveReturnedGoods(tx: Tx, ord: Order, condition: 'good' | 'damaged'): Promise<Order> {
  if (ord.orderStatus !== 'returned') throw new UserFacingError('Mark the order as returned first.', 409);
  if (!['shipped', 'reserved'].includes(ord.stockState)) {
    throw new UserFacingError('Stock for this return is already settled.', 409);
  }
  await releaseStock(tx, ord.items, {
    fromReserved: ord.stockState === 'reserved',
    to: condition === 'good' ? 'shelf' : 'damaged',
  });
  const [updated] = await tx
    .update(orders)
    .set({
      stockState: condition === 'good' ? 'restocked' : 'damaged',
      ...(await creditNotePatch(tx, ord)),
      updatedAt: new Date(),
    })
    .where(eq(orders.id, ord.id))
    .returning();
  return updated;
}

// ---------- Order state changes ----------

export function amountReceived(ord: Order): number {
  if (ord.paymentStatus === 'paid') return ord.advancePaidInr || ord.totalInr;
  if (['cod_pending', 'balance_pending'].includes(ord.paymentStatus)) return ord.advancePaidInr;
  if (ord.paymentStatus === 'cod_settled') return ord.totalInr;
  return 0;
}

const UNPAID_STATUSES: readonly string[] = ['pending', 'cod_advance_pending', 'failed'];
const DEAD_STATUSES: readonly string[] = ['cancelled', 'returned'];

/** The one definition of a sale: the order still stands and its payment is received or due on delivery. */
export function countsAsSale(ord: Pick<Order, 'orderStatus' | 'paymentStatus'>): boolean {
  return !DEAD_STATUSES.includes(ord.orderStatus) && !UNPAID_STATUSES.includes(ord.paymentStatus);
}

/** An order that still stands but whose payment has not come yet, e.g. a business order on credit. */
export function awaitsPayment(ord: Pick<Order, 'orderStatus' | 'paymentStatus'>): boolean {
  return !DEAD_STATUSES.includes(ord.orderStatus) && UNPAID_STATUSES.includes(ord.paymentStatus);
}

/** Undoes a cancellation: holds the stock again and puts the payment back to what it was. */
export async function reopenOrder(tx: Tx, ord: Order): Promise<Order> {
  if (ord.orderStatus !== 'cancelled') throw new UserFacingError('Only a cancelled order can be reopened.', 409);
  if (['refund_processing', 'refunded'].includes(ord.paymentStatus)) {
    throw new UserFacingError('The refund for this order has already started, so it cannot be reopened. Create a new order.', 409);
  }
  if (ord.creditNoteNumber) {
    throw new UserFacingError(
      `GST credit note ${ord.creditNoteNumber} has already cancelled this order's invoice, so it cannot be reopened. Create a new order.`,
      409,
    );
  }
  const isCod = ord.paymentMethod === 'cod';
  let paymentStatus: string;
  if (ord.paymentStatus === 'refund_pending') {
    if (!isCod) paymentStatus = isAdvanceOrder(ord) && ord.refundAmountInr < ord.totalInr ? 'balance_pending' : 'paid';
    else paymentStatus = ord.refundAmountInr >= ord.totalInr ? 'cod_settled' : 'cod_pending';
  } else if (ord.razorpayOrderId) {
    throw new UserFacingError('The customer never paid for this order, so it cannot be reopened. Create a new order.', 409);
  } else {
    paymentStatus = isCod ? 'cod_pending' : 'pending';
    // Cancelling an unpaid order gave its coupon use back.
    if (!isCod && ord.couponCode) await redeemCoupon(tx, ord.couponCode);
  }
  if (ord.stockState === 'released') await reserveStock(tx, ord.items);
  const [updated] = await tx
    .update(orders)
    .set({
      orderStatus: 'confirmed',
      paymentStatus,
      refundAmountInr: 0,
      ...(ord.stockState === 'released' ? { stockState: 'reserved' } : {}),
      trackingHistory: [
        ...ord.trackingHistory,
        historyEvent('Order Reopened', ord.shippingAddress.city, 'The cancellation was undone. The order is confirmed again.'),
      ],
      updatedAt: new Date(),
    })
    .where(eq(orders.id, ord.id))
    .returning();
  return updated;
}

/** Cancels an order: returns its stock and coupon use, and queues a refund if money was received. */
export async function cancelOrder(tx: Tx, ord: Order, title: string, reason: string): Promise<Order> {
  if (ord.stockState === 'reserved') await releaseStock(tx, ord.items, { fromReserved: true, to: 'shelf' });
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
      ...(await creditNotePatch(tx, ord)),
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
  if (['pending', 'cod_advance_pending', 'failed'].includes(ord.paymentStatus) && ['razorpay', 'phonepe', 'cod'].includes(ord.paymentMethod)) {
    throw new UserFacingError('Payment is not received for this order yet. Mark it paid before dispatch.', 409);
  }
  if (ord.paymentStatus === 'balance_pending') {
    throw new UserFacingError(
      `The balance of ₹${ord.codBalanceInr.toLocaleString('en-IN')} is not received yet. This order can be dispatched after full payment.`,
      409,
    );
  }
  if (ord.stockState === 'reserved') await releaseStock(tx, ord.items, { fromReserved: true, to: null });
  return {
    ...(ord.stockState === 'reserved' ? { stockState: 'shipped' } : {}),
    ...(await invoicePatch(tx, ord)),
  };
}

export async function invoicePatch(tx: Tx, ord: Order): Promise<Partial<typeof orders.$inferInsert>> {
  if (ord.invoiceNumber) return {};
  return { invoiceNumber: await nextSerial(tx, 'IFC'), invoiceDate: new Date() };
}

/** Fields to store when an invoiced sale is undone. Empty when no invoice was issued or it already has a credit note. */
export async function creditNotePatch(tx: Tx, ord: Order): Promise<Partial<typeof orders.$inferInsert>> {
  if (!ord.invoiceNumber || ord.creditNoteNumber) return {};
  return { creditNoteNumber: await nextSerial(tx, 'CN'), creditNoteDate: new Date() };
}

/** Records a verified online payment. Safe to call twice (browser and webhook both report it). */
export async function recordPayment(orderId: number, paymentId: string): Promise<{ order: Order; firstTime: boolean }> {
  const result = await db.transaction(async (tx) => {
    const ord = await lockOrder(tx, orderId);
    if (!['pending', 'cod_advance_pending', 'failed'].includes(ord.paymentStatus)) return { order: ord, firstTime: false };

    const isCod = ord.paymentMethod === 'cod';
    const isAdvance = isAdvanceOrder(ord);
    const received = isCod || isAdvance ? ord.totalInr - ord.codBalanceInr : ord.totalInr;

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
        paymentStatus: isCod ? 'cod_pending' : isAdvance ? 'balance_pending' : 'paid',
        orderStatus: ord.orderStatus === 'new' ? 'confirmed' : ord.orderStatus,
        advancePaidInr: received,
        razorpayPaymentId: paymentId,
        trackingHistory: [
          ...ord.trackingHistory,
          historyEvent(
            isCod ? '10% COD Advance Verified' : isAdvance ? 'Advance Payment Verified' : 'Payment Verified',
            'Online Gateway',
            isCod
              ? `Advance of ₹${received.toLocaleString('en-IN')} received. Remaining ₹${ord.codBalanceInr.toLocaleString('en-IN')} due on delivery.`
              : isAdvance
                ? `Advance of ₹${received.toLocaleString('en-IN')} received. Remaining ₹${ord.codBalanceInr.toLocaleString('en-IN')} to be paid before dispatch.`
                : 'Payment received. Ready for packing.',
          ),
        ],
        updatedAt: new Date(),
      })
      .where(eq(orders.id, ord.id))
      .returning();
    return { order: paid, firstTime: true };
  });
  if (result.firstTime && result.order.orderStatus !== 'cancelled') reportPurchase(result.order);
  return result;
}

export type BalanceResult = 'recorded' | 'duplicate' | 'to_refund' | 'check_by_hand';

/**
 * Records the verified second payment of an advance booking. Safe to call twice.
 * Money that comes after a cancellation joins the waiting refund. When that refund has started, or the balance was
 * already marked as received, staff have to look at it: 'check_by_hand'.
 */
export async function recordBalancePayment(orderId: number, paymentId: string): Promise<{ order: Order; result: BalanceResult }> {
  return db.transaction(async (tx) => {
    const ord = await lockOrder(tx, orderId);
    if (ord.balancePaymentId) return { order: ord, result: 'duplicate' as const };
    const amount = `₹${ord.codBalanceInr.toLocaleString('en-IN')}`;
    const [result, patch, title, text] =
      ord.paymentStatus === 'balance_pending'
        ? (['recorded', { paymentStatus: 'paid', advancePaidInr: ord.totalInr }, 'Balance Payment Verified', `Balance of ${amount} received. The order is fully paid.`] as const)
        : ord.paymentStatus === 'refund_pending'
          ? ([
              'to_refund',
              { refundAmountInr: ord.refundAmountInr + ord.codBalanceInr, advancePaidInr: ord.totalInr },
              'Payment Received After Cancellation',
              'Refund will be processed.',
            ] as const)
          : (['check_by_hand', {}, 'Extra Payment Received', `${amount} was received online. Our team will check it and contact you.`] as const);
    const [order] = await tx
      .update(orders)
      .set({
        ...patch,
        balancePaymentId: paymentId,
        trackingHistory: [...ord.trackingHistory, historyEvent(title, 'Online Gateway', text)],
        updatedAt: new Date(),
      })
      .where(eq(orders.id, ord.id))
      .returning();
    return { order, result };
  });
}

/** Cancels an unpaid order, unless it was paid or got a new payment attempt since it was looked up. */
export async function expireOrder(id: number, paymentRef: string): Promise<void> {
  await db.transaction(async (tx) => {
    const ord = await lockOrder(tx, id);
    if (ord.orderStatus !== 'new' || !['pending', 'cod_advance_pending'].includes(ord.paymentStatus)) return;
    if (ord.razorpayOrderId !== paymentRef) return;
    await cancelOrder(tx, ord, 'Order Expired', 'Payment was not completed in time, so the order was cancelled.');
  });
}

/** Frees stock held by online orders that were never paid. PhonePe orders are asked about first, see reconcilePhonePe. */
export async function expireUnpaidOrders(): Promise<void> {
  const stale = await db
    .select({ id: orders.id, ref: orders.razorpayOrderId })
    .from(orders)
    .where(
      and(
        ne(orders.paymentGateway, 'phonepe'),
        eq(orders.orderStatus, 'new'),
        inArray(orders.paymentStatus, ['pending', 'cod_advance_pending']),
        lt(orders.createdAt, new Date(Date.now() - UNPAID_HOLD_MS)),
      ),
    );
  for (const { id, ref } of stale) await expireOrder(id, ref);
}
