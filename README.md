# MACHINZO — Industrial Machinery & Hardware E-Commerce Platform

Complete full-stack industrial e-commerce marketplace built for the Indian market using **React + TypeScript + Tailwind CSS**, **Express (`server.ts`)**, **PostgreSQL (Cloud SQL)** with **Drizzle ORM**, and **Firebase Authentication**.

## Architecture Overview

- **Frontend (`src/`)**: Responsive storefront (`HomePage`, `CatalogPage`, `ProductDetailPage`, `CartCheckoutPage`, `BulkOrdersPage`, `AccountPage`, `AdminPage`, `InfoPages`, `DocumentModal`) with Machinzo brand identity (`#FFC107` Industrial Yellow, `#101419` Black, `#FFFFFF` White, `#F5F6F8` Light Grey, `#FF8500` Accent Orange) and `Manrope` + `JetBrains Mono` typography.
- **Database (`src/db/schema.ts`)**: 14 PostgreSQL tables (`users`, `categories`, `brands`, `products`, `coupons`, `orders`, `quotations`, `reviews`, `support_tickets`, `stock_adjustments`, `banners`, `cms_pages`, `site_settings`, `audit_logs`).
- **Backend (`server.ts`)**: REST APIs for catalog search & filtering, Delhivery PIN serviceability & AWB dispatch (`src/lib/logistics.ts`), Razorpay payment order creation & HMAC-SHA256 verification/webhooks (`src/lib/razorpay.ts`), PhonePe Standard Checkout v2 payments, refunds and webhooks (`src/lib/phonepe.ts`, `src/lib/payments.ts`), customer accounts, B2B RFQ quotations, RBAC admin endpoints, CSV bulk import/export, `sitemap.xml`, `robots.txt`, and Google Merchant XML feed (`/api/feeds/google-merchant.xml`).

## Environment Variables (`.env.example`)

Configure confidential credentials in your server environment / AI Studio Secrets panel (never commit secrets or expose them in client bundles):

See `.env.example` for the full list. The ones that matter before going live:

- `ADMIN_PASSCODE` and `ADMIN_TOKEN_SECRET`: required. The admin panel can't be claimed from the browser on a live site.
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and/or `PHONEPE_CLIENT_ID`, `PHONEPE_CLIENT_SECRET`, `PHONEPE_CLIENT_VERSION`, `PHONEPE_WEBHOOK_USERNAME`, `PHONEPE_WEBHOOK_PASSWORD`: at least one payment gateway. Without any, checkout is switched off. A gateway on test keys is hidden while another one is live.
- `APP_URL`: the site's public address. PhonePe sends customers back to it after payment.
- `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_OTP_TEMPLATE`: without them mobile login is switched off and the login page says so.
- `TRUST_PROXY_HOPS`: the number of proxies in front of the server. If it is wrong, all visitors share one address and the limit of 10 codes per hour blocks everyone.
- `DELHIVERY_API_TOKEN`, `DELHIVERY_PICKUP_NAME`: optional. Without them the admin types in the AWB / LR number.
  With the token, live tracking is on too (`src/lib/delhivery-tracking.ts`): every 10 minutes the scans of shipped orders are read from Delhivery's parcel (B2C) tracking API. Freight (B2B) LR numbers use another Delhivery API and are not followed. An order moves to In Transit and Delivered by itself. A parcel on its way back never changes the order: the shop gets an email and decides.
- `META_CAPI_ACCESS_TOKEN`: optional. See Ads and Tracking.
- `SMTP_*`: optional. Without them no order emails are sent.
- `APP_TEST_MODE=true`: for trying the app out. Simulates payments. A live site (`npm start`) ignores it.

## Setup & Database Commands

1. Install dependencies: `npm install`
2. Push PostgreSQL schema: `npx drizzle-kit push --config=src/db/drizzle.config.ts`
3. Run the checks: `npm run lint` (type check) and `npm test`
4. Start development server on port 3000: `npm run dev`
5. Production build: `npm run build` followed by `npm start`

## Security

- `src/middleware/security.ts` sets the security headers. The Content-Security-Policy lets scripts run only from this site, Razorpay and Google sign-in. The scripts of Meta and Google ads are added only while an ad ID is saved. Any other new outside script must be added there. It is off in `npm run dev`.
- `src/middleware/rate-limit.ts` limits requests per visitor and route. After 10 wrong admin passcodes a visitor waits up to 15 minutes, and after 100 from all visitors together everyone does. The owner can still sign in with Google.
- `src/lib/startup-check.ts` prints `SECURITY:` lines in the server log when a live site has a weak or missing setting. Read them after every deploy.
- Exported CSV cells that Excel would run as a formula start with a `'` (`src/utils/csv.ts`). The product import removes it again.
- Staff can't change their own email, and nobody can type the owner's email into a profile.

