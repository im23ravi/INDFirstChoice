import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { useTestDatabase } from './database.ts';
import { advanceSplit } from '../src/utils/advance.ts';

process.env['APP_TEST_MODE'] = 'true';
for (const key of ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'PHONEPE_CLIENT_ID', 'NODE_ENV']) delete process.env[key];

it('only orders above the limit can be booked with an advance', () => {
  assert.equal(advanceSplit({}, 10000), null);
  assert.deepEqual(advanceSplit({}, 10001), { percent: 30, advanceInr: 3000, balanceInr: 7001 });
  assert.deepEqual(advanceSplit({ advancePercent: 50, advanceAboveInr: 0 }, 100), { percent: 50, advanceInr: 50, balanceInr: 50 });
  assert.equal(advanceSplit({ advanceEnabled: false }, 50000), null);
  assert.equal(advanceSplit({ advancePercent: 0 }, 50000), null);
});

describe('an order booked with an advance', async () => {
  await useTestDatabase();
  const { db } = await import('../src/db/index.ts');
  const { cmsPages, orders, siteSettings } = await import('../src/db/schema.ts');
  const lib = await import('../src/lib/orders.ts');
  const pay = await import('../src/lib/payments.ts');
  type Order = Awaited<ReturnType<typeof lib.lockOrder>>;
  const address = { id: '1', label: '', fullName: 'A', phone: '1', companyName: '', gstin: '', line1: 'x', line2: '', city: 'Kanpur', state: 'Uttar Pradesh', pincode: '208022' };
  let count = 0;
  const create = async (gateway: 'razorpay' | 'phonepe') =>
    (
      await db
        .insert(orders)
        .values({
          orderNumber: `IFC-T-${++count}`, customerName: 'A', customerPhone: '1', billingAddress: address, shippingAddress: address,
          items: [], subtotalInr: 0, gstTotalInr: 0, totalInr: 20000, codBalanceInr: 14000, paymentMethod: gateway, paymentGateway: gateway,
          razorpayOrderId: `order_test_${count}`, stockState: 'none',
        } as never)
        .returning()
    )[0];
  const ship = (ord: Order) => db.transaction((tx) => lib.shipmentPatch(tx, ord));
  const cancel = (ord: Order) => db.transaction((tx) => lib.cancelOrder(tx, ord, 'Cancelled', 'x'));
  const booked = async (gateway: 'razorpay' | 'phonepe' = 'razorpay') => pay.recordVerifiedPayment(await create(gateway), 'first', 'pay_A');

  for (const gateway of ['razorpay', 'phonepe'] as const) {
    it(`is dispatched only after the balance is paid (${gateway})`, async () => {
      const placed = await create(gateway);
      assert.equal((await pay.resumePayment(placed, 'http://x')).payment?.amountInr, 6000);
      const advance = await pay.recordVerifiedPayment(placed, 'first', 'pay_A');
      assert.equal(advance.paymentStatus, 'balance_pending');
      assert.equal(advance.orderStatus, 'confirmed');
      assert.equal(advance.advancePaidInr, 6000);
      assert.equal(lib.amountReceived(advance), 6000);
      await assert.rejects(ship(advance), /balance of ₹14,000/);

      const first = await pay.resumePayment(advance, 'http://x');
      assert.equal(first.payment?.amountInr, 14000);
      const again = await pay.resumePayment(first.order, 'http://x');
      assert.equal(again.order.balancePaymentRef, first.order.balancePaymentRef); // no second payment to pay by mistake
      assert.equal(pay.partOfRef(first.order, first.order.balancePaymentRef), 'balance');
      assert.equal(pay.partOfRef(first.order, first.order.razorpayOrderId), 'first');

      const paid = await pay.recordVerifiedPayment(first.order, 'balance', 'pay_B');
      assert.equal(paid.paymentStatus, 'paid');
      assert.equal(paid.advancePaidInr, 20000);
      assert.equal((await pay.recordVerifiedPayment(paid, 'balance', 'pay_B')).trackingHistory.length, paid.trackingHistory.length);
      assert.ok((await ship(paid)).invoiceNumber);
      await assert.rejects(pay.resumePayment(paid, 'http://x'), /no longer be paid/);
    });
  }

  it('refunds the advance through the gateway, but not two payments as one', async () => {
    const one = await cancel(await booked());
    assert.equal(one.refundAmountInr, 6000);
    assert.equal(pay.refundableAtGateway(one), true);
    assert.equal((await db.transaction((tx) => lib.reopenOrder(tx, one))).paymentStatus, 'balance_pending');

    const both = await cancel(await pay.recordVerifiedPayment(await booked(), 'balance', 'pay_B'));
    assert.equal(both.refundAmountInr, 20000);
    assert.equal(pay.refundableAtGateway(both), false);
    assert.equal((await db.transaction((tx) => lib.reopenOrder(tx, both))).paymentStatus, 'paid');
  });

  it('does not lose a balance that comes at the wrong time', async () => {
    const cancelled = await pay.recordVerifiedPayment(await cancel(await booked()), 'balance', 'pay_B');
    assert.equal(cancelled.paymentStatus, 'refund_pending');
    assert.equal(cancelled.refundAmountInr, 20000);

    const byBank = await booked();
    await db.update(orders).set({ paymentStatus: 'paid', advancePaidInr: 20000 }).where(eq(orders.id, byBank.id));
    const { result, order } = await lib.recordBalancePayment(byBank.id, 'pay_B');
    assert.equal(result, 'check_by_hand');
    assert.equal(order.paymentStatus, 'paid');
  });

  it('replaces COD once in a store set up earlier', async () => {
    const { replaceCodWithAdvance } = await import('../src/db/advance-booking.ts');
    const config = async () => (await db.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')))[0].value;
    await db.insert(siteSettings).values({ key: 'business_config', value: { codEnabled: true, gstin: 'X' } });
    await db.insert(cmsPages).values({ slug: 'payment-policy', title: 'P', content: 'A\n\n## Cash on Delivery\n{{codTerms}}\n\nB' });
    await replaceCodWithAdvance();
    assert.deepEqual(await config(), { codEnabled: false, gstin: 'X', advanceEnabled: true, advancePercent: 30, advanceAboveInr: 10000 });
    assert.match((await db.select().from(cmsPages))[0].content, /^A\n\n## Advance booking\n\{\{advanceTerms\}\}\n\n## Cash on Delivery/);
    await db.update(siteSettings).set({ value: { codEnabled: true } }).where(eq(siteSettings.key, 'business_config'));
    await replaceCodWithAdvance();
    assert.deepEqual(await config(), { codEnabled: true });
  });
});
