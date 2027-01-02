import { and, eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import { products, siteSettings } from './schema.ts';

const KEY = 'old_cranes_hidden';

/** Drafts in the owner's sheet of 2 January 2027 and no longer on machinewalah.in; the MC* cranes replace them. */
const OLD_CRANES = ['IFC-P021', 'IFC-P022', 'IFC-P023', 'IFC-P024'];

/**
 * Weight of a complete crane with its winch, from the old listings of the same sizes: IFC-P021 (53-55 kg frame)
 * and IFC-P023 (800 and 1000 kg). The sheet has no weight, so the frame's or none was used, which is too low for
 * courier rates.
 */
const WEIGHTS = [
  { sku: 'MC500-YL55', from: 55, to: 90 },
  { sku: 'MC800-85', from: 85, to: 110 },
  { sku: 'MC1000', from: 0, to: 110 },
];

/**
 * Hides the old mini cranes, gives their place under "Top Selling Products" to the new one, and fills in weights.
 * Runs once per database, so the admin can show the old cranes again.
 */
export async function hideOldCranes(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, KEY)).limit(1);
    if (done.length > 0) return;

    const old = await tx
      .select({ isFeatured: products.isFeatured })
      .from(products)
      .where(and(inArray(products.sku, OLD_CRANES), eq(products.isActive, true)));
    await tx
      .update(products)
      .set({ isActive: false, isFeatured: false, updatedAt: new Date() })
      .where(inArray(products.sku, OLD_CRANES));
    if (old.some((p) => p.isFeatured)) {
      await tx.update(products).set({ isFeatured: true }).where(eq(products.sku, 'MC500-OR45'));
    }
    for (const { sku, from, to } of WEIGHTS) {
      await tx.update(products).set({ weightKg: to }).where(and(eq(products.sku, sku), eq(products.weightKg, from)));
    }
    await tx.insert(siteSettings).values({ key: KEY, value: { hidden: OLD_CRANES } });
  });
}
