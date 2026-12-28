import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { useTestDatabase } from './database.ts';

test('old contact details are replaced once, and other values are kept', async () => {
  await useTestDatabase();
  const { db } = await import('../src/db/index.ts');
  const { cmsPages, siteSettings } = await import('../src/db/schema.ts');
  const { updateContactDetails } = await import('../src/db/contact-details.ts');
  const config = async () =>
    (await db.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')))[0].value;

  await db.insert(siteSettings).values({
    key: 'business_config',
    value: { supportPhone: '+91 98893 77305', supportEmail: 'ravi02552@gmail.com', whatsappNumber: '919889377305', gstin: 'X' },
  });
  await db.insert(cmsPages).values({
    slug: 'contact-us',
    title: 'Contact',
    content: 'Phone / WhatsApp: +91 98893 77305\nMail: ravi02552@gmail.com\nCall 9889377305',
  });

  await updateContactDetails();
  assert.deepEqual(await config(), {
    supportPhone: '+91 79914 45004',
    supportEmail: 'info@indfirstchoice.com',
    whatsappNumber: '917991445004',
    gstin: 'X',
  });
  const [page] = await db.select().from(cmsPages);
  assert.equal(page.content, 'Phone / WhatsApp: +91 79914 45004\nMail: info@indfirstchoice.com\nCall +91 79914 45004');

  // A later change by the admin stays
  await db.update(siteSettings).set({ value: { supportPhone: '9889377305' } }).where(eq(siteSettings.key, 'business_config'));
  await updateContactDetails();
  assert.deepEqual(await config(), { supportPhone: '9889377305' });
});
