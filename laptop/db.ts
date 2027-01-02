import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '../src/db/schema.ts';
// Laptop version: embedded PostgreSQL stored in the "data" folder. build.mjs puts this file in place of src/db/index.ts.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dataDir = process.env['DEMO_DATA_DIR'] || path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const client = new PGlite(dataDir);
await client.waitReady;
const has = await client.query("select 1 from information_schema.tables where table_name='products'");
if (has.rows.length === 0) await client.exec(fs.readFileSync(path.join(root, 'app/schema.sql'), 'utf8'));
// Bring a database made by the first demo version up to date; it keeps everything already entered.
await client.exec(`
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_state text DEFAULT 'reserved' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_number text DEFAULT '' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS invoice_date timestamp;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_amount_inr integer DEFAULT 0 NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_reference text DEFAULT '' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_gateway text DEFAULT 'razorpay' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_url text DEFAULT '' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS credit_note_number text DEFAULT '' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS credit_note_date timestamp;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS balance_payment_ref text DEFAULT '' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS balance_payment_id text DEFAULT '' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS balance_payment_url text DEFAULT '' NOT NULL;
  ALTER TABLE quotations ADD COLUMN IF NOT EXISTS po_attachment_data text DEFAULT '' NOT NULL;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS attribution jsonb DEFAULT '{}'::jsonb NOT NULL;
  ALTER TABLE quotations ADD COLUMN IF NOT EXISTS attribution jsonb DEFAULT '{}'::jsonb NOT NULL;
  ALTER TABLE quotations ADD COLUMN IF NOT EXISTS request_type text DEFAULT 'quotation' NOT NULL;
  CREATE TABLE IF NOT EXISTS otp_deliveries (
    id serial PRIMARY KEY NOT NULL, phone_masked text NOT NULL, channel text NOT NULL, status text NOT NULL,
    reason text DEFAULT '' NOT NULL, created_at timestamp DEFAULT now() NOT NULL
  );
  CREATE TABLE IF NOT EXISTS counters (key text PRIMARY KEY NOT NULL, value integer DEFAULT 0 NOT NULL);
`);
export const db = drizzle(client, { schema });
