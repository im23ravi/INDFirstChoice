import type { CartItem, Order, SiteSettings } from '../types.ts';
import { hasAdTags, purchaseEventId, readVisit, type Attribution } from './ads.ts';

/*
 * Meta Pixel, Google Ads and GA4 in the browser. Nothing is loaded from Meta or Google until the owner has
 * entered an id and the visitor has allowed it.
 */

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    fbq?: ((...args: unknown[]) => void) & Record<string, unknown>;
    _fbq?: unknown;
  }
}

export type AdChoice = 'granted' | 'denied';
const CHOICE_KEY = 'ifc_ads_choice';
const VISIT_KEY = 'ifc_visit_source';
const REPORTED_KEY = 'ifc_reported_order';
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode: nothing is remembered
  }
};

export function adChoice(): AdChoice | null {
  const saved = read(CHOICE_KEY);
  return saved === 'granted' || saved === 'denied' ? saved : null;
}

// ---------- Where the visitor came from ----------

// Click ids identify one person's ad click, so they are saved only after the visitor agrees
let clickIds: Pick<Attribution, 'gclid' | 'fbclid'> = {};

function savedVisit(): Attribution | null {
  try {
    const visit = JSON.parse(read(VISIT_KEY) || 'null') as Attribution | null;
    return visit?.at && Date.now() - Date.parse(visit.at) < REMEMBER_MS ? visit : null;
  } catch {
    return null;
  }
}

/** Call once when the site opens, before its address changes. */
export function rememberVisit() {
  if (/^\/(admin|payment-return)/.test(window.location.pathname)) return;
  const found = readVisit(window.location.href, document.referrer, new Date());
  if (!found || (!found.paid && savedVisit())) return;
  const { gclid, fbclid, ...visit } = found.visit;
  clickIds = { ...(gclid ? { gclid } : {}), ...(fbclid ? { fbclid } : {}) };
  write(VISIT_KEY, JSON.stringify(adChoice() === 'granted' ? { ...visit, ...clickIds } : visit));
}

const cookie = (name: string) => document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1];

/** Sent along with an order or enquiry. */
export function currentAttribution(): Attribution {
  const { gclid, fbclid, ...visit } = savedVisit() ?? {};
  if (!on || adChoice() !== 'granted') return { ...visit, consent: false };
  const fbc = cookie('_fbc') || (fbclid && visit.at ? `fb.1.${Date.parse(visit.at)}.${fbclid}` : undefined);
  return { ...visit, consent: true, gclid, fbclid, fbp: cookie('_fbp'), fbc };
}

// ---------- Tags ----------

let on: SiteSettings | null = null; // the ids in use; null while tracking is off
let started = false;
let waiting: Array<() => void> = []; // what happened before the visitor chose

function addScript(src: string) {
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  document.head.appendChild(script);
}

