import { and, eq, inArray, like } from 'drizzle-orm';
import { db } from './index.ts';
import { orders, quotations, siteSettings, supportTickets } from './schema.ts';

const SAMPLES_REMOVED_KEY = 'sample_orders_removed';
const TICKET_REMOVED_KEY = 'sample_ticket_removed';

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

/** Deletes the sample support ticket in the same way. It has its own key because it was added later. */
export async function removeSampleTicket(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, TICKET_REMOVED_KEY)).limit(1);
    if (done.length > 0) return;
    const removed = await tx
      .delete(supportTickets)
      .where(and(eq(supportTickets.ticketNumber, 'TKT-2026-901'), like(supportTickets.email, '%@sample-%.example')))
      .returning();
    await tx.insert(siteSettings).values({ key: TICKET_REMOVED_KEY, value: { tickets: removed } });
  });
}
