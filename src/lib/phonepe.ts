import crypto from 'node:crypto';
import { phonePeCredentials, type PhonePeCredentials } from './gateways.ts';

// PhonePe Standard Checkout v2: https://developer.phonepe.com/payment-gateway
const HOSTS = {
  sandbox: {
    token: 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token',
    api: 'https://api-preprod.phonepe.com/apis/pg-sandbox',
  },
  live: {
    token: 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token',
    api: 'https://api.phonepe.com/apis/pg',
  },
};
const TOKEN_MARGIN_MS = 4 * 60_000;

export type PhonePeState = 'PENDING' | 'COMPLETED' | 'FAILED' | 'NOT_FOUND';

export class PhonePeError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
  /** PhonePe understood the request and refused it, so nothing was started. */
  get rejected(): boolean {
    return this.status >= 400 && this.status < 500 && ![401, 403, 408, 429].includes(this.status);
  }
}

const hosts = (creds: PhonePeCredentials) => (creds.sandbox ? HOSTS.sandbox : HOSTS.live);

let cached: { key: string; value: string; expiresAtMs: number } | null = null;

async function accessToken(creds: PhonePeCredentials): Promise<string> {
  const key = [creds.clientId, creds.clientVersion, creds.clientSecret, creds.sandbox].join('|');
  if (cached?.key === key && cached.expiresAtMs - TOKEN_MARGIN_MS > Date.now()) return cached.value;
  const resp = await fetch(hosts(creds).token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_version: creds.clientVersion,
      client_secret: creds.clientSecret,
      grant_type: 'client_credentials',
    }),
    signal: AbortSignal.timeout(15000),
  });
  // 401, so that wrong keys are never mistaken for a refused payment or refund
  if (!resp.ok) throw new PhonePeError(`PhonePe login failed (${resp.status}): ${await resp.text()}`, 401);
  const data = (await resp.json()) as { access_token: string; expires_at: number };
  cached = { key, value: data.access_token, expiresAtMs: data.expires_at * 1000 };
  return data.access_token;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const creds = phonePeCredentials();
  if (!creds) throw new Error('PhonePe is not configured.');
  const send = async () =>
    fetch(`${hosts(creds).api}${path}`, {
      method,
      headers: { Authorization: `O-Bearer ${await accessToken(creds)}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
  let resp = await send();
  if (resp.status === 401) {
    cached = null;
    resp = await send();
  }
  if (!resp.ok) throw new PhonePeError(`PhonePe ${method} ${path} failed (${resp.status}): ${await resp.text()}`, resp.status);
  return (await resp.json()) as T;
}

const paise = (inr: number) => Math.round(inr * 100);

/** Starts a payment and returns the PhonePe page the customer pays on. Every attempt needs its own `merchantOrderId`. */
export async function createPhonePePayment(p: {
  merchantOrderId: string;
  amountInr: number;
  expireAfterSec: number;
  returnUrl: string;
}): Promise<string> {
  const data = await call<{ redirectUrl?: string }>('POST', '/checkout/v2/pay', {
    merchantOrderId: p.merchantOrderId,
    amount: paise(p.amountInr),
    expireAfter: Math.min(3600, Math.max(300, Math.round(p.expireAfterSec))),
    paymentFlow: { type: 'PG_CHECKOUT', merchantUrls: { redirectUrl: p.returnUrl } },
  });
  if (!data.redirectUrl) throw new Error('PhonePe did not return a payment page.');
  return data.redirectUrl;
}

async function stateOf(path: string): Promise<{ state: PhonePeState; amountPaise: number }> {
  try {
    const data = await call<{ state: string; amount: number }>('GET', path);
    // Anything that is not final, such as CONFIRMED on a refund, is still in progress.
    const state = data.state === 'COMPLETED' || data.state === 'FAILED' ? data.state : 'PENDING';
    return { state, amountPaise: data.amount };
  } catch (err) {
    if (err instanceof PhonePeError && err.rejected) return { state: 'NOT_FOUND', amountPaise: 0 };
    throw err;
  }
}

/** Asks PhonePe itself, so neither the browser nor a webhook can claim a payment. */
export async function phonePePaymentState(merchantOrderId: string, amountInr: number): Promise<PhonePeState> {
  const { state, amountPaise } = await stateOf(`/checkout/v2/order/${encodeURIComponent(merchantOrderId)}/status`);
  if (state === 'COMPLETED' && amountPaise !== paise(amountInr)) {
    throw new Error(`PhonePe payment ${merchantOrderId} is for ${amountPaise} paise, expected ${paise(amountInr)}`);
  }
  return state;
}

export async function startPhonePeRefund(refundId: string, merchantOrderId: string, amountInr: number): Promise<void> {
  await call('POST', '/payments/v2/refund', {
    merchantRefundId: refundId,
    originalMerchantOrderId: merchantOrderId,
    amount: paise(amountInr),
  });
}

export async function phonePeRefundState(refundId: string): Promise<PhonePeState> {
  return (await stateOf(`/payments/v2/refund/${encodeURIComponent(refundId)}/status`)).state;
}

/** PhonePe sends SHA256(username:password), as set in its dashboard, in the Authorization header. */
export function verifyPhonePeWebhook(authorization: string): boolean {
  const username = process.env['PHONEPE_WEBHOOK_USERNAME']?.trim();
  const password = process.env['PHONEPE_WEBHOOK_PASSWORD']?.trim();
  if (!username || !password) return false;
  const expected = Buffer.from(crypto.createHash('sha256').update(`${username}:${password}`).digest('hex'));
  const got = Buffer.from(authorization.trim().replace(/^SHA256[\s(]+|\)$/gi, '').toLowerCase());
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}
