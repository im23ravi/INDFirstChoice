import crypto from 'node:crypto';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { otpDeliveries, phoneOtps } from '../db/schema.ts';
import { maskPhone } from './phone.ts';
import { isProduction, isTestMode } from './runtime.ts';
import { SERVER_SECRET } from './server-secret.ts';
import { sendWhatsAppCode, whatsappConfigured, type WhatsAppResult } from './whatsapp.ts';

export const CODE_TTL_MS = 5 * 60_000;
export const MAX_WRONG_TRIES = 5;

/** "console" prints the code in the server window. It needs test mode and never runs in production. */
export type LoginChannel = 'whatsapp' | 'console' | 'off';

export function loginChannel(): LoginChannel {
  if (whatsappConfigured()) return 'whatsapp';
  return isTestMode() && !isProduction() ? 'console' : 'off';
}

export const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

export function hashCode(phone: string, salt: string, code: string): string {
  return crypto.createHmac('sha256', SERVER_SECRET).update(`login-code:${phone}:${salt}:${code}`).digest('hex');
}

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function deliver(channel: LoginChannel, phone: string, code: string, fetcher?: typeof fetch): Promise<WhatsAppResult> {
  if (channel === 'whatsapp') return sendWhatsAppCode(phone, code, fetcher);
  if (channel === 'console' && !isProduction()) {
    console.log(`\n  LOGIN CODE for ${maskPhone(phone)}: ${code}  (test mode, not sent on WhatsApp)\n`);
    return { ok: true };
  }
  return { ok: false, reason: 'WhatsApp is not set up' };
}

/** Makes a code, stores its hash and sends it. The previous code stops working once the new one is on its way. */
export async function sendCode(phone: string, channel: LoginChannel, now: number, fetcher?: typeof fetch): Promise<boolean> {
  const code = newCode();
  const salt = crypto.randomBytes(16).toString('hex');
  const [row] = await db
    .insert(phoneOtps)
    .values({
      phone,
      otpHash: hashCode(phone, salt, code),
      otpSalt: salt,
      expiresAt: new Date(now + CODE_TTL_MS),
      createdAt: new Date(now),
    })
    .returning({ id: phoneOtps.id });

  const result = await deliver(channel, phone, code, fetcher);
  if (result.ok) {
    await db
      .update(phoneOtps)
      .set({ consumedAt: new Date(now) })
      .where(and(eq(phoneOtps.phone, phone), lt(phoneOtps.id, row.id), isNull(phoneOtps.consumedAt)));
  } else {
    await db.delete(phoneOtps).where(eq(phoneOtps.id, row.id));
  }
  try {
    await db.insert(otpDeliveries).values({
      phoneMasked: maskPhone(phone),
      channel,
      status: result.ok ? 'sent' : 'failed',
      reason: result.ok ? '' : result.reason,
      createdAt: new Date(now),
    });
  } catch (err) {
    console.error('Delivery log write failed:', err);
  }
  return result.ok;
}

export type CodeCheck = { status: 'ok' | 'none' | 'expired' | 'locked' } | { status: 'wrong'; triesLeft: number };

export async function checkCode(phone: string, code: string, now: number): Promise<CodeCheck> {
  const [latest] = await db
    .select()
    .from(phoneOtps)
    .where(and(eq(phoneOtps.phone, phone), isNull(phoneOtps.consumedAt)))
    .orderBy(desc(phoneOtps.id))
    .limit(1);
  if (!latest) return { status: 'none' };
  if (now >= latest.expiresAt.getTime()) return { status: 'expired' };

  // Counted before the comparison, in one statement, so parallel guesses can't slip past the limit
  const [counted] = await db
    .update(phoneOtps)
    .set({ attempts: sql`${phoneOtps.attempts} + 1` })
    .where(and(eq(phoneOtps.id, latest.id), isNull(phoneOtps.consumedAt), lt(phoneOtps.attempts, MAX_WRONG_TRIES)))
    .returning({ attempts: phoneOtps.attempts });
  if (!counted) return { status: 'locked' };
  if (!sameHash(hashCode(phone, latest.otpSalt, code), latest.otpHash)) {
    const triesLeft = MAX_WRONG_TRIES - counted.attempts;
    return triesLeft > 0 ? { status: 'wrong', triesLeft } : { status: 'locked' };
  }

  const used = await db
    .update(phoneOtps)
    .set({ consumedAt: new Date(now) })
    .where(and(eq(phoneOtps.id, latest.id), isNull(phoneOtps.consumedAt)))
    .returning({ id: phoneOtps.id });
  return { status: used.length === 1 ? 'ok' : 'none' };
}

export const recentDeliveries = () => db.select().from(otpDeliveries).orderBy(desc(otpDeliveries.id)).limit(100);
