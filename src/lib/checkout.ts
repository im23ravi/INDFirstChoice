import type { Order } from '../types.ts';

export interface PaymentRequest {
  order: Order;
  razorpay: {
    razorpayOrderId: string;
    amountPaise: number;
    amountInr: number;
    currency: string;
    keyId: string | null;
    mode: 'live_razorpay' | 'test';
  };
}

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

/** Opens Razorpay and resolves with the confirmed order, or null when the customer closes the window. */
export async function payWithRazorpay({ order, razorpay }: PaymentRequest): Promise<Order | null> {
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
