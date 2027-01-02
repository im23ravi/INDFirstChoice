import type { Order } from '../types.ts';

/** `mode` is 'test' only when the payment is simulated, not when the gateway runs on its own test keys. */
export type PaymentDetails =
  | {
      gateway: 'razorpay';
      mode: 'live' | 'test';
      amountInr: number;
      razorpayOrderId: string;
      amountPaise: number;
      currency: string;
      keyId: string | null;
    }
  | {
      gateway: 'phonepe';
      mode: 'live' | 'test';
      amountInr: number;
      merchantOrderId: string;
      redirectUrl: string;
    };

export interface PaymentRequest {
  order: Order;
  payment: PaymentDetails;
}

export const GATEWAY_NAMES = { razorpay: 'Razorpay', phonepe: 'PhonePe' } as const;

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

const CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = CHECKOUT_SRC;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('Could not open the payment window. Check your internet connection and try again.'));
    };
    document.head.appendChild(script);
  });
}

async function verify(orderId: number, r: RazorpayResponse): Promise<Order> {
  const res = await fetch('/api/payments/razorpay/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId,
      razorpayOrderId: r.razorpay_order_id,
      razorpayPaymentId: r.razorpay_payment_id,
      razorpaySignature: r.razorpay_signature,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Payment verification failed.');
  return data.order as Order;
}

async function post(url: string, body: unknown) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Payment could not be checked.');
  return data;
}

export type PhonePeStatus =
  | { status: 'paid'; order: Order }
  | { status: 'pending' | 'failed'; orderNumber: string; balance: boolean };

export const phonePeStatus = (ref: string): Promise<PhonePeStatus> => post('/api/payments/phonepe/status', { ref });

/** `payment` is null when the order turned out to be paid already. */
export const retryPhonePe = (ref: string): Promise<{ order: Order; payment: PaymentDetails | null }> =>
  post('/api/payments/phonepe/retry', { ref });

/**
 * Resolves with the confirmed order, or null when the customer closes the Razorpay window.
 * PhonePe opens its own page instead, and the customer comes back to /payment-return.
 */
export async function pay({ order, payment }: PaymentRequest): Promise<Order | null> {
  if (payment.gateway === 'phonepe') {
    if (payment.mode === 'test') {
      return (await post('/api/payments/phonepe/status', { ref: payment.merchantOrderId, simulate: true })).order as Order;
    }
    window.location.assign(payment.redirectUrl);
    return new Promise(() => undefined); // the page is being left
  }
  const razorpay = payment;
  if (razorpay.mode === 'test') {
    return verify(order.id, {
      razorpay_order_id: razorpay.razorpayOrderId,
      razorpay_payment_id: `pay_test_${Date.now()}`,
      razorpay_signature: 'test_mode',
    });
  }
  await loadCheckout();
  return new Promise((resolve, reject) => {
    const checkout = new window.Razorpay!({
      key: razorpay.keyId,
      amount: razorpay.amountPaise,
      currency: razorpay.currency,
      order_id: razorpay.razorpayOrderId,
      name: 'IND First Choice',
      description: `Order ${order.orderNumber}`,
      prefill: { name: order.customerName, email: order.guestEmail, contact: order.customerPhone },
      theme: { color: '#FFC107' },
      handler: (r: RazorpayResponse) => verify(order.id, r).then(resolve, reject),
      modal: { ondismiss: () => resolve(null) },
    });
    checkout.open();
  });
}
