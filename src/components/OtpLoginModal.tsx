import { useEffect, useState } from 'react';
import { ArrowLeft, ShieldCheck, Smartphone, X } from 'lucide-react';
import type { LoginChannel } from '../lib/login-code.ts';
import type { UserProfile } from '../types.ts';

interface OtpLoginModalProps {
  open: boolean;
  channel: LoginChannel;
  onClose: () => void;
  onAuthenticated: (user: UserProfile, isNewUser: boolean) => void;
  /** Resolves to null once signed in, otherwise to the error message. */
  onGoogleSignIn: () => Promise<string | null>;
}

/** Pasted and autofilled numbers often start with +91 or 0. */
function tenDigits(text: string): string {
  const digits = text.replace(/\D/g, '');
  return (digits.length > 10 ? digits.replace(/^(?:0|91)/, '') : digits).slice(0, 10);
}

export function OtpLoginModal({
  open,
  channel,
  onClose,
  onAuthenticated,
  onGoogleSignIn,
}: OtpLoginModalProps) {
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [normalizedPhone, setNormalizedPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [googleError, setGoogleError] = useState('');
  const [resendTimer, setResendTimer] = useState(0);
  const [sentBy, setSentBy] = useState<LoginChannel>('whatsapp');

  useEffect(() => {
    if (!open) {
      setErrorMsg('');
      setGoogleError('');
      setOtp('');
      return;
    }
  }, [open]);

  useEffect(() => {
    if (resendTimer <= 0) return;
    const t = setTimeout(() => setResendTimer((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendTimer]);

  if (!open) return null;

  const isValidIndianMobile = /^[6-9]\d{9}$/.test(phoneDigits);

  const handleSendOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setErrorMsg('');
    if (!isValidIndianMobile) {
      setErrorMsg('Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    setSending(true);
    try {
      const res = await fetch('/api/auth/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneDigits }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not send the code. Please try again.');
        return;
      }
      setNormalizedPhone(data.phone || `+91${phoneDigits}`);
      setSentBy(data.channel);
      setOtp('');
      setStep('otp');
      setResendTimer(30);
    } catch {
      setErrorMsg('No internet connection. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanOtp = otp.replace(/\D/g, '').slice(0, 6);
    if (cleanOtp.length !== 6) {
      setErrorMsg('Please enter the 6-digit code.');
      return;
    }
    setVerifying(true);
    try {
      const res = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneDigits, otp: cleanOtp }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Wrong code. Please check and try again.');
        return;
      }
      onAuthenticated(data.user, Boolean(data.isNewUser));
      setStep('phone');
      setPhoneDigits('');
      setOtp('');
      onClose();
    } catch {
      setErrorMsg('No internet connection. Please try again.');
    } finally {
      setVerifying(false);
    }
  };

  const handleChangeNumber = () => {
    setStep('phone');
    setOtp('');
    setErrorMsg('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl border border-neutral-200">
        {/* Top Industrial Header */}
        <div className="bg-[#101419] px-6 py-5 text-white flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#FFC107]">
              <Smartphone className="h-3.5 w-3.5" />
              <span>{channel === 'off' ? 'Sign In' : 'Sign In with WhatsApp'}</span>
            </div>
            <h2 className="text-lg font-extrabold">
              {step === 'phone' ? 'Sign In to IND First Choice' : 'Verify Your Mobile'}
            </h2>
            <p className="text-xs text-neutral-300">
              {channel === 'off'
                ? 'Use your Google account to sign in.'
                : step === 'phone'
                ? 'We will send a 6-digit code to your WhatsApp.'
                : `Enter the 6-digit code for ${normalizedPhone}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close login modal"
            className="rounded-lg p-1 text-neutral-300 hover:bg-neutral-800 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {channel === 'off' ? (
            <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-sm font-semibold text-amber-900">
              Login with WhatsApp is not set up on this site yet. Please use your Google account below.
            </div>
          ) : step === 'phone' ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div>
                <label htmlFor="otp-phone-input" className="block text-xs font-bold text-[#101419] mb-1.5">
                  Mobile Number
                </label>
                <div className="flex items-stretch overflow-hidden rounded-lg border border-neutral-300 focus-within:border-[#101419] focus-within:ring-1 focus-within:ring-[#101419]">
                  <span className="inline-flex items-center bg-[#F5F6F8] px-3.5 text-sm font-bold text-[#101419] border-r border-neutral-300">
                    +91
                  </span>
                  <input
                    id="otp-phone-input"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    autoFocus
                    value={phoneDigits}
                    onChange={(e) => {
                      setPhoneDigits(tenDigits(e.target.value));
                      setErrorMsg('');
                    }}
                    placeholder="Enter 10-digit number"
                    className="w-full px-3.5 py-3 text-base font-mono font-bold tracking-wider text-[#101419] placeholder:font-sans placeholder:font-normal placeholder:tracking-normal focus:outline-none"
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-neutral-500">
                  You can add or update your Email ID later in Account Details for GST invoices.
                </p>
              </div>

              {errorMsg && (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={sending || phoneDigits.length < 10}
                className="w-full rounded-lg bg-[#FFC107] py-3 text-sm font-extrabold text-[#101419] hover:bg-[#E5AC00] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {sending ? 'Sending...' : 'Send code on WhatsApp'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <button
                type="button"
                onClick={handleChangeNumber}
                className="inline-flex items-center gap-1 text-xs font-bold text-neutral-600 hover:text-[#101419] cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Change mobile number
              </button>

              {sentBy === 'console' && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
                  Test mode: nothing was sent on WhatsApp. The code is printed in the server window.
                </div>
              )}

              <div>
                <label htmlFor="otp-code-input" className="block text-xs font-bold text-[#101419] mb-1.5">
                  6-Digit Code
                </label>
                <input
                  id="otp-code-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  value={otp}
                  onChange={(e) => {
                    setOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
                    setErrorMsg('');
                  }}
                  placeholder="• • • • • •"
                  className="w-full rounded-lg border border-neutral-300 px-4 py-3 text-center font-mono text-xl font-extrabold tracking-[0.45em] text-[#101419] focus:border-[#101419] focus:outline-none focus:ring-1 focus:ring-[#101419]"
                />
                <div className="mt-2 flex items-center justify-between text-[11px] text-neutral-500">
                  <span>Valid for 5 minutes</span>
                  {resendTimer > 0 ? (
                    <span className="font-semibold text-neutral-600">Send again in {resendTimer}s</span>
                  ) : (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => handleSendOtp()}
                      className="-my-2 py-2 font-bold text-[#101419] underline underline-offset-2 disabled:opacity-60 cursor-pointer"
                    >
                      Send again
                    </button>
                  )}
                </div>
              </div>

              {errorMsg && (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={verifying || otp.length !== 6}
                className="w-full rounded-lg bg-[#FFC107] py-3 text-sm font-extrabold text-[#101419] hover:bg-[#E5AC00] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {verifying ? 'Checking...' : 'Verify & Sign In'}
              </button>
            </form>
          )}

          {/* Secondary Google Option */}
          <div className="space-y-3 pt-1">
            <div className="relative flex items-center">
              <div className="flex-1 border-t border-neutral-200" />
              <span className="px-3 text-[11px] font-semibold text-neutral-400">OR</span>
              <div className="flex-1 border-t border-neutral-200" />
            </div>

            <button
              type="button"
              onClick={async () => {
                setGoogleError('');
                const error = await onGoogleSignIn();
                if (error) setGoogleError(error);
                else onClose();
              }}
              className="w-full rounded-lg border border-neutral-300 bg-white py-2.5 text-xs font-bold text-[#101419] hover:bg-[#F5F6F8] transition-colors cursor-pointer"
            >
              Continue with Google Account
            </button>

            {googleError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 break-words">
                {googleError}
              </div>
            )}

            {channel !== 'off' && (
              <div className="flex items-center justify-center gap-1.5 text-[11px] text-neutral-500">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                <span>Never share this code with anyone</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
