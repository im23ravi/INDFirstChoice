import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { useTestDatabase } from './database.ts';

process.env['DELHIVERY_API_TOKEN'] = 'test-token';
await useTestDatabase();
const { eq } = await import('drizzle-orm');
const { db } = await import('../src/db/index.ts');
const { orders } = await import('../src/db/schema.ts');
const { courierEvents, latestCourierEvent, syncDelhiveryTracking, trackingSync } = await import('../src/lib/delhivery-tracking.ts');

const address = {
  id: 'a', label: 'Primary', fullName: 'Test Buyer', phone: '9876543210', companyName: '', gstin: '',
  line1: 'Street 1', line2: '', city: 'Lucknow', state: 'Uttar Pradesh', pincode: '226001',
};
const at = (minutes: number) => new Date(Date.now() + 330 * 60_000 + minutes * 60_000).toISOString().slice(0, 19);
const scan = (Scan: string, ScanType: string, minutes: number, ScannedLocation = 'Kanpur Hub', Instructions = '') => ({
  ScanDetail: { Scan, ScanType, ScanDateTime: at(minutes), ScannedLocation, Instructions },
});
const shipment = (AWB: string, scans: ReturnType<typeof scan>[]) => {
  const last = scans[scans.length - 1].ScanDetail;
  return {
    Shipment: {
      AWB,
      Scans: scans,
      Status: {
        Status: last.Scan, StatusType: last.ScanType, StatusDateTime: last.ScanDateTime,
        StatusLocation: last.ScannedLocation, Instructions: last.Instructions,
      },
    },
  };
};

let calls: Array<{ url: URL; auth: string }> = [];
let known: Record<string, ReturnType<typeof shipment>> = {};
let answer: (awbs: string[]) => Response;
globalThis.fetch = (async (url: string, init: RequestInit) => {
  calls.push({ url: new URL(url), auth: (init.headers as Record<string, string>)['Authorization'] });
  return answer(new URL(url).searchParams.get('waybill')!.split(','));
}) as typeof fetch;

let count = 0;
async function newOrder(patch: Partial<typeof orders.$inferInsert> = {}) {
  const [ord] = await db
    .insert(orders)
    .values({
      orderNumber: `IFC-T-${++count}`, customerName: 'Test Buyer', customerPhone: '9876543210',
      billingAddress: address, shippingAddress: address, items: [], subtotalInr: 100, gstTotalInr: 18, totalInr: 118,
      orderStatus: 'shipped', paymentStatus: 'paid', awbNumber: `10${count}`, courierPartner: 'Delhivery Surface',
      trackingHistory: [{ status: 'Shipped', location: 'Dispatch Hub', description: '', timestamp: at(-1).slice(0, 16).replace('T', ' ') }],
      ...patch,
    })
    .returning();
  return ord;
}
const reload = async (id: number) => (await db.select().from(orders).where(eq(orders.id, id)))[0];

beforeEach(async () => {
  await db.delete(orders);
  calls = [];
  known = {};
  process.env['DELHIVERY_API_TOKEN'] = 'test-token';
  answer = (awbs) => Response.json({ ShipmentData: awbs.flatMap((a) => known[a] ?? []) });
});

