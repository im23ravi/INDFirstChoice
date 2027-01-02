import type { ReactNode } from 'react';
import type { SiteSettings, ViewRoute } from '../types.ts';
import { fillDetails, pageBlocks, pageParts } from '../utils/page-text.ts';

const STORE_PAGES: Record<string, ViewRoute> = {
  '/support': { name: 'support' },
  '/track-order': { name: 'track-order' },
  '/bulk-orders': { name: 'bulk-orders' },
  '/account': { name: 'account' },
  '/categories': { name: 'categories' },
  '/brands': { name: 'brands' },
  '/catalog': { name: 'catalog' },
};

interface PageTextProps {
  text: string;
  settings: SiteSettings;
  /** Without it links open in a new tab, as in the admin preview. */
  onNavigate?: (route: ViewRoute) => void;
}

/** An information page as customers see it. The marks are explained in utils/page-text.ts. */
export function PageText({ text, settings, onNavigate }: PageTextProps) {
  const inline = (line: string): ReactNode[] =>
    pageParts(line).map((part, i) => {
      if (!part.href) return part.text;
      const { href } = part;
      const route = STORE_PAGES[href] ?? (/^\/[a-z0-9-]+$/.test(href) ? { name: 'cms' as const, slug: href.slice(1) } : undefined);
      const newTab = href.startsWith('https://') || (!onNavigate && href.startsWith('/'));
      return (
        <a
          key={i}
          href={href}
          {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          onClick={(e) => {
            if (!onNavigate || !route || e.ctrlKey || e.metaKey || e.shiftKey) return;
            e.preventDefault();
            onNavigate(route);
          }}
          className="font-semibold text-[#101419] underline underline-offset-2 hover:text-[#FF8500]"
        >
          {part.text}
        </a>
      );
    });

  return (
    <div className="space-y-4 text-sm text-neutral-700 leading-relaxed">
      {pageBlocks(fillDetails(text, settings)).map((block, i) => {
        if (block.type === 'heading') {
          return <h2 key={i} className="pt-3 text-lg font-extrabold text-[#101419]">{inline(block.text)}</h2>;
        }
        if (block.type === 'list') {
          return (
            <ul key={i} className="list-disc space-y-1.5 pl-5">
              {block.items.map((item, n) => <li key={n}>{inline(item)}</li>)}
            </ul>
          );
        }
        return <p key={i} className="whitespace-pre-line">{inline(block.text)}</p>;
      })}
    </div>
  );
}