## Advance Booking

- Orders above ₹10,000 can be booked with 30% at checkout. The customer pays the rest under **My Orders**, and the server refuses to dispatch before that. The percentage, the amount and Cash on Delivery (off by default) are in **Website Settings**.
- The order is `balance_pending` between the two payments (`src/utils/advance.ts`, `src/lib/payments.ts`). The second payment has its own columns, `balance_payment_*`. Existing databases need them (`npx drizzle-kit push`) before the server starts.
- A refund goes back through the gateway by itself only up to the first payment. Once both parts are paid, refund both in the gateway's dashboard and enter the reference.

## Policies and Information Pages

- The policy texts of a new store are in `src/db/store-policies.ts`. An existing store gets them once, at the first start of this version, and a backup is made before. After that the admin edits them under **Coupons, Banners & CMS**, where pages can be added too. New pages appear in the footer.
- `src/utils/page-text.ts` has the marks for headings, lists and links, and the details such as `{{phone}}` and `{{address}}`. They come from **Website Settings**.
- `{{codTerms}}` and `{{deliveryCharges}}` follow the COD and delivery settings, so the policies can't say something else than the checkout.

## Login with a Code on WhatsApp

- `src/routes/login-code.ts` has the routes and limits, `src/lib/login-code.ts` makes and checks codes, and `src/lib/whatsapp.ts` calls Meta's Cloud API.
- A code has 6 digits, works once, for 5 minutes, and allows 5 wrong tries. Only an HMAC of it is stored.
- Limits: 3 sends per number in 10 minutes, 10 sends per IP address in an hour, 10 tries per number in 10 minutes. They are kept in memory, so they start again when the server restarts and need changing before running more than one server.
- The login is an httpOnly, Secure, SameSite cookie. Browsers accept it on `https://` and on `http://localhost`, not on a plain `http://` network address.
- Every change under `/api` must come from the same site (`src/middleware/same-origin.ts`). Webhooks are exempt.
- With `APP_TEST_MODE=true`, outside production and without WhatsApp settings, codes are printed in the server window. They are never in an API response.
- The admin panel shows which settings are set and the delivery log under **WhatsApp Login**.
- Existing databases need the `otp_deliveries` table (`npx drizzle-kit push`) before the server starts.

## Backup and 2-Step Admin Login

Both are in the admin panel under **Backup & 2-Step Login**.

- **Backup** (`src/lib/backup.ts`): made when the server starts and every 6 hours, on demand, and before every restore, into `BACKUP_DIR`. Kept: everything from the last 2 days, one per day for 30 days, one per month for a year, and every backup made by hand. A restore runs in one transaction, so it either completes or changes nothing. The files contain customer data but no login secrets.
- A new table must be added to `BACKUP_TABLES` in `src/lib/backup.ts`, parents before children. The server refuses to back up while one is missing.
- The backup folder is on the server's own disk. On a live site also switch on the database provider's backups, and never use a folder that is wiped on redeploy.
- **2-step login** (`src/lib/two-factor.ts`): authenticator app codes (TOTP), one entry per person, checked for every way of signing in. The passcode and the owner's Google account share the owner's entry. It is off until the person sets it up.
- Lost phone: use a recovery code, or for staff ask a full admin to reset it. If the owner has lost the codes too, restart once with `ADMIN_2FA_RESET=true`.

## GST Credit Notes

- An invoiced order that is undone gets a credit note for the full invoice, numbered `CN/26-27/00001` in its own series per financial year. It is made when returned goods are received and when an invoiced order is cancelled. **Issue Credit Note** in the admin panel covers goods that never came back and orders from before this feature.
- Once it is issued, the order's status can't be changed and the order can't be reopened, because its invoice no longer stands.
- Staff open it from Orders, Returns & Refunds, or Invoices. Customers download it from My Orders. The sales report CSV lists its number, date and amount.
- Existing databases need the `credit_note_number` and `credit_note_date` columns on `orders` (`npx drizzle-kit push`) before the server starts.

## Ads and Tracking

