import crypto from 'node:crypto';
import { eq, like } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { siteSettings } from '../db/schema.ts';
import { TWO_FACTOR_KEY_PREFIX } from '../db/credentials.ts';
import { UserFacingError } from './orders.ts';

/** The owner is one person with two ways in (passcode and Google), so both share one authenticator entry. */
export const OWNER_SUBJECT = 'owner';
export const staffSubject = (uid: string) => `user:${uid}`;

interface TwoFactorRecord extends Record<string, unknown> {
  secret: string;
  enabledAt: string; // empty while the setup is not confirmed with a first code
  lastStep: number; // the newest code used, so that a code never works twice
  recovery: string[]; // hashes of the unused recovery codes
}

const STEP_SECONDS = 30;
const RECOVERY_CODE_COUNT = 10;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const keyFor = (subject: string) => `${TWO_FACTOR_KEY_PREFIX}${subject}`;

function toBase32(bytes: Buffer): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) || []).map((chunk) => BASE32[parseInt(chunk.padEnd(5, '0'), 2)]).join('');
}

function fromBase32(text: string): Buffer {
  let bits = '';
  for (const ch of text) bits += BASE32.indexOf(ch).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) || []).map((chunk) => parseInt(chunk, 2)));
}

/** The 6-digit code of RFC 6238 (SHA-1, 30 seconds), as every authenticator app shows it. */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** The step a code belongs to, or null. One step either side allows for a phone clock that is slightly off. */
function matchingStep(record: TwoFactorRecord, code: string): number | null {
  const now = Math.floor(Date.now() / 1000 / STEP_SECONDS);
  for (const step of [now, now - 1, now + 1]) {
    if (step > record.lastStep && sameText(totpCode(record.secret, step), code)) return step;
  }
  return null;
}

const cleanCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashRecovery = (code: string) => crypto.createHash('sha256').update(`recovery:${cleanCode(code)}`).digest('hex');

function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const text = toBase32(crypto.randomBytes(10)).slice(0, 12);
    return `${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8)}`;
  });
  return { codes, hashes: codes.map(hashRecovery) };
}

async function readRecord(subject: string): Promise<TwoFactorRecord | null> {
  const [row] = await db.select().from(siteSettings).where(eq(siteSettings.key, keyFor(subject))).limit(1);
  return (row?.value as TwoFactorRecord | undefined) ?? null;
}

export async function twoFactorStatus(subject: string): Promise<{ enabledAt: string; recoveryLeft: number }> {
  const record = await readRecord(subject);
  return record?.enabledAt
    ? { enabledAt: record.enabledAt, recoveryLeft: record.recovery.length }
    : { enabledAt: '', recoveryLeft: 0 };
}

/** The subjects that have 2-step login on. */
export async function twoFactorSubjects(): Promise<Set<string>> {
  const rows = await db.select().from(siteSettings).where(like(siteSettings.key, `${TWO_FACTOR_KEY_PREFIX}%`));
  return new Set(rows.filter((r) => r.value['enabledAt']).map((r) => r.key.slice(TWO_FACTOR_KEY_PREFIX.length)));
}

/** Starts a setup. Nothing changes at login until the first code is confirmed. */
export async function beginTwoFactorSetup(subject: string, account: string): Promise<{ secret: string; uri: string }> {
  const secret = toBase32(crypto.randomBytes(20));
  const value: TwoFactorRecord = { secret, enabledAt: '', lastStep: 0, recovery: [] };
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(siteSettings).where(eq(siteSettings.key, keyFor(subject))).for('update');
    if (row?.value['enabledAt']) throw new UserFacingError('2-step login is already on.', 409);
    await tx
      .insert(siteSettings)
      .values({ key: keyFor(subject), value })
      .onConflictDoUpdate({ target: siteSettings.key, set: { value, updatedAt: new Date() } });
  });
  const issuer = 'IND First Choice';
  const label = encodeURIComponent(`${issuer}:${account}`);
  return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}` };
}

// Wrong codes per person. Together with the passcode this makes guessing a 6-digit code hopeless.
const MAX_WRONG_CODES = 5;
const WRONG_CODE_WINDOW_MS = 15 * 60_000;
const wrongCodes = new Map<string, { count: number; resetAt: number }>();

function assertMayTry(subject: string) {
  const entry = wrongCodes.get(subject);
  if (entry && Date.now() > entry.resetAt) wrongCodes.delete(subject);
  else if (entry && entry.count >= MAX_WRONG_CODES) {
    const minutes = Math.ceil((entry.resetAt - Date.now()) / 60_000);
    throw new UserFacingError(`Too many wrong codes. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, 429);
  }
  // Counted before the check, so that parallel guesses can't slip past the limit
  const current = wrongCodes.get(subject) ?? { count: 0, resetAt: Date.now() + WRONG_CODE_WINDOW_MS };
  current.count += 1;
  wrongCodes.set(subject, current);
}

