import { and, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { categories, siteSettings } from './schema.ts';

const CATEGORY_PHOTOS_KEY = 'category_photos_applied';

const OLD = '/src/assets/images/';
const NEW = '/assets/categories/';
const PHOTOS = [
  { slug: 'power-tools', from: `${OLD}cat_power_tools_1797526951614.jpg`, to: `${NEW}power-tools.webp` },
  { slug: 'construction-machinery', from: `${OLD}cat_construction_machinery_1797526951967.jpg`, to: `${NEW}construction-machinery.webp` },
  { slug: 'material-handling', from: `${OLD}cat_material_handling_1797526952712.jpg`, to: `${NEW}material-handling.webp` },
  { slug: 'winches-and-hoists', from: `${OLD}cat_winches_hoists_1797526952417.jpg`, to: `${NEW}winches-and-hoists.webp` },
  { slug: 'rigging-hardware', from: `${OLD}cat_rigging_generators_1797526952851.jpg`, to: `${NEW}rigging-hardware.webp` },
  { slug: 'additional-categories', from: `${OLD}cat_rigging_generators_1797526952851.jpg`, to: `${NEW}spare-parts.webp` },
];

/**
 * Replaces the stock category pictures with photos of the store's own products.
 *
 * Runs once per database and only touches categories that still have the
 * original picture, so one the admin has chosen is kept.
 */
export async function applyCategoryPhotos(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, CATEGORY_PHOTOS_KEY)).limit(1);
    if (done.length > 0) return;
    for (const { slug, from, to } of PHOTOS) {
      await tx
        .update(categories)
        .set({ imageUrl: to })
        .where(and(eq(categories.slug, slug), eq(categories.imageUrl, from)));
    }
    await tx.insert(siteSettings).values({ key: CATEGORY_PHOTOS_KEY, value: { previous: PHOTOS } });
  });
}
