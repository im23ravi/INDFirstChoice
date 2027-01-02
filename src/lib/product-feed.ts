import type { Product, ProductVariant } from '../types.ts';
import { itemSku } from '../utils/ads.ts';
import { unitPrice } from '../utils/format.ts';

type FeedProduct = Pick<
  Product,
  | 'sku' | 'name' | 'slug' | 'modelNumber' | 'shortDescription' | 'description' | 'images'
  | 'sellingPriceInr' | 'stockAvailable' | 'weightKg' | 'variants'
>;

export interface FeedItem {
  product: FeedProduct;
  brand: string;
  productType: string;
}

/** The option a product page opens with: the asked one, or the first that can be bought. */
export function openingVariant<V extends Pick<ProductVariant, 'id' | 'stock'>>(variants: V[], askedId?: string | null): V | undefined {
  return variants.find((v) => v.id === askedId) ?? variants.find((v) => v.stock > 0) ?? variants[0];
}

/** The price and stock a product page shows for one option. Ads, search results and the page must agree. */
export function offerFor(product: Pick<Product, 'sellingPriceInr' | 'stockAvailable'>, variant?: ProductVariant) {
  return {
    priceInr: unitPrice(product, variant),
    inStock: (variant ? Math.min(variant.stock, product.stockAvailable) : product.stockAvailable) > 0,
  };
}

const escapeXml = (text: string) =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/**
 * The product list for Google Merchant Center. Meta's catalog reads the same file.
 * Every option is its own product, because most of them have their own price.
 *
 * `freeDelivery` is false when the shop charges freight, which depends on the PIN code:
 * the shipping cost then has to be set in Merchant Center.
 */
export function buildProductFeed(
  items: FeedItem[],
  { baseUrl, assetUrl, freeDelivery }: { baseUrl: string; assetUrl: (path: string) => string; freeDelivery: boolean },
): string {
  const entries = items.flatMap(({ product: p, brand, productType }) => {
    const options: Array<ProductVariant | undefined> = p.variants.length > 0 ? p.variants : [undefined];
    const several = options.length > 1;
    return options.flatMap((v) => {
      const { priceInr, inStock } = offerFor(p, v);
      const image = p.images[0];
      if (priceInr === null || !image) return []; // Google refuses products without a price or a photo
      const id = itemSku(p, v);
      const link = `${baseUrl}/product/${encodeURIComponent(p.slug)}${several ? `?variant=${encodeURIComponent(v!.id)}` : ''}`;
      const fields: Array<[string, string]> = [
        ['id', id],
        ['title', (several ? `${p.name} - ${v!.label}` : p.name).slice(0, 150)],
        ['description', (p.description || p.shortDescription || p.name).slice(0, 5000)],
        ['link', link],
        ['image_link', assetUrl(image)],
        ...p.images.slice(1, 11).map((img): [string, string] => ['additional_image_link', assetUrl(img)]),
        ['brand', brand],
        ['mpn', (several ? id : p.modelNumber).slice(0, 70)],
        ['condition', 'new'],
        ['availability', inStock ? 'in_stock' : 'out_of_stock'],
        ['price', `${priceInr}.00 INR`],
        ...(productType ? [['product_type', productType] as [string, string]] : []),
        ...(several ? [['item_group_id', p.sku] as [string, string]] : []),
        ...(p.weightKg > 0 ? [['shipping_weight', `${p.weightKg} kg`] as [string, string]] : []),
      ];
      const shipping = freeDelivery
        ? '\n  <g:shipping><g:country>IN</g:country><g:service>Standard</g:service><g:price>0.00 INR</g:price></g:shipping>'
        : '';
      return `<item>\n${fields.map(([name, value]) => `  <g:${name}>${escapeXml(value)}</g:${name}>`).join('\n')}${shipping}\n</item>`;
    });
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">',
    '<channel>',
    '<title>IND First Choice Product Feed</title>',
    `<link>${escapeXml(baseUrl)}</link>`,
    '<description>Industrial Machinery, Material Handling, Winches &amp; Rigging Hardware across India</description>',
    ...entries,
    '</channel>',
    '</rss>',
  ].join('\n');
}
