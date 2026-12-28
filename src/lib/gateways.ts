import { isTestMode } from './runtime.ts';

export type PaymentGateway = 'razorpay' | 'phonepe';
/** 'simulated' = no keys, 'test' = the gateway's test keys, 'live' = real money. */
export type PaymentMode = 'simulated' | 'test' | 'live';

const env = (name: string) => process.env[name]?.trim() || '';

export function razorpayCredentials(): { keyId: string; keySecret: string } | null {
  const keyId = env('RAZORPAY_KEY_ID');
  const keySecret = env('RAZORPAY_KEY_SECRET');
  return keyId && keySecret ? { keyId, keySecret } : null;
}

export interface PhonePeCredentials {
  clientId: string;
  clientSecret: string;
  clientVersion: string;
  sandbox: boolean;
}

export function phonePeCredentials(): PhonePeCredentials | null {
  const clientId = env('PHONEPE_CLIENT_ID');
  const clientSecret = env('PHONEPE_CLIENT_SECRET');
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    clientVersion: env('PHONEPE_CLIENT_VERSION') || '1',
    // Must be asked for by name: sandbox payments are not real money.
    sandbox: env('PHONEPE_ENV').toLowerCase() === 'sandbox',
  };
}

export function gatewayMode(gateway: PaymentGateway): PaymentMode {
  if (gateway === 'razorpay') {
    const creds = razorpayCredentials();
    if (!creds) return 'simulated';
    return creds.keyId.startsWith('rzp_test_') ? 'test' : 'live';
  }
  const creds = phonePeCredentials();
  if (!creds) return 'simulated';
  return creds.sandbox ? 'test' : 'live';
}

const GATEWAYS: PaymentGateway[] = ['razorpay', 'phonepe'];

/** The strictest mode of all gateways: one live gateway makes the whole shop live. */
export function paymentMode(): PaymentMode {
  const modes = GATEWAYS.map(gatewayMode);
  if (modes.includes('live')) return 'live';
  return modes.includes('test') ? 'test' : 'simulated';
}

/** Payments may be simulated only while no gateway has keys, or an order could be "paid" for free next to a real gateway. */
export function simulationAllowed(): boolean {
  return isTestMode() && paymentMode() === 'simulated';
}

/** Gateways a customer can choose now. A gateway on test keys is hidden once another one takes real money. */
export function availableGateways(): PaymentGateway[] {
  const mode = paymentMode();
  if (mode === 'simulated') return simulationAllowed() ? GATEWAYS : [];
  return GATEWAYS.filter((g) => gatewayMode(g) === mode);
}
