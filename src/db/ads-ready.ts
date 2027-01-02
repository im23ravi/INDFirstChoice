import { and, eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import { banners, cmsPages, products, reviews, siteSettings } from './schema.ts';

const KEY = 'ready_for_ads';

/** Texts that the seed used to contain, and what they say now. Google and Meta check that they are true. */
const SHIPPING_ORIGIN = [
  'Orders are dispatched from the nearest stocked regional hub (Bhiwandi MH, Pune MH, Delhi NCR, Bengaluru KA, Ahmedabad GJ, Chennai TN).',
  'All orders are dispatched from our warehouse in Kanpur, Uttar Pradesh.',
] as const;
const OLD_PRIVACY =
  'Customer profile details, GSTIN records, billing/shipping addresses, and order history are stored securely in PostgreSQL solely for order fulfillment, tax invoicing, and warranty support. Payment verification is handled server-side without storing raw card details.';

export const PRIVACY_POLICY = `What we keep: your name, phone number, email, billing and delivery addresses, GSTIN, orders, quotation and callback requests, and support messages.

Why: to deliver your orders, issue GST invoices, answer your enquiries, and give warranty support. Card details are entered with our payment partners (Razorpay or PhonePe) and never stored by us.

How you found us: we remember for up to 30 days which website, search or campaign brought you here, and save it with your order or enquiry. This tells us which advertising works.

Ads and measurement, only if you choose "Accept": we use Meta (Facebook and Instagram) and Google tools. They set cookies and learn which products you view, add to the cart, enquire about or buy. For orders and enquiries we may also send Meta your email and phone number in scrambled (hashed) form, so that it can match the sale to an ad. If you choose "Decline", none of this happens and the store works the same.

Changing your mind: open "Ad & Cookie Choices" at the bottom of any page.

Who else gets your details: couriers and transporters for delivery, payment partners for payment, and authorities where the law requires it. We do not sell your details.

To see, correct or delete your details, or to complain, write to us or call us. Our email, phone number and address are on the Contact Us page.`;

const REPLACEMENTS: Record<string, Partial<Record<'title' | 'content' | 'metaDescription', readonly [string, string]>>> = {
  'shipping-policy': { content: SHIPPING_ORIGIN },
  'about-us': { metaDescription: ['regional fulfillment hubs', 'delivery from Kanpur across India'] },
  'contact-us': {
    title: ['Contact & Regional Dispatch Hubs', 'Contact & Dispatch Centre'],
    metaDescription: ['and regional dispatch centers', 'and the dispatch centre in Kanpur'],
  },
  'privacy-policy': { content: [OLD_PRIVACY, PRIVACY_POLICY] },
};

const SAMPLE_WAREHOUSES = [
  'Bhiwandi Hub, MH', 'Pune Chakan Hub, MH', 'Delhi Okhla Hub, DL', 'Ahmedabad Hub, GJ', 'Bengaluru Peenya Hub, KA', 'Chennai Sriperumbudur Hub, TN',
];

/**
 * Corrects what a store set up earlier says about itself: goods leave only from Kanpur, the privacy policy
 * covers advertising, and nobody is called a verified customer without a check.
 *
 * Runs once per database and only touches the old texts, so anything the admin has rewritten is kept.
 */
export async function prepareForAds(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, KEY)).limit(1);
    if (done.length > 0) return;

    for (const page of await tx.select().from(cmsPages).where(inArray(cmsPages.slug, Object.keys(REPLACEMENTS)))) {
      const patch: Record<string, string> = {};
      for (const [field, [from, to]] of Object.entries(REPLACEMENTS[page.slug])) {
        const current = page[field as 'title' | 'content' | 'metaDescription'];
        if (current.includes(from)) patch[field] = current.replace(from, () => to);
      }
      if (Object.keys(patch).length > 0) {
        await tx.update(cmsPages).set({ ...patch, updatedAt: new Date() }).where(eq(cmsPages.id, page.id));
      }
    }

    for (const banner of await tx.select().from(banners)) {
      const subtitle = banner.subtitle.replace('Ready Stock in 4 Regional Hubs', 'Ready Stock in Kanpur');
      if (subtitle !== banner.subtitle) await tx.update(banners).set({ subtitle }).where(eq(banners.id, banner.id));
    }

    await tx.update(products).set({ warehouseLocation: 'Kanpur, UP' }).where(inArray(products.warehouseLocation, SAMPLE_WAREHOUSES));
    await tx
      .update(reviews)
      .set({ companyOrRole: 'Customer' })
      .where(and(eq(reviews.companyOrRole, 'Verified Customer'), eq(reviews.isVerifiedSample, false)));

    await tx.insert(siteSettings).values({ key: KEY, value: {} });
  });
}
