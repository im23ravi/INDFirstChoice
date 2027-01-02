import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { and, eq, like } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { SERVER_SECRET } from '../lib/server-secret.ts';
import { OWNER_SUBJECT, staffSubject, twoFactorStatus } from '../lib/two-factor.ts';

const OWNER_EMAIL = (process.env['ADMIN_EMAIL'] || 'ravi02552@gmail.com').toLowerCase();

export interface AuthenticatedContext {
  uid: string;
  email: string;
  phone?: string;
  /** The email Firebase verified at sign-in, never one typed into a profile. */
  verifiedEmail?: string;
  dbUserId: number;
  role: string;
  permissions: string[];
  isAdminSession?: boolean;
  authMethod?: 'firebase' | 'phone_otp' | 'admin_passcode';
  /** Whose authenticator entry applies. Set for everyone who may open the admin panel. */
  twoFactorSubject?: string;
  /** The first step was right but the authenticator code is still missing, so there are no admin rights yet. */
  twoFactorPending?: boolean;
}

export interface AuthRequest extends Request {
  authCtx?: AuthenticatedContext;
}

export function createAdminSessionToken(email: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      email,
      role: 'admin',
      exp: Date.now() + 1000 * 60 * 60 * 8,
    }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SERVER_SECRET).update(payload).digest('base64url');
  return `mcz_adm_${payload}.${sig}`;
}

export function verifyAdminSessionToken(token: string): { email: string; role: string } | null {
  if (!token.startsWith('mcz_adm_')) return null;
  const raw = token.slice('mcz_adm_'.length);
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SERVER_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email: string;
      role: string;
      exp: number;
    };
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return { email: parsed.email, role: parsed.role };
  } catch {
    return null;
  }
}

const CUSTOMER_SESSION_MS = 1000 * 60 * 60 * 24 * 7;
// The __Host- prefix makes the browser insist on Secure and on this exact host
const SESSION_COOKIE = '__Host-ifc_session';
const SESSION_COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: 'strict', path: '/' } as const;

export function setCustomerSession(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, { ...SESSION_COOKIE_OPTIONS, maxAge: CUSTOMER_SESSION_MS });
}

export function clearCustomerSession(res: Response) {
  res.clearCookie(SESSION_COOKIE, SESSION_COOKIE_OPTIONS);
}

export function readSessionCookie(req: Request): string {
  const prefix = `${SESSION_COOKIE}=`;
  const part = (req.headers.cookie || '').split(';').find((c) => c.trim().startsWith(prefix));
  return part ? part.trim().slice(prefix.length) : '';
}

export function createCustomerSessionToken(userId: number, phone: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      phone,
      kind: 'phone_otp',
      exp: Date.now() + CUSTOMER_SESSION_MS,
    }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SERVER_SECRET).update(`usr:${payload}`).digest('base64url');
  return `mcz_usr_${payload}.${sig}`;
}

