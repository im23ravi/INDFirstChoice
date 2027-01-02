import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { cmsPages, siteSettings } from './schema.ts';

const KEY = 'advance_replaces_cod';

/** What the policies said before advance booking, and what they say with it. Texts the admin changed stay. */
const POLICY_TEXTS: Record<string, Array<[string, string]>> = {
  'payment-policy': [['## Cash on Delivery\n{{codTerms}}\n', '## Advance booking\n{{advanceTerms}}\n\n## Cash on Delivery\n{{codTerms}}\n']],
  'terms-conditions': [
    ['- {{codTerms}}\n- Ready stock', '- {{codTerms}}\n- {{advanceTerms}}\n- Ready stock'],
    ['within 24 to 48 hours of order confirmation.', 'within 24 to 48 hours after the payment due before dispatch is received.'],
  ],
  'shipping-policy': [
    ['after the order is confirmed and the payment due at checkout is received', 'after the order is confirmed and the payment due before dispatch is received'],
  ],
};

/**
 * Switches Cash on Delivery off and advance booking on, as the owner chose for this store.
 * Runs once per database, so the admin can change both afterwards.
 */
export async function replaceCodWithAdvance(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, KEY)).limit(1);
    if (done.length > 0) return;

    const [config] = await tx.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')).limit(1);
    if (config) {
      const value = { ...config.value, codEnabled: false, advanceEnabled: true, advancePercent: 30, advanceAboveInr: 10000 };
      await tx.update(siteSettings).set({ value, updatedAt: new Date() }).where(eq(siteSettings.id, config.id));
    }

    for (const [slug, changes] of Object.entries(POLICY_TEXTS)) {
      const [page] = await tx.select().from(cmsPages).where(eq(cmsPages.slug, slug)).limit(1);
      if (!page || page.content.includes('{{advanceTerms}}')) continue;
      const content = changes.reduce((text, [from, to]) => text.replace(from, () => to), page.content);
      if (content !== page.content) {
        await tx.update(cmsPages).set({ content, updatedAt: new Date() }).where(eq(cmsPages.id, page.id));
      }
    }
    await tx.insert(siteSettings).values({ key: KEY, value: {} });
  });
}