/** Checks a code and applies `change` to the record in the same transaction. Throws when the code is wrong. */
async function withValidCode(
  subject: string,
  code: string,
  options: { pending?: boolean; allowRecovery?: boolean },
  change: (record: TwoFactorRecord) => TwoFactorRecord | null,
): Promise<{ usedRecovery: boolean; record: TwoFactorRecord }> {
  assertMayTry(subject);
  const typed = cleanCode(code);
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(siteSettings).where(eq(siteSettings.key, keyFor(subject))).for('update');
    const record = row?.value as TwoFactorRecord | undefined;
    if (!record || Boolean(record.enabledAt) === Boolean(options.pending)) {
      throw new UserFacingError(options.pending ? 'Start the setup again.' : '2-step login is not on.', 409);
    }
    const next = { ...record };
    const step = matchingStep(record, typed);
    let usedRecovery = false;
    if (step !== null) {
      next.lastStep = step;
    } else {
      const hash = hashRecovery(typed);
      if (!options.allowRecovery || !record.recovery.includes(hash)) {
        throw new UserFacingError('That code is not correct. Check the newest code in your authenticator app.', 400);
      }
      next.recovery = record.recovery.filter((h) => h !== hash);
      usedRecovery = true;
    }
    const saved = change(next);
    if (saved) {
      await tx.update(siteSettings).set({ value: saved, updatedAt: new Date() }).where(eq(siteSettings.id, row.id));
    } else {
      await tx.delete(siteSettings).where(eq(siteSettings.id, row.id));
    }
    return { usedRecovery, record: saved ?? next };
  });
  wrongCodes.delete(subject);
  return result;
}

/** Turns 2-step login on after the first correct code, and returns the recovery codes. They are shown only this once. */
export async function enableTwoFactor(subject: string, code: string): Promise<{ codes: string[]; enabledAt: string }> {
  const { codes, hashes } = newRecoveryCodes();
  const { record } = await withValidCode(subject, code, { pending: true }, (r) => ({
    ...r,
    enabledAt: new Date().toISOString(),
    recovery: hashes,
  }));
  return { codes, enabledAt: record.enabledAt };
}

export async function useTwoFactorCode(subject: string, code: string) {
  const { usedRecovery, record } = await withValidCode(subject, code, { allowRecovery: true }, (r) => r);
  return { usedRecovery, recoveryLeft: record.recovery.length, enabledAt: record.enabledAt };
}

export async function renewRecoveryCodes(subject: string, code: string): Promise<string[]> {
  const { codes, hashes } = newRecoveryCodes();
  await withValidCode(subject, code, {}, (r) => ({ ...r, recovery: hashes }));
  return codes;
}

export async function disableTwoFactor(subject: string, code: string): Promise<void> {
  await withValidCode(subject, code, { allowRecovery: true }, () => null);
}

/** Removes 2-step login without a code: for a staff member who lost their phone, or the owner's reset at startup. */
export async function resetTwoFactor(subject: string): Promise<boolean> {
  const removed = await db.delete(siteSettings).where(eq(siteSettings.key, keyFor(subject))).returning({ id: siteSettings.id });
  wrongCodes.delete(subject);
  return removed.length > 0;
}
