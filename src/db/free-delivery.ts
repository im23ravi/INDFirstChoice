import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { cmsPages, siteSettings } from './schema.ts';

const FREE_DELIVERY_KEY = 'free_delivery_applied';

/**
 * Turns on free delivery for every order in a store set up before it was the default.
 *
 * Runs once per database, so a threshold the admin sets later is kept.
 */
export async function makeDeliveryFree(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, FREE_DELIVERY_KEY)).limit(1);
    if (done.length > 0) return;

    const [config] = await tx.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')).limit(1);
    if (config) {
      await tx
        .update(siteSettings)
        .set({ value: { ...config.value, freeShippingThresholdInr: 0 }, updatedAt: new Date() })
        .where(eq(siteSettings.id, config.id));
    }

    const [policy] = await tx.select().from(cmsPages).where(eq(cmsPages.slug, 'shipping-policy')).limit(1);
    if (policy) {
      const content = policy.content.replace(
        'Serviceability and freight charges are calculated dynamically by destination PIN code.',
        'Delivery is free on all orders. Serviceability is checked by destination PIN code.',
      );
      if (content !== policy.content) {
        await tx.update(cmsPages).set({ content }).where(eq(cmsPages.id, policy.id));
      }
    }

    await tx.insert(siteSettings).values({
      key: FREE_DELIVERY_KEY,
      value: { previousThresholdInr: config?.value['freeShippingThresholdInr'] ?? null },
    });
  });
}
