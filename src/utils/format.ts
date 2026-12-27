export function formatINR(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

/** A product's price for one unit, or null when it has none (price 0) and is sold by quotation only. */
export function unitPrice(
  product: { sellingPriceInr: number },
  variant?: { priceDeltaInr: number } | null,
): number | null {
  // Variant prices are stored as a difference from the product price, so without that price they mean nothing.
  if (!(product.sellingPriceInr > 0)) return null;
  const price = product.sellingPriceInr + (variant?.priceDeltaInr ?? 0);
  return price > 0 ? price : null;
}

export function priceLabel(price: number | null): string {
  return price !== null && price > 0 ? formatINR(price) : 'Price on request';
}

export function calcDiscountPercent(mrp: number, selling: number): number {
  if (!mrp || mrp <= selling) return 0;
  return Math.round(((mrp - selling) / mrp) * 100);
}

export function calcBaseAndGst(inclusiveAmount: number, gstRate = 18): { base: number; gst: number } {
  const base = Math.round(inclusiveAmount / (1 + gstRate / 100));
  return { base, gst: inclusiveAmount - base };
}

export function validateGstin(gstin: string): boolean {
  if (!gstin.trim()) return true;
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin.trim().toUpperCase());
}

export function downloadTextFile(filename: string, content: string, mime = 'text/html;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
