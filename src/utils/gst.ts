export const GST_STATE_CODES: Record<string, string> = {
  'Jammu and Kashmir': '01',
  'Himachal Pradesh': '02',
  Punjab: '03',
  Chandigarh: '04',
  Uttarakhand: '05',
  Haryana: '06',
  Delhi: '07',
  Rajasthan: '08',
  'Uttar Pradesh': '09',
  Bihar: '10',
  Sikkim: '11',
  'Arunachal Pradesh': '12',
  Nagaland: '13',
  Manipur: '14',
  Mizoram: '15',
  Tripura: '16',
  Meghalaya: '17',
  Assam: '18',
  'West Bengal': '19',
  Jharkhand: '20',
  Odisha: '21',
  Chhattisgarh: '22',
  'Madhya Pradesh': '23',
  Gujarat: '24',
  'Dadra and Nagar Haveli and Daman and Diu': '26',
  Maharashtra: '27',
  Karnataka: '29',
  Goa: '30',
  Lakshadweep: '31',
  Kerala: '32',
  'Tamil Nadu': '33',
  Puducherry: '34',
  'Andaman and Nicobar Islands': '35',
  Telangana: '36',
  'Andhra Pradesh': '37',
  Ladakh: '38',
};

const STATE_ALIASES: Record<string, string> = {
  up: 'Uttar Pradesh',
  mp: 'Madhya Pradesh',
  hp: 'Himachal Pradesh',
  mh: 'Maharashtra',
  hr: 'Haryana',
  dl: 'Delhi',
  newdelhi: 'Delhi',
  nctofdelhi: 'Delhi',
  gj: 'Gujarat',
  ka: 'Karnataka',
  tn: 'Tamil Nadu',
  tamilnadu: 'Tamil Nadu',
  wb: 'West Bengal',
  rj: 'Rajasthan',
  pb: 'Punjab',
  orissa: 'Odisha',
  uttaranchal: 'Uttarakhand',
  jammukashmir: 'Jammu and Kashmir',
  pondicherry: 'Puducherry',
};

const squash = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');

/** Returns the official state name for what the buyer typed, or null when it is not a state. */
export function canonicalState(raw: string): string | null {
  const key = squash(raw || '');
  if (!key) return null;
  return Object.keys(GST_STATE_CODES).find((name) => squash(name) === key) ?? STATE_ALIASES[key] ?? null;
}

export interface TaxableItem {
  unitPriceInr: number;
  qty: number;
  gstRate: number;
}

export interface TaxLine {
  grossInr: number;
  discountInr: number;
  gstRate: number;
  taxable: number;
  gst: number;
  total: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Splits GST-inclusive prices into taxable value and GST at each item's own rate, after sharing out the discount. */
export function computeTaxLines(items: TaxableItem[], discountInr = 0): TaxLine[] {
  const gross = items.reduce((s, i) => s + i.unitPriceInr * i.qty, 0);
  let discountLeft = Math.min(discountInr, gross);
  return items.map((item, idx) => {
    const line = item.unitPriceInr * item.qty;
    const share =
      idx === items.length - 1
        ? discountLeft
        : Math.min(discountLeft, gross > 0 ? Math.round((discountInr * line) / gross) : 0);
    discountLeft -= share;
    const total = line - share;
    // GST is built from two equal halves so CGST and SGST always match.
    const half = round2((total - total / (1 + item.gstRate / 100)) / 2);
    const gst = round2(half * 2);
    return { grossInr: line, discountInr: share, gstRate: item.gstRate, taxable: round2(total - gst), gst, total };
  });
}

/** Whole-rupee GST and taxable totals stored on an order. */
export function computeOrderGst(items: TaxableItem[], discountInr = 0): { gstTotalInr: number; subtotalInr: number } {
  const lines = computeTaxLines(items, discountInr);
  const net = lines.reduce((s, l) => s + l.total, 0);
  const gstTotalInr = Math.round(lines.reduce((s, l) => s + l.gst, 0));
  return { gstTotalInr, subtotalInr: net - gstTotalInr };
}

/** True when goods are delivered in the seller's own state (CGST + SGST); null when the state is not recognised. */
export function isIntraState(sellerGstin: string, deliveryState: string): boolean | null {
  const state = canonicalState(deliveryState);
  const sellerCode = (sellerGstin || '').trim().slice(0, 2);
  if (!state || !/^\d{2}$/.test(sellerCode)) return null;
  return GST_STATE_CODES[state] === sellerCode;
}