export function verifyCustomerSessionToken(token: string): { dbUserId: number; phone: string } | null {
  if (!token.startsWith('mcz_usr_')) return null;
  const raw = token.slice('mcz_usr_'.length);
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SERVER_SECRET).update(`usr:${payload}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid: number;
      phone: string;
      kind: string;
      exp: number;
    };
    if (parsed.kind !== 'phone_otp' || !parsed.uid || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    return { dbUserId: Number(parsed.uid), phone: String(parsed.phone || '') };
  } catch {
    return null;
  }
}

export async function getOrCreatePhoneUser(normalizedPhone: string) {
  const phoneUid = `phone:${normalizedPhone}`;
  try {
    const existingByUid = await db.select().from(users).where(eq(users.uid, phoneUid)).limit(1);
    if (existingByUid.length > 0) {
      return { user: existingByUid[0], isNewUser: false };
    }

    // Only accounts an admin invited may be claimed by phone. A number typed into someone's own profile is unverified.
    const existingByPhone = await db
      .select()
      .from(users)
      .where(and(eq(users.phone, normalizedPhone), like(users.uid, 'invited:%')))
      .limit(1);
    if (existingByPhone.length > 0) {
      return { user: existingByPhone[0], isNewUser: false };
    }

    const inserted = await db
      .insert(users)
      .values({
        uid: phoneUid,
        email: '',
        fullName: '',
        phone: normalizedPhone,
        role: 'customer',
        permissions: [],
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          phone: normalizedPhone,
          updatedAt: new Date(),
        },
      })
      .returning();
    return { user: inserted[0], isNewUser: true };
  } catch (error) {
    console.error('Database phone user upsert failed:', error);
    throw new Error('Failed to synchronize mobile user profile.', { cause: error });
  }
}

export async function getOrCreateDbUser(uid: string, email: string, fullName = '') {
  const normalizedEmail = email.toLowerCase().trim();
  const isOwner = normalizedEmail === OWNER_EMAIL;
  try {
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing.length > 0) {
      const current = existing[0];
      if (isOwner && current.role !== 'admin') {
        const updated = await db
          .update(users)
          .set({ role: 'admin', email: normalizedEmail, permissions: ['all'], updatedAt: new Date() })
          .where(eq(users.id, current.id))
          .returning();
        return updated[0];
      }
      return current;
    }

    if (normalizedEmail) {
      // Phone accounts can type any email into their profile, so they are never matched here.
      const existingByEmail = await db
        .select()
        .from(users)
        .where(and(eq(users.email, normalizedEmail), like(users.uid, 'invited:%')))
        .limit(1);
      if (existingByEmail.length > 0) {
        const current = existingByEmail[0];
        const nextRole = isOwner ? 'admin' : current.role;
        const nextPermissions = isOwner ? ['all'] : current.permissions;
        const updated = await db
          .update(users)
          .set({
            uid,
            fullName: current.fullName || fullName || normalizedEmail.split('@')[0] || 'Customer',
            role: nextRole,
            permissions: nextPermissions,
            updatedAt: new Date(),
          })
          .where(eq(users.id, current.id))
          .returning();
        return updated[0];
      }
    }

    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: normalizedEmail,
        fullName: fullName || normalizedEmail.split('@')[0] || 'Customer',
        role: isOwner ? 'admin' : 'customer',
        permissions: isOwner ? ['all'] : [],
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          updatedAt: new Date(),
        },
      })
      .returning();
    return inserted[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Failed to synchronize user profile.', { cause: error });
  }
}

export const STAFF_ROLES: readonly string[] = ['admin', 'manager', 'staff'];

export function isOwnerEmail(email: string): boolean {
  return email.toLowerCase() === OWNER_EMAIL;
}

/** Proof that the second step was done. `enabledAt` ties it to the current setup, so a reset ends older proofs. */
export function createTwoFactorProof(subject: string, enabledAt: string): string {
  const payload = Buffer.from(JSON.stringify({ subject, enabledAt, exp: Date.now() + 1000 * 60 * 60 * 8 })).toString('base64url');
  const sig = crypto.createHmac('sha256', SERVER_SECRET).update(`2fa:${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

function isValidTwoFactorProof(proof: string, subject: string, enabledAt: string): boolean {
  const [payload, sig, extra] = proof.split('.');
  if (!payload || !sig || extra !== undefined) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(crypto.createHmac('sha256', SERVER_SECRET).update(`2fa:${payload}`).digest('base64url'));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { subject: string; enabledAt: string; exp: number };
  return parsed.subject === subject && parsed.enabledAt === enabledAt && Date.now() < parsed.exp;
}

/** Every way of signing in passes through here, so none of them can go around the second step. */
async function resolveAuthFromRequest(req: Request): Promise<AuthenticatedContext | null> {
  const ctx = await resolveFirstStep(req);
  if (!ctx || !STAFF_ROLES.includes(ctx.role)) return ctx;
  const isOwner = ctx.isAdminSession || (ctx.authMethod === 'firebase' && isOwnerEmail(ctx.verifiedEmail || ''));
  const subject = isOwner ? OWNER_SUBJECT : staffSubject(ctx.uid);
  const pending = { ...ctx, twoFactorSubject: subject, role: 'customer', permissions: [], twoFactorPending: true };
  try {
    const { enabledAt } = await twoFactorStatus(subject);
    const proof = String(req.headers['x-admin-2fa'] || '');
    if (enabledAt && !isValidTwoFactorProof(proof, subject, enabledAt)) return pending;
    return { ...ctx, twoFactorSubject: subject };
  } catch (error) {
    console.error('2-step login check failed:', error);
    return pending;
  }
}

/** A login with a WhatsApp code lives only in its cookie, which page scripts can't read. */
async function resolveCustomerCookie(req: Request): Promise<AuthenticatedContext | null> {
  const customerSession = verifyCustomerSessionToken(readSessionCookie(req));
  if (!customerSession) return null;
  try {
    const rows = await db.select().from(users).where(eq(users.id, customerSession.dbUserId)).limit(1);
    if (rows.length === 0) return null;
    const dbUser = rows[0];
    return {
      uid: dbUser.uid,
      email: dbUser.email,
      phone: dbUser.phone,
      dbUserId: dbUser.id,
      role: dbUser.role,
      permissions: dbUser.permissions,
      authMethod: 'phone_otp',
    };
  } catch (error) {
    console.error('Customer session lookup failed:', error);
    return null;
  }
}

async function resolveFirstStep(req: Request): Promise<AuthenticatedContext | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader) return resolveCustomerCookie(req);
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;

  const adminSession = verifyAdminSessionToken(token);
  if (adminSession) {
    return {
      uid: 'admin_passcode_session',
      email: adminSession.email,
      dbUserId: 0,
      role: 'admin',
      permissions: ['all'],
      isAdminSession: true,
      authMethod: 'admin_passcode',
    };
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email_verified ? decoded.email || '' : '';
    const dbUser = await getOrCreateDbUser(decoded.uid, email, decoded.name || '');
    return {
      uid: decoded.uid,
      email: dbUser.email,
      verifiedEmail: email.toLowerCase(),
      phone: dbUser.phone,
      dbUserId: dbUser.id,
      role: dbUser.role,
      permissions: dbUser.permissions,
      authMethod: 'firebase',
    };
  } catch (error) {
    console.error('Token verification failed:', error);
    return null;
  }
}

