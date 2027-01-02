import type { ProductVariant } from '../types.ts';

/** Where a customer came from. Saved with their order or enquiry. */
export interface Attribution {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  landing?: string;
  at?: string;
  /** True when the customer allowed ad measurement. The fields below are only kept then. */
  consent?: boolean;
  gclid?: string;
  fbclid?: string;
  fbp?: string;
  fbc?: string;
  userAgent?: string;
}

/** The ids the owner enters under Ads & Tracking. They are public: every visitor's browser gets them. */
export const AD_ID_FIELDS = {
  metaPixelId: { label: 'Meta Pixel ID', example: '123456789012345', pattern: /^\d{10,20}$/ },
  metaDomainVerification: { label: 'Meta domain verification code', example: 'abc123def456', pattern: /^[a-zA-Z0-9]{10,80}$/ },
  ga4MeasurementId: { label: 'Google Analytics (GA4) ID', example: 'G-AB12CD34EF', pattern: /^G-[A-Z0-9]{4,15}$/ },
  googleAdsConversionId: { label: 'Google Ads conversion ID', example: 'AW-123456789', pattern: /^AW-\d{6,15}$/ },
  googleAdsPurchaseLabel: { label: 'Google Ads label for purchases', example: 'AbC-D_efGh12', pattern: /^[\w-]{5,60}$/ },
  googleAdsLeadLabel: { label: 'Google Ads label for enquiries', example: 'XyZ-1_abCd34', pattern: /^[\w-]{5,60}$/ },
} as const;
export type AdIdField = keyof typeof AD_ID_FIELDS;
export type AdIds = Partial<Record<AdIdField, string>>;

/** Checks the ids in a settings form. Fields that are not in `body` are left out of the patch. */
export function readAdIds(body: Record<string, unknown>): { patch: AdIds; problem: string } {
  const patch: AdIds = {};
  for (const key of Object.keys(AD_ID_FIELDS) as AdIdField[]) {
    if (!(key in body)) continue;
    const { label, example, pattern } = AD_ID_FIELDS[key];
    let value = String(body[key] ?? '').trim();
    // People often paste the whole meta tag
    if (key === 'metaDomainVerification') value = value.match(/content=["']([^"']+)["']/i)?.[1] ?? value;
    if (key === 'ga4MeasurementId' || key === 'googleAdsConversionId') value = value.toUpperCase();
    if (value && !pattern.test(value)) return { patch: {}, problem: `${label} does not look right. Example: ${example}` };
    patch[key] = value;
  }
  return { patch, problem: '' };
}

export const hasAdTags = (ids: AdIds) => Boolean(ids.metaPixelId || ids.ga4MeasurementId || ids.googleAdsConversionId);

/** The id of one buyable option. The cart, orders, the product feed and the ad tags must all use the same one. */
export function itemSku(product: { sku: string }, variant?: Pick<ProductVariant, 'skuSuffix'> | null): string {
  return variant ? `${product.sku}-${variant.skuSuffix}` : product.sku;
}

/** The browser and the server both report a sale. With the same id, Meta counts it once. */
export const purchaseEventId = (orderNumber: string) => `purchase.${orderNumber}`;

/** For example "google / cpc / mixers-june". */
export function attributionLabel(a: Attribution | null | undefined): string {
  if (!a?.source) return 'Direct / unknown';
  return [a.source, a.medium, a.campaign].filter(Boolean).join(' / ');
}

const OWN_PAYMENT_OR_LOGIN = /(^|\.)(phonepe\.com|razorpay\.com|accounts\.google\.com|firebaseapp\.com)$/;
const SEARCH = /(^|\.)(google|bing|duckduckgo|yahoo)\./;

/**
 * Reads the source of a visit from the address and the page before it.
 * `paid` is true for links with campaign details, which replace what was remembered before.
 */
export function readVisit(href: string, referrer: string, now: Date): { visit: Attribution; paid: boolean } | null {
  const url = new URL(href);
  const q = (name: string) => (url.searchParams.get(name) || '').trim().slice(0, 150);
  const gclid = url.searchParams.get('gclid')?.slice(0, 300) || '';
  const fbclid = url.searchParams.get('fbclid')?.slice(0, 300) || '';
  const googleAd = Boolean(gclid || q('gbraid') || q('wbraid'));
  const base = { landing: url.pathname.slice(0, 200), at: now.toISOString() };

  if (q('utm_source') || googleAd) {
    return {
      paid: true,
      visit: {
        ...base,
        source: (q('utm_source') || 'google').toLowerCase(),
        medium: (q('utm_medium') || (googleAd ? 'cpc' : '')).toLowerCase(),
        campaign: q('utm_campaign') || q('gad_campaignid'),
        content: q('utm_content'),
        term: q('utm_term'),
        ...(gclid ? { gclid } : {}),
        ...(fbclid ? { fbclid } : {}),
      },
    };
  }
  // Facebook adds fbclid to ordinary posts too, so this alone does not prove an ad
  if (fbclid) return { paid: true, visit: { ...base, source: 'facebook', medium: 'social', fbclid } };

  let host = '';
  try {
    host = new URL(referrer).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
  if (host === url.hostname.replace(/^www\./, '') || OWN_PAYMENT_OR_LOGIN.test(host)) return null;
  const search = host.match(SEARCH)?.[2]; // also google.co.in and the like
  return { paid: false, visit: { ...base, source: search ?? host, medium: search ? 'organic' : 'referral' } };
}
