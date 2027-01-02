import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response, type NextFunction } from 'express';
import { and, desc, eq, getTableColumns, gte, ilike, inArray, isNull, like, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  auditLogs,
  banners,
  brands,
  categories,
  cmsPages,
  coupons,
  orders,
  products,
  quotations,
  reviews,
  siteSettings,
  stockAdjustments,
  supportTickets,
  users,
} from './src/db/schema.ts';
import { ensureSeeded } from './src/db/seed.ts';
import { updateContactDetails } from './src/db/contact-details.ts';
import { makeDeliveryFree } from './src/db/free-delivery.ts';
import { removeSampleOrders, removeSampleTicket } from './src/db/sample-cleanup.ts';
import { fillTopSelling } from './src/db/top-selling.ts';
import { applyCategoryPhotos } from './src/db/category-photos.ts';
import { prepareForAds } from './src/db/ads-ready.ts';
import { replaceStorePolicies } from './src/db/store-policies.ts';
import { replaceCodWithAdvance } from './src/db/advance-booking.ts';
import { applyCatalogSheet, showChosenDrafts } from './src/db/catalog-sheet.ts';
import { addMissingPhotos } from './src/db/missing-photos.ts';
import { hideOldCranes } from './src/db/old-cranes.ts';
import { importMachinewalahCatalog, removeOldProducts } from './src/db/machinewalah-import.ts';
import {
  createAdminSessionToken,
  createTwoFactorProof,
  hasPermission,
  isOwnerEmail,
  optionalAuth,
  requireAdmin,
  requireAuth,
  STAFF_ROLES,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { latestCourierEvent, syncDelhiveryTracking, trackingSync } from './src/lib/delhivery-tracking.ts';
import { checkPinServiceability, createDelhiveryShipment, delhiveryBookingEnabled, delhiveryConfigured } from './src/lib/logistics.ts';
import {
  canRefundOnline,
  ensurePaymentCaptured,
  refundRazorpayPayment,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from './src/lib/razorpay.ts';
import { verifyPhonePeWebhook } from './src/lib/phonepe.ts';
import { availableGateways, gatewayMode, paymentMode, phonePeCredentials } from './src/lib/gateways.ts';
import {
  dueOnline,
  partOfRef,
  recordVerifiedPayment,
  refundableAtGateway,
  handlePhonePeEvent,
  openPayment,
  orderByPhonePeRef,
  reconcilePhonePe,
  refundThroughPhonePe,
  resumePayment,
  settlePhonePe,
  settlePhonePeRefund,
  settleSimulatedPhonePe,
} from './src/lib/payments.ts';
import {
  amountReceived,
  assertInStock,
  cancelOrder,
  couponDiscount,
  couponProblem,
  expireUnpaidOrders,
  historyEvent,
  creditNotePatch,
  invoicePatch,
  istDate,
  lockOrder,
  newReference,
  nextSerial,
  pickVariant,
  receiveReturnedGoods,
  redeemCoupon,
  reserveStock,
  shipmentPatch,
  UNPAID_HOLD_MS,
  UserFacingError,
  awaitsPayment,
  countsAsSale,
  reopenOrder,
} from './src/lib/orders.ts';
import {
  emailConfigured,
  notifyOrderCancelled,
  notifyOrderShipped,
  notifyRefunded,
  notifyShop,
  sendEmail,
} from './src/lib/notify.ts';
import {
  beginTwoFactorSetup,
  disableTwoFactor,
  enableTwoFactor,
  OWNER_SUBJECT,
  renewRecoveryCodes,
  resetTwoFactor,
  staffSubject,
  twoFactorStatus,
  twoFactorSubjects,
  useTwoFactorCode,
} from './src/lib/two-factor.ts';
import {
  backupError,
  backupFolder,
  backupIfDue,
  backupPath,
  createBackup,
  listBackups,
  restoreBackup,
  uploadPath,
} from './src/lib/backup.ts';
import { adTagsInUse, campaignReport, conversionsApiReady, noteAdIds, readAttribution, reportLead } from './src/lib/ad-events.ts';
import { buildProductFeed, offerFor, openingVariant } from './src/lib/product-feed.ts';
import { attributionLabel, itemSku, readAdIds, type AdIds } from './src/utils/ads.ts';
import { isProduction, isTestMode } from './src/lib/runtime.ts';
import { advanceSplit } from './src/utils/advance.ts';
import { unitPrice, validateGstin } from './src/utils/format.ts';
import type { ProductVariant } from './src/types.ts';
import { canonicalState, computeOrderGst } from './src/utils/gst.ts';
import { normalizeIndianPhone } from './src/lib/phone.ts';
import { loginChannel, recentDeliveries } from './src/lib/login-code.ts';
import { whatsappSettings } from './src/lib/whatsapp.ts';
import { loginCodeRoutes } from './src/routes/login-code.ts';
import { PasscodeGuard, rateLimit } from './src/middleware/rate-limit.ts';
import { sameOrigin } from './src/middleware/same-origin.ts';
import { apiNotFound, handleError, noStore, securityHeaders } from './src/middleware/security.ts';
import { liveSiteProblems } from './src/lib/startup-check.ts';
import { csvCell, plainCell } from './src/utils/csv.ts';
import { encodeOrderMetaNotes } from './src/utils/challan.ts';
import { DEFAULT_SUPPORT_EMAIL, DEFAULT_SUPPORT_PHONE, DEFAULT_WHATSAPP_NUMBER } from './src/utils/contact.ts';
import { fillDetails, isBuiltInPage, isReservedSlug, plainPageText, slugFromTitle } from './src/utils/page-text.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env['PORT'] || 3000);
// SERVE_BUILT_SITE is for a packaged test copy, which has no Vite but is not production either
const SERVE_BUILT_SITE = isProduction() || process.env['SERVE_BUILT_SITE'] === 'true';

/** Sends a message meant for the user as is, and hides anything unexpected behind `fallback`. */
function sendError(res: Response, err: unknown, fallback: string) {
  if (err instanceof UserFacingError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error(fallback, err);
  res.status(500).json({ error: fallback });
}

function hashPasscode(passcode: string, salt?: string): { hash: string; salt: string } {
  const usedSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, usedSalt, 64).toString('hex');
  return { hash: derived, salt: usedSalt };
}

function verifyScrypt(passcode: string, storedHash: string, storedSalt: string): boolean {
  const derived = crypto.scryptSync(passcode, storedSalt, 64).toString('hex');
  const a = Buffer.from(derived, 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function logAudit(actorEmail: string, action: string, entityType: string, entityId = '', details = '') {
  try {
    await db.insert(auditLogs).values({ actorEmail, action, entityType, entityId, details });
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseCsvLines(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((v) => v.length > 0)) rows.push(row);
  }
  return rows;
}

async function getBusinessConfig() {
  const config = await readBusinessConfig();
  noteAdIds(config as AdIds);
  return config;
}

async function readBusinessConfig() {
  const rows = await db.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')).limit(1);
  return (rows[0]?.value ?? {
    brandName: 'IND First Choice',
    legalName: 'IND First Choice (Group of Talwar Industries)',
    gstin: '09AMYPY1484G2Z1',
    supportEmail: DEFAULT_SUPPORT_EMAIL,
    supportPhone: DEFAULT_SUPPORT_PHONE,
    whatsappNumber: DEFAULT_WHATSAPP_NUMBER,
    warehouseAddress: '166 B, E-2, KVS, Dada Nagar, Kanpur, Uttar Pradesh, 208022',
    codEnabled: false,
    codMaxOrderInr: 75000,
    freeShippingThresholdInr: 0,
    facebookUrl: 'https://www.facebook.com/share/1KFaDpFWap/',
    instagramUrl: 'https://www.instagram.com/indfirstchoice0/',
    youtubeUrl: 'https://www.youtube.com/@indfirstchoice',
  }) as Record<string, unknown>;
}

const gstinField = z
  .string()
  .trim()
  .toUpperCase()
  .refine(validateGstin, 'Enter a valid 15-character GSTIN or leave it blank.')
  .optional()
  .default('');

const addressSchema = z.object({
  id: z.string().optional().transform((v) => v || crypto.randomUUID()),
  label: z.string().min(1).max(40).default('Primary'),
  fullName: z.string().min(2).max(120),
  phone: z.string().min(7).max(24),
  companyName: z.string().max(160).optional().default(''),
  gstin: gstinField,
  line1: z.string().min(3).max(250),
  line2: z.string().max(250).optional().default(''),
  city: z.string().min(2).max(80),
  state: z
    .string()
    .max(80)
    .refine((v) => canonicalState(v) !== null, 'Select a valid Indian state.')
    .transform((v) => canonicalState(v)!),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, 'Valid 6-digit Indian PIN code required'),
});

const orderCreateSchema = z.object({
  guestEmail: z.string().email().optional().or(z.literal('')),
  customerName: z.string().min(2).max(120),
  customerPhone: z.string().min(7).max(24),
  companyName: z.string().max(160).optional().default(''),
  gstin: gstinField,
  billingAddress: addressSchema,
  shippingAddress: addressSchema,
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        variantId: z.string().max(60).optional().default(''),
        qty: z.number().int().min(1).max(500),
      }),
    )
    .min(1)
    .max(100, 'An order can have at most 100 different products.'),
  couponCode: z.string().max(40).optional().default(''),
  paymentMethod: z.enum(['razorpay', 'phonepe', 'cod']),
  advanceGateway: z.enum(['razorpay', 'phonepe']).optional(), // takes the COD advance
  payAdvance: z.boolean().optional().default(false), // book with an advance, pay the rest before dispatch
  notes: z.string().max(500).optional().default(''),
});

/** Email and phone count as proof only when the person signed in with them, since both can be typed into a profile. */
function ownsOrder(req: AuthRequest, ord: typeof orders.$inferSelect): boolean {
  const ctx = req.authCtx!;
  if (ctx.dbUserId && ord.userId === ctx.dbUserId) return true;
  if (ctx.authMethod === 'firebase' && ctx.verifiedEmail) return ord.guestEmail.toLowerCase() === ctx.verifiedEmail;
  if (ctx.authMethod === 'phone_otp' && ctx.phone) return normalizeIndianPhone(ord.customerPhone) === ctx.phone;
  return false;
}

// Everything except the attached file, which is downloaded on its own
const { poAttachmentData: _attachment, ...quotationColumns } = getTableColumns(quotations);

const ORDER_STATUSES = [
  'new', 'confirmed', 'packing', 'ready_to_dispatch', 'shipped', 'in_transit', 'delivered', 'cancelled', 'return_requested', 'returned',
] as const;
const SENT_STATUSES: readonly string[] = ['shipped', 'in_transit', 'delivered', 'return_requested', 'returned'];

