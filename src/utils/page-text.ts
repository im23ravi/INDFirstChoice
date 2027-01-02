import type { SiteSettings } from '../types.ts';
import { advanceRule } from './advance.ts';
import { DEFAULT_SUPPORT_EMAIL, DEFAULT_SUPPORT_PHONE } from './contact.ts';

/*
 * Text of the information pages. The admin writes plain text with a few marks:
 * "## " starts a heading, "- " a list item, and [label](/page) is a link.
 * {{phone}} and the other details below come from the store settings, so they are changed in one place.
 */

/** Shown until the admin saves other ones in Website Settings. */
export const POLICY_CONTACT_DEFAULTS = {
  supportHours: 'Monday to Saturday, 9:00 AM – 7:00 PM IST',
  grievanceOfficerName: 'Vipin Yadav',
  legalAdvisorName: 'Adv. Ashutosh Tiwari',
  legalAdvisorAddress: '116/983, Rawatpur Gaon, Kanpur, Uttar Pradesh 208019, India',
};

type Details = Partial<SiteSettings>;
const inr = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;

function codTerms(s: Details): string {
  const limit = Number(s.codMaxOrderInr ?? 75000);
  if (!s.codEnabled || limit <= 0) {
    return 'Cash on Delivery (COD) is not available. Products are dispatched after the full payment has been verified.';
  }
  return `Cash on Delivery (COD) is available on orders up to ${inr(limit)}, at PIN codes where our delivery partner offers it. You pay 10% of the order value online when you order and the remaining 90% on delivery.`;
}

function advanceTerms(s: Details): string {
  const rule = advanceRule(s);
  if (!rule) return 'Orders are paid in full at checkout, unless another way to pay is offered there.';
  const orders = rule.aboveInr > 0 ? `orders above ${inr(rule.aboveInr)} (including GST)` : 'every order';
  return `For ${orders} you may book with a ${rule.percent}% advance at checkout and pay the remaining ${100 - rule.percent}% before dispatch from My Orders. Products are dispatched only after full payment. You may also pay the full amount at once.${
    rule.aboveInr > 0 ? ` Orders up to ${inr(rule.aboveInr)} are paid in full at checkout.` : ''
  }`;
}

function deliveryCharges(s: Details): string {
  const freeFrom = Number(s.freeShippingThresholdInr ?? 0);
  return freeFrom > 0
    ? `Standard delivery to serviceable PIN codes is free on orders of ${inr(freeFrom)} or more. For smaller orders the delivery charge is shown before you pay.`
    : 'Standard delivery to serviceable PIN codes is included in the product price: there is no separate shipping charge.';
}

/** Every detail that can be used in a page, with what the admin sees next to it. */
export const PAGE_DETAILS: Record<string, { label: string; value: (s: Details) => string }> = {
  phone: { label: 'Support phone', value: (s) => s.supportPhone ?? DEFAULT_SUPPORT_PHONE },
  email: { label: 'Support email', value: (s) => s.supportEmail ?? DEFAULT_SUPPORT_EMAIL },
  hours: { label: 'Support hours', value: (s) => s.supportHours ?? POLICY_CONTACT_DEFAULTS.supportHours },
  address: { label: 'Business address', value: (s) => s.warehouseAddress ?? '' },
  legalName: { label: 'Legal business name', value: (s) => s.legalName ?? 'IND First Choice' },
  gstin: { label: 'GSTIN', value: (s) => s.gstin ?? '' },
  grievanceOfficer: { label: 'Grievance officer', value: (s) => s.grievanceOfficerName ?? POLICY_CONTACT_DEFAULTS.grievanceOfficerName },
  legalAdvisor: { label: 'Legal advisor', value: (s) => s.legalAdvisorName ?? POLICY_CONTACT_DEFAULTS.legalAdvisorName },
  legalAdvisorAddress: { label: "Legal advisor's address", value: (s) => s.legalAdvisorAddress ?? POLICY_CONTACT_DEFAULTS.legalAdvisorAddress },
  codTerms: { label: 'Cash on Delivery rule', value: codTerms },
  advanceTerms: { label: 'Advance booking rule', value: advanceTerms },
  deliveryCharges: { label: 'Delivery charge rule', value: deliveryCharges },
};

