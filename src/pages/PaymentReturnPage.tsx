import { useEffect, useState } from 'react';
import type { Order, ViewRoute } from '../types.ts';
import { phonePeStatus, retryPhonePe } from '../lib/checkout.ts';

interface PaymentReturnPageProps {
  paymentRef: string;
  onPaid: (order: Order) => void;
  onNavigate: (route: ViewRoute) => void;
}

const CHECK_EVERY_MS = 3000;
const CHECKS = 20;

/** Where PhonePe sends the customer back to. Only our server's answer counts, not the fact that they came back. */
export function PaymentReturnPage({ paymentRef, onPaid, onNavigate }: PaymentReturnPageProps) {
  const [view, setView] = useState<'checking' | 'pending' | 'failed' | 'error'>('checking');
  const [orderNumber, setOrderNumber] = useState('');
  const [balance, setBalance] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async (left: number) => {
      try {
        const result = await phonePeStatus(paymentRef);
        if (stopped) return;
        if (result.status === 'paid') {
          onPaid(result.order);
          return;
        }
        setOrderNumber(result.orderNumber);
        setBalance(result.balance);
        if (result.status === 'failed') setView('failed');
        else if (left > 0) timer = setTimeout(() => check(left - 1), CHECK_EVERY_MS);
        else setView('pending');
      } catch (err) {
        if (stopped) return;
        setMessage(err instanceof Error ? err.message : 'We could not check your payment.');
        setView('error');
      }
    };
    setView('checking');
    void check(CHECKS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [paymentRef, round]);

  const handleRetry = async () => {
    setBusy(true);
    setMessage('');
    try {
      const { order, payment } = await retryPhonePe(paymentRef);
      if (!payment) onPaid(order);
      else if (payment.gateway === 'phonepe' && payment.redirectUrl) window.location.assign(payment.redirectUrl);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Unable to start the payment.');
      setBusy(false);
    }
  };

  const text = {
    checking: ['Checking your payment', 'Please wait and keep this page open. This can take up to a minute.'],
    pending: [
      'Payment is still being processed',
      'Do not pay again. PhonePe has not confirmed the payment yet. Your order is updated as soon as it does.',
    ],
    failed: ['Payment was not completed', balance ? 'Your order is still booked. Try again now, or pay the balance later from My Orders.' : 'Your items are held for 30 minutes from when you placed the order.'],
    error: ['We could not confirm your payment', message],
  }[view];

  const primary = 'rounded-lg bg-[#FFC107] px-5 py-3 text-xs font-extrabold text-[#101419] hover:bg-[#E5AC00] disabled:opacity-50 cursor-pointer';
  const secondary = 'rounded-lg border border-neutral-300 px-5 py-3 text-xs font-bold text-[#101419] cursor-pointer';

  return (
    <div className="bg-[#F5F6F8] py-16">
      <div role="status" className="mx-auto max-w-xl space-y-4 rounded-2xl border border-neutral-200 bg-white p-8">
        <h1 className="text-2xl font-extrabold text-[#101419]">{text[0]}</h1>
        <p className="text-sm text-neutral-700">{text[1]}</p>
        {orderNumber && (
          <p className="text-sm text-neutral-700">
            Order <strong className="font-mono text-[#101419]">{orderNumber}</strong>
          </p>
        )}
        {view === 'failed' && message && <p className="text-sm font-semibold text-red-600">{message}</p>}
        {view !== 'checking' && (
          <div className="flex flex-wrap gap-3 pt-2">
            {view === 'failed' ? (
              <button type="button" disabled={busy} onClick={handleRetry} className={primary}>
                {busy ? 'Opening PhonePe...' : 'Try Again with PhonePe'}
              </button>
            ) : (
              <button type="button" onClick={() => setRound((r) => r + 1)} className={primary}>
                Check Again
              </button>
            )}
            {orderNumber && view === 'pending' && (
              <button type="button" onClick={() => onNavigate({ name: 'track-order', initialOrderNumber: orderNumber })} className={secondary}>
                Track Order
              </button>
            )}
            <button type="button" onClick={() => onNavigate(balance ? { name: 'account', tab: 'orders' } : { name: 'cart' })} className={secondary}>
              {balance ? 'My Orders' : 'Back to Cart'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
