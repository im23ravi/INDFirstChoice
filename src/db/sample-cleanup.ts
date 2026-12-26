import { and, eq, inArray, like } from 'drizzle-orm';
import { db } from './index.ts';
import { orders, quotations, siteSettings } from './schema.ts';

const SAMPLES_REMOVED_KEY = 'sample_orders_removed';

/**
 * Deletes the two sample orders and the sample quotation that older versions of
 * seed.ts created. Runs once per database and keeps a copy in site_settings.
 * The sample contact details are checked too, so a real order is never matched.
 */
export async function removeSampleOrders(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, SAMPLES_REMOVED_KEY)).limit(1);
    if (done.length > 0) return;
    const removedOrders = await tx
      .delete(orders)
      .where(and(inArray(orders.orderNumber, ['MCZ-2026-1001', 'MCZ-2026-1002']), like(orders.guestEmail, '%@sample-%.example')))
      .returning();
    const removedQuotations = await tx
      .delete(quotations)
      .where(and(eq(quotations.quoteNumber, 'QT-2026-401'), like(quotations.customerName, '%(Sample RFQ)')))
      .returning();
    await tx
      .insert(siteSettings)
      .values({ key: SAMPLES_REMOVED_KEY, value: { orders: removedOrders, quotations: removedQuotations } });
  });
}