export const optionalAuth = async (req: AuthRequest, _res: Response, next: NextFunction) => {
  req.authCtx = (await resolveAuthFromRequest(req)) ?? undefined;
  next();
};

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const ctx = await resolveAuthFromRequest(req);
  if (!ctx) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.authCtx = ctx;
  next();
};

/** Which permission each admin area needs. Anything not listed is refused to everyone except full admins. */
const AREA_PERMISSION: Record<string, string> = {
  products: 'products',
  categories: 'categories',
  brands: 'categories',
  orders: 'orders',
  inventory: 'inventory',
  quotations: 'quotations',
  coupons: 'marketing',
  banners: 'marketing',
  cms: 'marketing',
  seo: 'marketing',
  reviews: 'support',
  tickets: 'support',
  settings: 'settings',
  ads: 'settings',
};
const REPORT_PERMISSION: Record<string, string> = { sales: 'orders', inventory: 'inventory', products: 'products' };

export function hasPermission(ctx: AuthenticatedContext, permission: string): boolean {
  return ctx.role === 'admin' || ctx.permissions.includes('all') || ctx.permissions.includes(permission);
}

function mayUseAdminRoute(ctx: AuthenticatedContext, req: Request): boolean {
  if (ctx.role === 'admin') return true;
  const area = req.path.split('/')[3] || '';
  if (area === 'dashboard') return true; // the handler returns only what the person may see
  if (area === '2fa') return true; // everyone manages their own 2-step login
  const needed =
    area === 'reports' ? REPORT_PERMISSION[String(req.query['type'] || 'sales')] : AREA_PERMISSION[area];
  return Boolean(needed) && hasPermission(ctx, needed);
}

export const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const ctx = await resolveAuthFromRequest(req);
  if (!ctx) {
    res.status(401).json({ error: 'Admin authentication required.' });
    return;
  }
  if (ctx.twoFactorPending) {
    res.status(401).json({ error: 'Enter the code from your authenticator app.', twoFactorRequired: true });
    return;
  }
  if (!STAFF_ROLES.includes(ctx.role)) {
    res.status(403).json({ error: 'Forbidden: Admin or staff privileges required.' });
    return;
  }
  if (!mayUseAdminRoute(ctx, req)) {
    res.status(403).json({ error: 'You do not have permission for this section.' });
    return;
  }
  req.authCtx = ctx;
  next();
};
