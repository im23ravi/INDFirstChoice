import { useState } from 'react';
import type { SiteSettings } from '../types.ts';

export type SocialPlatform = 'facebook' | 'instagram' | 'youtube';

interface SocialItem {
  id: SocialPlatform;
  label: string;
  url: string;
  hoverClass: string;
}

function sanitizeHttpUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

const DEFAULT_SOCIAL_URLS: Record<SocialPlatform, string> = {
  facebook: 'https://www.facebook.com/share/1KFaDpFWap/',
  instagram: 'https://www.instagram.com/indfirstchoice0/',
  youtube: 'https://www.youtube.com/@indfirstchoice',
};

export function getSocialItems(settings: SiteSettings): SocialItem[] {
  return [
    {
      id: 'facebook',
      label: 'Facebook',
      url: sanitizeHttpUrl(settings.facebookUrl) || DEFAULT_SOCIAL_URLS.facebook,
      hoverClass: 'hover:border-[#1877F2] hover:bg-[#1877F2] hover:text-white',
    },
    {
      id: 'instagram',
      label: 'Instagram',
      url: sanitizeHttpUrl(settings.instagramUrl) || DEFAULT_SOCIAL_URLS.instagram,
      hoverClass: 'hover:border-[#E4405F] hover:bg-[#E4405F] hover:text-white',
    },
    {
      id: 'youtube',
      label: 'YouTube',
      url: sanitizeHttpUrl(settings.youtubeUrl) || DEFAULT_SOCIAL_URLS.youtube,
      hoverClass: 'hover:border-[#FF0000] hover:bg-[#FF0000] hover:text-white',
    },
  ];
}

function SocialIcon({ id, className }: { id: SocialPlatform; className?: string }) {
  if (id === 'facebook') {
    return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
        <path d="M13.5 22v-8.2h2.7l.4-3.2h-3.1V8.6c0-.9.3-1.6 1.6-1.6h1.7V4.1c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.3H7.4v3.2h2.7V22h3.4z" />
      </svg>
    );
  }
  if (id === 'instagram') {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
        <rect x="3" y="3" width="18" height="18" rx="5" ry="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M21.6 7.2a2.7 2.7 0 0 0-1.9-1.9C18 4.8 12 4.8 12 4.8s-6 0-7.7.5A2.7 2.7 0 0 0 2.4 7.2C2 8.9 2 12 2 12s0 3.1.4 4.8a2.7 2.7 0 0 0 1.9 1.9c1.7.5 7.7.5 7.7.5s6 0 7.7-.5a2.7 2.7 0 0 0 1.9-1.9C22 15.1 22 12 22 12s0-3.1-.4-4.8zM10 15.1V8.9l5.2 3.1-5.2 3.1z" />
    </svg>
  );
}

interface SocialLinksProps {
  settings: SiteSettings;
  variant?: 'footer' | 'support' | 'header';
  className?: string;
}

export function SocialLinks({ settings, variant = 'footer', className = '' }: SocialLinksProps) {
  const [notice, setNotice] = useState('');
  const items = getSocialItems(settings);

  const handlePendingClick = (label: string) => {
    setNotice(`Official ${label} link will be added shortly.`);
    window.setTimeout(() => setNotice(''), 2600);
  };

  if (variant === 'header') {
    return (
      <div className={`relative flex items-center gap-1.5 ${className}`}>
        {items.map((item) => {
          const base =
            'inline-flex h-7 w-7 items-center justify-center rounded-full border border-neutral-600 bg-neutral-900 text-neutral-200 transition-colors cursor-pointer';
          if (item.url) {
            return (
              <a
                key={item.id}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Follow IND First Choice on ${item.label}`}
                title={`Follow us on ${item.label}`}
                className={`${base} ${item.hoverClass}`}
              >
                <SocialIcon id={item.id} className="h-3.5 w-3.5" />
              </a>
            );
          }
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handlePendingClick(item.label)}
              aria-label={`IND First Choice ${item.label}`}
              title={`${item.label} link coming soon`}
              className={`${base} ${item.hoverClass}`}
            >
              <SocialIcon id={item.id} className="h-3.5 w-3.5" />
            </button>
          );
        })}
        {notice && (
          <div className="absolute right-0 top-full z-50 mt-2 whitespace-nowrap rounded-lg border border-neutral-700 bg-[#101419] px-3 py-1.5 text-[11px] font-semibold text-[#FFC107] shadow-lg">
            {notice}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="flex flex-wrap items-center gap-2.5">
        {items.map((item) => {
          const base =
            variant === 'support'
              ? 'inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900 px-3.5 py-2 text-xs font-bold text-neutral-200 transition-colors cursor-pointer'
              : 'inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900/90 px-3 py-2 text-xs font-bold text-neutral-200 transition-colors cursor-pointer';
          if (item.url) {
            return (
              <a
                key={item.id}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Follow IND First Choice on ${item.label}`}
                className={`${base} ${item.hoverClass}`}
              >
                <SocialIcon id={item.id} className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </a>
            );
          }
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handlePendingClick(item.label)}
              aria-label={`IND First Choice ${item.label}`}
              className={`${base} ${item.hoverClass}`}
            >
              <SocialIcon id={item.id} className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
      {notice && <p className="text-[11px] font-semibold text-[#FFC107]">{notice}</p>}
    </div>
  );
}
