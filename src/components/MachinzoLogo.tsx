interface MachinzoLogoProps {
  variant?: 'dark' | 'light';
  className?: string;
}

const LOGO_SRC = '/assets/logos/ind-first-choice-logo-header.jpg';

/**
 * Chosen IND First Choice Modern Black Badge logo rendered cleanly without distortion.
 */
export function MachinzoLogo({ variant = 'light', className = '' }: MachinzoLogoProps) {
  if (variant === 'dark') {
    return (
      <span className={`inline-flex items-center rounded-lg bg-white px-2.5 py-1.5 shadow-sm ${className}`}>
        <img
          src={LOGO_SRC}
          alt="IND First Choice"
          className="h-9 sm:h-10 w-auto object-contain select-none"
        />
      </span>
    );
  }

  return (
    <img
      src={LOGO_SRC}
      alt="IND First Choice"
      className={`h-10 sm:h-11 lg:h-[46px] w-auto object-contain object-left select-none mix-blend-multiply ${className}`}
    />
  );
}
