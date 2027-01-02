import { eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import { products, siteSettings } from './schema.ts';
import sheet from './sheet-products-2027-01-02.json' with { type: 'json' };

const KEY = 'missing_photos_2027_01_02';

/** The photos these products had at first, before the ones from machinewalah.in were added. */
const FIRST_PHOTOS: Record<string, string> = {
  'MC500-EX65': '/assets/catalog/ifc-mh-mini-crane-65kg.jpg',
  'MC800-85': '/assets/catalog/ifc-mh-mini-crane-85kg.jpg',
};

/**
 * Gives products that applyCatalogSheet() added without a photo the ones found for them on machinewalah.in later.
 * Products with photos chosen by the admin are not changed. Runs once per database.
 */
export async function addMissingPhotos(): Promise<{ updated: number }> {
  return db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, KEY)).limit(1);
    if (done.length > 0) return { updated: 0 };

    const photos = new Map(sheet.products.map((p) => [p.sku, p.images as string[]]));
    const rows = await tx
      .select({ id: products.id, sku: products.sku, images: products.images })
      .from(products)
      .where(inArray(products.sku, [...photos.keys()]));
    const updated: string[] = [];
    for (const { id, sku, images } of rows) {
      const found = photos.get(sku)!;
      const unchanged = images.length === 0 || (images.length === 1 && images[0] === FIRST_PHOTOS[sku]);
      if (!unchanged || found.length === 0) continue;
      await tx.update(products).set({ images: found, updatedAt: new Date() }).where(eq(products.id, id));
      updated.push(sku);
    }
    await tx.insert(siteSettings).values({ key: KEY, value: { updated } });
    return { updated: updated.length };
  });
}