- The IDs of Meta Pixel, GA4 and Google Ads are entered in the admin panel under **Ads & Tracking** (`src/utils/ads.ts` checks them). Without an ID nothing is loaded and visitors are not asked anything. In test mode tracking is always off.
- `src/utils/tracking.ts` loads the tags only after the visitor chose **Accept**, and sends product view, add to cart, checkout, purchase, enquiry and WhatsApp / phone taps. Page views are left to the tags: keep "Enhanced measurement" on in GA4.
- `src/lib/ad-events.ts` also sends paid orders and enquiries from the server (Meta Conversions API), with consent only and with email and phone hashed. Both use the same event ID, so Meta counts a sale once.
- `orders.attribution` and `quotations.attribution` hold where the customer came from, for 30 days after the last campaign link. Click IDs are kept only with consent.
- `/api/feeds/google-merchant.xml` (`src/lib/product-feed.ts`) lists every option as its own product, for Google Merchant Center and the Meta catalog. Its IDs are the SKUs used in the cart and by the tags (`itemSku`); all of them must stay the same. Links open the page on that option.
- While a free delivery threshold is set, the feed has no shipping cost, and it must be entered in Merchant Center.
- **Get Best Price / Callback** on product pages saves a `quotations` row with `request_type` = `callback`, shown under Wholesale Enquiries.
- Existing databases need `orders.attribution`, `quotations.attribution` and `quotations.request_type` (`npx drizzle-kit push`) before the server starts.

## Delivery PIN Code

- The header (`src/components/DeliveryPinPicker.tsx`) asks for a PIN code and shows its city, state and delivery dates. It is kept in the browser and used on product pages and as the first value at checkout.
- `src/lib/pincodes.json` has the city and state of about 19,500 PIN codes. Source: India Post / data.gov.in (Government Open Data License - India), through the MIT-licensed npm package `india-pincode` 2.5.9. The city is the district under its everyday name. About 100 PIN codes without a usable district in the source got the one of their neighbours.
- With `DELHIVERY_API_TOKEN`, Delhivery decides whether a PIN code is served and has COD. Without it every known PIN code counts as served.
- Delivery days are set per state in `DAYS_BY_STATE` in `src/lib/logistics.ts`, counted by road from Kanpur. They are estimates, not courier data.

## Store Animations

- Scroll reveals, the photo that flies to the cart and the badge bounce are in `src/utils/motion.ts`. The entrance keyframes are in `src/index.css`. No animation library is used.
- The home banner moves to the next slide every 5 seconds (`SLIDE_INTERVAL_MS` in `src/pages/HomePage.tsx`) and waits while the mouse is on it.
- Checkout forms and the admin panel are deliberately not animated.
- Everything switches off when the visitor's device asks for reduced motion (on Windows: Settings > Accessibility > Visual effects > Animation effects).

## Laptop Version

`laptop/release.sh <number>` builds the version that runs on the owner's Windows laptop without installing anything: it has its own `node.exe` and keeps its database (PGlite) in a `data` folder. Run `npm install` first, and use a number one higher than the last release (20 was delivered on 2 January 2027).

- Result: `build/laptop-v<number>/`. On the laptop, the parts go into the `setup` folder and `Machinzo Start.bat` next to it. Opening the start file installs the new version and keeps `data`, `backups`, `keys.txt` and `session.key`.
- A change to `src/db/schema.ts` also needs an `ALTER TABLE ... IF NOT EXISTS` or `CREATE TABLE IF NOT EXISTS` in `laptop/db.ts`, or older laptop data stops working.
- A new key needs its name in `laptop/app/keys.mjs` and a line in `laptop/app/keys-template.txt`.
- It always runs in test mode: it is for trying the shop on one computer, not for the live site.

## Testing Checklist

1. **Storefront & Catalog**: Browse categories from the yellow **All Categories** mega menu, test live search autocomplete, filter by brand/capacity/motor power/price, and compare up to 4 products side-by-side.
2. **Product Detail & PIN Freight**: Select capacity/motor variants, check Indian PIN code serviceability (e.g. `400001`, `110001`, `560001`), inspect technical specs, and download the printable technical datasheet.
3. **Cart, Coupons & Checkout**: Apply coupon codes (`MECH10`, `BULK5000`, `FIRST5`), enter optional B2B Company Name & GSTIN, complete a test payment (`APP_TEST_MODE=true`) or Cash on Delivery, and download/print the GST Tax Invoice.
4. **B2B Bulk RFQ**: Submit a bulk order quotation with PO reference on `/bulk-orders`, then review, price, export PDF, and convert it to a live order inside the Admin Console.
5. **Admin Console**: Open **Admin Portal** from the navigation bar, enter your admin passcode (or sign in with the authorized Google account), manage products, import CSVs, generate Delhivery AWBs, adjust warehouse stock, and export sales/inventory CSV reports.
