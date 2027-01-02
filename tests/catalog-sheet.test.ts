import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { useTestDatabase } from './database.ts';

describe('product sheet of 2 January 2027', () => {
  it('adds what is missing and sets prices, once, without touching stock or own products', async () => {
    const dir = fs.mkdtempSync('/tmp/catalog-sheet-');
    process.env['BACKUP_DIR'] = dir;
    await useTestDatabase();
    const { db } = await import('../src/db/index.ts');
    const { categories, products, siteSettings } = await import('../src/db/schema.ts');
    const { importMachinewalahCatalog } = await import('../src/db/machinewalah-import.ts');
    const { applyCatalogSheet, showChosenDrafts } = await import('../src/db/catalog-sheet.ts');
    const get = async (sku: string) => (await db.select().from(products).where(eq(products.sku, sku)))[0];

    const slugs = ['power-tools', 'construction-machinery', 'material-handling', 'winches-and-hoists', 'rigging-hardware', 'additional-categories'];
    await db.insert(categories).values(slugs.map((slug) => ({ name: slug, slug, description: '', imageUrl: '' })) as never);
    await importMachinewalahCatalog();

    // What the admin may have done since: new prices, stock, an own option, own products, a deleted one
    const before = await get('IFC-P078');
    const own = { id: 'own', label: 'Own', skuSuffix: 'OWN', priceDeltaInr: 500, stock: 3 };
    await db
      .update(products)
      .set({
        sellingPriceInr: before.sellingPriceInr + 1000,
        stockAvailable: 7,
        images: ['/own.jpg'],
        variants: [...before.variants.slice(1).map((v) => ({ ...v, stock: 2 })), own],
      })
      .where(eq(products.sku, 'IFC-P078'));
    const { id: _id, ...copy } = before;
    await db.insert(products).values([
      { ...copy, sku: 'OWN-1', slug: 'own-1', sellingPriceInr: 5 },
      { ...copy, sku: 'IFC-CPB', slug: 'own-2', name: 'Priced by admin', sellingPriceInr: 5 },
    ]);
    await db.delete(products).where(eq(products.sku, 'IFC-P001'));
    const untouched = await get('IFC-P022');

    assert.deepEqual(await applyCatalogSheet(), { added: 134, repriced: 1 });

    const after = await get('IFC-P078');
    assert.equal(after.name, 'Tamping Rammer – Electric & Petrol');
    assert.equal(after.sellingPriceInr, before.sellingPriceInr);
    assert.deepEqual(after.images, ['/own.jpg']);
    assert.equal(after.stockAvailable, 7 + before.variants[0].stock);
    assert.equal(after.variants.length, before.variants.length + 1);
    assert.equal(after.variants.find((v) => v.id === 'own')?.priceDeltaInr, 1500);
    assert.equal(after.variants.find((v) => v.skuSuffix === before.variants[1].skuSuffix)?.stock, 2);
    assert.equal((await get('OWN-1')).sellingPriceInr, 5);
    assert.equal((await get('IFC-CPB')).sellingPriceInr, 5);
    assert.ok(await get('IFC-P001'));
    assert.deepEqual(await get('IFC-P022'), untouched);

    const all = await db.select().from(products);
    assert.equal(all.length, 90 + 134 + 1);
    assert.equal(all.some((p) => p.sku.startsWith('TEST')), false);
    assert.equal(all.filter((p) => !p.isActive).length, 41);
    assert.equal(all.filter((p) => p.isActive && p.sellingPriceInr === 0).length, 86); // 87, one was priced above
    for (const p of all.filter((x) => !x.sku.startsWith('OWN'))) {
      assert.ok(p.mrpInr >= p.sellingPriceInr, p.sku);
      if (p.isActive && p.images[0] !== '/own.jpg') assert.ok(p.images.length > 0, p.sku);
      for (const image of p.images.filter((i) => i !== '/own.jpg')) assert.ok(fs.existsSync(`public${image}`), image);
    }

    const [log] = await db.select().from(siteSettings).where(eq(siteSettings.key, 'catalog_sheet_2027_01_02'));
    const previous = (log.value as { previousPrices: Record<string, { sellingPriceInr: number }> }).previousPrices;
    assert.equal(previous['IFC-P078'].sellingPriceInr, before.sellingPriceInr + 1000);

    await db.delete(products).where(eq(products.sku, 'IFC-PPT'));
    assert.deepEqual(await applyCatalogSheet(), { added: 0, repriced: 0 });
    assert.equal(await get('IFC-PPT'), undefined);

    // A database that got the products before their photos were found
    const { addMissingPhotos } = await import('../src/db/missing-photos.ts');
    const setPhotos = (sku: string, images: string[]) => db.update(products).set({ images }).where(eq(products.sku, sku));
    await setPhotos('MW-GF20', []);
    await setPhotos('MC500-EX65', ['/assets/catalog/ifc-mh-mini-crane-65kg.jpg']);
    await setPhotos('MW-PA-500', ['/own.jpg']);
    assert.deepEqual(await addMissingPhotos(), { updated: 2 });
    assert.equal((await get('MW-GF20')).images.length, 5);
    assert.equal((await get('MC500-EX65')).images.length, 2);
    assert.deepEqual((await get('MW-PA-500')).images, ['/own.jpg']);
    await setPhotos('MW-GF20', []);
    assert.deepEqual(await addMissingPhotos(), { updated: 0 });

    // A database that got the chosen drafts hidden; hiding one again later lasts
    const hide = (sku: string) => db.update(products).set({ isActive: false }).where(eq(products.sku, sku));
    await hide('MC1000');
    await showChosenDrafts();
    assert.equal((await get('MC1000')).isActive, true);
    assert.equal((await get('MW-GF20')).isActive, false);
    await hide('MC1000');
    await showChosenDrafts();
    assert.equal((await get('MC1000')).isActive, false);

    // The old cranes give way to the new ones; the admin can show them again
    const { hideOldCranes } = await import('../src/db/old-cranes.ts');
    await db.update(products).set({ isFeatured: true }).where(eq(products.sku, 'IFC-P022'));
    await db.update(products).set({ weightKg: 95 }).where(eq(products.sku, 'MC800-85'));
    await hideOldCranes();
    for (const sku of ['IFC-P021', 'IFC-P022', 'IFC-P023', 'IFC-P024']) assert.equal((await get(sku)).isActive, false);
    assert.equal((await get('IFC-P022')).isFeatured, false);
    assert.equal((await get('MC500-OR45')).isFeatured, true);
    assert.equal((await get('MC1000')).weightKg, 110);
    assert.equal((await get('MC800-85')).weightKg, 95);
    await db.update(products).set({ isActive: true }).where(eq(products.sku, 'IFC-P021'));
    await hideOldCranes();
    assert.equal((await get('IFC-P021')).isActive, true);
    fs.rmSync(dir, { recursive: true });
  });
});
