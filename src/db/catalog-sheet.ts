import { eq, inArray } from 'drizzle-orm';
import { backupIfDue } from '../lib/backup.ts';
import { RETURN_NOTE } from '../utils/page-text.ts';
import { db } from './index.ts';
import catalog from './machinewalah-products.json' with { type: 'json' };
import { brands, categories, products, siteSettings } from './schema.ts';
import sheet from './sheet-products-2027-01-02.json' with { type: 'json' };

const KEY = 'catalog_sheet_2027_01_02';

/** New names in the sheet. A name the admin changed stays. */
const RENAMED: Record<string, { from: string; to: string }> = {
  'IFC-P078': { from: 'Tamping Rammer', to: 'Tamping Rammer – Electric & Petrol' },
};

interface PreviousPrices {
  sellingPriceInr: number;
  mrpInr: number;
  variants: (typeof products.$inferSelect)['variants'];
}

/**
 * Brings the catalog in line with the owner's product sheet of 2 January 2027.
 *
 * Products and options that are missing are added. The prices and MRPs of the others are set to the sheet's; the
 * ones they had are kept in site_settings. Stock, photos, texts, visibility, orders, and products or options that
 * are not in the sheet are not changed. For the products in machinewalah-products.json, the sheet has the same
 * prices as that file. Runs once per database, so the admin can change everything afterwards.
 */
export async function applyCatalogSheet(): Promise<{ added: number; repriced: number }> {
  const nothing = { added: 0, repriced: 0 };
  const isDone = async (conn: Pick<typeof db, 'select'>) =>
    (await conn.select().from(siteSettings).where(eq(siteSettings.key, KEY)).limit(1)).length > 0;
  if (await isDone(db)) return nothing;
  await backupIfDue(60_000); // the state right before this change

  return db.transaction(async (tx) => {
    if (await isDone(tx)) return nothing;

    await tx
      .insert(brands)
      .values([
        { name: 'IND First Choice', slug: 'ind-first-choice' },
        { name: 'Machine Walah', slug: 'machine-walah', description: 'Construction and lifting machinery.', featured: false },
      ])
      .onConflictDoNothing({ target: brands.slug });
    const allBrands = await tx.select().from(brands);
    const brandId = (slug: string) => allBrands.find((b) => b.slug === slug)!.id;

    const newSubcategories: Record<string, { name: string; slug: string }[]> = sheet.newSubcategories;
    const categoryIds = new Map<string, number>();
    for (const cat of await tx.select().from(categories)) {
      categoryIds.set(cat.slug, cat.id);
      const missing = (newSubcategories[cat.slug] ?? []).filter((sub) => !cat.subcategories.some((s) => s.slug === sub.slug));
      if (missing.length > 0) {
        await tx.update(categories).set({ subcategories: [...cat.subcategories, ...missing] }).where(eq(categories.id, cat.id));
      }
    }

    const wanted = [
      ...catalog.products.map((p) => ({
        ...p,
        brand: 'IND First Choice',
        isActive: !sheet.hiddenInSheet.includes(p.sku),
        seoTitle: p.name,
        seoDescription: p.shortDescription,
      })),
      ...sheet.products,
    ];
    const existing = await tx.select().from(products);
    const bySku = new Map(existing.map((p) => [p.sku, p]));
    const slugs = new Set(existing.map((p) => p.slug));
    const previousPrices: Record<string, PreviousPrices> = {};
    const added: (typeof products.$inferInsert)[] = [];

    for (const { category, brand, ...item } of wanted) {
      const name = RENAMED[item.sku]?.to ?? item.name;
      const current = bySku.get(item.sku);
      if (!current) {
        const categoryId = categoryIds.get(category);
        if (categoryId === undefined) throw new Error(`Category "${category}" not found for ${item.sku}`);
        added.push({
          ...item,
          name,
          slug: slugs.has(item.slug) ? `${item.slug}-${item.sku.toLowerCase()}` : item.slug,
          categoryId,
          brandId: brandId(brand === 'Machine Walah' ? 'machine-walah' : 'ind-first-choice'),
          warrantyInfo: 'Warranty as per manufacturer terms.',
          returnPolicyInfo: RETURN_NOTE,
        });
        continue;
      }
      // 0 means "price on request"; it must not wipe out a price the admin has filled in
      if (item.sellingPriceInr === 0 && current.sellingPriceInr > 0) continue;

      const fromSheet = new Map(item.variants.map((v) => [v.skuSuffix, v]));
      const ids = new Set(current.variants.map((v) => v.id));
      const variants = current.variants.map((v) => {
        const s = fromSheet.get(v.skuSuffix);
        fromSheet.delete(v.skuSuffix);
        if (s) return { ...v, priceDeltaInr: s.priceDeltaInr, mrpInr: s.mrpInr };
        // The admin's own option keeps its price when the product's base price moves
        return { ...v, priceDeltaInr: current.sellingPriceInr + v.priceDeltaInr - item.sellingPriceInr };
      });
      const missing = [...fromSheet.values()].map((v) => ({ ...v, id: ids.has(v.id) ? v.skuSuffix : v.id }));
      const pricesDiffer =
        current.sellingPriceInr !== item.sellingPriceInr ||
        current.mrpInr !== item.mrpInr ||
        variants.some((v, i) => v.priceDeltaInr !== current.variants[i].priceDeltaInr || v.mrpInr !== current.variants[i].mrpInr);
      const renamed = current.name === RENAMED[item.sku]?.from;
      if (!pricesDiffer && missing.length === 0 && !renamed) continue;

      if (pricesDiffer || missing.length > 0) {
        previousPrices[item.sku] = {
          sellingPriceInr: current.sellingPriceInr,
          mrpInr: current.mrpInr,
          variants: current.variants,
        };
      }
      await tx
        .update(products)
        .set({
          ...(renamed ? { name } : {}),
          sellingPriceInr: item.sellingPriceInr,
          mrpInr: item.mrpInr,
          variants: [...variants, ...missing],
          stockAvailable: current.stockAvailable + missing.reduce((sum, v) => sum + v.stock, 0),
          updatedAt: new Date(),
        })
        .where(eq(products.id, current.id));
    }
    if (added.length > 0) await tx.insert(products).values(added);

    await tx
      .insert(siteSettings)
      .values({ key: KEY, value: { source: sheet.source, added: added.map((p) => p.sku), previousPrices } });
    return { added: added.length, repriced: Object.keys(previousPrices).length };
  });
}

const SHOW_KEY = 'drafts_shown_2027_01_02';

/** Drafts of the sheet that the owner chose to sell: they have a photo, a price and stock. */
const SHOWN_DRAFTS = ['IFC-P006', 'MC800-85', 'MC1000'];

/** Shows those drafts on databases that got them hidden. Runs once per database, so the admin can hide them again. */
export async function showChosenDrafts(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, SHOW_KEY)).limit(1);
    if (done.length > 0) return;
    await tx.update(products).set({ isActive: true, updatedAt: new Date() }).where(inArray(products.sku, SHOWN_DRAFTS));
    await tx.insert(siteSettings).values({ key: SHOW_KEY, value: { shown: SHOWN_DRAFTS } });
  });
}
