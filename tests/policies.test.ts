import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { useTestDatabase } from './database.ts';
import { POLICY_SLUGS, fillDetails, footerPages, pageBlocks, pageParts, plainPageText } from '../src/utils/page-text.ts';

describe('page text', () => {
  it('follows the store settings', () => {
    assert.equal(fillDetails('Call {{phone}}', { supportPhone: '123' }), 'Call 123');
    assert.match(fillDetails('{{codTerms}}', { codEnabled: true, codMaxOrderInr: 75000 }), /up to ₹75,000.*10%.*90%/);
    assert.match(fillDetails('{{codTerms}}', { codEnabled: false }), /not available/);
    assert.match(fillDetails('{{advanceTerms}}', {}), /above ₹10,000.*30% advance.*remaining 70%/);
    assert.doesNotMatch(fillDetails('{{advanceTerms}}', { advanceEnabled: false }), /%/);
    assert.match(fillDetails('{{deliveryCharges}}', { freeShippingThresholdInr: 5000 }), /₹5,000 or more/);
    assert.equal(fillDetails('- Legal advisor: {{legalAdvisor}}\n{{unknown}} {{constructor}}', { legalAdvisorName: '' }), '{{unknown}} {{constructor}}');
  });

  it('has headings, lists and safe links', () => {
    assert.deepEqual(pageBlocks('## A\none\ntwo\n\nthree\n- x\n- y'), [
      { type: 'heading', text: 'A' },
      { type: 'text', text: 'one\ntwo' },
      { type: 'text', text: 'three' },
      { type: 'list', items: ['x', 'y'] },
    ]);
    assert.deepEqual(pageParts('See [Help](/support), +91 79914 45004 or a@b.com'), [
      { text: 'See ' },
      { text: 'Help', href: '/support' },
      { text: ', ' },
      { text: '+91 79914 45004', href: 'tel:+917991445004' },
      { text: ' or ' },
      { text: 'a@b.com', href: 'mailto:a@b.com' },
    ]);
    for (const unsafe of ['[x](javascript:alert(1))', '[x](//evil.example)']) {
      assert.ok(pageParts(unsafe).every((p) => !p.href));
    }
    assert.equal(plainPageText('## A\n[Help](/support)\n- x\n- y'), 'A Help x, y');
  });
});

describe('store policies', () => {
  it('replace the old ones once and keep what the admin writes later', async () => {
    await useTestDatabase();
    const { db } = await import('../src/db/index.ts');
    const { brands, categories, cmsPages, products } = await import('../src/db/schema.ts');
    const { STORE_POLICIES, replaceStorePolicies } = await import('../src/db/store-policies.ts');
    const page = async (slug: string) => (await db.select().from(cmsPages).where(eq(cmsPages.slug, slug)))[0];

    await db.insert(cmsPages).values([
      { slug: 'return-policy', title: 'Returns', content: 'reported within 7 days' },
      { slug: 'contact-us', title: 'Contact', content: 'Phone: +91 79914 45004\nOur own line' },
    ]);
    const [category] = await db.insert(categories).values({ name: 'C', slug: 'c', description: '', imageUrl: '' } as never).returning();
    const [brand] = await db.insert(brands).values({ name: 'B', slug: 'b', description: '' } as never).returning();
    const product = { name: 'P', modelNumber: 'P', categoryId: category.id, brandId: brand.id, shortDescription: '', description: '', images: [], mrpInr: 1, sellingPriceInr: 1, hsnCode: '1' };
    await db.insert(products).values([
      { ...product, sku: 'old', slug: 'old', returnPolicyInfo: '7-Day replacement for transit damage or manufacturing defects.' },
      { ...product, sku: 'own', slug: 'own', returnPolicyInfo: 'Own rule' },
      { ...product, sku: 'new', slug: 'new' },
    ] as never);

    await replaceStorePolicies();
    for (const slug of POLICY_SLUGS) assert.ok((await page(slug)).content.length > 500, slug);
    assert.match((await page('return-policy')).content, /within 3 calendar days/);
    assert.equal((await page('contact-us')).content, 'Phone: {{phone}}\nOur own line');
    const notes = (await db.select().from(products).orderBy(products.id)).map((p) => p.returnPolicyInfo);
    assert.match(notes[0], /within 3 days/);
    assert.equal(notes[1], 'Own rule');
    assert.equal(notes[2], notes[0]);

    await db.update(cmsPages).set({ content: 'Mine' }).where(eq(cmsPages.slug, 'return-policy'));
    await replaceStorePolicies();
    assert.equal((await page('return-policy')).content, 'Mine');

    // Nothing of the other store is left, every detail exists and every link leads somewhere
    for (const { slug, content } of STORE_POLICIES) {
      const filled = fillDetails(content, { warehouseAddress: 'A', gstin: 'G' });
      assert.doesNotMatch(filled, /machinewalah|73552|\{\{/i, slug);
      for (const block of pageBlocks(content)) {
        for (const line of block.type === 'list' ? block.items : [block.text]) {
          for (const { href } of pageParts(line)) {
            if (!href?.startsWith('/')) continue;
            assert.ok([...POLICY_SLUGS, 'contact-us', 'support', 'track-order', 'bulk-orders'].includes(href.slice(1)), href);
          }
        }
      }
    }
  });

  it('are in the footer with the pages the admin adds', () => {
    const pages = ['faq', 'my-page', 'return-policy', 'privacy-policy'].map((slug) => ({ slug }));
    assert.deepEqual(footerPages(pages).map((p) => p.slug), ['privacy-policy', 'return-policy', 'my-page']);
  });
});
