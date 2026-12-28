import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, MapPin } from 'lucide-react';
import type { ServiceabilityResult } from '../types.ts';
import { checkDelivery, deliveryDates, type DeliveryPin } from '../utils/delivery.ts';

interface DeliveryPinPickerProps {
  /** "button" sits in the desktop header, "bar" is the full-width row on phones and tablets. */
  variant: 'button' | 'bar';
  deliveryPin: DeliveryPin | null;
  onChange: (pin: DeliveryPin) => void;
}

export function DeliveryPinPicker({ variant, deliveryPin, onChange }: DeliveryPinPickerProps) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ServiceabilityResult | null>(null);
  const [error, setError] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const latestCheck = useRef(0);
  const inputId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const check = async (pincode: string) => {
    const id = ++latestCheck.current;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const found = await checkDelivery(pincode);
      if (id !== latestCheck.current) return;
      setResult(found);
      onChange({ pincode: found.pincode, city: found.city, state: found.state });
    } catch (err) {
      if (id === latestCheck.current) setError((err as Error).message);
    } finally {
      if (id === latestCheck.current) setLoading(false);
    }
  };

  const toggle = () => {
    if (!open) {
      setInput(deliveryPin?.pincode || '');
      setError('');
      setResult(null);
      if (deliveryPin) check(deliveryPin.pincode);
    }
    setOpen(!open);
  };

  return (
    <div ref={boxRef} className={variant === 'button' ? 'relative hidden xl:block shrink-0' : 'relative xl:hidden'}>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className={
          variant === 'button'
            ? 'flex max-w-[190px] items-center gap-2 rounded-lg bg-[#F5F6F8] px-3 py-2 text-left text-[#101419] hover:bg-neutral-200 cursor-pointer'
            : 'flex w-full items-center gap-2 rounded-lg bg-[#F5F6F8] px-3 py-2.5 text-left text-xs text-[#101419] cursor-pointer'
        }
      >
        <MapPin className={variant === 'button' ? 'h-5 w-5 shrink-0' : 'h-4 w-4 shrink-0'} />
        {variant === 'button' ? (
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-[11px] text-neutral-500">
              Deliver to{deliveryPin ? ` ${deliveryPin.city}` : ''}
            </span>
            <span className="block whitespace-nowrap text-sm font-extrabold">{deliveryPin?.pincode || 'Enter PIN code'}</span>
          </span>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate">
              {deliveryPin ? (
                <>
                  Deliver to <strong>{deliveryPin.pincode}</strong> · {deliveryPin.city}, {deliveryPin.state}
                </>
              ) : (
                <strong>Enter your delivery PIN code</strong>
              )}
            </span>
            <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Check delivery to your PIN code"
          className={`drop-in absolute left-0 top-full z-50 mt-2 rounded-xl border border-neutral-200 bg-white p-4 text-[#101419] shadow-xl ${
            variant === 'button' ? 'w-[340px]' : 'right-0 sm:right-auto sm:w-[380px]'
          }`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              check(input);
            }}
          >
            <label htmlFor={inputId} className="text-sm font-bold">
              Check delivery to your PIN code
            </label>
            <div className="mt-2.5 flex gap-2">
              <input
                id={inputId}
                autoFocus
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={6}
                value={input}
                onChange={(e) => setInput(e.target.value.replace(/\D/g, ''))}
                placeholder="6-digit PIN code"
                className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-base focus:border-[#101419] focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading}
                className="shrink-0 rounded-lg bg-[#101419] px-5 py-2 text-sm font-bold text-[#FFC107] hover:bg-neutral-800 disabled:opacity-60 cursor-pointer"
              >
                {loading ? 'Checking' : 'Check'}
              </button>
            </div>
          </form>

          <div aria-live="polite" className="text-xs">
            {error && <p className="mt-3 font-semibold text-red-600">{error}</p>}
            {result && (
              <div className="mt-3 space-y-1.5">
                {result.serviceable ? (
                  <>
                    <p className="flex items-start gap-1.5 text-sm font-bold text-green-700">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 stroke-[3]" />
                      <span>
                        We deliver to {result.pincode} · {result.city}, {result.state}
                      </span>
                    </p>
                    <p className="text-neutral-700">Estimated delivery: {deliveryDates(result.estimatedDays)}</p>
                  </>
                ) : (
                  <p className="text-sm font-bold text-red-600">
                    Our courier does not deliver to {result.pincode} · {result.city}, {result.state}. Please contact us before ordering.
                  </p>
                )}
                <p className="text-neutral-500">Saved: product pages show delivery and COD for this PIN.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
