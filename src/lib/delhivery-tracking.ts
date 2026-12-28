import { and, eq, gt, ilike, inArray, ne } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { orders, type TrackingEvent } from '../db/schema.ts';
import { delhiveryConfigured } from './logistics.ts';
import { notifyShop } from './notify.ts';
import { lockOrder, type Order } from './orders.ts';

/*
 * Brings the courier's scans onto our own tracking page. Reading is free of side effects at Delhivery,
 * so unlike booking it also runs while payments are in test mode.
 */

const TRACK_URL = 'https://track.delhivery.com/api/v1/packages/json/';
const BATCH = 10;
const GIVE_UP_AFTER_MS = 90 * 86_400_000;
const MOVING_STATUSES = ['shipped', 'in_transit'];

const OUT_FOR_DELIVERY = 'Out for Delivery';
const NEEDS_THE_SHOP = ['Returning to Seller', 'Returned to Seller', 'Shipment Cancelled', 'Shipment Lost'];

interface RawScan {
  Status?: string;
  Scan?: string;
  StatusType?: string;
  ScanType?: string;
  StatusDateTime?: string;
  ScanDateTime?: string;
  StatusLocation?: string;
  ScannedLocation?: string;
  Instructions?: string;
}
interface RawShipment {
  AWB?: string | number;
  Status?: RawScan;
  Scans?: Array<{ ScanDetail?: RawScan }>;
}

export interface TrackingSync {
  checkedAt: string | null;
  error: string;
}
let lastSync: TrackingSync = { checkedAt: null, error: '' };
export const trackingSync = (): TrackingSync => lastSync;

/** What a customer reads for a Delhivery status. The type tells a parcel on its way out from one coming back. */
function label(status: string, type: string): string {
  const s = status.trim().toLowerCase();
  const t = type.trim().toUpperCase();
  if (t === 'RT') return 'Returning to Seller';
  if (t === 'DL') return s === 'delivered' ? 'Delivered' : 'Returned to Seller';
  if (t === 'CN' || s === 'cancelled' || s === 'canceled') return 'Shipment Cancelled';
  if (t === 'LT' || s === 'lost') return 'Shipment Lost';
  const names: Record<string, string> = {
    manifested: 'Shipment Booked',
    'not picked': 'Waiting for Pickup',
    'in transit': 'In Transit',
    pending: 'Pending at Hub',
    dispatched: OUT_FOR_DELIVERY,
  };
  return names[s] ?? status.trim();
}