describe('Delhivery tracking', () => {
  it('follows a parcel to delivery, and repeating a check changes nothing', async () => {
    const { id, awbNumber } = await newOrder();
    const scans = [scan('Manifested', 'UD', 1)];
    known[awbNumber] = shipment(awbNumber, scans);
    await syncDelhiveryTracking();
    assert.equal((await reload(id)).orderStatus, 'shipped');
    assert.equal(calls[0].auth, 'Token test-token');

    scans.push(scan('In Transit', 'UD', 2), scan('In Transit', 'UD', 3), scan('Dispatched', 'UD', 4, 'Lucknow'));
    known[awbNumber] = shipment(awbNumber, scans);
    await syncDelhiveryTracking();
    const moving = await reload(id);
    assert.equal(moving.orderStatus, 'in_transit');
    assert.equal(latestCourierEvent(moving.trackingHistory)?.status, 'Out for Delivery');
    assert.deepEqual(moving.trackingHistory.map((e) => e.status), ['Shipped', 'Shipment Booked', 'In Transit', 'Out for Delivery']);
    await syncDelhiveryTracking();
    assert.deepEqual(await reload(id), moving);

    scans.push(scan('Delivered', 'DL', 5, 'Lucknow'));
    known[awbNumber] = shipment(awbNumber, scans);
    await syncDelhiveryTracking();
    const done = await reload(id);
    assert.equal(done.orderStatus, 'delivered');
    assert.equal(done.paymentStatus, 'paid');
    calls = [];
    await syncDelhiveryTracking();
    assert.equal(calls.length, 0);
  });

  it('shows a returning parcel but leaves the order and refund to the shop', async () => {
    const { id, awbNumber } = await newOrder({ orderStatus: 'in_transit' });
    known[awbNumber] = shipment(awbNumber, [scan('In Transit', 'RT', 1), scan('RTO', 'DL', 2)]);
    await syncDelhiveryTracking();
    const ord = await reload(id);
    assert.equal(ord.orderStatus, 'in_transit');
    assert.equal(ord.paymentStatus, 'paid');
    assert.deepEqual(ord.trackingHistory.slice(1).map((e) => e.status), ['Returning to Seller', 'Returned to Seller']);
  });

  it('asks only about Delhivery orders on their way', async () => {
    await newOrder({ courierPartner: 'VRL Logistics' });
    await newOrder({ orderStatus: 'delivered' });
    await newOrder({ awbNumber: '' });
    await syncDelhiveryTracking();
    assert.equal(calls.length, 0);
  });

  it('ignores a number that belongs to a parcel older than the order', async () => {
    const { id, awbNumber } = await newOrder();
    known[awbNumber] = shipment(awbNumber, [scan('Delivered', 'DL', -5 * 1440)]);
    await syncDelhiveryTracking();
    assert.equal((await reload(id)).orderStatus, 'shipped');
  });

  it('still updates the others when one number is unknown, and names it', async () => {
    const good = await newOrder();
    const bad = await newOrder();
    known[good.awbNumber] = shipment(good.awbNumber, [scan('In Transit', 'UD', 1)]);
    answer = (awbs) =>
      awbs.includes(bad.awbNumber)
        ? Response.json({ Error: 'No such waybill' }, { status: 404 })
        : Response.json({ ShipmentData: [known[good.awbNumber]] });
    await syncDelhiveryTracking();
    assert.equal((await reload(good.id)).orderStatus, 'in_transit');
    assert.match(trackingSync().error, new RegExp(bad.awbNumber));
  });

  it('reports a refused token and keeps the order as it is', async () => {
    const ord = await newOrder();
    answer = () => new Response('', { status: 401 });
    await syncDelhiveryTracking();
    assert.match(trackingSync().error, /token/);
    assert.deepEqual(await reload(ord.id), ord);
  });

  it('does nothing without a token', async () => {
    delete process.env['DELHIVERY_API_TOKEN'];
    await newOrder();
    await syncDelhiveryTracking();
    assert.equal(calls.length, 0);
  });

  it('hides phone numbers and reads times with and without a zone', () => {
    const events = courierEvents({
      Scans: [
        { ScanDetail: { Scan: 'In Transit', ScanType: 'UD', ScanDateTime: '2026-12-28T10:15:30.123', Instructions: 'Call +91 98765 43210' } },
        { ScanDetail: { Scan: 'Dispatched', ScanType: 'UD', ScanDateTime: '2026-12-28T06:00:00Z' } },
      ],
    });
    assert.deepEqual(events.map((e) => e.timestamp), ['2026-12-28 10:15', '2026-12-28 11:30']);
    assert.equal(events[0].description, 'Call …');
  });
});
