import { eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import { products, siteSettings } from './schema.ts';

const TOP_SELLING_KEY = 'top_selling_filled';

// Two rows of four on the home page.
const TOP_SELLING_COUNT = 8;

// The next machines in the "Trending machines" row of machinewalah.in, after
// the ones machinewalah-import.ts already features.
const MORE_TOP_SELLING_SKUS = ['IFC-P062', 'IFC-P079', 'IFC-P029', 'IFC-P074'];

/**
 * Fills "Top Selling Products" on the home page up to eight products.
 *
 * Runs once per database, after removeOldProducts(). Products the admin already
 * picked stay, and later changes in the admin panel are kept.
 */
export async function fillTopSelling(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, TOP_SELLING_KEY)).limit(1);
    if (done.length > 0) return;

    const active = await tx
      .select({ id: products.id, sku: products.sku, isFeatured: products.isFeatured })
      .from(products)
      .where(eq(products.isActive, true));
    const missing = Math.max(0, TOP_SELLING_COUNT - active.filter((p) => p.isFeatured).length);
    const added = MORE_TOP_SELLING_SKUS.flatMap((sku) => active.filter((p) => p.sku === sku && !p.isFeatured)).slice(
      0,
      missing,
    );
    if (added.length > 0) {
      await tx
        .update(products)
        .set({ isFeatured: true })
        .where(inArray(products.id, added.map((p) => p.id)));
    }

    await tx.insert(siteSettings).values({ key: TOP_SELLING_KEY, value: { added: added.map((p) => p.sku) } });
  });
}
