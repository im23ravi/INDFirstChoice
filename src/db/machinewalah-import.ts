import { eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import { brands, categories, products, reviews, siteSettings, stockAdjustments } from './schema.ts';
import catalog from './machinewalah-products.json' with { type: 'json' };

const IMPORT_KEY = 'machinewalah_import';
const CLEANUP_KEY = 'old_products_removed';

// Old products are the demo ones from seed.ts (MCZ-*) and anything entered
// before the owner asked for the clean-up. Products added later are kept.
const OLD_PRODUCTS_BEFORE = new Date('2026-12-26T07:16:34Z');

// Shown under "Top Selling Products" on the home page; the first machines in the
// "Trending machines" row of machinewalah.in.
const FEATURED_SKUS = ['IFC-P063', 'IFC-P078', 'IFC-P008', 'IFC-P022'];

/**
 * Adds the machinewalah.in catalog (see machinewalah-products.json) to the store.
 *
 * Runs once per database and records that in site_settings, so a product the
 * admin later deletes does not come back on restart. Existing products are
 * matched by SKU and never changed.
 */
export async function importMachinewalahCatalog(): Promise<{ created: number; skipped: number }> {
  return db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, IMPORT_KEY)).limit(1);
    if (done.length > 0) return { created: 0, skipped: catalog.products.length };

    await tx
      .insert(brands)
      .values({
        name: 'IND First Choice',
        slug: 'ind-first-choice',
        country: 'India',
        description: 'Construction machinery, material handling, lifting equipment and power tools.',
      })
      .onConflictDoNothing({ target: brands.slug });
    const [brand] = await tx.select().from(brands).where(eq(brands.slug, 'ind-first-choice')).limit(1);

    const newSubcategories: Record<string, { name: string; slug: string }[]> = catalog.newSubcategories;
    const categoryIds = new Map<string, number>();
    for (const cat of await tx.select().from(categories)) {
      categoryIds.set(cat.slug, cat.id);
      const missing = (newSubcategories[cat.slug] ?? []).filter(
        (sub) => !cat.subcategories.some((existing) => existing.slug === sub.slug),
      );
      if (missing.length > 0) {
        await tx
          .update(categories)
          .set({ subcategories: [...cat.subcategories, ...missing] })
          .where(eq(categories.id, cat.id));
      }
    }

    const existing = await tx.select({ sku: products.sku, slug: products.slug }).from(products);
    const skus = new Set(existing.map((p) => p.sku));
    const slugs = new Set(existing.map((p) => p.slug));

    const rows = catalog.products
      .filter((p) => !skus.has(p.sku))
      .map(({ category, ...p }) => {
        const categoryId = categoryIds.get(category);
        if (categoryId === undefined) throw new Error(`Category "${category}" not found for ${p.sku}`);
        return {
          ...p,
          slug: slugs.has(p.slug) ? `${p.slug}-${p.sku.toLowerCase()}` : p.slug,
          categoryId,
          brandId: brand.id,
          warehouseLocation: 'Kanpur, UP',
          warrantyInfo: 'Warranty as per manufacturer terms.',
          returnPolicyInfo:
            'No returns for change of mind or wrong selection. Damaged, wrong or defective items and missing parts: report within 3 days of delivery with photos.',
          seoTitle: p.name,
          seoDescription: p.shortDescription,
        };
      });
    if (rows.length > 0) await tx.insert(products).values(rows);

    await tx
      .insert(siteSettings)
      .values({ key: IMPORT_KEY, value: { source: catalog.source, capturedOn: catalog.capturedOn, created: rows.length } });

    return { created: rows.length, skipped: catalog.products.length - rows.length };
  });
}

/**
 * Deletes the old products so that only the machinewalah.in catalog remains.
 *
 * Runs once per database, after importMachinewalahCatalog(). The deleted rows,
 * with their reviews and stock adjustments, are kept in site_settings. Orders
 * and quotations hold their own copy of the item details and are not changed.
 */
export async function removeOldProducts(): Promise<{ deleted: number }> {
  return db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, CLEANUP_KEY)).limit(1);
    if (done.length > 0) return { deleted: 0 };

    const catalogSkus = new Set(catalog.products.map((p) => p.sku));
    const all = await tx.select().from(products);
    if (!all.some((p) => catalogSkus.has(p.sku))) {
      throw new Error('machinewalah.in catalog is not imported yet; old products were not removed.');
    }

    const old = all.filter(
      (p) => !catalogSkus.has(p.sku) && (p.sku.startsWith('MCZ-') || p.createdAt < OLD_PRODUCTS_BEFORE),
    );
    const ids = old.map((p) => p.id);
    const backup: Record<string, unknown> = { products: old, reviews: [], stockAdjustments: [] };
    if (ids.length > 0) {
      backup['reviews'] = await tx.delete(reviews).where(inArray(reviews.productId, ids)).returning();
      backup['stockAdjustments'] = await tx
        .delete(stockAdjustments)
        .where(inArray(stockAdjustments.productId, ids))
        .returning();
      await tx.delete(products).where(inArray(products.id, ids));
    }

    if (!all.some((p) => catalogSkus.has(p.sku) && p.isFeatured)) {
      await tx.update(products).set({ isFeatured: true }).where(inArray(products.sku, FEATURED_SKUS));
    }

    await tx.insert(siteSettings).values({ key: CLEANUP_KEY, value: backup });
    return { deleted: ids.length };
  });
}