function start(ids: SiteSettings) {
  started = true;
  const googleIds = [ids.ga4MeasurementId, ids.googleAdsConversionId].filter(Boolean) as string[];
  if (googleIds.length > 0) {
    window.dataLayer = window.dataLayer || [];
    // gtag.js reads the arguments object itself, so a rest parameter does not work here
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
    window.gtag('js', new Date());
    for (const id of googleIds) window.gtag('config', id);
    addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(googleIds[0])}`);
  }
  if (ids.metaPixelId) {
    const queue: unknown[] = [];
    const fbq = function fbq(...args: unknown[]) {
      const self = fbq as unknown as { callMethod?: (...a: unknown[]) => void };
      if (self.callMethod) self.callMethod(...args);
      else queue.push(args);
    } as unknown as NonNullable<Window['fbq']>;
    Object.assign(fbq, { push: fbq, loaded: true, version: '2.0', queue });
    window.fbq = fbq;
    window._fbq = fbq;
    fbq('init', ids.metaPixelId);
    fbq('track', 'PageView');
    addScript('https://connect.facebook.net/en_US/fbevents.js');
  }
  // Later page views are reported by both tags themselves when the address changes
}

/** Starts the tags if an id is set and the visitor has agreed. Safe to call again. */
export function setUpTracking(settings: SiteSettings, allowedHere: boolean) {
  on = allowedHere && hasAdTags(settings) ? settings : null;
  if (!on) {
    waiting = [];
    return;
  }
  if (!started && adChoice() === 'granted') start(on);
}

export function chooseAds(choice: AdChoice) {
  write(CHOICE_KEY, choice);
  if (choice === 'granted') {
    const visit = savedVisit();
    if (visit) write(VISIT_KEY, JSON.stringify({ ...visit, ...clickIds }));
    if (on && !started) start(on);
    for (const send of waiting) send();
    waiting = [];
    return;
  }
  waiting = [];
  const visit = savedVisit();
  if (visit) write(VISIT_KEY, JSON.stringify({ ...visit, gclid: undefined, fbclid: undefined }));
  for (const name of document.cookie.split('; ').map((c) => c.split('=')[0])) {
    if (!/^(_ga|_gcl|_fbp|_fbc)/.test(name)) continue;
    const host = window.location.hostname;
    const domains = ['', ...host.split('.').map((_, i, parts) => `; domain=.${parts.slice(i).join('.')}`)];
    for (const domain of domains) document.cookie = `${name}=; path=/; max-age=0${domain}`;
  }
  // A loaded tag can only be stopped by loading the page again
  if (started) window.location.reload();
}

function whenAllowed(send: () => void) {
  if (!on) return;
  const choice = adChoice();
  if (choice === 'granted') send();
  else if (choice === null && waiting.length < 20) waiting.push(send);
}

interface Item {
  sku: string;
  name: string;
  unitPriceInr: number;
  qty: number;
}

const googleItems = (items: Item[]) =>
  items.map((i) => ({
    id: i.sku,
    item_id: i.sku,
    item_name: i.name,
    price: i.unitPriceInr,
    quantity: i.qty,
    google_business_vertical: 'retail',
  }));

const metaItems = (items: Item[]) => ({
  content_type: 'product',
  content_ids: items.map((i) => i.sku),
  contents: items.map((i) => ({ id: i.sku, quantity: i.qty, item_price: i.unitPriceInr })),
});

function report(google: string, meta: string, items: Item[], valueInr: number, extra: { orderNumber?: string } = {}) {
  whenAllowed(() => {
    const money = { value: valueInr, currency: 'INR' };
    window.gtag?.('event', google, {
      ...money,
      items: googleItems(items),
      ...(extra.orderNumber ? { transaction_id: extra.orderNumber } : {}),
    });
    window.fbq?.(
      'track',
      meta,
      { ...money, ...metaItems(items) },
      ...(extra.orderNumber ? [{ eventID: purchaseEventId(extra.orderNumber) }] : []),
    );
  });
}

const total = (items: Item[]) => items.reduce((sum, i) => sum + i.unitPriceInr * i.qty, 0);

export const trackProductView = (item: Item) => report('view_item', 'ViewContent', [item], item.unitPriceInr);
export const trackAddToCart = (item: Item) => report('add_to_cart', 'AddToCart', [item], total([item]));
export const trackCheckout = (cart: CartItem[]) => report('begin_checkout', 'InitiateCheckout', cart, total(cart));

function googleAdsConversion(label: string | undefined, details: Record<string, unknown>) {
  if (on?.googleAdsConversionId && label) {
    window.gtag?.('event', 'conversion', { send_to: `${on.googleAdsConversionId}/${label}`, ...details });
  }
}

/** Each order once, also when its confirmation page is opened again. */
export function trackPurchase(order: Order) {
  if (!on || read(REPORTED_KEY) === order.orderNumber) return;
  write(REPORTED_KEY, order.orderNumber);
  report('purchase', 'Purchase', order.items, order.totalInr, { orderNumber: order.orderNumber });
  whenAllowed(() =>
    googleAdsConversion(on?.googleAdsPurchaseLabel, {
      value: order.totalInr,
      currency: 'INR',
      transaction_id: order.orderNumber,
    }),
  );
}

/** A quotation or callback request. `reference` is its number. */
export function trackLead(reference: string) {
  whenAllowed(() => {
    window.gtag?.('event', 'generate_lead', { currency: 'INR', value: 0 });
    window.fbq?.('track', 'Lead', {}, { eventID: reference });
    googleAdsConversion(on?.googleAdsLeadLabel, { transaction_id: reference });
  });
}

/** Taps on any WhatsApp or phone link in the store. */
export function trackContactClicks(): () => void {
  const onClick = (e: MouseEvent) => {
    if (window.location.pathname.startsWith('/admin')) return;
    const href = (e.target as Element | null)?.closest?.('a')?.getAttribute('href') || '';
    const method = href.startsWith('https://wa.me/') ? 'whatsapp' : href.startsWith('tel:') ? 'phone' : '';
    if (!method) return;
    whenAllowed(() => {
      window.gtag?.('event', 'contact', { method });
      window.fbq?.('track', 'Contact', { method });
    });
  };
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}