/** Delhivery sends Indian time without a zone. Returned in the format of historyEvent. */
function istTimestamp(raw: string): string {
  if (/(Z|[+-]\d\d:?\d\d)$/.test(raw) && !Number.isNaN(Date.parse(raw))) {
    return new Date(Date.parse(raw) + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ');
  }
  return /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(raw) ? raw.slice(0, 16).replace('T', ' ') : '';
}

function toEvent(scan: RawScan): TrackingEvent | null {
  const status = scan.Status || scan.Scan || '';
  const timestamp = istTimestamp(scan.StatusDateTime || scan.ScanDateTime || '');
  if (!status || !timestamp) return null;
  return {
    status: label(status, scan.StatusType || scan.ScanType || ''),
    location: (scan.StatusLocation || scan.ScannedLocation || '').trim(),
    // The tracking page is public, so a phone number in the courier's remark must not reach it
    description: (scan.Instructions || '').replace(/\+?\d[\d -]{8,}\d/g, '…').trim(),
    timestamp,
    source: 'delhivery',
  };
}

const byTime = (a: TrackingEvent, b: TrackingEvent) => a.timestamp.localeCompare(b.timestamp);

/** The shipment's scans, oldest first. Repeated scans at one place become one event with the latest time. */
export function courierEvents(shipment: RawShipment): TrackingEvent[] {
  const scans = [...(shipment.Scans ?? []).map((s) => s.ScanDetail ?? {}), shipment.Status ?? {}];
  const events = scans.map(toEvent).filter((e) => e !== null).sort(byTime);
  return events.filter((e, i) => {
    const next = events[i + 1];
    return !next || next.status !== e.status || next.location !== e.location;
  });
}

/** The latest news from the courier, or null before its first scan. */
export function latestCourierEvent(history: TrackingEvent[]): TrackingEvent | null {
  return history.filter((e) => e.source === 'delhivery').at(-1) ?? null;
}

/**
 * Only moves an order forward. A parcel that comes back is left to the shop, because Returned
 * queues a refund and the goods must be checked first.
 */
function nextStatus(current: string, latest: string): string {
  if (latest === 'Delivered') return 'delivered';
  if (['In Transit', 'Pending at Hub', OUT_FOR_DELIVERY].includes(latest)) return 'in_transit';
  return current;
}

async function applyShipment(id: number, awb: string, shipment: RawShipment): Promise<void> {
  const events = courierEvents(shipment);
  const latest = events.at(-1);
  if (!latest) return;
  const result = await db.transaction(async (tx): Promise<{ order: Order; alert: boolean } | null> => {
    const ord = await lockOrder(tx, id);
    // The shop may have changed the order while Delhivery was answering
    if (!MOVING_STATUSES.includes(ord.orderStatus) || ord.awbNumber.trim() !== awb) return null;
    // A mistyped number can belong to somebody's old parcel. The day of slack covers time zones.
    if (Date.parse(`${latest.timestamp.replace(' ', 'T')}+05:30`) < ord.createdAt.getTime() - 86_400_000) {
      console.warn(`AWB ${awb} of order ${ord.orderNumber} is older than the order. Check the number.`);
      return null;
    }
    const history = [...ord.trackingHistory.filter((e) => e.source !== 'delhivery'), ...events].sort(byTime);
    const orderStatus = nextStatus(ord.orderStatus, latest.status);
    const known = ord.trackingHistory.filter((e) => e.source === 'delhivery');
    const same = (a: TrackingEvent, b: TrackingEvent | undefined) =>
      a.status === b?.status && a.location === b.location && a.timestamp === b.timestamp && a.description === b.description;
    if (orderStatus === ord.orderStatus && known.length === events.length && events.every((e, i) => same(e, known[i]))) return null;
    const [order] = await tx
      .update(orders)
      .set({ orderStatus, trackingHistory: history, updatedAt: new Date() })
      .where(eq(orders.id, id))
      .returning();
    return { order, alert: NEEDS_THE_SHOP.includes(latest.status) && !known.some((e) => e.status === latest.status) };
  });
  if (result?.alert) {
    void notifyShop(`${latest.status}: order ${result.order.orderNumber}`, [
      `Delhivery reports "${latest.status}" for AWB ${awb}.`,
      ...(latest.description ? [latest.description] : []),
      `${result.order.customerName}, ${result.order.customerPhone}`,
      'The order status was not changed. Please update it in the admin panel.',
    ]);
  }
}

class TrackingUnavailable extends Error {}

/** Shipments Delhivery knows among these numbers. */
async function fetchShipments(awbs: string[]): Promise<RawShipment[]> {
  let resp: Response;
  try {
    resp = await fetch(`${TRACK_URL}?${new URLSearchParams({ waybill: awbs.join(',') })}`, {
      headers: { Authorization: `Token ${process.env['DELHIVERY_API_TOKEN']}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new TrackingUnavailable('Delhivery could not be reached.');
  }
  if (resp.status === 401 || resp.status === 403) throw new TrackingUnavailable('Delhivery did not accept the API token.');
  if (resp.status === 429 || resp.status >= 500) throw new TrackingUnavailable(`Delhivery is not answering (${resp.status}).`);
  const data = (await resp.json().catch(() => null)) as { ShipmentData?: Array<{ Shipment?: RawShipment }> } | null;
  const found = (data?.ShipmentData ?? []).flatMap((d) => (d.Shipment ? [d.Shipment] : []));
  // One unknown number may fail the whole batch, so the others are asked about on their own
  if (found.length === 0 && awbs.length > 1) {
    for (const awb of awbs) found.push(...(await fetchShipments([awb])));
  }
  return found;
}

/** Updates every Delhivery order that is on its way. */
export async function syncDelhiveryTracking(): Promise<void> {
  if (!delhiveryConfigured()) return;
  const moving = await db
    .select({ id: orders.id, awb: orders.awbNumber })
    .from(orders)
    .where(
      and(
        inArray(orders.orderStatus, MOVING_STATUSES),
        ne(orders.awbNumber, ''),
        ilike(orders.courierPartner, '%delhivery%'),
        gt(orders.createdAt, new Date(Date.now() - GIVE_UP_AFTER_MS)),
      ),
    );
  const awbs = [...new Set(moving.map((o) => o.awb.trim()))].filter((awb) => /^[A-Za-z0-9-]+$/.test(awb));
  const unknown = new Set(awbs);
  let error = '';
  try {
    for (let i = 0; i < awbs.length; i += BATCH) {
      for (const shipment of await fetchShipments(awbs.slice(i, i + BATCH))) {
        const awb = String(shipment.AWB ?? '');
        unknown.delete(awb);
        for (const { id } of moving.filter((o) => o.awb.trim() === awb)) {
          await applyShipment(id, awb, shipment).catch((err) => console.error(`Tracking update of AWB ${awb} failed:`, err));
        }
      }
    }
    if (unknown.size > 0) error = `Delhivery does not know these AWB numbers: ${[...unknown].join(', ')}`;
  } catch (err) {
    if (!(err instanceof TrackingUnavailable)) throw err;
    error = err.message;
    console.error('Delhivery tracking:', error);
  }
  // With nothing on the way Delhivery was not asked, so there is no news about the token either
  if (awbs.length > 0) lastSync = { checkedAt: new Date().toISOString(), error };
}
