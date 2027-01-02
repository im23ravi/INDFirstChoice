import { useEffect, useState } from 'react';
import type { Order } from '../types.ts';
import { GATEWAY_NAMES, pay, type PaymentRequest } from '../lib/checkout.ts';
import { canPayBalance, isAdvanceOrder } from '../utils/advance.ts';
import { formatINR } from '../utils/format.ts';

interface PaymentModalProps {
  request: PaymentRequest;
  onPaid: (order: Order) => void;
  onClose: () => void;
}

export function PaymentModal({ request, onPaid, onClose }: PaymentModalProps) {
  const { order, payment } = request;
  const isTest = payment.mode === 'test';
  const isCodAdvance = order.paymentMethod === 'cod';
  const isBalance = canPayBalance(order);
  const isAdvance = !isBalance && isAdvanceOrder(order);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The browser's Back button can bring this page back exactly as it was left for PhonePe
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(false);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const handlePay = async () => {
    setBusy(true);
    setError('');
    try {
      const paid = await pay(request);
      if (paid) {
        onPaid(paid);
        return;
      }
      setError('Payment was not completed. You can try again.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment could not be completed.');
    }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl space-y-4">
        <div className="border-b border-neutral-200 pb-3 text-sm font-extrabold text-[#101419]">
          {isCodAdvance ? '10% COD Advance Payment' : isAdvance ? 'Advance Payment' : isBalance ? 'Balance Payment' : 'Complete Your Payment'}
        </div>
        {isTest && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
            TEST MODE: no real money will be charged.
          </p>
        )}
        <div className="rounded-lg bg-[#F5F6F8] p-4 space-y-1 text-xs">
          <div className="text-neutral-600">
            Order Reference: <strong className="font-mono">{order.orderNumber}</strong>
          </div>
          <div className="text-lg font-extrabold font-mono text-[#101419]">{formatINR(payment.amountInr)}</div>
          {(isCodAdvance || isAdvance) && (
            <div className="font-semibold text-[#101419]">
              {isCodAdvance ? 'Balance on delivery:' : 'Balance to pay before dispatch:'} <span className="font-mono">{formatINR(order.codBalanceInr || 0)}</span>
            </div>
          )}
        </div>
        <p className="text-xs text-neutral-600">
          {isBalance ? 'We dispatch your order after this payment.' : 'Your items are held for 30 minutes while you complete the payment.'}
        </p>
        {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
        <div className="flex gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={handlePay}
            className="flex-1 rounded-lg bg-[#FFC107] py-3 text-xs font-extrabold text-[#101419] hover:bg-[#E5AC00] disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Processing...' : `${isTest ? 'Test Pay' : 'Pay'} ${formatINR(payment.amountInr)} with ${GATEWAY_NAMES[payment.gateway]}`}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-lg border border-neutral-300 px-4 py-3 text-xs font-bold text-neutral-700 disabled:opacity-50 cursor-pointer"
          >
            Pay Later
          </button>
        </div>
      </div>
    </div>
  );
}
