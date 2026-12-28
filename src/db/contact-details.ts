import { eq } from 'drizzle-orm';
import { DEFAULT_SUPPORT_EMAIL, DEFAULT_SUPPORT_PHONE, DEFAULT_WHATSAPP_NUMBER } from '../utils/contact.ts';
import { db } from './index.ts';
import { cmsPages, siteSettings } from './schema.ts';

const CONTACT_DETAILS_KEY = 'contact_details_updated';
const OLD_PHONE = /(?:\+?91[\s-]?)?98893[\s-]?77305/g;
const OLD_EMAIL = /ravi02552@gmail\.com/gi;

const withNewContact = (text: string) =>
  text.replace(OLD_PHONE, DEFAULT_SUPPORT_PHONE).replace(OLD_EMAIL, DEFAULT_SUPPORT_EMAIL);

/**
 * Replaces the old support number and email in a store set up before they changed.
 *
 * Runs once per database and only touches the old values, so contact details the
 * admin has set to something else are kept.
 */
export async function updateContactDetails(): Promise<void> {
  await db.transaction(async (tx) => {
    const done = await tx.select().from(siteSettings).where(eq(siteSettings.key, CONTACT_DETAILS_KEY)).limit(1);
    if (done.length > 0) return;

    const [config] = await tx.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')).limit(1);
    if (config) {
      const value = { ...config.value };
      for (const key of ['supportPhone', 'supportEmail']) {
        if (typeof value[key] === 'string') value[key] = withNewContact(value[key]);
      }
      const whatsapp = String(value['whatsappNumber'] ?? '').replace(/\D/g, '');
      if (whatsapp.endsWith('9889377305')) value['whatsappNumber'] = DEFAULT_WHATSAPP_NUMBER;
      await tx.update(siteSettings).set({ value, updatedAt: new Date() }).where(eq(siteSettings.id, config.id));
    }

    for (const page of await tx.select().from(cmsPages)) {
      const content = withNewContact(page.content);
      const metaDescription = withNewContact(page.metaDescription);
      if (content !== page.content || metaDescription !== page.metaDescription) {
        await tx.update(cmsPages).set({ content, metaDescription }).where(eq(cmsPages.id, page.id));
      }
    }

    await tx.insert(siteSettings).values({ key: CONTACT_DETAILS_KEY, value: {} });
  });
}