/** Puts the store's details into a page. A list item whose detail is blank is left out. */
export function fillDetails(text: string, settings: Details): string {
  return text
    .split('\n')
    .flatMap((line) => {
      let blank = false;
      const filled = line.replace(/\{\{\s*(\w+)\s*\}\}/g, (mark, name: string) => {
        if (!Object.hasOwn(PAGE_DETAILS, name)) return mark;
        const value = PAGE_DETAILS[name].value(settings).trim();
        if (!value) blank = true;
        return value;
      });
      return blank && line.startsWith('- ') ? [] : [filled];
    })
    .join('\n');
}

export type PageBlock = { type: 'heading' | 'text'; text: string } | { type: 'list'; items: string[] };

export function pageBlocks(text: string): PageBlock[] {
  const blocks: PageBlock[] = [];
  let paragraphOpen = false;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    const last = blocks.at(-1);
    if (!line) {
      paragraphOpen = false;
    } else if (/^#{1,3} /.test(line)) {
      blocks.push({ type: 'heading', text: line.replace(/^#+ +/, '') });
      paragraphOpen = false;
    } else if (/^[-•] /.test(line)) {
      if (last?.type === 'list') last.items.push(line.slice(2).trim());
      else blocks.push({ type: 'list', items: [line.slice(2).trim()] });
      paragraphOpen = false;
    } else if (paragraphOpen && last?.type === 'text') {
      last.text += `\n${line}`;
    } else {
      blocks.push({ type: 'text', text: line });
      paragraphOpen = true;
    }
  }
  return blocks;
}

export type PagePart = { text: string; href?: string };

/** Splits a line into text and links. Only pages of this site, https, mail and phone links are made. */
export function pageParts(text: string): PagePart[] {
  const parts: PagePart[] = [];
  const pattern = /\[([^\]\n]+)\]\((\/(?!\/)[^\s)]*|https:\/\/[^\s)]+)\)|(\+91[\s-]?\d{5}[\s-]?\d{5})(?!\d)|([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g;
  let from = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > from) parts.push({ text: text.slice(from, m.index) });
    if (m[1]) parts.push({ text: m[1], href: m[2] });
    else if (m[3]) parts.push({ text: m[3], href: `tel:${m[3].replace(/[^\d+]/g, '')}` });
    else parts.push({ text: m[4], href: `mailto:${m[4]}` });
    from = m.index + m[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** The page without marks, for search results. */
export const plainPageText = (text: string) =>
  pageBlocks(text)
    .map((b) => (b.type === 'list' ? b.items.join(', ') : b.text))
    .join(' ')
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

/** The policies in the order of the footer. The store links to them, so they can be edited but not deleted. */
export const POLICY_SLUGS = [
  'privacy-policy', 'terms-conditions', 'shipping-policy', 'cancellation-policy',
  'return-policy', 'warranty-policy', 'payment-policy', 'grievance-redressal',
];
const OTHER_BUILT_IN = ['about-us', 'contact-us', 'faq', 'blog-guides'];
export const isBuiltInPage = (slug: string) => POLICY_SLUGS.includes(slug) || OTHER_BUILT_IN.includes(slug);
export const showsUpdateDate = (slug: string) => !OTHER_BUILT_IN.includes(slug);

/** Policies first, then the pages that the admin added. */
export function footerPages<T extends { slug: string }>(pages: T[]): T[] {
  return [
    ...POLICY_SLUGS.flatMap((slug) => pages.filter((p) => p.slug === slug)),
    ...pages.filter((p) => !isBuiltInPage(p.slug)),
  ];
}

/** Addresses the store already uses for something else. */
const RESERVED_SLUGS = [
  'admin', 'api', 'assets', 'product', 'category', 'brand', 'catalog', 'deals', 'categories', 'brands', 'cart', 'checkout',
  'payment-return', 'account', 'bulk-orders', 'track-order', 'support', 'terms-of-service', 'not-found',
];
export const isReservedSlug = (slug: string) => RESERVED_SLUGS.includes(slug);

export const slugFromTitle = (title: string) =>
  title.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');

/** The short version of the Return & Refund Policy on every product page. */
export const RETURN_NOTE =
  'No returns for change of mind or wrong selection. Damaged, wrong or defective items and missing parts: report within 3 days of delivery with photos.';
