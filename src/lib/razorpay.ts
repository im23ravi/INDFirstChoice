import crypto from 'node:crypto';
import { razorpayCredentials, simulationAllowed } from './gateways.ts';

const API = 'https://api.razorpay.com/v1';
const TEST_PAYMENT_PREFIX = 'pay_test_';

export interface RazorpayOrderResult {
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
  keyId: string | null;
  mode: 'live' | 'test';
}

async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const creds = razorpayCredentials();
  if (!creds) throw new Error('Razorpay is not configured.');
  const resp = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${creds.keyId}:${creds.keySecret}`).toString('base64')}`,
      'Content-Type': 'application/json',
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  if (!resp.ok) throw new Error(`Razorpay ${method} ${path} failed (${resp.status}): ${await resp.text()}`);
  return (await resp.json()) as T;
}

export async function createRazorpayPaymentOrder(amountInr: number, receipt: string): Promise<RazorpayOrderResult> {
  const amountPaise = Math.round(amountInr * 100);
  const creds = razorpayCredentials();
  if (creds) {
    const data = await call<{ id: string; amount: number; currency: string }>('POST', '/orders', {
      amount: amountPaise,
      currency: 'INR',
      receipt,
    });
    return {
      razorpayOrderId: data.id,
      amountPaise: data.amount,
      currency: data.currency,
      keyId: creds.keyId,
      mode: 'live',
    };
  }
  if (!simulationAllowed()) throw new Error('Online payment is not configured.');
  return {
    razorpayOrderId: `order_test_${crypto.randomBytes(9).toString('hex')}`,
    amountPaise,
    currency: 'INR',
    keyId: null,
    mode: 'test',
  };
}

/** The payment details the browser needs to pay an order that already has a Razorpay order id. */
export function existingPaymentOrder(razorpayOrderId: string, amountInr: number): RazorpayOrderResult {
  const creds = razorpayCredentials();
  return {
    razorpayOrderId,
    amountPaise: Math.round(amountInr * 100),
    currency: 'INR',
    keyId: creds?.keyId ?? null,
    mode: creds ? 'live' : 'test',
  };
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** `razorpayOrderId` must be the id stored on our order, never the one the browser sent. */
export function verifyRazorpayPaymentSignature(
  razorpayOrderId: string,
  razorpayPaymentId: string,
  razorpaySignature: string,
): boolean {
  if (!razorpayOrderId) return false;
  const creds = razorpayCredentials();
  if (!creds) {
    return simulationAllowed() && razorpayPaymentId.startsWith(TEST_PAYMENT_PREFIX) && razorpaySignature === 'test_mode';
  }
  const expected = crypto
    .createHmac('sha256', creds.keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');
  return safeEqual(expected, razorpaySignature);
}

/** Confirms with Razorpay that the money was really taken, capturing it if the account doesn't auto-capture. */
export async function ensurePaymentCaptured(paymentId: string, razorpayOrderId: string, amountInr: number): Promise<boolean> {
  if (!razorpayCredentials()) return simulationAllowed();
  const amount = Math.round(amountInr * 100);
  const path = `/payments/${encodeURIComponent(paymentId)}`;
  const p = await call<{ status: string; order_id: string; amount: number }>('GET', path);
  if (p.order_id !== razorpayOrderId || p.amount !== amount) return false;
  if (p.status === 'captured') return true;
  if (p.status !== 'authorized') return false;
  const captured = await call<{ status: string }>('POST', `${path}/capture`, { amount, currency: 'INR' });
  return captured.status === 'captured';
}

export function canRefundOnline(paymentId: string): boolean {
  return Boolean(razorpayCredentials()) && paymentId.startsWith('pay_') && !/^pay_(test|mcz)_/.test(paymentId);
}

/** The idempotency key makes a repeated click return the same refund instead of paying twice. */
export async function refundRazorpayPayment(paymentId: string, amountInr: number, orderNumber: string): Promise<string> {
  const data = await call<{ id: string; status: string }>(
    'POST',
    `/payments/${encodeURIComponent(paymentId)}/refund`,
    { amount: Math.round(amountInr * 100), speed: 'normal', notes: { order: orderNumber } },
    { 'X-Refund-Idempotency': `refund-${orderNumber}` },
  );
  if (data.status === 'failed') throw new Error(`Razorpay refund ${data.id} failed`);
  return data.id;
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer, signature: string): boolean {
  const secret = process.env['RAZORPAY_WEBHOOK_SECRET'];
  if (!secret || !signature) return false;
  return safeEqual(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'), signature);
}
