import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { attributionLabel, readAdIds, readVisit } from '../src/utils/ads.ts';
import { buildProductFeed, type FeedItem } from '../src/lib/product-feed.ts';
import { useTestDatabase } from './database.ts';

let events: typeof import('../src/lib/ad-events.ts');
before(async () => {
  await useTestDatabase();
  events = await import('../src/lib/ad-events.ts');
});

const SITE = 'https://shop.example';
const now = new Date('2027-01-02T00:00:00Z');
const visit = (path: string, referrer = '') => readVisit(SITE + path, referrer, now);

describe('where a visitor came from', () => {
  it('reads campaign links and click ids', () => {
    const google = visit('/product/a?gclid=XYZ&utm_source=Google&utm_medium=CPC&utm_campaign=Mixers');
    assert.equal(google?.paid, true);
    assert.equal(attributionLabel(google?.visit), 'google / cpc / Mixers');
    assert.equal(google?.visit.gclid, 'XYZ');
    assert.equal(google?.visit.landing, '/product/a');
    assert.equal(attributionLabel(visit('/?gbraid=1')?.visit), 'google / cpc');
    assert.equal(attributionLabel(visit('/?fbclid=1')?.visit), 'facebook / social');
  });

  it('reads the page before, but not our own, payment and login pages', () => {
    assert.equal(attributionLabel(visit('/', 'https://www.google.co.in/')?.visit), 'google / organic');
    assert.equal(attributionLabel(visit('/', 'https://www.indiamart.com/x')?.visit), 'indiamart.com / referral');
    for (const own of ['', `${SITE}/cart`, 'https://mercury.phonepe.com/pay', 'https://api.razorpay.com/', 'https://accounts.google.com/']) {
      assert.equal(visit('/', own), null, own);
    }
  });
});

describe('ad ids', () => {
  it('accepts real ones, cleans them and refuses others', () => {
    const { patch, problem } = readAdIds({
      metaPixelId: ' 123456789012345 ',
      ga4MeasurementId: 'g-ab12cd34ef',
      metaDomainVerification: '<meta name="facebook-domain-verification" content="abc123def456" />',
      googleAdsLeadLabel: '',
      brandName: 'x',
    });
    assert.equal(problem, '');
    assert.deepEqual(patch, {
      metaPixelId: '123456789012345',
      metaDomainVerification: 'abc123def456',
      ga4MeasurementId: 'G-AB12CD34EF',
      googleAdsLeadLabel: '',
    });
    assert.match(readAdIds({ googleAdsConversionId: '"><script>' }).problem, /Google Ads conversion ID/);
  });
});

describe('product feed', () => {
  const variant = (id: string, priceDeltaInr: number, stock: number) => ({ id, label: `${id} Ton`, skuSuffix: `S${id}`, priceDeltaInr, stock });
  const item = (patch: Partial<FeedItem['product']> = {}): FeedItem => ({
    brand: 'IND First Choice',
    productType: 'Hoists > Chain',
    product: {
      sku: 'P1', name: 'Hoist & Hook', slug: 'hoist', modelNumber: 'M1', shortDescription: 's', description: 'd',
      images: ['/a.webp', '/b.webp'], sellingPriceInr: 1000, stockAvailable: 5, weightKg: 14,
      variants: [variant('1', 0, 5), variant('2', 500, 0)],
      ...patch,
    },
  });
  const feed = (items: FeedItem[], freeDelivery = true) =>
    buildProductFeed(items, { baseUrl: SITE, assetUrl: (p) => SITE + p, freeDelivery });

  it('lists every option with its own price, stock, link and the id used in the cart', () => {
    const [, one, two] = feed([item()]).split('<item>');
    assert.match(one, /<g:id>P1-S1</);
    assert.match(one, /<g:price>1000\.00 INR</);
    assert.match(one, /<g:availability>in_stock</);
    assert.match(one, /Hoist &amp; Hook - 1 Ton/);
    assert.match(one, /<g:country>IN<.*<g:price>0\.00 INR</);
    assert.match(two, /<g:id>P1-S2</);
    assert.match(two, /<g:link>https:\/\/shop\.example\/product\/hoist\?variant=2</);
    assert.match(two, /<g:price>1500\.00 INR</);
    assert.match(two, /<g:availability>out_of_stock</);
    assert.match(two, /<g:item_group_id>P1</);
  });

  it('does not promise free delivery when freight is charged, and leaves out products without a price or photo', () => {
    assert.doesNotMatch(feed([item()], false), /g:shipping>/);
    assert.doesNotMatch(feed([item({ sellingPriceInr: 0 }), item({ images: [] })]), /<item>/);
  });
});