async function startServer() {
  const app = express();
  // How many proxies stand in front of the server. Wrong, and every visitor shares one address in the rate limits.
  app.set('trust proxy', Number(process.env['TRUST_PROXY_HOPS'] || 1));

  app.disable('x-powered-by');
  app.use(securityHeaders(SERVE_BUILT_SITE, adTagsInUse));
  app.use(['/api/admin', '/api/account', '/api/auth', '/api/orders', '/api/payments'], noStore);

  // Razorpay webhook requires raw body for HMAC verification
  app.post('/api/webhooks/razorpay', express.raw({ type: 'application/json', limit: '512kb' }), async (req, res) => {
    try {
      const signature = String(req.headers['x-razorpay-signature'] || '');
      const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
      if (!verifyRazorpayWebhookSignature(rawBuf, signature)) {
        res.status(400).json({ error: 'Invalid webhook signature' });
        return;
      }
      const event = JSON.parse(rawBuf.toString('utf8')) as {
        event?: string;
        payload?: { payment?: { entity?: { id?: string; order_id?: string } } };
      };
      const entity = event.payload?.payment?.entity;
      if (event.event === 'payment.captured' && entity?.order_id) {
        const [matched] = await db
          .select()
          .from(orders)
          .where(or(eq(orders.razorpayOrderId, entity.order_id), eq(orders.balancePaymentRef, entity.order_id)))
          .limit(1);
        if (matched && entity.id) await recordVerifiedPayment(matched, partOfRef(matched, entity.order_id), entity.id);
      }
      res.json({ received: true });
    } catch (err) {
      console.error('Razorpay webhook error:', err);
      res.status(500).json({ error: 'Webhook processing error' });
    }
  });

  app.use('/api', sameOrigin);
  app.use(express.json({ limit: '4mb' }));

  app.post('/api/webhooks/phonepe', async (req, res) => {
    if (!verifyPhonePeWebhook(String(req.headers['authorization'] || ''))) {
      res.status(401).json({ error: 'Invalid webhook credentials' });
      return;
    }
    try {
      await handlePhonePeEvent(req.body?.payload ?? {});
      res.json({ received: true });
    } catch (err) {
      console.error('PhonePe webhook error:', err);
      res.status(500).json({ error: 'Webhook processing error' });
    }
  });

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'ind-first-choice-api' });
  });

  // ==================== SEO & FEEDS ====================
  const getBaseUrl = (req: Request) =>
    (/^https?:\/\//.test(process.env['APP_URL'] || '') ? process.env['APP_URL']! : `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

  const toAbsAssetUrl = (base: string, raw: string) => {
    if (!raw) return `${base}/assets/og-ind-first-choice.jpg`;
    if (/^https?:\/\//i.test(raw)) return raw;
    return `${base}${raw.startsWith('/') ? raw : `/${raw}`}`;
  };

  app.get('/robots.txt', (req, res) => {
    const base = getBaseUrl(req);
    res
      .type('text/plain')
      .set('Cache-Control', 'public, max-age=3600')
      .send(
        [
          'User-agent: *',
          'Allow: /',
          'Allow: /api/feeds/',
          'Disallow: /api/',
          'Disallow: /admin',
          'Disallow: /account',
          'Disallow: /checkout',
          'Disallow: /cart',
          'Disallow: /order-confirmation',
          `Sitemap: ${base}/sitemap.xml`,
          '',
        ].join('\n'),
      );
  });

  app.get('/sitemap.xml', async (req, res) => {
    try {
      await ensureSeeded();
      const base = getBaseUrl(req);
      const [allCats, allBrands, allProds, allCms] = await Promise.all([
        db
          .select({ slug: categories.slug, subcategories: categories.subcategories })
          .from(categories)
          .where(eq(categories.isActive, true)),
        db
          .selectDistinct({ slug: brands.slug })
          .from(brands)
          .innerJoin(products, eq(products.brandId, brands.id))
          .where(and(eq(brands.isActive, true), eq(products.isActive, true))),
        db
          .select({ slug: products.slug, name: products.name, images: products.images, updatedAt: products.updatedAt })
          .from(products)
          .where(eq(products.isActive, true)),
        db.select({ slug: cmsPages.slug, updatedAt: cmsPages.updatedAt }).from(cmsPages),
      ]);

      const staticEntries = [
        { path: '', freq: 'daily', priority: '1.0' },
        { path: '/catalog', freq: 'daily', priority: '0.9' },
        { path: '/categories', freq: 'weekly', priority: '0.8' },
        { path: '/brands', freq: 'weekly', priority: '0.8' },
        { path: '/deals', freq: 'daily', priority: '0.8' },
        { path: '/bulk-orders', freq: 'monthly', priority: '0.7' },
        { path: '/track-order', freq: 'monthly', priority: '0.5' },
        { path: '/support', freq: 'monthly', priority: '0.6' },
      ];

      const subcategoryEntries = allCats.flatMap((c) =>
        (c.subcategories || []).map((s) => `<url><loc>${escapeXml(`${base}/category/${c.slug}/${s.slug}`)}</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`),
      );

      const urls = [
        ...staticEntries.map(
          (e) =>
            `<url><loc>${escapeXml(base + e.path)}</loc><changefreq>${e.freq}</changefreq><priority>${e.priority}</priority></url>`,
        ),
        ...allCms.map(
          (c) =>
            `<url><loc>${escapeXml(`${base}/${c.slug}`)}</loc><lastmod>${c.updatedAt.toISOString()}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>`,
        ),
        ...allCats.map(
          (c) =>
            `<url><loc>${escapeXml(`${base}/category/${c.slug}`)}</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>`,
        ),
        ...subcategoryEntries,
        ...allBrands.map(
          (b) =>
            `<url><loc>${escapeXml(`${base}/brand/${b.slug}`)}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`,
        ),
        ...allProds.map((p) => {
          const img = p.images[0] ? toAbsAssetUrl(base, p.images[0]) : '';
          const imgBlock = img
            ? `<image:image><image:loc>${escapeXml(img)}</image:loc><image:title>${escapeXml(p.name)}</image:title></image:image>`
            : '';
          return `<url><loc>${escapeXml(`${base}/product/${p.slug}`)}</loc><lastmod>${p.updatedAt.toISOString()}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority>${imgBlock}</url>`;
        }),
      ];

      res
        .type('application/xml')
        .set('Cache-Control', 'public, max-age=3600')
        .send(
          `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join('\n')}\n</urlset>`,
        );
    } catch (err) {
      console.error('Sitemap error:', err);
      res.status(500).send('Failed to generate sitemap');
    }
  });

  app.get('/api/feeds/google-merchant.xml', async (req, res) => {
    try {
      await ensureSeeded();
      const base = getBaseUrl(req);
      const [allProds, allBrands, allCategories, config] = await Promise.all([
        db.select().from(products).where(eq(products.isActive, true)).orderBy(products.id),
        db.select().from(brands),
        db.select().from(categories),
        getBusinessConfig(),
      ]);
      const brandMap = new Map(allBrands.map((b) => [b.id, b.name]));
      const categoryMap = new Map(allCategories.map((c) => [c.id, c]));
      const feed = buildProductFeed(
        allProds.map((p) => {
          const category = categoryMap.get(p.categoryId);
          const sub = category?.subcategories.find((x) => x.slug === p.subcategorySlug)?.name;
          return {
            product: p,
            brand: brandMap.get(p.brandId) || 'IND First Choice',
            productType: [category?.name, sub].filter(Boolean).join(' > '),
          };
        }),
        {
          baseUrl: base,
          assetUrl: (path) => toAbsAssetUrl(base, path),
          freeDelivery: Number(config['freeShippingThresholdInr'] ?? 0) <= 0,
        },
      );
      res.type('application/xml').send(feed);
    } catch (err) {
      console.error('Merchant feed error:', err);
      res.status(500).json({ error: 'Failed to generate product feed' });
    }
  });

  // ==================== PUBLIC CATALOG & STOREFRONT ====================
  app.get('/api/bootstrap', rateLimit(300, 60_000), async (_req, res) => {
    try {
      await ensureSeeded();
      const [allCategories, allBrands, allProducts, allBanners, allCms, allReviews, config] = await Promise.all([
        db.select().from(categories).where(eq(categories.isActive, true)).orderBy(categories.sortOrder),
        db.select().from(brands).where(eq(brands.isActive, true)).orderBy(brands.name),
        db.select().from(products).where(eq(products.isActive, true)).orderBy(desc(products.isBestSeller), products.id),
        db.select().from(banners).where(eq(banners.isActive, true)).orderBy(banners.sortOrder),
        db.select().from(cmsPages),
        db.select().from(reviews).where(eq(reviews.status, 'approved')).orderBy(desc(reviews.createdAt)),
        getBusinessConfig(),
      ]);

      res.json({
        categories: allCategories,
        // A brand shows up in the store once it has a product on sale.
        brands: allBrands.filter((b) => allProducts.some((p) => p.brandId === b.id)),
        // Cost price and internal stock figures stay on the server.
        products: allProducts.map(
          ({ purchasePriceInr: _p, stockReserved: _r, stockIncoming: _i, stockDamaged: _d, ...pub }) => pub,
        ),
        banners: allBanners,
        cmsPages: allCms,
        reviews: allReviews,
        settings: config,
        adTracking: !isTestMode(), // trial copies must not report visits and sales to Meta or Google
        paymentGateways: availableGateways(),
        loginChannel: loginChannel(),
      });
    } catch (err) {
      console.error('Bootstrap error:', err);
      res.status(500).json({ error: 'Unable to load storefront catalog. Please try again.' });
    }
  });

  app.get('/api/search', rateLimit(240, 60_000), async (req, res) => {
    try {
      await ensureSeeded();
      const q = String(req.query['q'] || '').trim();
      if (!q) {
        res.json({ results: [] });
        return;
      }
      const pattern = `%${q}%`;
      const matched = await db
        .select({
          id: products.id,
          name: products.name,
          slug: products.slug,
          sku: products.sku,
          modelNumber: products.modelNumber,
          sellingPriceInr: products.sellingPriceInr,
          images: products.images,
          categoryId: products.categoryId,
        })
        .from(products)
        .where(
          and(
            eq(products.isActive, true),
            or(
              ilike(products.name, pattern),
              ilike(products.sku, pattern),
              ilike(products.modelNumber, pattern),
              ilike(products.shortDescription, pattern),
            ),
          ),
        )
        .limit(8);
      res.json({ results: matched });
    } catch (err) {
      console.error('Search error:', err);
      res.status(500).json({ error: 'Search failed.' });
    }
  });

  app.get('/api/logistics/serviceability', rateLimit(60, 60_000), async (req, res) => {
    try {
      const pin = String(req.query['pin'] || '');
      const weightKg = Number(req.query['weightKg'] || 15);
      const orderTotal = Number(req.query['orderTotal'] || 10000);
      const config = await getBusinessConfig();
      const freeThreshold = Number(config['freeShippingThresholdInr'] ?? 0);
      const codMaxInr = !config['codEnabled'] ? 0 : Number(config['codMaxOrderInr'] ?? 75000);
      const result = await checkPinServiceability(pin, weightKg, orderTotal, freeThreshold, codMaxInr);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Serviceability check failed';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/coupons/validate', rateLimit(30, 60_000), async (req, res) => {
    try {
      const code = String(req.body?.code || '').trim().toUpperCase();
      const subtotalInr = Number(req.body?.subtotalInr || 0);
      if (!code) {
        res.status(400).json({ error: 'Enter a coupon code.' });
        return;
      }
      const [coupon] = await db.select().from(coupons).where(eq(coupons.code, code)).limit(1);
      const problem = couponProblem(coupon, subtotalInr);
      if (problem) {
        res.status(400).json({ error: problem });
        return;
      }
      res.json({
        code: coupon.code,
        description: coupon.description,
        discountInr: couponDiscount(coupon, subtotalInr),
      });
    } catch (err) {
      console.error('Coupon validation error:', err);
      res.status(500).json({ error: 'Unable to validate coupon.' });
    }
  });

  // ==================== ORDERS & CHECKOUT ====================
  app.post('/api/orders', rateLimit(20, 60_000), optionalAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = orderCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order data' });
        return;
      }
      const data = parsed.data;
      const config = await getBusinessConfig();
      const codEnabled = Boolean(config['codEnabled']);
      const codMax = Number(config['codMaxOrderInr'] ?? 75000);
      const freeThreshold = Number(config['freeShippingThresholdInr'] ?? 0);

      const gateways = availableGateways();
      if (gateways.length === 0) {
        res.status(503).json({ error: 'Online payment is not available right now. Please contact us to place your order.' });
        return;
      }
      if (data.paymentMethod === 'cod' && !codEnabled) {
        res.status(400).json({ error: 'Cash on Delivery is currently disabled.' });
        return;
      }

      const dbItems: Array<{
        productId: number;
        variantId: string;
        sku: string;
        modelNumber: string;
        name: string;
        variantLabel: string;
        qty: number;
        unitPriceInr: number;
        gstRate: number;
        hsnCode: string;
        imageUrl: string;
        weightKg: number;
      }> = [];

      let grossTotalInr = 0;
      let totalWeightKg = 0;

      const catalog = new Map<number, typeof products.$inferSelect>();
      for (const reqItem of data.items) {
        const prodRows = await db.select().from(products).where(eq(products.id, reqItem.productId)).limit(1);
        if (prodRows.length === 0 || !prodRows[0].isActive) {
          res.status(404).json({ error: `Product #${reqItem.productId} not found.` });
          return;
        }
        const prod = prodRows[0];
        catalog.set(prod.id, prod);
        const variant = pickVariant(prod, reqItem.variantId);
        const unitInclusivePrice = unitPrice(prod, variant);
        if (unitInclusivePrice === null) {
          throw new UserFacingError(`${prod.name} is sold on quotation only. Remove it from the cart and ask us for a price.`);
        }
        grossTotalInr += unitInclusivePrice * reqItem.qty;
        totalWeightKg += (prod.weightKg || 10) * reqItem.qty;
        dbItems.push({
          productId: prod.id,
          variantId: variant?.id || '',
          sku: variant ? `${prod.sku}-${variant.skuSuffix}` : prod.sku,
          modelNumber: prod.modelNumber,
          name: prod.name,
          variantLabel: variant?.label || 'Standard',
          qty: reqItem.qty,
          unitPriceInr: unitInclusivePrice,
          gstRate: prod.gstRate,
          hsnCode: prod.hsnCode,
          imageUrl: prod.images[0] || '',
          weightKg: prod.weightKg || 10,
        });
      }

      for (const item of dbItems) {
        const prod = catalog.get(item.productId)!;
        assertInStock(prod, prod.variants.find((v) => v.id === item.variantId), item);
      }

      // Coupon calculation
      let discountInr = 0;
      let appliedCoupon = '';
      if (data.couponCode.trim()) {
        const code = data.couponCode.trim().toUpperCase();
        const [coupon] = await db.select().from(coupons).where(eq(coupons.code, code)).limit(1);
        const problem = couponProblem(coupon, grossTotalInr);
        if (problem) {
          res.status(400).json({ error: problem });
          return;
        }
        discountInr = couponDiscount(coupon, grossTotalInr);
        appliedCoupon = coupon.code;
      }

      const netInclusive = Math.max(0, grossTotalInr - discountInr);
      const pinCheck = await checkPinServiceability(
        data.shippingAddress.pincode,
        totalWeightKg,
        netInclusive,
        freeThreshold,
      );
      const shippingInr = pinCheck.shippingInr;
      const totalInr = netInclusive + shippingInr;

      if (data.paymentMethod === 'cod' && totalInr > codMax) {
        res.status(400).json({
          error: `COD is supported up to ₹${codMax.toLocaleString('en-IN')}. Please select online payment or Request Bulk Quote.`,
        });
        return;
      }

      // Back-calculate taxable subtotal and GST breakdown (prices are GST-inclusive)
      const { gstTotalInr, subtotalInr } = computeOrderGst(dbItems, discountInr);

      const orderNumber = newReference('IFC');

      const isCod = data.paymentMethod === 'cod';
      const split = data.payAdvance && !isCod ? advanceSplit(config, totalInr) : null;
      if (data.payAdvance && !isCod && !split) {
        throw new UserFacingError('This order has to be paid in full. Please reload the page and choose full payment.');
      }
      const codAdvanceInr = isCod ? Math.round(totalInr * 0.1) : (split?.advanceInr ?? totalInr);
      const codBalanceInr = totalInr - codAdvanceInr;

      const gateway = data.paymentMethod === 'cod' ? (data.advanceGateway ?? gateways[0]) : data.paymentMethod;
      const { ref, paymentUrl, payment } = await openPayment(gateway, {
        orderNumber,
        amountInr: codAdvanceInr,
        holdEndsAt: Date.now() + UNPAID_HOLD_MS,
        baseUrl: getBaseUrl(req),
      });

      const created = await db.transaction(async (tx) => {
        await reserveStock(tx, dbItems);
        if (appliedCoupon) await redeemCoupon(tx, appliedCoupon);
        return tx
        .insert(orders)
        .values({
          orderNumber,
          userId: req.authCtx?.dbUserId || null,
          guestEmail: data.guestEmail || req.authCtx?.email || '',
          customerName: data.customerName,
          customerPhone: data.customerPhone,
          companyName: data.companyName,
          gstin: data.gstin.toUpperCase(),
          billingAddress: data.billingAddress,
          shippingAddress: data.shippingAddress,
          items: dbItems.map(({ weightKg: _w, ...rest }) => rest),
          subtotalInr,
          discountInr,
          couponCode: appliedCoupon,
          gstTotalInr,
          shippingInr,
          totalInr,
          advancePaidInr: 0,
          codBalanceInr,
          paymentMethod: data.paymentMethod,
          paymentStatus: isCod ? 'cod_advance_pending' : 'pending',
          paymentGateway: gateway,
          razorpayOrderId: ref,
          paymentUrl,
          orderStatus: 'new',
          courierPartner: pinCheck.carrier,
          trackingHistory: [
            historyEvent(
              isCod ? 'Order Created (10% COD Advance Pending)' : 'Order Created',
              `${data.shippingAddress.city}, ${data.shippingAddress.state}`,
              isCod
                ? `Awaiting mandatory 10% COD advance payment (₹${codAdvanceInr.toLocaleString('en-IN')}). Remaining ₹${codBalanceInr.toLocaleString('en-IN')} payable on delivery.`
                : split
                  ? `Awaiting the ${split.percent}% advance (₹${codAdvanceInr.toLocaleString('en-IN')}). Remaining ₹${codBalanceInr.toLocaleString('en-IN')} to be paid before dispatch.`
                  : 'Order initialized. Awaiting online payment verification.',
            ),
          ],
          notes: data.notes,
          attribution: readAttribution(req.body?.attribution, req.get('user-agent')),
        })
        .returning();
      });

      res.status(201).json({
        order: created[0],
        payment,
        codAdvanceInr,
        codBalanceInr,
      });
    } catch (err) {
      sendError(res, err, 'Unable to create order. Please try again.');
    }
  });

  app.post('/api/payments/razorpay/verify', rateLimit(30, 60_000), async (req, res) => {
    try {
      const orderId = Number(req.body?.orderId);
      const paymentId = String(req.body?.razorpayPaymentId || '');
      const signature = String(req.body?.razorpaySignature || '');
      if (!Number.isInteger(orderId) || orderId <= 0 || !paymentId || !signature) {
        res.status(400).json({ error: 'Missing payment verification fields.' });
        return;
      }
      const [existing] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
      const ref = String(req.body?.razorpayOrderId || '');
      // The signature must belong to this order's own Razorpay order, so one payment can't confirm another order.
      if (
        !existing ||
        existing.paymentGateway !== 'razorpay' ||
        !ref ||
        ![existing.razorpayOrderId, existing.balancePaymentRef].includes(ref) ||
        !verifyRazorpayPaymentSignature(ref, paymentId, signature)
      ) {
        res.status(400).json({ error: 'Payment verification failed.' });
        return;
      }
      const part = partOfRef(existing, ref);
      if (!(await ensurePaymentCaptured(paymentId, ref, dueOnline(existing, part)))) {
        res.status(400).json({ error: 'Payment is not completed yet. If money was deducted, it will be confirmed shortly.' });
        return;
      }
      const order = await recordVerifiedPayment(existing, part, paymentId);
      if (order.orderStatus === 'cancelled') {
        res.status(409).json({ error: 'This order was already cancelled or had expired. Your payment will be refunded.' });
        return;
      }
      res.json({ verified: true, order });
    } catch (err) {
      sendError(res, err, 'Payment verification failed. If money was deducted, please contact support.');
    }
  });

  // Called by the page the customer comes back to from PhonePe
  app.post('/api/payments/phonepe/status', rateLimit(120, 60_000), async (req, res) => {
    try {
      const ref = String(req.body?.ref || '');
      const existing = await orderByPhonePeRef(ref);
      if (!existing) throw new UserFacingError('Payment not found.', 404);
      const part = partOfRef(existing, ref);
      const recorded = part === 'balance' ? existing.balancePaymentId : existing.razorpayPaymentId;
      let order = existing;
      let state = 'COMPLETED';
      if (req.body?.simulate === true) order = await settleSimulatedPhonePe(existing, ref);
      else if (!recorded) ({ order, state } = await settlePhonePe(existing, ref));
      if (order.orderStatus === 'cancelled') {
        throw new UserFacingError(
          order.razorpayPaymentId
            ? 'This order was already cancelled or had expired. Your payment will be refunded.'
            : 'This order has expired. Please place it again.',
          409,
        );
      }
      if (state === 'COMPLETED') res.json({ status: 'paid', order });
      else res.json({ status: state === 'PENDING' ? 'pending' : 'failed', orderNumber: order.orderNumber, balance: part === 'balance' });
    } catch (err) {
      sendError(res, err, 'We could not check your payment. If money was deducted, it will be confirmed shortly.');
    }
  });

  app.post('/api/payments/phonepe/retry', rateLimit(20, 60_000), async (req, res) => {
    try {
      const existing = await orderByPhonePeRef(String(req.body?.ref || ''));
      if (!existing) throw new UserFacingError('Payment not found.', 404);
      res.json(await resumePayment(existing, getBaseUrl(req)));
    } catch (err) {
      sendError(res, err, 'Unable to start the payment.');
    }
  });

  // Payment details for an unpaid order, so the customer can try again
  app.get('/api/account/orders/:id/payment', requireAuth, async (req: AuthRequest, res) => {
    try {
      const [ord] = await db.select().from(orders).where(eq(orders.id, Number(req.params['id']))).limit(1);
      if (!ord || !ownsOrder(req, ord)) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      res.json(await resumePayment(ord, getBaseUrl(req)));
    } catch (err) {
      sendError(res, err, 'Unable to load payment details.');
    }
  });

  app.get('/api/orders/track/:orderNumber', rateLimit(30, 60_000), async (req, res) => {
    try {
      const ordNum = String(req.params['orderNumber'] || '').trim().toUpperCase();
      if (!ordNum) {
        res.status(400).json({ error: 'Order number is required.' });
        return;
      }
      const rows = await db.select().from(orders).where(eq(orders.orderNumber, ordNum)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: `No order found matching ${ordNum}.` });
        return;
      }
      const ord = rows[0];
      res.json({
        orderNumber: ord.orderNumber,
        orderStatus: ord.orderStatus,
        courierStatus: ['shipped', 'in_transit'].includes(ord.orderStatus) ? (latestCourierEvent(ord.trackingHistory)?.status ?? '') : '',
        paymentStatus: ord.paymentStatus,
        courierPartner: ord.courierPartner,
        awbNumber: ord.awbNumber,
        lrnNumber: ord.lrnNumber,
        city: ord.shippingAddress.city,
        state: ord.shippingAddress.state,
        trackingHistory: ord.trackingHistory,
        createdAt: ord.createdAt,
        totalInr: ord.totalInr,
        itemsCount: ord.items.reduce((acc, i) => acc + i.qty, 0),
      });
    } catch (err) {
      console.error('Track order error:', err);
      res.status(500).json({ error: 'Unable to fetch tracking details.' });
    }
  });

  // ==================== B2B QUOTATIONS, REVIEWS, TICKETS, NEWSLETTER ====================
  app.post('/api/quotations', rateLimit(15, 60_000), optionalAuth, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        customerName: z.string().min(2).max(120),
        companyName: z.string().min(2).max(160),
        phone: z.string().min(7).max(24),
        email: z.string().email(),
        gstin: gstinField,
        deliveryLocation: z.string().min(2).max(160),
        productRequirements: z.string().min(4).max(2000),
        requestedQuantity: z.number().int().min(1).max(10000),
        additionalNotes: z.string().max(2000).optional().default(''),
        poAttachmentName: z.string().max(200).optional().default(''),
        poAttachmentData: z
          .string()
          .max(3_600_000, 'File must be smaller than 2.5 MB.')
          .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'The attached file could not be read.')
          .optional()
          .default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid RFQ data' });
        return;
      }
      const d = parsed.data;
      if (d.poAttachmentName && !/\.(pdf|csv|xlsx?|docx?|jpe?g|png)$/i.test(d.poAttachmentName)) {
        res.status(400).json({ error: 'Attach a PDF, Excel, CSV, Word or image file.' });
        return;
      }
      const quoteNumber = newReference('QT');
      const created = await db
        .insert(quotations)
        .values({
          quoteNumber,
          userId: req.authCtx?.dbUserId || null,
          customerName: d.customerName,
          companyName: d.companyName,
          phone: d.phone,
          email: d.email,
          gstin: d.gstin.toUpperCase(),
          deliveryLocation: d.deliveryLocation,
          productRequirements: d.productRequirements,
          requestedQuantity: d.requestedQuantity,
          additionalNotes: d.additionalNotes,
          poAttachmentName: d.poAttachmentData ? d.poAttachmentName : '',
          poAttachmentData: d.poAttachmentData,
          attribution: readAttribution(req.body?.attribution, req.get('user-agent')),
          status: 'requested',
        })
        .returning();
      void notifyShop(`New quotation request ${quoteNumber}`, [
        `${d.customerName}, ${d.companyName}, ${d.phone}`,
        `${d.productRequirements} (Qty: ${d.requestedQuantity})`,
        `Delivery: ${d.deliveryLocation}`,
      ]);
      reportLead(created[0], '/bulk-orders');
      const { poAttachmentData: _file, ...quotation } = created[0];
      res.status(201).json({ quotation });
    } catch (err) {
      console.error('Quotation submit error:', err);
      res.status(500).json({ error: 'Unable to submit quotation request.' });
    }
  });

  // "Best price / callback" on a product page. Staff see it with the other enquiries.
  app.post('/api/callback-requests', rateLimit(10, 60_000), optionalAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          name: z.string().trim().min(2, 'Enter your name.').max(120),
          phone: z
            .string()
            .max(24)
            .transform((v) => normalizeIndianPhone(v))
            .refine((v) => v !== null, 'Enter a valid 10-digit mobile number.')
            .transform((v) => v!),
          productId: z.number().int().positive(),
          variantId: z.string().max(60).optional().default(''),
          qty: z.number().int().min(1, 'Enter how many you need.').max(10000),
          location: z.string().trim().max(160).optional().default(''),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Please check the details.' });
        return;
      }
      const d = parsed.data;
      const [product] = await db
        .select()
        .from(products)
        .where(and(eq(products.id, d.productId), eq(products.isActive, true)))
        .limit(1);
      if (!product) throw new UserFacingError('Product not found.', 404);
      const variant = product.variants.find((v) => v.id === d.variantId);
      const quoteNumber = newReference('CB');
      const wanted = [product.name, variant?.label, `(${itemSku(product, variant)})`].filter(Boolean).join(' ');
      const [created] = await db
        .insert(quotations)
        .values({
          quoteNumber,
          requestType: 'callback',
          userId: req.authCtx?.dbUserId || null,
          customerName: d.name,
          companyName: '',
          phone: d.phone,
          email: '',
          deliveryLocation: d.location,
          productRequirements: wanted,
          requestedQuantity: d.qty,
          attribution: readAttribution(req.body?.attribution, req.get('user-agent')),
        })
        .returning(quotationColumns);
      void notifyShop(`Callback request ${quoteNumber}: ${d.phone}`, [
        `${d.name}, ${d.phone}`,
        `${wanted} (Qty: ${d.qty})`,
        ...(d.location ? [`Delivery: ${d.location}`] : []),
      ]);
      reportLead(created, `/product/${product.slug}`);
      res.status(201).json({ reference: quoteNumber });
    } catch (err) {
      sendError(res, err, 'Unable to send your request. Please call or WhatsApp us.');
    }
  });

  app.post('/api/products/:id/reviews', rateLimit(10, 60_000), optionalAuth, async (req: AuthRequest, res) => {
    try {
      const productId = Number(req.params['id']);
      const schema = z.object({
        authorName: z.string().min(2).max(80),
        companyOrRole: z.string().max(120).optional().default('Customer'),
        rating: z.number().int().min(1).max(5),
        title: z.string().min(3).max(120),
        comment: z.string().min(5).max(1000),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid review input' });
        return;
      }
      const [product] = Number.isInteger(productId)
        ? await db.select({ id: products.id }).from(products).where(and(eq(products.id, productId), eq(products.isActive, true))).limit(1)
        : [];
      if (!product) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }
      const created = await db
        .insert(reviews)
        .values({
          productId,
          userId: req.authCtx?.dbUserId || null,
          authorName: parsed.data.authorName,
          companyOrRole: parsed.data.companyOrRole,
          rating: parsed.data.rating,
          title: parsed.data.title,
          comment: parsed.data.comment,
          isVerifiedSample: false,
          status: 'pending',
        })
        .returning();
      res.status(201).json({ review: created[0], message: 'Review submitted for moderation.' });
    } catch (err) {
      console.error('Review submit error:', err);
      res.status(500).json({ error: 'Unable to submit review.' });
    }
  });

  app.post('/api/support/tickets', rateLimit(15, 60_000), optionalAuth, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        name: z.string().min(2).max(120),
        email: z.string().email(),
        phone: z.string().max(24).optional().default(''),
        orderNumber: z.string().max(40).optional().default(''),
        subject: z.string().min(3).max(200),
        message: z.string().min(5).max(2000),
        priority: z.enum(['low', 'normal', 'high']).optional().default('normal'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ticket input' });
        return;
      }
      const ticketNumber = newReference('TKT');
      const created = await db
        .insert(supportTickets)
        .values({
          ticketNumber,
          userId: req.authCtx?.dbUserId || null,
          ...parsed.data,
          status: 'open',
        })
        .returning();
      void notifyShop(`New support ticket ${ticketNumber}: ${parsed.data.subject}`, [
        `${parsed.data.name}, ${parsed.data.email}, ${parsed.data.phone}`,
        parsed.data.message,
      ]);
      res.status(201).json({ ticket: created[0] });
    } catch (err) {
      console.error('Support ticket error:', err);
      res.status(500).json({ error: 'Unable to create support ticket.' });
    }
  });

  app.post('/api/newsletter/subscribe', rateLimit(10, 60_000), async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!z.string().email().safeParse(email).success) {
        res.status(400).json({ error: 'Enter a valid email address.' });
        return;
      }
      const existing = await db.select().from(siteSettings).where(eq(siteSettings.key, 'newsletter_subscribers')).limit(1);
      const list = Array.isArray(existing[0]?.value?.['emails']) ? (existing[0].value['emails'] as string[]) : [];
      if (!list.includes(email)) list.push(email);
      await db
        .insert(siteSettings)
        .values({ key: 'newsletter_subscribers', value: { emails: list } })
        .onConflictDoUpdate({
          target: siteSettings.key,
          set: { value: { emails: list }, updatedAt: new Date() },
        });
      res.json({ subscribed: true });
    } catch (err) {
      console.error('Newsletter error:', err);
      res.status(500).json({ error: 'Subscription failed.' });
    }
  });

  // ==================== LOGIN WITH A CODE ON WHATSAPP ====================
  app.post('/api/auth/otp/verify', rateLimit(15, 120_000));
  app.use(loginCodeRoutes());

  // ==================== CUSTOMER ACCOUNT ROUTES ====================
  app.get('/api/account/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (req.authCtx!.isAdminSession) {
        res.json({
          user: {
            id: 0,
            email: req.authCtx!.email,
            phone: '',
            fullName: 'IND First Choice Administrator',
            role: 'admin',
            addresses: [],
            wishlist: [],
            recentlyViewed: [],
          },
          orders: [],
          tickets: [],
          quotations: [],
        });
        return;
      }
      const userId = req.authCtx!.dbUserId;
      // Only the address the person signed in with is proof; both fields can be typed into a profile.
      const userEmail = req.authCtx!.verifiedEmail || '';
      const userPhone = req.authCtx!.authMethod === 'phone_otp' ? (req.authCtx!.phone || '').trim() : '';
      const phoneForms = userPhone ? [userPhone, userPhone.slice(3), `91${userPhone.slice(3)}`, `0${userPhone.slice(3)}`] : [];

      const orderMatchers = [eq(orders.userId, userId)];
      if (userEmail) orderMatchers.push(sql`lower(${orders.guestEmail}) = ${userEmail}`);
      if (userPhone) orderMatchers.push(inArray(orders.customerPhone, phoneForms));

      const ticketMatchers = [eq(supportTickets.userId, userId)];
      if (userEmail) ticketMatchers.push(eq(supportTickets.email, userEmail));
      if (userPhone) ticketMatchers.push(inArray(supportTickets.phone, phoneForms));

      const quoteMatchers = [eq(quotations.userId, userId)];
      if (userEmail) quoteMatchers.push(eq(quotations.email, userEmail));
      if (userPhone) quoteMatchers.push(inArray(quotations.phone, phoneForms));

      const [uRows, myOrders, myTickets, myQuotes] = await Promise.all([
        db.select().from(users).where(eq(users.id, userId)).limit(1),
        db
          .select()
          .from(orders)
          .where(orderMatchers.length > 1 ? or(...orderMatchers) : orderMatchers[0])
          .orderBy(desc(orders.createdAt)),
        db
          .select()
          .from(supportTickets)
          .where(ticketMatchers.length > 1 ? or(...ticketMatchers) : ticketMatchers[0])
          .orderBy(desc(supportTickets.createdAt)),
        db
          .select()
          .from(quotations)
          .where(quoteMatchers.length > 1 ? or(...quoteMatchers) : quoteMatchers[0])
          .orderBy(desc(quotations.createdAt)),
      ]);
      res.json({
        user: uRows[0],
        orders: myOrders,
        tickets: myTickets,
        quotations: myQuotes.map(({ poAttachmentData: _file, ...q }) => q),
      });
    } catch (err) {
      console.error('Account fetch error:', err);
      res.status(500).json({ error: 'Unable to load account details.' });
    }
  });

  app.put('/api/account/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (req.authCtx!.isAdminSession) {
        res.status(400).json({ error: 'Sign in with a user account to save personal profile.' });
        return;
      }
      const schema = z.object({
        fullName: z.string().trim().max(120).default(''),
        email: z.string().trim().max(180).optional(),
        phone: z.string().trim().max(24).default(''),
        companyName: z.string().trim().max(160).default(''),
        gstin: gstinField,
        addresses: z.array(addressSchema).max(10).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data' });
        return;
      }

      const nextEmailRaw = parsed.data.email;
      let emailToUpdate: string | undefined;
      if (nextEmailRaw !== undefined) {
        if (nextEmailRaw === '') {
          emailToUpdate = '';
        } else {
          const emailCheck = z.string().email().safeParse(nextEmailRaw);
          if (!emailCheck.success) {
            res.status(400).json({ error: 'Please enter a valid Email ID.' });
            return;
          }
          emailToUpdate = emailCheck.data.toLowerCase();
        }
      }
      // The admin panel tells people apart by email: the owner is protected by it and the activity log shows it.
      if (req.authCtx!.twoFactorSubject) emailToUpdate = undefined;
      else if (emailToUpdate && isOwnerEmail(emailToUpdate) && emailToUpdate !== req.authCtx!.verifiedEmail) {
        res.status(400).json({ error: 'This Email ID cannot be used here. Please enter your own.' });
        return;
      }

      // Keep login mobile number locked for phone-OTP sessions
      const isPhoneLogin = req.authCtx!.authMethod === 'phone_otp';
      const phoneToSave = isPhoneLogin && req.authCtx!.phone ? req.authCtx!.phone : parsed.data.phone;

      const updated = await db
        .update(users)
        .set({
          fullName: parsed.data.fullName,
          ...(emailToUpdate !== undefined ? { email: emailToUpdate } : {}),
          phone: phoneToSave,
          companyName: parsed.data.companyName,
          gstin: parsed.data.gstin.toUpperCase(),
          ...(parsed.data.addresses ? { addresses: parsed.data.addresses } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, req.authCtx!.dbUserId))
        .returning();
      res.json({ user: updated[0] });
    } catch (err) {
      console.error('Update profile error:', err);
      res.status(500).json({ error: 'Unable to update profile.' });
    }
  });

  app.put('/api/account/wishlist', requireAuth, async (req: AuthRequest, res) => {
    try {
      if (req.authCtx!.isAdminSession) {
        res.json({ wishlist: [] });
        return;
      }
      const wishlist = z.array(z.number().int().positive()).max(100).parse(req.body?.wishlist ?? []);
      const updated = await db
        .update(users)
        .set({ wishlist, updatedAt: new Date() })
        .where(eq(users.id, req.authCtx!.dbUserId))
        .returning();
      res.json({ wishlist: updated[0].wishlist });
    } catch (err) {
      console.error('Wishlist update error:', err);
      res.status(400).json({ error: 'Invalid wishlist data.' });
    }
  });

  app.post('/api/account/orders/:id/request', requireAuth, async (req: AuthRequest, res) => {
    try {
      const orderId = Number(req.params['id']);
      const action = z.enum(['cancel', 'return']).parse(req.body?.action);
      const reason = z.string().min(3).max(500).parse(req.body?.reason);
      const order = await db.transaction(async (tx) => {
        const ord = await lockOrder(tx, orderId);
        if (!ownsOrder(req, ord)) throw new UserFacingError('Order not found.', 404);
        if (action === 'cancel') {
          if (!['new', 'confirmed', 'packing'].includes(ord.orderStatus)) {
            throw new UserFacingError('This order can no longer be cancelled. Please contact support.', 409);
          }
          return cancelOrder(tx, ord, 'Cancelled by Customer', reason);
        }
        if (ord.orderStatus !== 'delivered') {
          throw new UserFacingError('A return can be requested only after delivery.', 409);
        }
        const [updated] = await tx
          .update(orders)
          .set({
            orderStatus: 'return_requested',
            trackingHistory: [...ord.trackingHistory, historyEvent('Return Requested', ord.shippingAddress.city, reason)],
            updatedAt: new Date(),
          })
          .where(eq(orders.id, orderId))
          .returning();
        return updated;
      });
      if (action === 'cancel') notifyOrderCancelled(order);
      else void notifyShop(`Return requested for ${order.orderNumber}`, [order.customerName, order.customerPhone, reason]);
      res.json({ order });
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ error: 'Please enter a reason of at least 3 characters.' });
        return;
      }
      sendError(res, err, 'Unable to update this order. Please try again.');
    }
  });

  // ==================== ADMIN PASSCODE BOOTSTRAP & LOGIN ====================
  app.get('/api/admin/auth-status', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const envPasscode = (process.env['ADMIN_PASSCODE'] || '').trim();
      const credRow = await db.select().from(siteSettings).where(eq(siteSettings.key, 'admin_credential')).limit(1);
      const hasClaimedPasscode = Boolean(credRow[0]?.value?.['hash']);
      const isSignedInAdmin = Boolean(req.authCtx && STAFF_ROLES.includes(req.authCtx.role));
      const subject = req.authCtx?.twoFactorSubject;
      res.json({
        isAdmin: isSignedInAdmin,
        twoFactorRequired: Boolean(req.authCtx?.twoFactorPending),
        twoFactorEnabled: Boolean(subject && (await twoFactorStatus(subject)).enabledAt),
        role: req.authCtx?.role ?? null,
        email: req.authCtx?.email ?? null,
        envConfigured: envPasscode.length > 0,
        permissions: isSignedInAdmin ? (req.authCtx!.role === 'admin' ? ['all'] : req.authCtx!.permissions) : [],
        // On a live server the passcode comes from ADMIN_PASSCODE, so a stranger can't claim the panel first.
        needsFirstRunClaim: isTestMode() && !envPasscode && !hasClaimedPasscode,
        needsServerPasscode: !isTestMode() && !envPasscode && !hasClaimedPasscode,
      });
    } catch (err) {
      console.error('Admin auth status error:', err);
      res.status(500).json({ error: 'Failed to check admin status.' });
    }
  });

  app.post('/api/admin/claim', rateLimit(10, 60_000), async (req, res) => {
    try {
      if (!isTestMode()) {
        res.status(403).json({ error: 'Set ADMIN_PASSCODE in the server environment to enable admin login.' });
        return;
      }
      const envPasscode = (process.env['ADMIN_PASSCODE'] || '').trim();
      if (envPasscode) {
        res.status(409).json({ error: 'Admin passcode is configured via server environment.' });
        return;
      }
      const existing = await db.select().from(siteSettings).where(eq(siteSettings.key, 'admin_credential')).limit(1);
      if (existing[0]?.value?.['hash']) {
        res.status(409).json({ error: 'Admin passcode has already been claimed. Please log in.' });
        return;
      }
      const passcode = z.string().min(6).max(128).parse(req.body?.passcode);
      const { hash, salt } = hashPasscode(passcode);
      await db.insert(siteSettings).values({
        key: 'admin_credential',
        value: { hash, salt, claimedAt: new Date().toISOString() },
      });
      const token = createAdminSessionToken('admin@indfirstchoice.in');
      await logAudit('admin@indfirstchoice.in', 'CLAIM_ADMIN', 'auth', 'bootstrap', 'Initial admin passcode claimed');
      res.json({ token, role: 'admin' });
    } catch (err) {
      console.error('Admin claim error:', err);
      res.status(400).json({ error: 'Provide a passcode of at least 6 characters.' });
    }
  });

  /** The passcode was right. The token opens nothing until the second step is done too, if that is on. */
  const sendAdminSession = async (res: Response) => {
    const { enabledAt } = await twoFactorStatus(OWNER_SUBJECT);
    const token = createAdminSessionToken('admin@indfirstchoice.in');
    res.json({ token, role: 'admin', twoFactorRequired: Boolean(enabledAt) });
  };

  const passcodeGuard = new PasscodeGuard();
  const wrongPasscode = async (req: Request, res: Response) => {
    if (passcodeGuard.isLocked(req.ip)) await logAudit('unknown', 'ADMIN_LOGIN_BLOCKED', 'auth', '', `Too many wrong passcodes from ${req.ip}`);
    res.status(401).json({ error: 'Invalid admin passcode.' });
  };

  app.post('/api/admin/login', async (req, res) => {
    try {
      const passcode = String(req.body?.passcode || '');
      if (!passcode) {
        res.status(400).json({ error: 'Passcode is required.' });
        return;
      }
      const waitMinutes = passcodeGuard.attempt(req.ip);
      if (waitMinutes > 0) {
        res.status(429).json({
          error: `Too many wrong passcodes. Please try again in ${waitMinutes} minute${waitMinutes === 1 ? '' : 's'}, or sign in with Google.`,
        });
        return;
      }
      const envPasscode = (process.env['ADMIN_PASSCODE'] || '').trim();
      if (envPasscode) {
        const a = Buffer.from(passcode);
        const b = Buffer.from(envPasscode);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          await wrongPasscode(req, res);
          return;
        }
        passcodeGuard.succeeded(req.ip);
        await sendAdminSession(res);
        return;
      }

      const credRow = await db.select().from(siteSettings).where(eq(siteSettings.key, 'admin_credential')).limit(1);
      const storedHash = String(credRow[0]?.value?.['hash'] || '');
      const storedSalt = String(credRow[0]?.value?.['salt'] || '');
      if (!storedHash || !storedSalt) {
        res.status(409).json({ error: 'No admin passcode configured yet. Claim initial setup first.' });
        return;
      }
      if (!verifyScrypt(passcode, storedHash, storedSalt)) {
        await wrongPasscode(req, res);
        return;
      }
      passcodeGuard.succeeded(req.ip);
      await sendAdminSession(res);
    } catch (err) {
      console.error('Admin login error:', err);
      res.status(500).json({ error: 'Admin login failed.' });
    }
  });

  // ==================== 2-STEP LOGIN (AUTHENTICATOR APP) ====================
  const codeFrom = (req: Request) => z.string().trim().min(6).max(40).catch('').parse(req.body?.code);

  app.post('/api/admin/2fa/verify', rateLimit(15, 60_000), optionalAuth, async (req: AuthRequest, res) => {
    try {
      const ctx = req.authCtx;
      if (!ctx?.twoFactorPending || !ctx.twoFactorSubject) {
        res.status(401).json({ error: 'Please sign in again.' });
        return;
      }
      const { usedRecovery, recoveryLeft, enabledAt } = await useTwoFactorCode(ctx.twoFactorSubject, codeFrom(req));
      if (usedRecovery) {
        await logAudit(ctx.email || ctx.uid, 'USE_RECOVERY_CODE', 'auth', ctx.twoFactorSubject, `${recoveryLeft} recovery codes left`);
      }
      res.json({ proof: createTwoFactorProof(ctx.twoFactorSubject, enabledAt), usedRecovery, recoveryLeft });
    } catch (err) {
      sendError(res, err, 'Unable to check the code. Please try again.');
    }
  });

  app.get('/api/admin/2fa', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const ctx = req.authCtx!;
      const status = await twoFactorStatus(ctx.twoFactorSubject!);
      let staff: Array<{ id: number; name: string; role: string; enabled: boolean }> = [];
      if (ctx.role === 'admin') {
        const [people, subjects] = await Promise.all([
          db.select().from(users).where(inArray(users.role, [...STAFF_ROLES])).orderBy(users.fullName),
          twoFactorSubjects(),
        ]);
        staff = people
          .filter((u) => !isOwnerEmail(u.email))
          .map((u) => ({
            id: u.id,
            name: u.fullName || u.email || u.phone,
            role: u.role,
            enabled: subjects.has(staffSubject(u.uid)),
          }));
      }
      res.json({ enabled: Boolean(status.enabledAt), recoveryLeft: status.recoveryLeft, staff });
    } catch (err) {
      sendError(res, err, 'Unable to load 2-step login.');
    }
  });

  app.post('/api/admin/2fa/setup', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const ctx = req.authCtx!;
      const account = ctx.twoFactorSubject === OWNER_SUBJECT ? 'Admin' : ctx.email || ctx.phone || 'Staff';
      res.json(await beginTwoFactorSetup(ctx.twoFactorSubject!, account));
    } catch (err) {
      sendError(res, err, 'Unable to start the setup. Please try again.');
    }
  });

  app.post('/api/admin/2fa/enable', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const ctx = req.authCtx!;
      const { codes, enabledAt } = await enableTwoFactor(ctx.twoFactorSubject!, codeFrom(req));
      await logAudit(ctx.email || ctx.uid, 'ENABLE_2FA', 'auth', ctx.twoFactorSubject, '2-step login turned on');
      res.json({ recoveryCodes: codes, proof: createTwoFactorProof(ctx.twoFactorSubject!, enabledAt) });
    } catch (err) {
      sendError(res, err, 'Unable to turn on 2-step login. Please try again.');
    }
  });

  app.post('/api/admin/2fa/recovery-codes', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const ctx = req.authCtx!;
      const codes = await renewRecoveryCodes(ctx.twoFactorSubject!, codeFrom(req));
      await logAudit(ctx.email || ctx.uid, 'RENEW_RECOVERY_CODES', 'auth', ctx.twoFactorSubject, 'New recovery codes made');
      res.json({ recoveryCodes: codes });
    } catch (err) {
      sendError(res, err, 'Unable to make new recovery codes. Please try again.');
    }
  });

  app.post('/api/admin/2fa/disable', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const ctx = req.authCtx!;
      await disableTwoFactor(ctx.twoFactorSubject!, codeFrom(req));
      await logAudit(ctx.email || ctx.uid, 'DISABLE_2FA', 'auth', ctx.twoFactorSubject, '2-step login turned off');
      res.json({ enabled: false });
    } catch (err) {
      sendError(res, err, 'Unable to turn off 2-step login. Please try again.');
    }
  });

  // For a staff member who lost their phone. The owner's own entry can't be reset from here.
  app.post('/api/admin/2fa/reset/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      if (req.authCtx!.role !== 'admin') throw new UserFacingError('Only Admin accounts can reset 2-step login.', 403);
      const id = z.coerce.number().int().positive().catch(0).parse(req.params['id']);
      const [person] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!person || isOwnerEmail(person.email)) throw new UserFacingError('User not found.', 404);
      await resetTwoFactor(staffSubject(person.uid));
      await logAudit(req.authCtx!.email, 'RESET_2FA', 'user', String(id), `2-step login reset for ${person.fullName || person.email || person.phone}`);
      res.json({ reset: true });
    } catch (err) {
      sendError(res, err, 'Unable to reset 2-step login.');
    }
  });

  // ==================== WHATSAPP LOGIN STATUS (full admins only, see mayUseAdminRoute) ====================
  app.get('/api/admin/whatsapp-login', requireAdmin, async (_req, res) => {
    try {
      res.json({ channel: loginChannel(), settings: whatsappSettings(), deliveries: await recentDeliveries() });
    } catch (err) {
      sendError(res, err, 'Unable to load the WhatsApp login status.');
    }
  });

  // ==================== DATABASE BACKUP (full admins only, see mayUseAdminRoute) ====================
  app.get('/api/admin/backups', requireAdmin, (_req, res) => {
    try {
      res.json({ folder: backupFolder(), problem: backupError(), files: listBackups() });
    } catch (err) {
      sendError(res, err, 'Unable to read the backup folder.');
    }
  });

  app.post('/api/admin/backups', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const file = await createBackup('manual');
      await logAudit(req.authCtx!.email, 'CREATE_BACKUP', 'backup', file.name);
      res.status(201).json({ file });
    } catch (err) {
      sendError(res, err, 'The backup could not be made. Check that the disk is not full.');
    }
  });

  app.get('/api/admin/backups/:name', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const file = backupPath(req.params['name'] || '');
      await logAudit(req.authCtx!.email, 'DOWNLOAD_BACKUP', 'backup', path.basename(file));
      res.download(file, path.basename(file), { dotfiles: 'allow' });
    } catch (err) {
      sendError(res, err, 'Unable to download the backup.');
    }
  });

  const restoreAndLog = async (req: AuthRequest, res: Response, file: string, label: string) => {
    const { from, safetyCopy } = await restoreBackup(file);
    await logAudit(req.authCtx!.email, 'RESTORE_BACKUP', 'backup', label, `Data of ${from} restored. Previous data is in ${safetyCopy.name}`);
    res.json({ from, safetyCopy });
  };

  app.post('/api/admin/backups/:name/restore', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const file = backupPath(req.params['name'] || '');
      await restoreAndLog(req, res, file, path.basename(file));
    } catch (err) {
      sendError(res, err, 'The backup could not be restored. Your data was not changed.');
    }
  });

  app.post(
    '/api/admin/backups/upload-restore',
    requireAdmin,
    express.raw({ type: 'application/gzip', limit: '500mb' }),
    async (req: AuthRequest, res) => {
      const file = uploadPath();
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new UserFacingError('Choose a backup file first.');
        await fs.promises.writeFile(file, req.body, { mode: 0o600 });
        await restoreAndLog(req, res, file, 'uploaded file');
      } catch (err) {
        sendError(res, err, 'The backup could not be restored. Your data was not changed.');
      } finally {
        await fs.promises.rm(file, { force: true });
      }
    },
  );

  // ==================== ADMIN PANEL API ROUTES ====================
  app.get('/api/admin/dashboard', requireAdmin, async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const [
        allOrders,
        allProducts,
        allCategories,
        allBrands,
        allQuotes,
        allCoupons,
        allBanners,
        allCms,
        allReviews,
        allTickets,
        allUsers,
        allAdjustments,
        allLogs,
        config,
      ] = await Promise.all([
        db.select().from(orders).orderBy(desc(orders.createdAt)),
        db.select().from(products).orderBy(products.id),
        db.select().from(categories).orderBy(categories.sortOrder),
        db.select().from(brands).orderBy(brands.name),
        db.select(quotationColumns).from(quotations).orderBy(desc(quotations.createdAt)),
        db.select().from(coupons).orderBy(desc(coupons.createdAt)),
        db.select().from(banners).orderBy(banners.sortOrder),
        db.select().from(cmsPages).orderBy(cmsPages.id),
        db.select().from(reviews).orderBy(desc(reviews.createdAt)),
        db.select().from(supportTickets).orderBy(desc(supportTickets.createdAt)),
        db.select().from(users).orderBy(desc(users.createdAt)),
        db.select().from(stockAdjustments).orderBy(desc(stockAdjustments.createdAt)).limit(50),
        db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(60),
        getBusinessConfig(),
      ]);

      const purchaseByProductId = new Map(allProducts.map((p) => [p.id, p.purchasePriceInr]));
      let totalRevenue = 0;
      let totalCost = 0;
      let awaitingPaymentAmount = 0;
      let pendingOrders = 0;
      let deliveredOrders = 0;
      let returnOrders = 0;
      let paidOnlineRevenue = 0;
      let balancePendingAmount = 0; // rest of advance bookings, due before dispatch
      let codPendingAmount = 0;
      let codSettledAmount = 0;

      for (const ord of allOrders) {
        if (awaitsPayment(ord)) awaitingPaymentAmount += ord.totalInr;
        if (countsAsSale(ord)) {
          totalRevenue += ord.totalInr;
          for (const item of ord.items) {
            const cost = purchaseByProductId.get(item.productId) || Math.round(item.unitPriceInr * 0.72);
            totalCost += cost * item.qty;
          }
        }
        if (['new', 'confirmed', 'packing', 'ready_to_dispatch', 'shipped', 'in_transit'].includes(ord.orderStatus)) {
          pendingOrders += 1;
        }
        if (ord.orderStatus === 'delivered') deliveredOrders += 1;
        if (['return_requested', 'returned'].includes(ord.orderStatus)) returnOrders += 1;
        if (ord.paymentStatus === 'paid') paidOnlineRevenue += ord.totalInr;
        if (ord.paymentStatus === 'balance_pending') {
          paidOnlineRevenue += ord.advancePaidInr;
          balancePendingAmount += ord.codBalanceInr;
        }
        if (ord.paymentStatus === 'cod_pending') {
          paidOnlineRevenue += ord.advancePaidInr || 0;
          codPendingAmount += ord.codBalanceInr > 0 ? ord.codBalanceInr : ord.totalInr;
        }
        if (ord.paymentStatus === 'cod_settled') {
          paidOnlineRevenue += ord.advancePaidInr || 0;
          codSettledAmount += ord.codBalanceInr > 0 ? ord.codBalanceInr : ord.totalInr;
        }
      }

      const lowStockProducts = allProducts.filter((p) => p.stockAvailable <= p.lowStockThreshold);

      const can = (permission: string) => hasPermission(req.authCtx!, permission);
      const seesOrders = can('orders');
      const seesCost = can('products');
      res.json({
        kpis: {
          totalSales: seesOrders
            ? allOrders.filter(countsAsSale).reduce((s, o) => s + o.items.reduce((a, b) => a + b.qty, 0), 0)
            : 0,
          totalOrders: seesOrders ? allOrders.length : 0,
          pendingOrders: seesOrders ? pendingOrders : 0,
          deliveredOrders: seesOrders ? deliveredOrders : 0,
          returnOrders: seesOrders ? returnOrders : 0,
          totalRevenue: seesOrders ? totalRevenue : 0,
          awaitingPaymentAmount: seesOrders ? awaitingPaymentAmount : 0,
          grossProfit: seesOrders && seesCost ? Math.max(0, totalRevenue - totalCost) : 0,
          lowStockCount: lowStockProducts.length,
          paidOnlineRevenue: seesOrders ? paidOnlineRevenue : 0,
          balancePendingAmount: seesOrders ? balancePendingAmount : 0,
          codPendingAmount: seesOrders ? codPendingAmount : 0,
          codSettledAmount: seesOrders ? codSettledAmount : 0,
        },
        orders: seesOrders ? allOrders : [],
        products: seesCost ? allProducts : allProducts.map((p) => ({ ...p, purchasePriceInr: 0 })),
        categories: allCategories,
        brands: allBrands,
        quotations: can('quotations') ? allQuotes : [],
        coupons: can('marketing') || seesOrders ? allCoupons : [],
        banners: allBanners,
        cmsPages: allCms,
        reviews: can('support') ? allReviews : [],
        tickets: can('support') ? allTickets : [],
        users: can('customers') ? allUsers : [],
        stockAdjustments: can('inventory') ? allAdjustments : [],
        auditLogs: can('settings') ? allLogs : [],
        settings: config,
        integrations: {
          razorpayConfigured: gatewayMode('razorpay') !== 'simulated',
          phonePeConfigured: phonePeCredentials() !== null,
          razorpayMode: gatewayMode('razorpay'),
          phonePeMode: gatewayMode('phonepe'),
          delhiveryConfigured: delhiveryConfigured(),
          delhiveryTracking: trackingSync(),
          emailConfigured: emailConfigured(),
          delhiveryBookingEnabled: delhiveryBookingEnabled(),
          paymentMode: paymentMode(),
          testMode: isTestMode(),
        },
        backupProblem: req.authCtx!.role === 'admin' ? backupError() : '',
      });
    } catch (err) {
      console.error('Admin dashboard error:', err);
      res.status(500).json({ error: 'Unable to load admin dashboard.' });
    }
  });

  // Products CRUD + Duplicate + Bulk CSV + Bulk Update
  app.post('/api/admin/products', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const b = req.body;
      const slug = (b.slug || b.name || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') + '-' + Math.floor(100 + Math.random() * 899);
      const created = await db
        .insert(products)
        .values({
          sku: String(b.sku).toUpperCase(),
          modelNumber: String(b.modelNumber || b.sku),
          name: String(b.name),
          slug,
          categoryId: Number(b.categoryId),
          subcategorySlug: String(b.subcategorySlug || ''),
          brandId: Number(b.brandId),
          shortDescription: String(b.shortDescription || ''),
          description: String(b.description || ''),
          images: Array.isArray(b.images) && b.images.length > 0 ? b.images : ['/src/assets/images/cat_power_tools_1797526951614.jpg'],
          videoUrl: String(b.videoUrl || ''),
          mrpInr: Number(b.mrpInr),
          sellingPriceInr: Number(b.sellingPriceInr),
          purchasePriceInr: Number(b.purchasePriceInr || 0),
          gstRate: Number(b.gstRate ?? 18),
          hsnCode: String(b.hsnCode || '8467'),
          stockAvailable: b.variants?.length ? variantTotal(b.variants) : Number(b.stockAvailable ?? 10),
          lowStockThreshold: Number(b.lowStockThreshold ?? 5),
          warehouseLocation: String(b.warehouseLocation || 'Kanpur, UP'),
          capacitySpec: String(b.capacitySpec || ''),
          motorPowerSpec: String(b.motorPowerSpec || ''),
          weightKg: Number(b.weightKg ?? 10),
          dimensions: String(b.dimensions || ''),
          warrantyInfo: String(b.warrantyInfo || b.warrantySummary || '12 Months Manufacturer Warranty against manufacturing defects.'),
          variants: Array.isArray(b.variants) ? cleanVariants(b.variants) : [],
          specs: Array.isArray(b.specs) ? b.specs : [],
          features: Array.isArray(b.features) ? b.features : [],
          includedComponents: Array.isArray(b.includedComponents) ? b.includedComponents : [],
          assemblySteps: Array.isArray(b.assemblySteps) ? b.assemblySteps : [],
          isFeatured: Boolean(b.isFeatured),
          isBestSeller: Boolean(b.isBestSeller),
          isNewArrival: Boolean(b.isNewArrival),
          isDeal: Boolean(b.isDeal),
          seoTitle: String(b.seoTitle || b.name),
          seoDescription: String(b.seoDescription || b.shortDescription || ''),
        })
        .returning();
      await logAudit(req.authCtx!.email, 'CREATE_PRODUCT', 'product', String(created[0].id), created[0].sku);
      res.status(201).json({ product: created[0] });
    } catch (err) {
      console.error('Create product error:', err);
      res.status(400).json({ error: 'Unable to create product. Check unique SKU and required fields.' });
    }
  });

  /** Total stock of a product that is sold in variants, which is always the sum of their stock. */
  const cleanVariants = (raw: ProductVariant[]) =>
    raw.map((v) => ({ ...v, stock: Math.max(0, Math.round(Number(v.stock)) || 0) }));
  const variantTotal = (raw: ProductVariant[]) => cleanVariants(raw).reduce((sum, v) => sum + v.stock, 0);

  app.put('/api/admin/products/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const b = req.body;
      const updated = await db
        .update(products)
        .set({
          ...(b.sku !== undefined ? { sku: String(b.sku).toUpperCase() } : {}),
          ...(b.modelNumber !== undefined ? { modelNumber: String(b.modelNumber) } : {}),
          ...(b.name !== undefined ? { name: String(b.name) } : {}),
          ...(b.slug !== undefined && String(b.slug).trim()
            ? {
                slug: String(b.slug)
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/(^-|-$)/g, ''),
              }
            : {}),
          ...(b.categoryId !== undefined ? { categoryId: Number(b.categoryId) } : {}),
          ...(b.subcategorySlug !== undefined ? { subcategorySlug: String(b.subcategorySlug) } : {}),
          ...(b.brandId !== undefined ? { brandId: Number(b.brandId) } : {}),
          ...(b.shortDescription !== undefined ? { shortDescription: String(b.shortDescription) } : {}),
          ...(b.description !== undefined ? { description: String(b.description) } : {}),
          ...(Array.isArray(b.images) ? { images: b.images } : {}),
          ...(b.videoUrl !== undefined ? { videoUrl: String(b.videoUrl) } : {}),
          ...(b.mrpInr !== undefined ? { mrpInr: Number(b.mrpInr) } : {}),
          ...(b.sellingPriceInr !== undefined ? { sellingPriceInr: Number(b.sellingPriceInr) } : {}),
          ...(b.purchasePriceInr !== undefined ? { purchasePriceInr: Number(b.purchasePriceInr) } : {}),
          ...(b.gstRate !== undefined ? { gstRate: Number(b.gstRate) } : {}),
          ...(b.hsnCode !== undefined ? { hsnCode: String(b.hsnCode) } : {}),
          ...(b.variants?.length
            ? { stockAvailable: variantTotal(b.variants) }
            : b.stockAvailable !== undefined
              ? { stockAvailable: Number(b.stockAvailable) }
              : {}),
          ...(b.stockIncoming !== undefined ? { stockIncoming: Number(b.stockIncoming) } : {}),
          ...(b.stockDamaged !== undefined ? { stockDamaged: Number(b.stockDamaged) } : {}),
          ...(b.lowStockThreshold !== undefined ? { lowStockThreshold: Number(b.lowStockThreshold) } : {}),
          ...(b.warehouseLocation !== undefined ? { warehouseLocation: String(b.warehouseLocation) } : {}),
          ...(b.capacitySpec !== undefined ? { capacitySpec: String(b.capacitySpec) } : {}),
          ...(b.motorPowerSpec !== undefined ? { motorPowerSpec: String(b.motorPowerSpec) } : {}),
          ...(b.weightKg !== undefined ? { weightKg: Number(b.weightKg) } : {}),
          ...(b.dimensions !== undefined ? { dimensions: String(b.dimensions) } : {}),
          ...(b.warrantyInfo !== undefined ? { warrantyInfo: String(b.warrantyInfo) } : b.warrantySummary !== undefined ? { warrantyInfo: String(b.warrantySummary) } : {}),
          ...(b.returnPolicyInfo !== undefined ? { returnPolicyInfo: String(b.returnPolicyInfo).trim() } : {}),
          ...(Array.isArray(b.variants) ? { variants: cleanVariants(b.variants) } : {}),
          ...(Array.isArray(b.specs) ? { specs: b.specs } : {}),
          ...(Array.isArray(b.features) ? { features: b.features } : {}),
          ...(Array.isArray(b.includedComponents) ? { includedComponents: b.includedComponents } : {}),
          ...(Array.isArray(b.assemblySteps) ? { assemblySteps: b.assemblySteps } : {}),
          ...(b.isFeatured !== undefined ? { isFeatured: Boolean(b.isFeatured) } : {}),
          ...(b.isBestSeller !== undefined ? { isBestSeller: Boolean(b.isBestSeller) } : {}),
          ...(b.isNewArrival !== undefined ? { isNewArrival: Boolean(b.isNewArrival) } : {}),
          ...(b.isDeal !== undefined ? { isDeal: Boolean(b.isDeal) } : {}),
          ...(b.isActive !== undefined ? { isActive: Boolean(b.isActive) } : {}),
          ...(b.seoTitle !== undefined ? { seoTitle: String(b.seoTitle).trim().slice(0, 120) } : {}),
          ...(b.seoDescription !== undefined ? { seoDescription: String(b.seoDescription).trim().slice(0, 260) } : {}),
          ...(typeof b.slug === 'string' && b.slug.trim()
            ? {
                slug: b.slug
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/^-|-$/g, ''),
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(products.id, id))
        .returning();
      if (updated.length === 0) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }
      await logAudit(req.authCtx!.email, 'UPDATE_PRODUCT', 'product', String(id), updated[0]?.sku || '');
      res.json({ product: updated[0] });
    } catch (err) {
      console.error('Update product error:', err);
      res.status(400).json({ error: 'Unable to update product.' });
    }
  });

  app.post('/api/admin/products/:id/duplicate', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const rows = await db.select().from(products).where(eq(products.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Product not found.' });
        return;
      }
      const orig = rows[0];
      const suffix = Math.floor(100 + Math.random() * 899);
      const created = await db
        .insert(products)
        .values({
          ...orig,
          id: undefined,
          sku: `${orig.sku}-CP${suffix}`,
          slug: `${orig.slug}-copy-${suffix}`,
          name: `${orig.name} (Copy)`,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning();
      await logAudit(req.authCtx!.email, 'DUPLICATE_PRODUCT', 'product', String(created[0].id), created[0].sku);
      res.status(201).json({ product: created[0] });
    } catch (err) {
      console.error('Duplicate product error:', err);
      res.status(500).json({ error: 'Unable to duplicate product.' });
    }
  });

  app.delete('/api/admin/products/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const hard = req.query['hard'] === 'true';
      if (hard) {
        await db.delete(reviews).where(eq(reviews.productId, id));
        await db.delete(stockAdjustments).where(eq(stockAdjustments.productId, id));
        await db.delete(products).where(eq(products.id, id));
        await logAudit(req.authCtx!.email, 'DELETE_PRODUCT', 'product', String(id), 'Permanently deleted product');
      } else {
        await db.update(products).set({ isActive: false, updatedAt: new Date() }).where(eq(products.id, id));
        await logAudit(req.authCtx!.email, 'ARCHIVE_PRODUCT', 'product', String(id), 'Marked inactive');
      }
      res.json({ deleted: true });
    } catch (err) {
      console.error('Delete product error:', err);
      res.status(500).json({ error: 'Unable to delete product.' });
    }
  });

  app.post('/api/admin/products/clear-demo', requireAdmin, async (req: AuthRequest, res) => {
    try {
      if (req.authCtx!.role !== 'admin') {
        res.status(403).json({ error: 'Only Admin accounts can clear the catalog.' });
        return;
      }
      const mode = req.body?.mode === 'all' ? 'all' : 'demo';
      const targetRows =
        mode === 'all'
          ? await db.select({ id: products.id }).from(products)
          : await db.select({ id: products.id }).from(products).where(like(products.sku, 'MCZ-%'));
      const ids = targetRows.map((r) => r.id);
      if (ids.length > 0) {
        await db.delete(reviews).where(inArray(reviews.productId, ids));
        await db.delete(stockAdjustments).where(inArray(stockAdjustments.productId, ids));
        await db.delete(products).where(inArray(products.id, ids));
      }
      await logAudit(
        req.authCtx!.email,
        mode === 'all' ? 'CLEAR_ALL_PRODUCTS' : 'CLEAR_DEMO_PRODUCTS',
        'product',
        '',
        `Deleted ${ids.length} products`,
      );
      res.json({ deletedCount: ids.length });
    } catch (err) {
      console.error('Clear products error:', err);
      res.status(500).json({ error: 'Unable to clear demo products.' });
    }
  });

  app.post('/api/admin/products/bulk-csv', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const csvText = String(req.body?.csvText || '');
      const rows = parseCsvLines(csvText);
      if (rows.length < 2) {
        res.status(400).json({ error: 'CSV must include header row and at least one product row.' });
        return;
      }
      const headers = rows[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
      const [allCats, allBrands] = await Promise.all([db.select().from(categories), db.select().from(brands)]);
      const defaultCatId = allCats[0]?.id || 1;
      const defaultBrandId = allBrands[0]?.id || 1;

      const parseNum = (raw: string | undefined): number | null => {
        if (!raw) return null;
        const cleaned = raw.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
        if (!cleaned) return null;
        const n = Number(cleaned);
        return Number.isFinite(n) ? Math.round(n) : null;
      };

      const parseSafeImageUrls = (raw: string | undefined): string[] => {
        if (!raw) return [];
        return raw
          .split('|')
          .map((u) => u.trim())
          .filter((u) => {
            if (!u) return false;
            if (u.startsWith('/') && !u.startsWith('//')) return true;
            try {
              const parsed = new URL(u);
              return parsed.protocol === 'https:' || parsed.protocol === 'http:';
            } catch {
              return false;
            }
          });
      };

      let created = 0;
      let updated = 0;
      let skipped = 0;
      const errors: string[] = [];

      for (let idx = 0; idx < rows.slice(1).length; idx++) {
        const r = rows[idx + 1];
        const rec = Object.fromEntries(headers.map((h, i) => [h, plainCell((r[i] || '').trim())]));
        const sku = (rec['sku'] || '').toUpperCase();
        const name = rec['name'] || '';
        if (!sku || !name) {
          skipped++;
          if (errors.length < 10) errors.push(`Row ${idx + 2}: missing SKU or name.`);
          continue;
        }

        const cat = allCats.find(
          (c) =>
            (rec['categoryslug'] && c.slug === rec['categoryslug'].toLowerCase()) ||
            (rec['category'] && c.name.toLowerCase() === rec['category'].toLowerCase())
        );
        const br = allBrands.find(
          (b) =>
            (rec['brandslug'] && b.slug === rec['brandslug'].toLowerCase()) ||
            (rec['brand'] && b.name.toLowerCase() === rec['brand'].toLowerCase())
        );

        const mrpNum = parseNum(rec['mrp']);
        const sellingNum = parseNum(rec['sellingprice']);
        const purchaseNum = parseNum(rec['purchaseprice']);
        const gstNum = parseNum(rec['gstrate']);
        const stockNum = parseNum(rec['stock']);
        const parsedImages = parseSafeImageUrls(rec['imageurl'] || rec['images'] || rec['image']);

        const [existing] = await db.select().from(products).where(eq(products.sku, sku)).limit(1);

        if (existing) {
          const patch: Partial<typeof products.$inferInsert> = {
            updatedAt: new Date(),
          };
          if (name) patch.name = name;
          if (rec['model']) patch.modelNumber = rec['model'];
          if (cat) patch.categoryId = cat.id;
          if (rec['subcategoryslug']) patch.subcategorySlug = rec['subcategoryslug'];
          if (br) patch.brandId = br.id;
          if (rec['shortdescription']) patch.shortDescription = rec['shortdescription'];
          if (rec['description']) patch.description = rec['description'];
          if (parsedImages.length > 0) patch.images = parsedImages;
          if (mrpNum !== null && mrpNum > 0) patch.mrpInr = mrpNum;
          if (sellingNum !== null && sellingNum >= 0) patch.sellingPriceInr = sellingNum;
          if (purchaseNum !== null && purchaseNum >= 0) patch.purchasePriceInr = purchaseNum;
          if (gstNum !== null && gstNum >= 0 && gstNum <= 28) patch.gstRate = gstNum;
          if (rec['hsncode']) patch.hsnCode = rec['hsncode'];
          if (stockNum !== null && stockNum >= 0 && stockNum !== existing.stockAvailable) {
            if (existing.variants.length === 0) patch.stockAvailable = stockNum;
            else if (errors.length < 10) {
              errors.push(`Row ${idx + 2}: stock not changed, ${sku} has variants. Set it per variant in Inventory.`);
            }
          }
          if (rec['capacity']) patch.capacitySpec = rec['capacity'];
          if (rec['motorpower']) patch.motorPowerSpec = rec['motorpower'];

          await db.update(products).set(patch).where(eq(products.id, existing.id));
          updated++;
        } else {
          const slugBase = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
          const skuSlug = sku.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
          const slug = `${slugBase}-${skuSlug}`;
          // No price at all means "Price on request", never a made-up price.
          const finalSelling = sellingNum !== null && sellingNum >= 0 ? sellingNum : Math.max(0, mrpNum ?? 0);
          const finalMrp = mrpNum !== null && mrpNum > 0 ? Math.max(mrpNum, finalSelling) : finalSelling;
          const defaultImages = cat?.imageUrl ? [cat.imageUrl] : [];

          await db.insert(products).values({
            sku,
            modelNumber: rec['model'] || sku,
            name,
            slug,
            categoryId: cat?.id ?? defaultCatId,
            subcategorySlug: rec['subcategoryslug'] || '',
            brandId: br?.id ?? defaultBrandId,
            shortDescription: rec['shortdescription'] || name,
            description: rec['description'] || name,
            images: parsedImages.length > 0 ? parsedImages : defaultImages,
            mrpInr: finalMrp,
            sellingPriceInr: finalSelling,
            purchasePriceInr: purchaseNum !== null && purchaseNum >= 0 ? purchaseNum : 0,
            gstRate: gstNum !== null && gstNum >= 0 && gstNum <= 28 ? gstNum : 18,
            hsnCode: rec['hsncode'] || '8467',
            stockAvailable: stockNum !== null && stockNum >= 0 ? stockNum : 0,
            capacitySpec: rec['capacity'] || '',
            motorPowerSpec: rec['motorpower'] || '',
          });
          created++;
        }
      }

      const imported = created + updated;
      await logAudit(
        req.authCtx!.email,
        'BULK_CSV_IMPORT',
        'product',
        '',
        `Created ${created}, updated ${updated}, skipped ${skipped} SKUs`
      );
      res.json({ imported, created, updated, skipped, errors });
    } catch (err) {
      console.error('Bulk CSV error:', err);
      res.status(400).json({ error: 'CSV import failed. Check column formatting.' });
    }
  });

  app.post('/api/admin/products/bulk-update', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const updates = z
        .array(
          z.object({
            id: z.number().int().positive(),
            sellingPriceInr: z.number().int().positive().optional(),
            stockAvailable: z.number().int().min(0).optional(),
          }),
        )
        .parse(req.body?.updates ?? []);

      const withVariants = new Set(
        (await db.select({ id: products.id, variants: products.variants }).from(products))
          .filter((p) => p.variants.length > 0)
          .map((p) => p.id),
      );
      if (updates.some((u) => u.stockAvailable !== undefined && withVariants.has(u.id))) {
        res.status(400).json({ error: 'Set stock per variant in Inventory for products that have variants.' });
        return;
      }

      for (const u of updates) {
        await db
          .update(products)
          .set({
            ...(u.sellingPriceInr !== undefined ? { sellingPriceInr: u.sellingPriceInr } : {}),
            ...(u.stockAvailable !== undefined ? { stockAvailable: u.stockAvailable } : {}),
            updatedAt: new Date(),
          })
          .where(eq(products.id, u.id));
      }
      await logAudit(req.authCtx!.email, 'BULK_UPDATE_PRODUCTS', 'product', '', `Updated ${updates.length} items`);
      res.json({ updatedCount: updates.length });
    } catch (err) {
      console.error('Bulk update error:', err);
      res.status(400).json({ error: 'Bulk update failed.' });
    }
  });

  // Categories & Brands
  app.post('/api/admin/categories', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const b = req.body;
      const slug = (b.slug || b.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      const created = await db
        .insert(categories)
        .values({
          name: String(b.name),
          slug,
          description: String(b.description || ''),
          imageUrl: String(b.imageUrl || '/src/assets/images/cat_construction_machinery_1797526951967.jpg'),
          bannerTitle: String(b.bannerTitle || b.name),
          bannerSubtitle: String(b.bannerSubtitle || ''),
          subcategories: Array.isArray(b.subcategories) ? b.subcategories : [],
          sortOrder: Number(b.sortOrder ?? 10),
        })
        .returning();
      await logAudit(req.authCtx!.email, 'CREATE_CATEGORY', 'category', String(created[0].id), created[0].name);
      res.status(201).json({ category: created[0] });
    } catch (err) {
      console.error('Create category error:', err);
      res.status(400).json({ error: 'Unable to create category.' });
    }
  });

  app.put('/api/admin/categories/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const b = req.body;
      const slug =
        b.slug !== undefined
          ? String(b.slug)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/(^-|-$)/g, '')
          : undefined;
      const updated = await db
        .update(categories)
        .set({
          ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
          ...(slug ? { slug } : {}),
          ...(b.description !== undefined ? { description: String(b.description) } : {}),
          ...(b.imageUrl !== undefined ? { imageUrl: String(b.imageUrl) } : {}),
          ...(b.bannerTitle !== undefined ? { bannerTitle: String(b.bannerTitle) } : {}),
          ...(b.bannerSubtitle !== undefined ? { bannerSubtitle: String(b.bannerSubtitle) } : {}),
          ...(Array.isArray(b.subcategories) ? { subcategories: b.subcategories } : {}),
          ...(b.sortOrder !== undefined ? { sortOrder: Number(b.sortOrder) } : {}),
          ...(b.isActive !== undefined ? { isActive: Boolean(b.isActive) } : {}),
        })
        .where(eq(categories.id, id))
        .returning();
      if (updated.length === 0) {
        res.status(404).json({ error: 'Category not found.' });
        return;
      }
      await logAudit(req.authCtx!.email, 'UPDATE_CATEGORY', 'category', String(id), updated[0].name);
      res.json({ category: updated[0] });
    } catch (err) {
      console.error('Update category error:', err);
      res.status(400).json({ error: 'Unable to update category (slug may already exist).' });
    }
  });

  app.delete('/api/admin/categories/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const linked = await db.select({ id: products.id }).from(products).where(eq(products.categoryId, id)).limit(1);
      if (linked.length > 0) {
        res.status(400).json({ error: 'Cannot delete a category that has products. Reassign products or mark it Hidden instead.' });
        return;
      }
      await db.delete(categories).where(eq(categories.id, id));
      await logAudit(req.authCtx!.email, 'DELETE_CATEGORY', 'category', String(id), 'Deleted empty category');
      res.json({ ok: true });
    } catch (err) {
      console.error('Delete category error:', err);
      res.status(400).json({ error: 'Unable to delete category.' });
    }
  });

  app.post('/api/admin/brands', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const b = req.body;
      const slug = (b.slug || b.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      const created = await db
        .insert(brands)
        .values({
          name: String(b.name),
          slug,
          country: String(b.country || 'India'),
          description: String(b.description || ''),
          featured: Boolean(b.featured ?? true),
        })
        .returning();
      await logAudit(req.authCtx!.email, 'CREATE_BRAND', 'brand', String(created[0].id), created[0].name);
      res.status(201).json({ brand: created[0] });
    } catch (err) {
      console.error('Create brand error:', err);
      res.status(400).json({ error: 'Unable to create brand.' });
    }
  });

  app.put('/api/admin/brands/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const b = req.body;
      const slug =
        b.slug !== undefined
          ? String(b.slug)
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/(^-|-$)/g, '')
          : undefined;
      const updated = await db
        .update(brands)
        .set({
          ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
          ...(slug ? { slug } : {}),
          ...(b.country !== undefined ? { country: String(b.country) } : {}),
          ...(b.description !== undefined ? { description: String(b.description) } : {}),
          ...(b.featured !== undefined ? { featured: Boolean(b.featured) } : {}),
          ...(b.isActive !== undefined ? { isActive: Boolean(b.isActive) } : {}),
        })
        .where(eq(brands.id, id))
        .returning();
      if (updated.length === 0) {
        res.status(404).json({ error: 'Brand not found.' });
        return;
      }
      await logAudit(req.authCtx!.email, 'UPDATE_BRAND', 'brand', String(id), updated[0].name);
      res.json({ brand: updated[0] });
    } catch (err) {
      console.error('Update brand error:', err);
      res.status(400).json({ error: 'Unable to update brand (slug may already exist).' });
    }
  });

  app.delete('/api/admin/brands/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const reassignToRaw = req.query['reassignTo'];
      const reassignToId = reassignToRaw !== undefined && String(reassignToRaw).trim() !== '' ? Number(reassignToRaw) : null;

      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid brand ID.' });
        return;
      }

      const linkedRows = await db.select({ id: products.id }).from(products).where(eq(products.brandId, id));
      if (linkedRows.length > 0) {
        if (!reassignToId || !Number.isInteger(reassignToId) || reassignToId === id) {
          res.status(400).json({
            error: `Cannot delete this brand because ${linkedRows.length} product(s) are assigned to it. Select another brand to move them to before deleting.`,
            linkedCount: linkedRows.length,
          });
          return;
        }
        const [targetBrand] = await db.select().from(brands).where(eq(brands.id, reassignToId)).limit(1);
        if (!targetBrand) {
          res.status(400).json({ error: 'Selected replacement brand not found.' });
          return;
        }
        await db.transaction(async (tx) => {
          await tx
            .update(products)
            .set({ brandId: targetBrand.id, updatedAt: new Date() })
            .where(eq(products.brandId, id));
          await tx.delete(brands).where(eq(brands.id, id));
        });
        await logAudit(
          req.authCtx!.email,
          'DELETE_BRAND',
          'brand',
          String(id),
          `Reassigned ${linkedRows.length} product(s) to ${targetBrand.name} and deleted brand`
        );
        res.json({ ok: true, reassignedCount: linkedRows.length, reassignedTo: targetBrand.name });
        return;
      }

      await db.delete(brands).where(eq(brands.id, id));
      await logAudit(req.authCtx!.email, 'DELETE_BRAND', 'brand', String(id), 'Deleted unused brand');
      res.json({ ok: true, reassignedCount: 0 });
    } catch (err) {
      console.error('Delete brand error:', err);
      res.status(400).json({ error: 'Unable to delete brand.' });
    }
  });

  // Manual Orders & Delivery Challans (Phone / WhatsApp / Counter / Sales Exec)
  const manualOrderItemSchema = z.object({
    productId: z.number().int().positive(),
    variantId: z.string().optional().default(''),
    qty: z.number().int().min(1).max(500),
    customUnitPriceInr: z.number().finite().positive().max(100_000_000).nullable().optional(),
  });

  const computeManualOrderTotals = async (
    items: Array<z.infer<typeof manualOrderItemSchema>>,
    couponCode: string,
    pincode: string
  ) => {
    const bizRows = await db.select().from(siteSettings).where(eq(siteSettings.key, 'business_config')).limit(1);
    const bizConfig = (bizRows[0]?.value || {}) as Record<string, unknown>;
    const freeThreshold = Number(bizConfig['freeShippingThresholdInr'] ?? 0);

    const dbItems: Array<{
      productId: number;
      variantId: string;
      sku: string;
      modelNumber: string;
      name: string;
      variantLabel: string;
      qty: number;
      unitPriceInr: number;
      isCustomPrice: boolean;
      gstRate: number;
      hsnCode: string;
      imageUrl: string;
      weightKg: number;
    }> = [];

    let grossTotalInr = 0;
    let eligibleForCouponInr = 0;
    let totalWeightKg = 0;

    for (const reqItem of items) {
      const [prod] = await db.select().from(products).where(eq(products.id, reqItem.productId)).limit(1);
      if (!prod) {
        throw new Error(`Product ID ${reqItem.productId} not found.`);
      }
      const variant = pickVariant(prod, reqItem.variantId);
      assertInStock(prod, variant, { ...reqItem, name: prod.name, variantLabel: variant?.label || 'Standard' });
      const hasCustom = typeof reqItem.customUnitPriceInr === 'number' && Number.isFinite(reqItem.customUnitPriceInr) && reqItem.customUnitPriceInr > 0;
      const unitPriceInr = hasCustom ? Math.round(reqItem.customUnitPriceInr!) : unitPrice(prod, variant);
      if (!unitPriceInr) throw new UserFacingError(`${prod.name} has no price. Type the agreed price for it.`);
      const lineTotal = unitPriceInr * reqItem.qty;

      grossTotalInr += lineTotal;
      if (!hasCustom) {
        eligibleForCouponInr += lineTotal;
      }
      totalWeightKg += (prod.weightKg || 10) * reqItem.qty;

      dbItems.push({
        productId: prod.id,
        variantId: variant?.id || '',
        sku: variant?.skuSuffix ? `${prod.sku}-${variant.skuSuffix}` : prod.sku,
        modelNumber: prod.modelNumber,
        name: prod.name,
        variantLabel: variant?.label || 'Standard',
        qty: reqItem.qty,
        unitPriceInr,
        isCustomPrice: hasCustom,
        gstRate: prod.gstRate ?? 18,
        hsnCode: prod.hsnCode || '8467',
        imageUrl: prod.images[0] || '',
        weightKg: prod.weightKg || 10,
      });
    }

    let discountInr = 0;
    let appliedCoupon = '';
    const cleanCoupon = couponCode.trim().toUpperCase();
    if (cleanCoupon && eligibleForCouponInr > 0) {
      const [c] = await db.select().from(coupons).where(eq(coupons.code, cleanCoupon)).limit(1);
      if (couponProblem(c, eligibleForCouponInr) === null) {
        discountInr = couponDiscount(c, eligibleForCouponInr);
        appliedCoupon = c.code;
      }
    }

    const netInclusive = Math.max(0, grossTotalInr - discountInr);
    const validPin = /^\d{6}$/.test(pincode.trim()) ? pincode.trim() : '208001';
    const pinCheck = await checkPinServiceability(validPin, totalWeightKg, netInclusive, freeThreshold);
    const shippingInr = /^\d{6}$/.test(pincode.trim()) ? pinCheck.shippingInr : 0;
    const totalInr = netInclusive + shippingInr;

    const { gstTotalInr, subtotalInr } = computeOrderGst(dbItems, discountInr);

    return {
      dbItems,
      grossTotalInr,
      subtotalInr,
      gstTotalInr,
      discountInr,
      appliedCoupon,
      shippingInr,
      totalInr,
      carrier: pinCheck.carrier,
    };
  };

  app.post('/api/admin/orders/manual/preview', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        items: z.array(manualOrderItemSchema).min(1),
        couponCode: z.string().max(40).optional().default(''),
        pincode: z.string().max(10).optional().default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Add at least one valid product to calculate totals.' });
        return;
      }
      const calc = await computeManualOrderTotals(parsed.data.items, parsed.data.couponCode, parsed.data.pincode);
      res.json({
        subtotalInr: calc.subtotalInr,
        gstTotalInr: calc.gstTotalInr,
        discountInr: calc.discountInr,
        appliedCoupon: calc.appliedCoupon,
        shippingInr: calc.shippingInr,
        totalInr: calc.totalInr,
        carrier: calc.carrier,
        items: calc.dbItems.map((i) => ({
          productId: i.productId,
          sku: i.sku,
          name: i.name,
          qty: i.qty,
          unitPriceInr: i.unitPriceInr,
          gstRate: i.gstRate,
          isCustomPrice: i.isCustomPrice,
          lineTotalInr: i.unitPriceInr * i.qty,
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to calculate totals.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/admin/orders/manual', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        items: z.array(manualOrderItemSchema).min(1, 'Please add at least one product.'),
        customerName: z.string().trim().min(2).max(120),
        customerPhone: z.string().trim().min(8).max(20),
        guestEmail: z.string().trim().max(120).optional().default(''),
        purchaseType: z.enum(['b2c', 'b2b']).optional().default('b2c'),
        companyName: z.string().trim().max(140).optional().default(''),
        gstin: gstinField,
        addressLine1: z.string().trim().min(3).max(240),
        addressLine2: z.string().trim().max(200).optional().default(''),
        city: z.string().trim().min(2).max(100),
        state: z
          .string()
          .trim()
          .refine((v) => canonicalState(v) !== null, 'Select a valid Indian state.')
          .transform((v) => canonicalState(v)!),
        pincode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.'),
        channel: z.string().trim().min(1).max(60).optional().default('Phone'),
        paymentOption: z
          .enum(['cod', 'paid_cash', 'paid_upi', 'paid_card', 'cod_advance_paid', 'credit_pending'])
          .optional()
          .default('cod'),
        salesPerson: z.string().trim().min(1).max(120),
        couponCode: z.string().trim().max(40).optional().default(''),
        orderNote: z.string().trim().max(1000).optional().default(''),
        makeChallan: z.boolean().optional().default(true),
        transportMode: z.string().trim().max(80).optional().default('Not decided yet'),
        vehicleNumber: z.string().trim().max(40).optional().default(''),
        transporterName: z.string().trim().max(120).optional().default(''),
        lrNumber: z.string().trim().max(60).optional().default(''),
        eWayBillNumber: z.string().trim().max(30).optional().default(''),
        challanNote: z.string().trim().max(500).optional().default(''),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid manual order details.' });
        return;
      }

      const d = parsed.data;
      const calc = await computeManualOrderTotals(d.items, d.couponCode, d.pincode);

      const orderNumber = newReference('IFC');

      const paymentMethodMap: Record<typeof d.paymentOption, { method: string; status: string; advance: number; balance: number }> = {
        cod: { method: 'cod', status: 'cod_pending', advance: 0, balance: calc.totalInr },
        paid_cash: { method: 'cash', status: 'paid', advance: calc.totalInr, balance: 0 },
        paid_upi: { method: 'upi', status: 'paid', advance: calc.totalInr, balance: 0 },
        paid_card: { method: 'card', status: 'paid', advance: calc.totalInr, balance: 0 },
        cod_advance_paid: {
          method: 'cod',
          status: 'cod_pending',
          advance: Math.round(calc.totalInr * 0.1),
          balance: Math.max(0, calc.totalInr - Math.round(calc.totalInr * 0.1)),
        },
        credit_pending: { method: 'bank_transfer', status: 'pending', advance: 0, balance: calc.totalInr },
      };
      const payMeta = paymentMethodMap[d.paymentOption];

      const fullAddress = {
        id: `manual-${Date.now()}`,
        label: d.purchaseType === 'b2b' ? 'Business Delivery' : 'Customer Delivery',
        fullName: d.customerName,
        phone: d.customerPhone,
        companyName: d.companyName || undefined,
        gstin: d.gstin ? d.gstin.toUpperCase() : undefined,
        line1: d.addressLine1,
        line2: d.addressLine2 || undefined,
        city: d.city,
        state: d.state,
        pincode: d.pincode,
      };

      const { createdOrder, challanNumber } = await db.transaction(async (tx) => {
        const challanNumber = d.makeChallan ? await nextSerial(tx, 'DC') : '';
        const encodedNotes = encodeOrderMetaNotes(d.orderNote, {
          challanNumber: challanNumber || undefined,
          channel: d.channel,
          salesPerson: d.salesPerson,
          purchaseType: d.purchaseType === 'b2b' ? 'Business (B2B GST)' : 'Individual (B2C)',
          transportMode: d.makeChallan ? d.transportMode : undefined,
          vehicleNumber: d.makeChallan ? d.vehicleNumber : undefined,
          transporterName: d.makeChallan ? d.transporterName : undefined,
          lrNumber: d.makeChallan ? d.lrNumber : undefined,
          eWayBillNumber: d.makeChallan ? d.eWayBillNumber : undefined,
          challanNote: d.makeChallan ? d.challanNote : undefined,
        });
        if (calc.appliedCoupon) await redeemCoupon(tx, calc.appliedCoupon);
        await reserveStock(tx, calc.dbItems);

        const [inserted] = await tx
          .insert(orders)
          .values({
            orderNumber,
            userId: null,
            guestEmail: d.guestEmail,
            customerName: d.customerName,
            customerPhone: d.customerPhone,
            companyName: d.companyName,
            gstin: d.gstin.toUpperCase(),
            billingAddress: fullAddress,
            shippingAddress: fullAddress,
            items: calc.dbItems.map(({ weightKg: _w, isCustomPrice: _c, ...rest }) => rest),
            subtotalInr: calc.subtotalInr,
            discountInr: calc.discountInr,
            couponCode: calc.appliedCoupon,
            gstTotalInr: calc.gstTotalInr,
            shippingInr: calc.shippingInr,
            totalInr: calc.totalInr,
            advancePaidInr: payMeta.advance,
            codBalanceInr: payMeta.balance,
            paymentMethod: payMeta.method,
            paymentStatus: payMeta.status,
            orderStatus: 'confirmed',
            courierPartner: d.transporterName || calc.carrier,
            lrnNumber: d.lrNumber,
            trackingHistory: [
              historyEvent('Manual Order Confirmed', `${d.city}, ${d.state}`, 'Order confirmed by our sales team.'),
            ],
            notes: encodedNotes,
          })
          .returning();

        return { createdOrder: inserted, challanNumber };
      });

      await logAudit(
        req.authCtx!.email,
        'CREATE_MANUAL_ORDER',
        'order',
        createdOrder.orderNumber,
        `Channel: ${d.channel} | Sales: ${d.salesPerson} | Total: ₹${createdOrder.totalInr}${challanNumber ? ` | ${challanNumber}` : ''}`
      );

      res.status(201).json({ order: createdOrder, challanNumber });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create manual order.';
      console.error('Manual order error:', err);
      res.status(400).json({ error: msg });
    }
  });

  // Orders & Logistics Dispatch
  app.put('/api/admin/orders/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const parsed = z
        .object({
          orderStatus: z.enum(ORDER_STATUSES).optional(),
          paymentStatus: z.enum(['paid', 'cod_settled']).optional(),
          courierPartner: z.string().trim().max(120).optional(),
          awbNumber: z.string().trim().max(60).optional(),
          lrnNumber: z.string().trim().max(60).optional(),
          trackingNote: z.string().trim().max(300).optional(),
          returnedGoods: z.enum(['good', 'damaged']).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid order update.' });
        return;
      }
      const { orderStatus, paymentStatus, courierPartner, awbNumber, lrnNumber, trackingNote, returnedGoods } = parsed.data;
      const id = Number(req.params['id']);

      const { before, after } = await db.transaction(async (tx) => {
        let ord = await lockOrder(tx, id);
        const before = ord;

        if (paymentStatus) {
          const isCod = ord.paymentMethod === 'cod';
          if (ord.orderStatus === 'cancelled' || ord.paymentStatus.startsWith('refund')) {
            throw new UserFacingError('Payment can no longer be changed on this order.', 409);
          }
          if ((paymentStatus === 'cod_settled') !== isCod) {
            throw new UserFacingError('This payment status does not match the payment method.', 409);
          }
          [ord] = await tx
            .update(orders)
            .set({
              paymentStatus,
              ...(isCod ? {} : { advancePaidInr: ord.totalInr }),
              ...(ord.orderStatus === 'new' ? { orderStatus: 'confirmed' } : {}),
              ...(ord.paymentStatus === 'balance_pending'
                ? {
                    trackingHistory: [
                      ...ord.trackingHistory,
                      historyEvent('Balance Received', 'Accounts', `Balance of ₹${ord.codBalanceInr.toLocaleString('en-IN')} received. The order is fully paid.`),
                    ],
                  }
                : {}),
              updatedAt: new Date(),
            })
            .where(eq(orders.id, id))
            .returning();
        }

        if (orderStatus && orderStatus !== ord.orderStatus) {
          if (ord.orderStatus === 'cancelled') {
            throw new UserFacingError('This order is cancelled. Reopen it first.', 409);
          }
          if (ord.creditNoteNumber) {
            throw new UserFacingError(`Credit note ${ord.creditNoteNumber} is already issued, so the status can no longer be changed.`, 409);
          }
          if (orderStatus === 'cancelled') {
            if (SENT_STATUSES.includes(ord.orderStatus)) {
              throw new UserFacingError('This order has already shipped. Use Returned instead of Cancelled.', 409);
            }
            ord = await cancelOrder(tx, ord, 'Cancelled', trackingNote || 'Order cancelled by the store.');
            return { before, after: ord };
          }
          if (SENT_STATUSES.includes(ord.orderStatus) && !SENT_STATUSES.includes(orderStatus)) {
            throw new UserFacingError('This order has already shipped and cannot go back to an earlier step.', 409);
          }
          const shipping =
            !SENT_STATUSES.includes(ord.orderStatus) && SENT_STATUSES.includes(orderStatus) ? await shipmentPatch(tx, ord) : {};
          const received = amountReceived(ord);
          const refund =
            orderStatus === 'returned' && received > 0 ? { paymentStatus: 'refund_pending', refundAmountInr: received } : {};
          [ord] = await tx
            .update(orders)
            .set({
              ...shipping,
              ...refund,
              orderStatus,
              trackingHistory: [
                ...ord.trackingHistory,
                historyEvent(
                  orderStatus.replace(/_/g, ' ').toUpperCase(),
                  ord.shippingAddress.city,
                  trackingNote || `Order status updated to ${orderStatus.replace(/_/g, ' ')}.`,
                ),
              ],
              updatedAt: new Date(),
            })
            .where(eq(orders.id, id))
            .returning();
        }

        if (returnedGoods) ord = await receiveReturnedGoods(tx, ord, returnedGoods);

        if (courierPartner || awbNumber !== undefined || lrnNumber !== undefined) {
          [ord] = await tx
            .update(orders)
            .set({
              ...(courierPartner ? { courierPartner } : {}),
              ...(awbNumber !== undefined ? { awbNumber } : {}),
              ...(lrnNumber !== undefined ? { lrnNumber } : {}),
              updatedAt: new Date(),
            })
            .where(eq(orders.id, id))
            .returning();
        }
        return { before, after: ord };
      });

      if (before.orderStatus !== 'cancelled' && after.orderStatus === 'cancelled') notifyOrderCancelled(after);
      if (!SENT_STATUSES.includes(before.orderStatus) && after.orderStatus === 'shipped') notifyOrderShipped(after);
      await logAudit(
        req.authCtx!.email,
        'UPDATE_ORDER',
        'order',
        after.orderNumber,
        `Status: ${after.orderStatus} | Payment: ${after.paymentStatus}${returnedGoods ? ` | Returned goods: ${returnedGoods}` : ''}${after.creditNoteNumber && !before.creditNoteNumber ? ` | Credit note: ${after.creditNoteNumber}` : ''}`,
      );
      res.json({ order: after });
    } catch (err) {
      sendError(res, err, 'Unable to update order.');
    }
  });

  app.post('/api/admin/orders/:id/reopen', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const order = await db.transaction(async (tx) => reopenOrder(tx, await lockOrder(tx, Number(req.params['id']))));
      await logAudit(req.authCtx!.email, 'REOPEN_ORDER', 'order', order.orderNumber, `Payment: ${order.paymentStatus}`);
      res.json({ order });
    } catch (err) {
      sendError(res, err, 'Unable to reopen this order.');
    }
  });

  app.post('/api/admin/orders/:id/dispatch', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const courierPartner = String(req.body?.courierPartner || '').trim().slice(0, 120);
      const typedAwb = String(req.body?.awbNumber || '').trim().slice(0, 60);

      const order = await db.transaction(async (tx) => {
        const ord = await lockOrder(tx, id);
        if (!['confirmed', 'packing', 'ready_to_dispatch'].includes(ord.orderStatus)) {
          throw new UserFacingError('Only a confirmed order that has not shipped can be dispatched.', 409);
        }
        const patch = await shipmentPatch(tx, ord);
        const carrier = courierPartner || ord.courierPartner;
        let awb = typedAwb;
        if (!awb) {
          const simulatedPayment = ord.razorpayPaymentId.startsWith('pay_test_');
          if (!delhiveryBookingEnabled() || simulatedPayment || !carrier.toLowerCase().includes('delhivery')) {
            throw new UserFacingError('Enter the AWB / LR number given by your courier.');
          }
          const ids = ord.items.map((i) => i.productId).filter(Boolean);
          const weights = ids.length
            ? await tx.select({ id: products.id, kg: products.weightKg }).from(products).where(inArray(products.id, ids))
            : [];
          const kgById = new Map(weights.map((w) => [w.id, w.kg]));
          try {
            awb = await createDelhiveryShipment({
              orderNumber: ord.orderNumber,
              customerName: ord.customerName,
              phone: ord.customerPhone,
              address: [ord.shippingAddress.line1, ord.shippingAddress.line2].filter(Boolean).join(', '),
              city: ord.shippingAddress.city,
              state: ord.shippingAddress.state,
              pincode: ord.shippingAddress.pincode,
              isCod: ord.paymentStatus === 'cod_pending',
              codAmountInr: ord.codBalanceInr,
              totalInr: ord.totalInr,
              weightKg: ord.items.reduce((sum, i) => sum + i.qty * (kgById.get(i.productId) || 10), 0),
            });
          } catch (err) {
            console.error('Delhivery booking failed:', err);
            throw new UserFacingError('Delhivery could not book this shipment. Book it manually and enter the AWB number.', 502);
          }
        }
        const [updated] = await tx
          .update(orders)
          .set({
            ...patch,
            orderStatus: 'shipped',
            courierPartner: carrier,
            awbNumber: awb,
            trackingHistory: [
              ...ord.trackingHistory,
              historyEvent('Shipped', 'Dispatch Hub', `Dispatched via ${carrier}. AWB / LR: ${awb}`),
            ],
            updatedAt: new Date(),
          })
          .where(eq(orders.id, id))
          .returning();
        return updated;
      });

      notifyOrderShipped(order);
      await logAudit(req.authCtx!.email, 'DISPATCH_ORDER', 'order', order.orderNumber, `AWB ${order.awbNumber}`);
      res.json({ order, shipment: { awbNumber: order.awbNumber, carrier: order.courierPartner } });
    } catch (err) {
      sendError(res, err, 'Unable to dispatch this order.');
    }
  });

  // Issues the GST invoice number early, e.g. for a counter sale
  app.post('/api/admin/orders/:id/invoice', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const order = await db.transaction(async (tx) => {
        const ord = await lockOrder(tx, Number(req.params['id']));
        if (ord.invoiceNumber) return ord;
        if (ord.orderStatus === 'cancelled' || ord.orderStatus === 'new') {
          throw new UserFacingError('A tax invoice can be issued only for a confirmed order.', 409);
        }
        const [updated] = await tx
          .update(orders)
          .set({ ...(await invoicePatch(tx, ord)), updatedAt: new Date() })
          .where(eq(orders.id, ord.id))
          .returning();
        return updated;
      });
      await logAudit(req.authCtx!.email, 'ISSUE_INVOICE', 'order', order.orderNumber, order.invoiceNumber);
      res.json({ order });
    } catch (err) {
      sendError(res, err, 'Unable to issue the invoice.');
    }
  });

  // For a return or cancellation without one: goods that never came back, or orders from before credit notes existed
  app.post('/api/admin/orders/:id/credit-note', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const { order, issued } = await db.transaction(async (tx) => {
        const ord = await lockOrder(tx, Number(req.params['id']));
        if (ord.creditNoteNumber) return { order: ord, issued: false };
        if (!['cancelled', 'returned'].includes(ord.orderStatus)) {
          throw new UserFacingError('A credit note can be issued only for a returned or cancelled order.', 409);
        }
        if (!ord.invoiceNumber) {
          throw new UserFacingError('No tax invoice was issued for this order, so it needs no credit note.', 409);
        }
        const [updated] = await tx
          .update(orders)
          .set({ ...(await creditNotePatch(tx, ord)), updatedAt: new Date() })
          .where(eq(orders.id, ord.id))
          .returning();
        return { order: updated, issued: true };
      });
      if (issued) {
        await logAudit(
          req.authCtx!.email,
          'ISSUE_CREDIT_NOTE',
          'order',
          order.orderNumber,
          `${order.creditNoteNumber} against ${order.invoiceNumber}`,
        );
      }
      res.json({ order });
    } catch (err) {
      sendError(res, err, 'Unable to issue the credit note.');
    }
  });

  // Refunds the amount received: through the gateway when it was paid there, otherwise records a bank/UPI reference
  app.post('/api/admin/orders/:id/refund', requireAdmin, async (req: AuthRequest, res) => {
    try {
      if (!['admin', 'manager'].includes(req.authCtx!.role)) {
        res.status(403).json({ error: 'Only an Admin or Manager can issue refunds.' });
        return;
      }
      const id = Number(req.params['id']);
      const reference = String(req.body?.reference || '').trim().slice(0, 100);
      const [ord] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
      if (!ord) throw new UserFacingError('Order not found.', 404);
      if (!['refund_pending', 'refund_processing'].includes(ord.paymentStatus)) {
        throw new UserFacingError('There is no refund waiting on this order.', 409);
      }
      if (ord.paymentGateway === 'phonepe') {
        // A refund that PhonePe is still working on must not be paid a second time by bank.
        if (ord.paymentStatus === 'refund_processing' && ord.refundReference) {
          const checked = await settlePhonePeRefund(ord);
          if (checked.paymentStatus === 'refund_processing') {
            throw new UserFacingError('PhonePe is still processing this refund. It updates here on its own.', 409);
          }
          if (checked.paymentStatus === 'refund_pending') {
            throw new UserFacingError('PhonePe could not complete this refund. Try again, or refund by bank or UPI.', 409);
          }
          res.json({ order: checked });
          return;
        }
        const throughPhonePe =
          !reference &&
          phonePeCredentials() !== null &&
          ord.razorpayPaymentId !== '' &&
          !ord.razorpayPaymentId.startsWith('pay_test_') &&
          refundableAtGateway(ord);
        if (throughPhonePe) {
          const refunding = await refundThroughPhonePe(ord);
          await logAudit(
            req.authCtx!.email,
            'REFUND_ORDER',
            'order',
            refunding.orderNumber,
            `₹${refunding.refundAmountInr} | PhonePe ${refunding.refundReference}`,
          );
          res.json({ order: refunding });
          return;
        }
      }

      // COD balance collected in cash can't go back through Razorpay, only the online part can.
      // A typed reference means the admin already paid it back another way.
      const online = !reference && canRefundOnline(ord.razorpayPaymentId) && refundableAtGateway(ord);
      if (!online && reference.length < 4) {
        if (ord.balancePaymentId) {
          throw new UserFacingError('This order was paid in two parts. Refund both payments in the payment gateway dashboard, or by bank or UPI, then enter the reference number here.');
        }
        throw new UserFacingError('Send the refund by bank or UPI, then enter its reference number here.');
      }

      let refundReference = reference;
      if (online) {
        await db
          .update(orders)
          .set({ paymentStatus: 'refund_processing', updatedAt: new Date() })
          .where(eq(orders.id, id));
        try {
          refundReference = await refundRazorpayPayment(ord.razorpayPaymentId, ord.refundAmountInr, ord.orderNumber);
        } catch (err) {
          console.error('Razorpay refund error:', err);
          throw new UserFacingError(
            'Razorpay did not confirm this refund. Check the Razorpay dashboard, then try again. Trying again will not refund twice.',
            502,
          );
        }
      }
      const [updated] = await db
        .update(orders)
        .set({
          paymentStatus: 'refunded',
          refundReference,
          trackingHistory: [
            ...ord.trackingHistory,
            historyEvent('Refund Issued', 'Accounts', `₹${ord.refundAmountInr.toLocaleString('en-IN')} refunded.`),
          ],
          updatedAt: new Date(),
        })
        .where(and(eq(orders.id, id), inArray(orders.paymentStatus, ['refund_pending', 'refund_processing'])))
        .returning();
      if (!updated) throw new UserFacingError('This refund was already recorded.', 409);
      notifyRefunded(updated);
      await logAudit(
        req.authCtx!.email,
        'REFUND_ORDER',
        'order',
        updated.orderNumber,
        `₹${updated.refundAmountInr} | Ref ${refundReference}`,
      );
      res.json({ order: updated });
    } catch (err) {
      sendError(res, err, 'Unable to record the refund.');
    }
  });

  app.post('/api/admin/inventory/adjust', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        productId: z.number().int().positive(),
        variantId: z.string().max(60).optional().default(''),
        delta: z.number().int().min(-10000).max(10000),
        reason: z.string().min(2).max(200),
        warehouse: z.string().max(120).optional().default('Kanpur, UP'),
        field: z.enum(['available', 'incoming', 'damaged']).optional().default('available'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid stock adjustment.' });
        return;
      }
      const d = parsed.data;
      const updated = await db.transaction(async (tx) => {
        const [p] = await tx.select().from(products).where(eq(products.id, d.productId)).for('update').limit(1);
        if (!p) throw new UserFacingError('Product not found.', 404);
        const patch: Partial<typeof products.$inferInsert> = { warehouseLocation: d.warehouse, updatedAt: new Date() };
        let label = '';
        if (d.field === 'available' && p.variants.length > 0) {
          const variant = p.variants.find((v) => v.id === d.variantId);
          if (!variant) throw new UserFacingError('Choose which size or model to adjust.');
          label = ` ${variant.label}`;
          patch.variants = p.variants.map((v) => (v === variant ? { ...v, stock: Math.max(0, v.stock + d.delta) } : v));
          patch.stockAvailable = variantTotal(patch.variants);
        } else if (d.field === 'available') patch.stockAvailable = Math.max(0, p.stockAvailable + d.delta);
        if (d.field === 'incoming') patch.stockIncoming = Math.max(0, p.stockIncoming + d.delta);
        if (d.field === 'damaged') patch.stockDamaged = Math.max(0, p.stockDamaged + d.delta);

        const [row] = await tx.update(products).set(patch).where(eq(products.id, p.id)).returning();
        await tx.insert(stockAdjustments).values({
          productId: p.id,
          sku: p.sku,
          delta: d.delta,
          reason: `[${d.field}${label}] ${d.reason}`,
          warehouse: d.warehouse,
          performedBy: req.authCtx!.email,
        });
        return row;
      });
      await logAudit(req.authCtx!.email, 'STOCK_ADJUST', 'product', updated.sku, `${d.field} ${d.delta >= 0 ? '+' : ''}${d.delta}`);
      res.json({ product: updated });
    } catch (err) {
      sendError(res, err, 'Stock adjustment failed.');
    }
  });

  // Quotations CRUD + Convert to Order
  app.put('/api/admin/quotations/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const { lineItems, status, validUntil, additionalNotes } = req.body;
      const totalInr = Array.isArray(lineItems)
        ? lineItems.reduce((sum: number, item: { qty: number; unitPriceInr: number }) => sum + Number(item.qty) * Number(item.unitPriceInr), 0)
        : undefined;
      const updated = await db
        .update(quotations)
        .set({
          ...(Array.isArray(lineItems) ? { lineItems, totalInr } : {}),
          ...(status ? { status } : {}),
          ...(validUntil ? { validUntil } : {}),
          ...(additionalNotes !== undefined ? { additionalNotes } : {}),
          updatedAt: new Date(),
        })
        .where(eq(quotations.id, id))
        .returning(quotationColumns);
      if (updated.length === 0) {
        res.status(404).json({ error: 'Quotation not found.' });
        return;
      }
      if (status === 'sent') {
        const q = updated[0];
        sendEmail(q.email, `Quotation ${q.quoteNumber} from IND First Choice`, [
          `Dear ${q.customerName},`,
          '',
          `Your quotation ${q.quoteNumber} is ready.`,
          ...q.lineItems.map((l) => `- ${l.name} x ${l.qty} @ ₹${l.unitPriceInr.toLocaleString('en-IN')} (incl. GST)`),
          `Total: ₹${q.totalInr.toLocaleString('en-IN')}`,
          `Valid until: ${q.validUntil}`,
        ]);
      }
      await logAudit(req.authCtx!.email, 'UPDATE_QUOTATION', 'quotation', String(id), `Status: ${status || 'updated'}`);
      res.json({ quotation: updated[0] });
    } catch (err) {
      console.error('Update quotation error:', err);
      res.status(400).json({ error: 'Unable to update quotation.' });
    }
  });

  app.post('/api/admin/quotations/:id/convert', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const delivery = z
        .object({
          line1: z.string().trim().min(3, 'Enter the delivery street address.').max(250),
          city: z.string().trim().min(2, 'Enter the delivery city.').max(80),
          state: z
            .string()
            .refine((v) => canonicalState(v) !== null, 'Select the delivery state.')
            .transform((v) => canonicalState(v)!),
          pincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Enter a valid 6-digit PIN code.'),
        })
        .safeParse(req.body);
      if (!delivery.success) {
        res.status(400).json({ error: delivery.error.issues[0]?.message || 'Enter the full delivery address.' });
        return;
      }

      const { order, quotation } = await db.transaction(async (tx) => {
        const [q] = await tx.select(quotationColumns).from(quotations).where(eq(quotations.id, id)).for('update').limit(1);
        if (!q) throw new UserFacingError('Quotation not found.', 404);
        if (q.convertedOrderId) throw new UserFacingError('Quotation already converted to an order.', 409);
        if (q.lineItems.length === 0 || q.totalInr <= 0) {
          throw new UserFacingError('Set the quotation price first, then convert it to an order.', 409);
        }

        const matched = await tx
          .select()
          .from(products)
          .where(inArray(products.sku, q.lineItems.map((li) => li.sku)));
        const bySku = new Map(matched.map((p) => [p.sku, p]));
        const items = q.lineItems.map((li) => {
          const p = bySku.get(li.sku);
          return {
            productId: p?.id ?? 0, // 0 means a quoted item that isn't in the catalog
            sku: li.sku,
            modelNumber: p?.modelNumber ?? li.sku,
            name: li.name,
            variantLabel: 'B2B Quoted Spec',
            qty: li.qty,
            unitPriceInr: li.unitPriceInr,
            gstRate: li.gstRate ?? 18,
            hsnCode: p?.hsnCode ?? '8467',
            imageUrl: p?.images[0] ?? '',
          };
        });
        // Bulk quantities are often made to order, so stock is held only when all of it is on the shelf.
        const inStock =
          matched.length > 0 &&
          items.every((i) => !i.productId || (bySku.get(i.sku)?.stockAvailable ?? 0) >= i.qty);
        if (inStock) await reserveStock(tx, items);

        const totalInr = items.reduce((sum, i) => sum + i.qty * i.unitPriceInr, 0);
        const addr = {
          id: 'b2b',
          label: 'B2B Delivery',
          fullName: q.customerName,
          phone: q.phone,
          companyName: q.companyName,
          gstin: q.gstin,
          ...delivery.data,
        };
        const [createdOrder] = await tx
          .insert(orders)
          .values({
            orderNumber: newReference('IFC'),
            userId: q.userId,
            attribution: q.attribution,
            guestEmail: q.email,
            customerName: q.customerName,
            customerPhone: q.phone,
            companyName: q.companyName,
            gstin: q.gstin,
            billingAddress: addr,
            shippingAddress: addr,
            items,
            ...computeOrderGst(items),
            shippingInr: 0,
            totalInr,
            paymentMethod: 'bank_transfer',
            paymentStatus: 'pending',
            orderStatus: 'confirmed',
            stockState: inStock ? 'reserved' : 'none',
            trackingHistory: [
              historyEvent('Order Confirmed', addr.city, `Order created from accepted B2B quotation ${q.quoteNumber}.`),
            ],
            notes: `Converted from ${q.quoteNumber}`,
          })
          .returning();
        const [updatedQuote] = await tx
          .update(quotations)
          .set({ status: 'converted', convertedOrderId: createdOrder.id, updatedAt: new Date() })
          .where(eq(quotations.id, id))
          .returning(quotationColumns);
        return { order: createdOrder, quotation: updatedQuote };
      });

      await logAudit(req.authCtx!.email, 'CONVERT_QUOTATION', 'quotation', quotation.quoteNumber, `Order ${order.orderNumber}`);
      res.json({ order, quotation });
    } catch (err) {
      sendError(res, err, 'Unable to convert quotation.');
    }
  });

  app.get('/api/admin/quotations/:id/attachment', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const [q] = await db
        .select({ name: quotations.poAttachmentName, data: quotations.poAttachmentData })
        .from(quotations)
        .where(eq(quotations.id, Number(req.params['id'])))
        .limit(1);
      if (!q?.data) {
        res.status(404).json({ error: 'No file is attached to this quotation.' });
        return;
      }
      // Always a download, never opened inside the site, because a stranger uploaded it
      res.attachment(q.name).type('application/octet-stream').send(Buffer.from(q.data, 'base64'));
    } catch (err) {
      sendError(res, err, 'Unable to download the file.');
    }
  });

  // Coupons, Banners, CMS, Reviews, Tickets, Users, Settings
  app.post('/api/admin/coupons', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const b = req.body;
      const created = await db
        .insert(coupons)
        .values({
          code: String(b.code).trim().toUpperCase(),
          description: String(b.description || ''),
          discountType: b.discountType === 'flat' ? 'flat' : 'percent',
          discountValue: Number(b.discountValue),
          minOrderInr: Number(b.minOrderInr || 0),
          maxDiscountInr: Number(b.maxDiscountInr || 10000),
          usageLimit: Number(b.usageLimit || 500),
          expiresAt: String(b.expiresAt || '2027-12-31'),
        })
        .returning();
      res.status(201).json({ coupon: created[0] });
    } catch (err) {
      console.error('Create coupon error:', err);
      res.status(400).json({ error: 'Unable to create coupon.' });
    }
  });

  app.put('/api/admin/coupons/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const [updated] = await db
        .update(coupons)
        .set({ isActive: Boolean(req.body?.isActive) })
        .where(eq(coupons.id, id))
        .returning();
      res.json({ coupon: updated });
    } catch (err) {
      console.error('Update coupon error:', err);
      res.status(400).json({ error: 'Unable to update coupon.' });
    }
  });

  app.put('/api/admin/banners/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const b = req.body;
      const [updated] = await db
        .update(banners)
        .set({
          ...(b.title !== undefined ? { title: String(b.title) } : {}),
          ...(b.subtitle !== undefined ? { subtitle: String(b.subtitle) } : {}),
          ...(b.ctaLabel !== undefined ? { ctaLabel: String(b.ctaLabel) } : {}),
          ...(b.ctaTarget !== undefined ? { ctaTarget: String(b.ctaTarget) } : {}),
          ...(b.isActive !== undefined ? { isActive: Boolean(b.isActive) } : {}),
        })
        .where(eq(banners.id, id))
        .returning();
      await logAudit(req.authCtx!.email, 'UPDATE_BANNER', 'banner', String(id), updated.slot);
      res.json({ banner: updated });
    } catch (err) {
      console.error('Update banner error:', err);
      res.status(400).json({ error: 'Unable to update banner.' });
    }
  });

  const pageFields = z.object({
    title: z.string().trim().min(2, 'Enter a page title.').max(120, 'The title is too long.'),
    content: z.string().trim().min(1, 'Write the page text.').max(60_000, 'The page text is too long.'),
    metaTitle: z.string().trim().max(120).optional().default(''),
    metaDescription: z.string().trim().max(260).optional().default(''),
  });

  app.post('/api/admin/cms', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const parsed = pageFields.extend({ slug: z.string().trim().optional().default('') }).safeParse(req.body);
      if (!parsed.success) throw new UserFacingError(parsed.error.issues[0].message, 400);
      const { slug: typed, ...page } = parsed.data;
      const slug = slugFromTitle(typed || page.title);
      if (!slug) throw new UserFacingError('Write the page address in English letters, such as bulk-terms.', 400);
      if (isReservedSlug(slug)) throw new UserFacingError(`The address /${slug} is already used by the store. Choose another one.`, 409);
      const [created] = await db.insert(cmsPages).values({ slug, ...page }).onConflictDoNothing().returning();
      if (!created) throw new UserFacingError(`A page with the address /${slug} already exists.`, 409);
      await logAudit(req.authCtx!.email, 'CREATE_CMS', 'cms_page', slug, page.title);
      res.status(201).json({ page: created });
    } catch (err) {
      sendError(res, err, 'Unable to add this page.');
    }
  });

  app.put('/api/admin/cms/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const parsed = pageFields.safeParse(req.body);
      if (!parsed.success) throw new UserFacingError(parsed.error.issues[0].message, 400);
      const id = Number(req.params['id']);
      const [current] = await db.select().from(cmsPages).where(eq(cmsPages.id, id)).limit(1);
      if (!current) throw new UserFacingError('This page no longer exists.', 404);
      // Customers see this date as "Last updated", so search texts alone don't change it
      const textChanged = current.title !== parsed.data.title || current.content !== parsed.data.content;
      const [updated] = await db
        .update(cmsPages)
        .set({ ...parsed.data, ...(textChanged ? { updatedAt: new Date() } : {}) })
        .where(eq(cmsPages.id, id))
        .returning();
      await logAudit(req.authCtx!.email, 'UPDATE_CMS', 'cms_page', updated.slug, updated.title);
      res.json({ page: updated });
    } catch (err) {
      sendError(res, err, 'Unable to update page.');
    }
  });

  app.delete('/api/admin/cms/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const [page] = await db.select().from(cmsPages).where(eq(cmsPages.id, id)).limit(1);
      if (!page) throw new UserFacingError('This page no longer exists.', 404);
      if (isBuiltInPage(page.slug)) throw new UserFacingError('The store links to this page, so it can be edited but not deleted.', 409);
      await db.delete(cmsPages).where(eq(cmsPages.id, id));
      await logAudit(req.authCtx!.email, 'DELETE_CMS', 'cms_page', page.slug, page.title);
      res.json({ deleted: page.slug });
    } catch (err) {
      sendError(res, err, 'Unable to delete this page.');
    }
  });

  app.put('/api/admin/reviews/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const status = z.enum(['pending', 'approved', 'rejected']).parse(req.body?.status);
      const [updated] = await db.update(reviews).set({ status }).where(eq(reviews.id, id)).returning();
      res.json({ review: updated });
    } catch (err) {
      console.error('Review moderation error:', err);
      res.status(400).json({ error: 'Unable to moderate review.' });
    }
  });

  app.put('/api/admin/tickets/:id', requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params['id']);
      const status = z.enum(['open', 'in_progress', 'resolved']).parse(req.body?.status);
      const adminReply = String(req.body?.adminReply || '');
      const [updated] = await db
        .update(supportTickets)
        .set({ status, adminReply, updatedAt: new Date() })
        .where(eq(supportTickets.id, id))
        .returning();
      if (updated && adminReply) {
        sendEmail(updated.email, `Reply to your support ticket ${updated.ticketNumber}`, [
          `Dear ${updated.name},`,
          '',
          `About: ${updated.subject}`,
          '',
          adminReply,
        ]);
      }
      res.json({ ticket: updated });
    } catch (err) {
      console.error('Ticket update error:', err);
      res.status(400).json({ error: 'Unable to update ticket.' });
    }
  });

  const ALLOWED_RBAC_PERMISSIONS = [
    'all',
    'products',
    'categories',
    'orders',
    'inventory',
    'quotations',
    'marketing',
    'customers',
    'support',
    'settings',
  ] as const;
  const ALLOWED_RBAC_SET = new Set<string>(ALLOWED_RBAC_PERMISSIONS);

  const createAdminUserSchema = z.object({
    fullName: z.string().trim().min(2, 'Full name is required (min 2 characters).').max(120),
    email: z.string().trim().email('Enter a valid email address.').optional().or(z.literal('')),
    phone: z.string().trim().max(20).optional().or(z.literal('')),
    companyName: z.string().trim().max(150).optional().or(z.literal('')),
    gstin: gstinField,
    role: z.enum(['customer', 'staff', 'manager', 'admin']),
    permissions: z.array(z.string()).optional().default([]),
  });

  app.post('/api/admin/users', requireAdmin, async (req: AuthRequest, res) => {
    try {
      if (req.authCtx!.role !== 'admin') {
        res.status(403).json({ error: 'Only Admin accounts can create new users or assign roles.' });
        return;
      }

      const parsed = createAdminUserSchema.parse(req.body || {});
      const normalizedEmail = (parsed.email || '').toLowerCase();
      const rawPhone = (parsed.phone || '').trim();
      const normalizedPhone = rawPhone ? normalizeIndianPhone(rawPhone) : '';

      if (rawPhone && !normalizedPhone) {
        res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
        return;
      }
      if (!normalizedEmail && !normalizedPhone) {
        res.status(400).json({ error: 'Provide at least an Email ID or a 10-digit Mobile Number.' });
        return;
      }

      if (normalizedEmail) {
        const dupEmail = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail)).limit(1);
        if (dupEmail.length > 0) {
          res.status(409).json({ error: 'A user with this email address already exists.' });
          return;
        }
      }
      if (normalizedPhone) {
        const dupPhone = await db.select({ id: users.id }).from(users).where(eq(users.phone, normalizedPhone)).limit(1);
        if (dupPhone.length > 0) {
          res.status(409).json({ error: 'A user with this mobile number already exists.' });
          return;
        }
      }

      const sanitizedPermissions =
        parsed.role === 'admin'
          ? ['all']
          : Array.from(new Set(parsed.permissions.filter((p) => ALLOWED_RBAC_SET.has(p) && p !== 'all')));

      const placeholderUid = normalizedEmail
        ? `invited:${normalizedEmail}`
        : `phone:${normalizedPhone}`;

      const [created] = await db
        .insert(users)
        .values({
          uid: placeholderUid,
          email: normalizedEmail,
          fullName: parsed.fullName,
          phone: normalizedPhone || '',
          companyName: parsed.companyName || '',
          gstin: (parsed.gstin || '').toUpperCase(),
          role: parsed.role,
          permissions: sanitizedPermissions,
        })
        .returning();

      await logAudit(
        req.authCtx!.email,
        'CREATE_USER',
        'user',
        String(created.id),
        `Created ${parsed.fullName} (${normalizedEmail || normalizedPhone}) with role ${parsed.role}`,
      );
      res.status(201).json({ user: created });
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ error: err.issues[0]?.message || 'Invalid user details.' });
        return;
      }
      console.error('Admin create user error:', err);
      res.status(400).json({ error: 'Unable to create user.' });
    }
  });

  app.put('/api/admin/users/:id/role', requireAdmin, async (req: AuthRequest, res) => {
    try {
      if (req.authCtx!.role !== 'admin') {
        res.status(403).json({ error: 'Only Admin accounts can modify user roles and permissions.' });
        return;
      }
      const id = Number(req.params['id']);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      const role = z.enum(['customer', 'staff', 'manager', 'admin']).parse(req.body?.role);
      const rawPermissions = z.array(z.string()).parse(req.body?.permissions ?? []);
      const sanitizedPermissions =
        role === 'admin'
          ? ['all']
          : Array.from(new Set(rawPermissions.filter((p) => ALLOWED_RBAC_SET.has(p) && p !== 'all')));

      const existingRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (existingRows.length === 0) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      if (isOwnerEmail(existingRows[0].email) && role !== 'admin') {
        res.status(400).json({ error: 'Primary owner account must remain Admin.' });
        return;
      }

      const [updated] = await db
        .update(users)
        .set({ role, permissions: sanitizedPermissions, updatedAt: new Date() })
        .where(eq(users.id, id))
        .returning();
      await logAudit(
        req.authCtx!.email,
        'UPDATE_USER_ROLE',
        'user',
        String(id),
        `Role -> ${role} (${sanitizedPermissions.join(', ') || 'none'})`,
      );
      res.json({ user: updated });
    } catch (err) {
      console.error('User role update error:', err);
      res.status(400).json({ error: 'Unable to update user role.' });
    }
  });

  app.delete('/api/admin/users/:id', requireAdmin, async (req: AuthRequest, res) => {
    try {
      if (req.authCtx!.role !== 'admin') {
        res.status(403).json({ error: 'Only Admin accounts can delete users.' });
        return;
      }
      const id = Number(req.params['id']);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }

      const existingRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (existingRows.length === 0) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const target = existingRows[0];
      if (isOwnerEmail(target.email)) {
        res.status(400).json({ error: 'Primary owner account cannot be deleted.' });
        return;
      }
      if (req.authCtx!.dbUserId && req.authCtx!.dbUserId === id) {
        res.status(400).json({ error: 'You cannot delete your own currently signed-in account.' });
        return;
      }

      await db.transaction(async (tx) => {
        await tx.update(orders).set({ userId: null }).where(eq(orders.userId, id));
        await tx.update(quotations).set({ userId: null }).where(eq(quotations.userId, id));
        await tx.update(reviews).set({ userId: null }).where(eq(reviews.userId, id));
        await tx.update(supportTickets).set({ userId: null }).where(eq(supportTickets.userId, id));
        await tx.delete(users).where(eq(users.id, id));
      });

      await logAudit(
        req.authCtx!.email,
        'DELETE_USER',
        'user',
        String(id),
        `Deleted user ${target.fullName || target.email || target.phone || id} (${target.role})`,
      );
      res.json({ deleted: true, id });
    } catch (err) {
      console.error('Admin delete user error:', err);
      res.status(500).json({ error: 'Unable to delete user.' });
    }
  });

  app.get('/api/admin/ads', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const days = Number(req.query['days']) || 0;
      const since = new Date(days > 0 ? Date.now() - days * 86_400_000 : 0);
      const seesOrders = hasPermission(req.authCtx!, 'orders');
      const seesEnquiries = hasPermission(req.authCtx!, 'quotations');
      const [recentOrders, enquiries] = await Promise.all([
        seesOrders
          ? db
              .select({
                totalInr: orders.totalInr,
                attribution: orders.attribution,
                orderStatus: orders.orderStatus,
                paymentStatus: orders.paymentStatus,
              })
              .from(orders)
              .where(gte(orders.createdAt, since))
          : [],
        seesEnquiries
          ? db.select({ attribution: quotations.attribution }).from(quotations).where(gte(quotations.createdAt, since))
          : [],
      ]);
      res.json({
        testMode: isTestMode(),
        conversionsApi: conversionsApiReady(),
        feedUrl: `${getBaseUrl(req)}/api/feeds/google-merchant.xml`,
        campaigns: campaignReport(recentOrders.filter(countsAsSale), enquiries, attributionLabel),
      });
    } catch (err) {
      sendError(res, err, 'Unable to load the ads report.');
    }
  });

  app.put('/api/admin/settings', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const current = await getBusinessConfig();
      const body = (req.body || {}) as Record<string, unknown>;
      const cleanSocialUrl = (raw: unknown): string => {
        if (typeof raw !== 'string') return '';
        const trimmed = raw.trim();
        if (!trimmed) return '';
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            throw new Error('Only http/https URLs allowed');
          }
          return parsed.toString();
        } catch {
          throw new Error('Invalid social media URL. Please include https://');
        }
      };
      const socialPatch: Record<string, string> = {};
      if ('facebookUrl' in body) socialPatch['facebookUrl'] = cleanSocialUrl(body['facebookUrl']);
      if ('instagramUrl' in body) socialPatch['instagramUrl'] = cleanSocialUrl(body['instagramUrl']);
      if ('youtubeUrl' in body) socialPatch['youtubeUrl'] = cleanSocialUrl(body['youtubeUrl']);
      if ('googleSiteVerification' in body) {
        const rawVer = String(body['googleSiteVerification'] || '').trim();
        // Accept raw token or full meta tag and extract content value cleanly
        const match = rawVer.match(/content=["']([^"']+)["']/i);
        socialPatch['googleSiteVerification'] = (match ? match[1] : rawVer).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 128);
      }
      if ('defaultSeoTitle' in body) socialPatch['defaultSeoTitle'] = String(body['defaultSeoTitle'] || '').trim().slice(0, 100);
      if ('defaultSeoDescription' in body) socialPatch['defaultSeoDescription'] = String(body['defaultSeoDescription'] || '').trim().slice(0, 200);
      if ('seoKeywords' in body) socialPatch['seoKeywords'] = String(body['seoKeywords'] || '').trim().slice(0, 500);
      const ads = readAdIds(body);
      if (ads.problem) {
        res.status(400).json({ error: ads.problem });
        return;
      }
      if (
        ('advancePercent' in body && !(Number.isInteger(body['advancePercent']) && Number(body['advancePercent']) >= 1 && Number(body['advancePercent']) <= 99)) ||
        ('advanceAboveInr' in body && !(Number.isInteger(body['advanceAboveInr']) && Number(body['advanceAboveInr']) >= 0))
      ) {
        res.status(400).json({ error: 'Advance booking: enter a percentage from 1 to 99 and an order amount of 0 or more.' });
        return;
      }
      const next = { ...current, ...body, ...socialPatch, ...ads.patch };
      await db
        .insert(siteSettings)
        .values({ key: 'business_config', value: next })
        .onConflictDoUpdate({
          target: siteSettings.key,
          set: { value: next, updatedAt: new Date() },
        });
      noteAdIds(next as AdIds);
      await logAudit(req.authCtx!.email, 'UPDATE_SETTINGS', 'site_settings', 'business_config', 'Updated store config');
      res.json({ settings: next });
    } catch (err) {
      console.error('Settings update error:', err);
      res.status(400).json({ error: 'Unable to save settings.' });
    }
  });

  app.get('/api/admin/reports/export', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const kind = String(req.query['type'] || 'sales');
      if (kind === 'products') {
        const [rows, allCats, allBrands] = await Promise.all([
          db.select().from(products).orderBy(products.id),
          db.select().from(categories),
          db.select().from(brands),
        ]);
        const catMap = new Map(allCats.map((c) => [c.id, c.slug]));
        const brandMap = new Map(allBrands.map((b) => [b.id, b.slug]));
        const csv =
          '\uFEFF' +
          [
            'sku,model,name,categorySlug,brandSlug,subcategorySlug,mrp,sellingPrice,purchasePrice,gstRate,hsnCode,stock,capacity,motorPower,shortDescription,description,imageUrl',
            ...rows.map((p) =>
              [
                csvCell(p.sku),
                csvCell(p.modelNumber),
                csvCell(p.name),
                csvCell(catMap.get(p.categoryId) || ''),
                csvCell(brandMap.get(p.brandId) || ''),
                csvCell(p.subcategorySlug),
                p.mrpInr,
                p.sellingPriceInr,
                p.purchasePriceInr,
                p.gstRate,
                csvCell(p.hsnCode),
                p.stockAvailable,
                csvCell(p.capacitySpec),
                csvCell(p.motorPowerSpec),
                csvCell(p.shortDescription),
                csvCell(p.description),
                csvCell((p.images || []).join('|')),
              ].join(',')
            ),
          ].join('\n');
        res.type('text/csv; charset=utf-8').attachment('ind-first-choice-products-catalog.csv').send(csv);
        return;
      }
      if (kind === 'inventory') {
        const rows = await db.select().from(products).orderBy(products.id);
        const csv =
          '\uFEFF' +
          [
            'SKU,Model,Name,HSN,GST%,MRP,SellingPrice,PurchasePrice,Available,Reserved,Incoming,Damaged,Warehouse',
            ...rows.map((p) =>
              [
                csvCell(p.sku),
                csvCell(p.modelNumber),
                csvCell(p.name),
                csvCell(p.hsnCode),
                p.gstRate,
                p.mrpInr,
                p.sellingPriceInr,
                hasPermission(req.authCtx!, 'products') ? p.purchasePriceInr : '',
                p.stockAvailable,
                p.stockReserved,
                p.stockIncoming,
                p.stockDamaged,
                csvCell(p.warehouseLocation),
              ].join(',')
            ),
          ].join('\n');
        res.type('text/csv; charset=utf-8').attachment('ind-first-choice-inventory-report.csv').send(csv);
        return;
      }
      const rows = await db.select().from(orders).orderBy(desc(orders.createdAt));
      const csv =
        '\uFEFF' +
        [
          'OrderNumber,Date,Customer,Company,GSTIN,PaymentMethod,PaymentStatus,OrderStatus,SubtotalINR,GSTINR,ShippingINR,TotalINR,AWB,InvoiceNumber,InvoiceDate,DeliveryState,RefundINR,RefundReference,CreditNoteNumber,CreditNoteDate,CreditNoteINR',
          ...rows.map((o) =>
            [
              csvCell(o.orderNumber),
              csvCell(o.createdAt.toISOString().slice(0, 10)),
              csvCell(o.customerName),
              csvCell(o.companyName),
              csvCell(o.gstin),
              csvCell(o.paymentMethod),
              csvCell(o.paymentStatus),
              csvCell(o.orderStatus),
              o.subtotalInr,
              o.gstTotalInr,
              o.shippingInr,
              o.totalInr,
              csvCell(o.awbNumber),
              csvCell(o.invoiceNumber),
              csvCell(o.invoiceDate ? istDate(o.invoiceDate) : ''),
              csvCell(o.shippingAddress.state),
              o.paymentStatus === 'refunded' ? o.refundAmountInr : 0,
              csvCell(o.refundReference),
              csvCell(o.creditNoteNumber),
              csvCell(o.creditNoteDate ? istDate(o.creditNoteDate) : ''),
              o.creditNoteNumber ? o.totalInr : 0,
            ].join(',')
          ),
        ].join('\n');
      res.type('text/csv; charset=utf-8').attachment('ind-first-choice-sales-report.csv').send(csv);
    } catch (err) {
      console.error('Export error:', err);
      res.status(500).json({ error: 'Unable to export CSV report.' });
    }
  });

  // Auto-fill missing SEO Title & Meta Description for products and CMS pages
  app.post('/api/admin/seo/autofill', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const [allProds, allCats, allCms, config] = await Promise.all([
        db.select().from(products),
        db.select().from(categories),
        db.select().from(cmsPages),
        getBusinessConfig(),
      ]);
      const catMap = new Map(allCats.map((c) => [c.id, c.name]));
      let updatedProducts = 0;
      let updatedCms = 0;

      for (const p of allProds) {
        const needsTitle = !p.seoTitle || p.seoTitle.trim().length < 15;
        const needsDesc = !p.seoDescription || p.seoDescription.trim().length < 50;
        if (!needsTitle && !needsDesc) continue;
        const catName = catMap.get(p.categoryId) || 'Industrial Equipment';
        const autoTitle = `${p.name} | IND First Choice`.slice(0, 60);
        const priceNote = p.sellingPriceInr > 0 ? ` at ₹${p.sellingPriceInr.toLocaleString('en-IN')}` : '';
        const autoDesc = `Buy ${p.name} (${catName})${priceNote} from IND First Choice India with GST invoice, warranty & PAN India delivery.`.slice(0, 158);
        await db
          .update(products)
          .set({
            seoTitle: needsTitle ? autoTitle : p.seoTitle,
            seoDescription: needsDesc ? autoDesc : p.seoDescription,
            updatedAt: new Date(),
          })
          .where(eq(products.id, p.id));
        updatedProducts++;
      }

      for (const pg of allCms) {
        const needsTitle = !pg.metaTitle || pg.metaTitle.trim().length < 10;
        const needsDesc = !pg.metaDescription || pg.metaDescription.trim().length < 40;
        if (!needsTitle && !needsDesc) continue;
        const plainExcerpt = plainPageText(fillDetails(pg.content, config)).slice(0, 150);
        await db
          .update(cmsPages)
          .set({
            metaTitle: needsTitle ? `${pg.title} | IND First Choice`.slice(0, 60) : pg.metaTitle,
            metaDescription: needsDesc ? plainExcerpt || `${pg.title} — IND First Choice India industrial machinery.` : pg.metaDescription,
          })
          .where(eq(cmsPages.id, pg.id));
        updatedCms++;
      }

      await logAudit(
        req.authCtx!.email,
        'SEO_AUTOFILL',
        'seo',
        'bulk',
        `Auto-filled SEO on ${updatedProducts} product(s) and ${updatedCms} CMS page(s)`
      );
      res.json({ updatedProducts, updatedCms });
    } catch (err) {
      console.error('SEO autofill error:', err);
      res.status(500).json({ error: 'Unable to auto-fill SEO metadata.' });
    }
  });

  app.use('/api', apiNotFound);

  // ==================== VITE / STATIC SERVING ====================
  const injectSeoHtml = async (rawHtml: string, req: Request): Promise<string> => {
    const base = getBaseUrl(req);
    const reqPath = req.path.replace(/\/+$/, '') || '/';
    let title = 'IND First Choice – Industrial Machinery & Rigging India';
    let desc =
      'Buy concrete mixers, pallet trucks, stackers, electric hoists, winches & rigging hardware across India with GST invoices and PAN India delivery.';
    let keywords = '';
    let verification = '';
    let metaVerification = '';
    let image = `${base}/assets/og-ind-first-choice.jpg`;
    let ogType = 'website';
    let robots = 'index, follow, max-image-preview:large';
    let extraLdBlocks: string[] = [];

    const makeBreadcrumbLd = (items: Array<{ name: string; path: string }>) =>
      `<script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: items.map((item, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: item.name,
          item: `${base}${item.path.startsWith('/') ? item.path : `/${item.path}`}`,
        })),
      }).replace(/</g, '\\u003c')}</script>`;

    try {
      const bizConfig = await getBusinessConfig();
      if (typeof bizConfig['defaultSeoTitle'] === 'string' && bizConfig['defaultSeoTitle'].trim()) {
        title = bizConfig['defaultSeoTitle'].trim();
      }
      if (typeof bizConfig['defaultSeoDescription'] === 'string' && bizConfig['defaultSeoDescription'].trim()) {
        desc = bizConfig['defaultSeoDescription'].trim();
      }
      if (typeof bizConfig['seoKeywords'] === 'string' && bizConfig['seoKeywords'].trim()) {
        keywords = bizConfig['seoKeywords'].trim();
      }
      if (typeof bizConfig['googleSiteVerification'] === 'string' && bizConfig['googleSiteVerification'].trim()) {
        verification = bizConfig['googleSiteVerification'].trim();
      }
      metaVerification = String(bizConfig['metaDomainVerification'] || '');

      if (['/admin', '/cart', '/checkout', '/account', '/order-confirmation', '/payment-return'].some((p) => reqPath === p || reqPath.startsWith(`${p}/`))) {
        robots = 'noindex, nofollow';
      } else if (reqPath === '/catalog') {
        title = 'Industrial Equipment Catalog | IND First Choice';
        extraLdBlocks.push(makeBreadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Catalog', path: '/catalog' }]));
      } else if (reqPath === '/categories') {
        title = 'All Machinery Categories | IND First Choice India';
        desc = 'Browse Construction Machinery, Material Handling, Winches & Hoists, Rigging Hardware, and industrial accessories across India.';
        extraLdBlocks.push(makeBreadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Categories', path: '/categories' }]));
      } else if (reqPath === '/brands') {
        title = 'Authorized Industrial Brands | IND First Choice';
        desc = 'Shop authorized construction and material handling brands including IND First Choice, Talwar Industries, and XCMG across India.';
        extraLdBlocks.push(makeBreadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Brands', path: '/brands' }]));
      } else if (reqPath === '/deals') {
        title = 'Industrial Machinery Deals & Offers | IND First Choice';
        desc = 'Save on concrete mixers, pallet trucks, stackers, electric hoists, and lifting hardware with PAN India GST delivery.';
        extraLdBlocks.push(makeBreadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Deals & Offers', path: '/deals' }]));
      } else if (reqPath === '/bulk-orders') {
        title = 'B2B Bulk Orders & GST Quote | IND First Choice';
        desc = 'Request competitive wholesale B2B quotations for construction machinery, hoists, stackers, and rigging equipment across India.';
        extraLdBlocks.push(makeBreadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Bulk Orders', path: '/bulk-orders' }]));
      } else if (reqPath === '/track-order') {
        title = 'Track Your Machinery Order | IND First Choice';
        desc = 'Track your industrial machinery shipment live across India using your IND First Choice order number.';
        extraLdBlocks.push(makeBreadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Track Order', path: '/track-order' }]));
      } else if (reqPath === '/support') {
        title = 'Customer Support & Help | IND First Choice';
        desc = `Contact IND First Choice sales, dispatch, spare parts, and warranty support on ${DEFAULT_SUPPORT_PHONE}.`;
        extraLdBlocks.push(makeBreadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Support', path: '/support' }]));
      } else if (reqPath.startsWith('/product/')) {
        const slug = decodeURIComponent(reqPath.slice('/product/'.length));
        const rows = await db.select().from(products).where(eq(products.slug, slug)).limit(1);
        if (rows[0]) {
          const p = rows[0];
          const [[catRow], [brandRow], approvedRevs] = await Promise.all([
            db.select().from(categories).where(eq(categories.id, p.categoryId)).limit(1),
            db.select().from(brands).where(eq(brands.id, p.brandId)).limit(1),
            db
              .select({ rating: reviews.rating })
              .from(reviews)
              .where(and(eq(reviews.productId, p.id), eq(reviews.status, 'approved'))),
          ]);
          title = p.seoTitle || `${p.name} | IND First Choice`;
          desc = (p.seoDescription || p.shortDescription || desc).slice(0, 160);
          const absImages = (p.images || []).filter(Boolean).map((img) => toAbsAssetUrl(base, img));
          if (absImages[0]) image = absImages[0];
          ogType = 'product';
          const validUntil = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
          const variant = openingVariant(p.variants, String(req.query['variant'] || ''));
          const { priceInr, inStock } = offerFor(p, variant);
          const productLd: Record<string, unknown> = {
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: p.name,
            sku: itemSku(p, variant),
            mpn: p.modelNumber,
            description: desc,
            category: catRow?.name || 'Industrial Machinery',
            brand: { '@type': 'Brand', name: brandRow?.name || 'IND First Choice' },
            image: absImages.length > 0 ? absImages : [image],
            ...(priceInr !== null ? { offers: {
              '@type': 'Offer',
              url: `${base}${reqPath}`,
              priceCurrency: 'INR',
              price: priceInr,
              priceValidUntil: validUntil,
              itemCondition: 'https://schema.org/NewCondition',
              availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
              seller: { '@type': 'Organization', name: 'IND First Choice' },
            } } : {}),
          };
          if (approvedRevs.length > 0) {
            const avg = approvedRevs.reduce((s, r) => s + r.rating, 0) / approvedRevs.length;
            productLd['aggregateRating'] = {
              '@type': 'AggregateRating',
              ratingValue: avg.toFixed(1),
              reviewCount: approvedRevs.length,
            };
          }
          extraLdBlocks.push(
            `<script type="application/ld+json" id="ifc-product-jsonld">${JSON.stringify(productLd).replace(/</g, '\\u003c')}</script>`,
          );
          extraLdBlocks.push(
            makeBreadcrumbLd([
              { name: 'Home', path: '/' },
              ...(catRow ? [{ name: catRow.name, path: `/category/${catRow.slug}` }] : []),
              { name: p.name, path: `/product/${p.slug}` },
            ]),
          );
        }
      } else if (reqPath.startsWith('/category/')) {
        const parts = reqPath.slice('/category/'.length).split('/').filter(Boolean);
        const catSlug = decodeURIComponent(parts[0] || '');
        const subSlug = parts[1] ? decodeURIComponent(parts[1]) : '';
        const rows = await db.select().from(categories).where(eq(categories.slug, catSlug)).limit(1);
        if (rows[0]) {
          const cat = rows[0];
          const sub = subSlug ? (cat.subcategories || []).find((s) => s.slug === subSlug) : undefined;
          if (sub) {
            title = `${sub.name} — ${cat.name} | IND First Choice`;
            desc = `Shop ${sub.name} under ${cat.name} at IND First Choice India with GST invoices, bulk pricing & PAN India delivery.`.slice(0, 160);
            if (sub.imageUrl || cat.imageUrl) image = toAbsAssetUrl(base, sub.imageUrl || cat.imageUrl);
            extraLdBlocks.push(
              makeBreadcrumbLd([
                { name: 'Home', path: '/' },
                { name: cat.name, path: `/category/${cat.slug}` },
                { name: sub.name, path: `/category/${cat.slug}/${sub.slug}` },
              ]),
            );
          } else {
            title = `${cat.name} | IND First Choice India`;
            desc = (cat.description || desc).slice(0, 160);
            if (cat.imageUrl) image = toAbsAssetUrl(base, cat.imageUrl);
            extraLdBlocks.push(
              makeBreadcrumbLd([
                { name: 'Home', path: '/' },
                { name: cat.name, path: `/category/${cat.slug}` },
              ]),
            );
          }
        }
      } else if (reqPath.startsWith('/brand/')) {
        const slug = decodeURIComponent(reqPath.slice('/brand/'.length));
        const rows = await db.select().from(brands).where(eq(brands.slug, slug)).limit(1);
        if (rows[0]) {
          title = `${rows[0].name} Machinery & Equipment | IND First Choice`;
          desc = (rows[0].description || desc).slice(0, 160);
          extraLdBlocks.push(
            makeBreadcrumbLd([
              { name: 'Home', path: '/' },
              { name: 'Brands', path: '/brands' },
              { name: rows[0].name, path: `/brand/${rows[0].slug}` },
            ]),
          );
        }
      } else if (reqPath !== '/') {
        const slug = reqPath.replace(/^\//, '');
        const rows = await db.select().from(cmsPages).where(eq(cmsPages.slug, slug)).limit(1);
        if (rows[0]) {
          const pg = rows[0];
          title = pg.metaTitle || `${pg.title} | IND First Choice`;
          const pageText = fillDetails(pg.content, await getBusinessConfig());
          desc = (pg.metaDescription || plainPageText(pageText)).slice(0, 160);
          extraLdBlocks.push(
            makeBreadcrumbLd([
              { name: 'Home', path: '/' },
              { name: pg.title, path: `/${pg.slug}` },
            ]),
          );
          if (slug === 'faq') {
            const blocks = pageText
              .split(/\n{2,}/)
              .map((b) => b.trim())
              .filter(Boolean);
            const faqEntries = blocks
              .map((block) => {
                const lines = block.split('\n');
                if (lines.length < 2) return null;
                return {
                  '@type': 'Question',
                  name: lines[0].replace(/^\d+\.\s*/, '').trim(),
                  acceptedAnswer: { '@type': 'Answer', text: lines.slice(1).join(' ').trim() },
                };
              })
              .filter(Boolean);
            if (faqEntries.length > 0) {
              extraLdBlocks.push(
                `<script type="application/ld+json">${JSON.stringify({
                  '@context': 'https://schema.org',
                  '@type': 'FAQPage',
                  mainEntity: faqEntries,
                }).replace(/</g, '\\u003c')}</script>`,
              );
            }
          }
        }
      }
    } catch (err) {
      console.error('SSR meta injection fallback:', err);
    }

    const canonical = `${base}${reqPath}`;
    const safeTitle = escapeXml(title);
    const safeDesc = escapeXml(desc);
    const safeImage = escapeXml(image);
    const safeCanonical = escapeXml(canonical);
    const extraHeadTags = [
      `<link rel="canonical" href="${safeCanonical}" />`,
      `<meta property="og:url" content="${safeCanonical}" />`,
      verification ? `<meta name="google-site-verification" content="${escapeXml(verification)}" />` : '',
      metaVerification ? `<meta name="facebook-domain-verification" content="${escapeXml(metaVerification)}" />` : '',
      ...extraLdBlocks,
    ]
      .filter(Boolean)
      .join('\n    ');

    // Functions, because a $ in a replacement text has a special meaning, and the address can contain one
    let htmlOut = rawHtml
      .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${safeTitle}</title>`)
      .replace(/<meta\s+name="description"[\s\S]*?\/>/, () => `<meta name="description" content="${safeDesc}" />`)
      .replace(/<meta\s+name="robots"[\s\S]*?\/>/, () => `<meta name="robots" content="${robots}" />`)
      .replace(/<meta\s+property="og:type"\s+content="[^"]*"\s*\/>/, () => `<meta property="og:type" content="${ogType}" />`)
      .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*\/>/, () => `<meta property="og:title" content="${safeTitle}" />`)
      .replace(/<meta\s+property="og:description"[\s\S]*?\/>/, () => `<meta property="og:description" content="${safeDesc}" />`)
      .replace(/<meta\s+property="og:image"\s+content="[^"]*"\s*\/>/, () => `<meta property="og:image" content="${safeImage}" />`)
      .replace(/<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/>/, () => `<meta name="twitter:title" content="${safeTitle}" />`)
      .replace(/<meta\s+name="twitter:description"[\s\S]*?\/>/, () => `<meta name="twitter:description" content="${safeDesc}" />`)
      .replace(/<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/>/, () => `<meta name="twitter:image" content="${safeImage}" />`)
      .replace('"/assets/logos/ind-first-choice-logo-header.jpg"', () => `"${escapeXml(base)}/assets/logos/ind-first-choice-logo-header.jpg"`)
      .replace('"/catalog?q={search_term_string}"', () => `"${escapeXml(base)}/catalog?q={search_term_string}"`)
      .replace('</head>', () => `  ${extraHeadTags}\n  </head>`);

    if (keywords) {
      htmlOut = htmlOut.replace(
        /<meta\s+name="keywords"[\s\S]*?\/>/,
        () => `<meta name="keywords" content="${escapeXml(keywords)}" />`,
      );
    }
    return htmlOut;
  };

  if (!SERVE_BUILT_SITE) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', async (req, res) => {
      try {
        const indexPath = path.join(distDir, 'index.html');
        const template = fs.readFileSync(indexPath, 'utf8');
        const html = await injectSeoHtml(template, req);
        res.type('text/html').send(html);
      } catch (err) {
        console.error('Static index fallback error:', err);
        res.sendFile(path.join(distDir, 'index.html'));
      }
    });
  }

  app.use(handleError);

  for (const problem of liveSiteProblems()) console.warn(`SECURITY: ${problem}`);

  if (process.env['ADMIN_2FA_RESET'] === 'true') {
    const removed = await resetTwoFactor(OWNER_SUBJECT);
    if (removed) await logAudit('server', 'RESET_2FA', 'auth', OWNER_SUBJECT, 'Reset with ADMIN_2FA_RESET at startup');
    console.warn('ADMIN_2FA_RESET is on: the owner signs in without 2-step login. Remove it and set up 2-step login again.');
  }

  const runBackup = () => backupIfDue().catch((err) => console.error('Automatic backup failed:', err));
  await runBackup(); // before the one-time data changes of a new version
  setInterval(runBackup, 30 * 60_000).unref();

  try {
    await ensureSeeded();
    await importMachinewalahCatalog();
    await removeOldProducts();
    await fillTopSelling();
    await makeDeliveryFree();
    await updateContactDetails();
    await applyCategoryPhotos();
    await removeSampleOrders();
    await removeSampleTicket();
    await prepareForAds();
    await replaceStorePolicies();
    await replaceCodWithAdvance();
    await applyCatalogSheet();
    await addMissingPhotos();
    await showChosenDrafts();
    await hideOldCranes();
  } catch (err) {
    console.error('Catalog setup failed:', err);
  }
  await getBusinessConfig().catch(() => undefined); // tells the security headers whether ad tags are in use

  const releaseUnpaid = () => {
    expireUnpaidOrders().catch((err) => console.error('Releasing unpaid orders failed:', err));
  };
  setInterval(releaseUnpaid, 5 * 60_000).unref();
  releaseUnpaid();
  const checkPhonePe = () => {
    reconcilePhonePe().catch((err) => console.error('PhonePe check failed:', err));
  };
  setInterval(checkPhonePe, 60_000).unref();
  checkPhonePe();
  const followShipments = () => {
    syncDelhiveryTracking().catch((err) => console.error('Delhivery tracking failed:', err));
  };
  setInterval(followShipments, 10 * 60_000).unref();
  followShipments();
  if (isTestMode()) console.warn('APP_TEST_MODE is on: payments are simulated. Never use this on a live site.');

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`IND First Choice server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
