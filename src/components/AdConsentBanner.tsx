import type { AdChoice } from '../utils/tracking.ts';

interface AdConsentBannerProps {
  onChoose: (choice: AdChoice) => void;
  onReadPolicy: () => void;
}

export function AdConsentBanner({ onChoose, onReadPolicy }: AdConsentBannerProps) {
  // Both choices look the same on purpose: saying no must be as easy as saying yes
  const button = 'flex-1 rounded-lg border border-[#FFC107] px-4 py-2.5 text-xs font-extrabold text-[#FFC107] hover:bg-[#FFC107] hover:text-[#101419] cursor-pointer';
  return (
    <section
      aria-label="Ad and cookie choices"
      className="no-print fixed inset-x-3 bottom-20 z-50 rounded-xl border border-neutral-700 bg-[#101419] p-4 text-white shadow-2xl sm:inset-x-auto sm:bottom-5 sm:left-5 sm:max-w-sm"
    >
      <p className="text-xs leading-relaxed text-neutral-200">
        May we use Meta and Google cookies to see which ads work? The store works the same either way.{' '}
        <button type="button" onClick={onReadPolicy} className="font-bold text-white underline underline-offset-2 cursor-pointer">
          Privacy Policy
        </button>
      </p>
      <div className="mt-3 flex gap-2.5">
        <button type="button" onClick={() => onChoose('denied')} className={button}>
          Decline
        </button>
        <button type="button" onClick={() => onChoose('granted')} className={button}>
          Accept
        </button>
      </div>
    </section>
  );
}