describe('what is kept and sent', () => {
  const sent = { source: 'google', gclid: 'G', fbp: 'fb.1.2.3', extra: 'x', campaign: 'c'.repeat(500) };

  it('keeps ids of a person only with their consent', () => {
    const no = events.readAttribution({ ...sent, consent: false }, 'Browser');
    assert.deepEqual(no, { source: 'google', campaign: 'c'.repeat(150), consent: false });
    const yes = events.readAttribution({ ...sent, consent: true }, 'Browser');
    assert.equal(yes.gclid, 'G');
    assert.equal(yes.userAgent, 'Browser');
    assert.equal('extra' in yes, false);
    for (const bad of [undefined, 'text', 5, { source: { a: 1 } }]) {
      assert.deepEqual(events.readAttribution(bad, undefined), { consent: false });
    }
  });

  it('sends Meta a paid order once, hashed, and only with consent', async () => {
    const { db } = await import('../src/db/index.ts');
    const { siteSettings } = await import('../src/db/schema.ts');
    await db.insert(siteSettings).values({ key: 'business_config', value: { metaPixelId: '123456789012345' } });
    const calls: Array<{ url: string; body: string }> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => {
      calls.push({ url, body: init.body });
      return new Response('{}');
    }) as unknown as typeof fetch;
    Object.assign(process.env, { META_CAPI_ACCESS_TOKEN: 'secret-token', APP_URL: SITE });
    const order = {
      orderNumber: 'IFC-1', guestEmail: 'Buyer@Example.com ', customerPhone: '98765 43210', totalInr: 1500,
      items: [{ sku: 'P1-S2', qty: 1, unitPriceInr: 1500 }],
    };
    try {
      events.reportPurchase({ ...order, attribution: { consent: false } });
      events.reportPurchase({ ...order, attribution: { consent: true, userAgent: 'Browser', fbp: 'fb.1.2.3' } });
      await new Promise((resolve) => setTimeout(resolve, 200));
    } finally {
      globalThis.fetch = realFetch;
      delete process.env['META_CAPI_ACCESS_TOKEN'];
      delete process.env['APP_URL'];
    }
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/123456789012345\/events$/);
    assert.doesNotMatch(calls[0].url, /secret-token/);
    assert.doesNotMatch(calls[0].body, /buyer@example|9876543210/i);
    const event = JSON.parse(calls[0].body).data[0];
    assert.equal(event.event_id, 'purchase.IFC-1');
    assert.deepEqual(event.custom_data.content_ids, ['P1-S2']);
    // sha256 of buyer@example.com
    assert.match(event.user_data.em[0], /^[0-9a-f]{64}$/);
    assert.match(event.user_data.ph[0], /^[0-9a-f]{64}$/);
  });

  it('adds up sales and enquiries per campaign', () => {
    const a = { source: 'google', medium: 'cpc', campaign: 'm' };
    assert.deepEqual(
      events.campaignReport([{ totalInr: 100, attribution: a }, { totalInr: 50, attribution: a }], [{ attribution: {} }, { attribution: a }], attributionLabel),
      [
        { label: 'google / cpc / m', orders: 2, salesInr: 150, enquiries: 1 },
        { label: 'Direct / unknown', orders: 0, salesInr: 0, enquiries: 1 },
      ],
    );
  });
});

describe('a store set up earlier', () => {
  it('says once that goods leave from Kanpur, and keeps texts the admin wrote', async () => {
    const { db } = await import('../src/db/index.ts');
    const { cmsPages } = await import('../src/db/schema.ts');
    const { prepareForAds, PRIVACY_POLICY } = await import('../src/db/ads-ready.ts');
    const hubs =
      'Orders are dispatched from the nearest stocked regional hub (Bhiwandi MH, Pune MH, Delhi NCR, Bengaluru KA, Ahmedabad GJ, Chennai TN). Delivery is free.';
    await db.insert(cmsPages).values([
      { slug: 'shipping-policy', title: 'Shipping', content: hubs },
      { slug: 'privacy-policy', title: 'Privacy', content: 'Written by the owner' },
    ]);
    await prepareForAds();
    const content = async (slug: string) => (await db.select().from(cmsPages).where(eq(cmsPages.slug, slug)))[0].content;
    assert.equal(
      await content('shipping-policy'),
      'All orders are dispatched from our warehouse in Kanpur, Uttar Pradesh. Delivery is free.',
    );
    assert.equal(await content('privacy-policy'), 'Written by the owner');
    assert.match(PRIVACY_POLICY, /Meta/);
    await db.update(cmsPages).set({ content: hubs }).where(eq(cmsPages.slug, 'shipping-policy'));
    await prepareForAds();
    assert.equal(await content('shipping-policy'), hubs);
  });
});
