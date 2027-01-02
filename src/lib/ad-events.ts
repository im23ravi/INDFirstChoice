import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { siteSettings } from '../db/schema.ts';
import { hasAdTags, purchaseEventId, type AdIds, type Attribution } from '../utils/ads.ts';
import { normalizeIndianPhone } from './phone.ts';
import { isTestMode } from './runtime.ts';

const text = (max: number) =>
  z
    .string()
    .transform((v) => v.slice(0, max))
    .optional()
    .catch(undefined);

/** What a browser says about where its visitor came from. It can be wrong or missing, and never stops an order. */
const attributionSchema = z
  .object({
    source: text(150),
    medium: text(150),
    campaign: text(150),
    content: text(150),
    term: text(150),
    landing: text(200),
    at: text(40),
    consent: z.boolean().optional().catch(false),
    gclid: text(300),
    fbclid: text(300),
    fbp: text(100),
    fbc: text(400),
  })
  .catch({});

export function readAttribution(raw: unknown, userAgent: string | undefined): Attribution {
  const { gclid, fbclid, fbp, fbc, consent, ...visit } = attributionSchema.parse(raw ?? {});
  const kept: Attribution = consent
    ? { ...visit, consent, gclid, fbclid, fbp, fbc, userAgent: (userAgent || '').slice(0, 400) }
    : { ...visit, consent: false };
  return Object.fromEntries(Object.entries(kept).filter(([, v]) => v !== undefined && v !== '')) as Attribution;
}

let tagsInUse = false;
/** Whether the pages may load scripts from Meta and Google. Kept up to date by everything that reads the settings. */
export const adTagsInUse = () => tagsInUse;
export function noteAdIds(ids: AdIds) {
  tagsInUse = hasAdTags(ids) && !isTestMode();
}

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

export const conversionsApiReady = () => Boolean(process.env['META_CAPI_ACCESS_TOKEN']);

interface ServerEvent {
  name: 'Purchase' | 'Lead';
  id: string;
  path: string;
  email: string;
  phone: string;
  attribution: Attribution;
  customData: Record<string, unknown>;
}

/** The event in the form Meta's Conversions API wants. Email and phone leave this server only as hashes. */
export function metaEvent(e: ServerEvent, siteUrl: string, now = Date.now()) {
  const email = e.email.trim().toLowerCase();
  const phone = normalizeIndianPhone(e.phone)?.replace(/\D/g, '');
  return {
    event_name: e.name,
    event_time: Math.floor(now / 1000),
    event_id: e.id,
    action_source: 'website',
    event_source_url: `${siteUrl.replace(/\/$/, '')}${e.path}`,
    user_data: {
      ...(email ? { em: [sha256(email)] } : {}),
      ...(phone ? { ph: [sha256(phone)] } : {}),
      client_user_agent: e.attribution.userAgent || 'unknown',
      ...(e.attribution.fbp ? { fbp: e.attribution.fbp } : {}),
      ...(e.attribution.fbc ? { fbc: e.attribution.fbc } : {}),
    },
    custom_data: e.customData,
  };
}

async function sendToMeta(e: ServerEvent): Promise<void> {
  const token = process.env['META_CAPI_ACCESS_TOKEN'];
  const siteUrl = process.env['APP_URL'] || '';
  if (!token || !/^https?:\/\//.test(siteUrl) || !e.attribution.consent || isTestMode()) return;
  const [row] = await db.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')).limit(1);
  const pixelId = String(row?.value?.['metaPixelId'] || '');
  if (!/^\d+$/.test(pixelId)) return;
  const testCode = process.env['META_TEST_EVENT_CODE'];
  const body = JSON.stringify({
    data: [metaEvent(e, siteUrl)],
    access_token: token,
    ...(testCode ? { test_event_code: testCode } : {}),
  });
  const url = `https://graph.facebook.com/${process.env['META_API_VERSION'] || 'v26.0'}/${pixelId}/events`;
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return;
      const answer = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      problem = `${res.status} ${answer?.error?.message || ''}`.trim();
      if (res.status < 500) attempt = 2; // refused: asking again gives the same answer
    } catch (err) {
      problem = err instanceof Error ? err.message : 'network error';
    }
    if (attempt >= 2) {
      console.error(`Meta did not accept the ${e.name} event ${e.id}:`, problem);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

const inBackground = (e: ServerEvent) =>
  void sendToMeta(e).catch((err) => console.error(`The ${e.name} event was not sent:`, err));

interface PaidOrder {
  orderNumber: string;
  guestEmail: string;
  customerPhone: string;
  totalInr: number;
  items: Array<{ sku: string; qty: number; unitPriceInr: number }>;
  attribution: Attribution;
}

export function reportPurchase(o: PaidOrder): void {
  inBackground({
    name: 'Purchase',
    id: purchaseEventId(o.orderNumber),
    path: '/checkout',
    email: o.guestEmail,
    phone: o.customerPhone,
    attribution: o.attribution,
    customData: {
      currency: 'INR',
      value: o.totalInr,
      order_id: o.orderNumber,
      content_type: 'product',
      content_ids: o.items.map((i) => i.sku),
      contents: o.items.map((i) => ({ id: i.sku, quantity: i.qty, item_price: i.unitPriceInr })),
    },
  });
}

export function reportLead(q: { quoteNumber: string; email: string; phone: string; attribution: Attribution }, path: string): void {
  inBackground({ name: 'Lead', id: q.quoteNumber, path, email: q.email, phone: q.phone, attribution: q.attribution, customData: {} });
}

interface Row {
  label: string;
  orders: number;
  salesInr: number;
  enquiries: number;
}

/** Sales and enquiries per campaign, best first. */
export function campaignReport(
  sales: Array<{ totalInr: number; attribution: Attribution }>,
  enquiries: Array<{ attribution: Attribution }>,
  label: (a: Attribution) => string,
): Row[] {
  const rows = new Map<string, Row>();
  const row = (a: Attribution) => {
    const key = label(a);
    if (!rows.has(key)) rows.set(key, { label: key, orders: 0, salesInr: 0, enquiries: 0 });
    return rows.get(key)!;
  };
  for (const s of sales) {
    const r = row(s.attribution);
    r.orders += 1;
    r.salesInr += s.totalInr;
  }
  for (const e of enquiries) row(e.attribution).enquiries += 1;
  return [...rows.values()].sort((a, b) => b.salesInr - a.salesInr || b.enquiries - a.enquiries);
}
