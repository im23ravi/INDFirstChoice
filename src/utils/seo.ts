export interface DynamicSeoPayload {
  title: string;
  description: string;
  canonicalPath: string;
  robots?: string;
  ogType?: 'website' | 'product';
  imageUrl?: string;
  keywords?: string;
  googleSiteVerification?: string;
  productPriceInr?: number;
  breadcrumbs?: Array<{ name: string; path: string }>;
}

const DEFAULT_OG_IMAGE = '/assets/og-ind-first-choice.jpg';

function toAbsoluteUrl(rawUrl: string): string {
  if (!rawUrl) return `${window.location.origin}${DEFAULT_OG_IMAGE}`;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const normalized = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
  return `${window.location.origin}${normalized}`;
}

function setMetaByName(name: string, content: string) {
  let tag = document.querySelector(`meta[name="${name}"]`) as HTMLMetaElement | null;
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute('name', name);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', content);
}

function setMetaByProperty(property: string, content: string) {
  let tag = document.querySelector(`meta[property="${property}"]`) as HTMLMetaElement | null;
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute('property', property);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', content);
}

function setCanonicalUrl(href: string) {
  let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

function setBreadcrumbJsonLd(items?: Array<{ name: string; path: string }>) {
  const existing = document.getElementById('ifc-breadcrumb-jsonld');
  if (!items || items.length === 0) {
    existing?.remove();
    return;
  }
  const ldJson = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${window.location.origin}${item.path.startsWith('/') ? item.path : `/${item.path}`}`,
    })),
  };
  const script = document.createElement('script');
  script.type = 'application/ld+json';
  script.id = 'ifc-breadcrumb-jsonld';
  script.textContent = JSON.stringify(ldJson);
  existing?.remove();
  document.head.appendChild(script);
}

export function applyDynamicSeo(payload: DynamicSeoPayload) {
  const cleanPath = payload.canonicalPath.startsWith('/') ? payload.canonicalPath : `/${payload.canonicalPath}`;
  const canonicalUrl = `${window.location.origin}${cleanPath === '//' ? '/' : cleanPath}`;
  const absImage = toAbsoluteUrl(payload.imageUrl || DEFAULT_OG_IMAGE);
  const robots = payload.robots || 'index, follow, max-image-preview:large';
  const trimmedDesc = payload.description.trim().slice(0, 165);

  document.title = payload.title;
  setMetaByName('description', trimmedDesc);
  setMetaByName('robots', robots);
  if (payload.keywords && payload.keywords.trim()) {
    setMetaByName('keywords', payload.keywords.trim());
  }
  if (payload.googleSiteVerification && payload.googleSiteVerification.trim()) {
    setMetaByName('google-site-verification', payload.googleSiteVerification.trim());
  }
  setCanonicalUrl(canonicalUrl);

  setMetaByProperty('og:title', payload.title);
  setMetaByProperty('og:description', trimmedDesc);
  setMetaByProperty('og:type', payload.ogType || 'website');
  setMetaByProperty('og:url', canonicalUrl);
  setMetaByProperty('og:image', absImage);
  setMetaByProperty('og:site_name', 'IND First Choice');
  setMetaByProperty('og:locale', 'en_IN');

  if (payload.ogType === 'product' && payload.productPriceInr && payload.productPriceInr > 0) {
    setMetaByProperty('product:price:amount', String(payload.productPriceInr));
    setMetaByProperty('product:price:currency', 'INR');
  } else {
    document.querySelector('meta[property="product:price:amount"]')?.remove();
    document.querySelector('meta[property="product:price:currency"]')?.remove();
  }

  setMetaByName('twitter:card', 'summary_large_image');
  setMetaByName('twitter:title', payload.title);
  setMetaByName('twitter:description', trimmedDesc);
  setMetaByName('twitter:image', absImage);

  setBreadcrumbJsonLd(payload.breadcrumbs);
}
