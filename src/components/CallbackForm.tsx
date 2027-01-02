import { useState } from 'react';
import { CheckCircle2, PhoneCall } from 'lucide-react';
import { optionalAuthFetch } from '../lib/firebase.ts';
import { currentAttribution, trackLead } from '../utils/tracking.ts';
import type { DeliveryPin } from '../utils/delivery.ts';

interface CallbackFormProps {
  productId: number;
  variantId: string;
  qty: number;
  deliveryPin: DeliveryPin | null;
}

/** Name and mobile number only, for buyers who want to talk before they buy. */
export function CallbackForm({ productId, variantId, qty, deliveryPin }: CallbackFormProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [count, setCount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reference, setReference] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await optionalAuthFetch('/api/callback-requests', {
        method: 'POST',
        body: JSON.stringify({
          name,
          phone,
          productId,
          variantId,
          qty: Number(count || qty),
          location: deliveryPin ? `${deliveryPin.city}, ${deliveryPin.state} ${deliveryPin.pincode}` : '',
          attribution: currentAttribution(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Unable to send your request.');
        return;
      }
      trackLead(data.reference);
      setReference(data.reference);
    } catch {
      setError('Network error. Please try again, or call us.');
    } finally {
      setBusy(false);
    }
  };

  if (reference) {
    return (
      <div role="status" className="flex items-start gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        <span>
          Thank you. Our sales team will call you with the best price. Reference: <strong className="font-mono">{reference}</strong>
        </span>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-[#101419] bg-white py-2.5 text-xs font-extrabold text-[#101419] hover:bg-[#FFF3CD] cursor-pointer"
      >
        <PhoneCall className="h-3.5 w-3.5 text-[#FF8500]" />
        Get Best Price / Callback
      </button>
    );
  }

  const input = 'mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-2 text-sm';
  return (
    <form onSubmit={handleSubmit} className="space-y-2.5 rounded-lg border-2 border-[#101419] bg-white p-3 text-xs">
      <div className="font-extrabold text-[#101419]">We will call you with our best price</div>
      <label className="block font-bold text-neutral-700">
        Your name
        <input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className={input} />
      </label>
      <div className="grid grid-cols-3 gap-2.5">
        <label className="col-span-2 block font-bold text-neutral-700">
          Mobile number
          <input required type="tel" inputMode="tel" maxLength={16} autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={input} />
        </label>
        <label className="block font-bold text-neutral-700">
          Quantity
          <input type="number" min={1} max={10000} placeholder={String(qty)} value={count} onChange={(e) => setCount(e.target.value)} className={input} />
        </label>
      </div>
      {error && <p role="alert" className="font-semibold text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="flex-1 rounded-lg bg-[#FFC107] py-2.5 font-extrabold text-[#101419] hover:bg-[#E5AC00] disabled:opacity-50 cursor-pointer">
          {busy ? 'Sending...' : 'Request Callback'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-neutral-300 px-4 font-bold text-[#101419] cursor-pointer">
          Cancel
        </button>
      </div>
    </form>
  );
}
