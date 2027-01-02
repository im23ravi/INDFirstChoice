import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { ShoppingBag, Trash2, X } from 'lucide-react';
import {
  auth,
  authFetch,
  endPhoneSession,
  hasPhoneSession,
  logOut,
  setInMemoryAdminToken,
  setTwoFactorProof,
  setPhoneSession,
  signInWithGoogle,
} from './lib/firebase.ts';
import type {
  Banner,
  Brand,
  CartItem,
  Category,
  CmsPage,
  Order,
  Product,
  Quotation,
  Review,
  SiteSettings,
  UserProfile,
  ViewRoute,
} from './types.ts';
import type { DeliveryPin } from './utils/delivery.ts';
import { formatINR, unitPrice } from './utils/format.ts';
import { flyToCart } from './utils/motion.ts';
import { applyDynamicSeo } from './utils/seo.ts';
import { hasAdTags, itemSku } from './utils/ads.ts';
import {
  adChoice,
  chooseAds,
  setUpTracking,
  trackAddToCart,
  trackCheckout,
  trackContactClicks,
  trackPurchase,
  type AdChoice,
} from './utils/tracking.ts';
import { AdConsentBanner } from './components/AdConsentBanner.tsx';
import { Header } from './components/Header.tsx';
import { Footer } from './components/Footer.tsx';
import { DocumentModal } from './components/DocumentModal.tsx';
import { OtpLoginModal } from './components/OtpLoginModal.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { CatalogPage } from './pages/CatalogPage.tsx';
import { ProductDetailPage } from './pages/ProductDetailPage.tsx';
import { CartCheckoutPage, OrderConfirmationPage } from './pages/CartCheckoutPage.tsx';
import { PaymentReturnPage } from './pages/PaymentReturnPage.tsx';
import type { PaymentGateway } from './lib/gateways.ts';
import type { LoginChannel } from './lib/login-code.ts';
import { BulkOrdersPage } from './pages/BulkOrdersPage.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { AllCategoriesPage, BrandsPage, CmsContentPage, SupportPage, TrackOrderPage } from './pages/InfoPages.tsx';
import { DEFAULT_SUPPORT_EMAIL, DEFAULT_SUPPORT_PHONE, DEFAULT_WHATSAPP_NUMBER } from './utils/contact.ts';
import { fillDetails, plainPageText } from './utils/page-text.ts';

const DEFAULT_SETTINGS: SiteSettings = {
  brandName: 'IND First Choice',
  legalName: 'IND First Choice (Group of Talwar Industries)',
  gstin: '09AMYPY1484G2Z1',
  supportEmail: DEFAULT_SUPPORT_EMAIL,
  supportPhone: DEFAULT_SUPPORT_PHONE,
  whatsappNumber: DEFAULT_WHATSAPP_NUMBER,
  warehouseAddress: '166 B, E-2, KVS, Dada Nagar, Kanpur, Uttar Pradesh, 208022',
  codEnabled: false,
  codMaxOrderInr: 75000,
  freeShippingThresholdInr: 0,
  facebookUrl: 'https://www.facebook.com/share/1KFaDpFWap/',
  instagramUrl: 'https://www.instagram.com/indfirstchoice0/',
  youtubeUrl: 'https://www.youtube.com/@indfirstchoice',
};

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function getInitialRouteFromUrl(): ViewRoute {
  const rawPath = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);

  if (rawPath === '/admin' || params.get('page') === 'admin' || window.location.hash === '#/admin') {
    return { name: 'admin' };
  }
  const prodQuerySlug = params.get('product');
  if (prodQuerySlug) {
    return { name: 'product', slug: prodQuerySlug };
  }
  if (rawPath.startsWith('/product/')) {
    const slug = decodeURIComponent(rawPath.slice('/product/'.length));
    if (slug) return { name: 'product', slug };
  }
  if (rawPath.startsWith('/category/')) {
    const rest = rawPath.slice('/category/'.length).split('/').filter(Boolean);
    if (rest[0]) {
      return {
        name: 'catalog',
        categorySlug: decodeURIComponent(rest[0]),
        subcategorySlug: rest[1] ? decodeURIComponent(rest[1]) : params.get('sub') || undefined,
      };
    }
  }
  if (rawPath.startsWith('/brand/')) {
    const slug = decodeURIComponent(rawPath.slice('/brand/'.length));
    if (slug) return { name: 'catalog', brandSlug: slug };
  }
  if (rawPath === '/catalog') {
    return {
      name: 'catalog',
      searchQuery: params.get('q') || undefined,
      categorySlug: params.get('category') || undefined,
      subcategorySlug: params.get('sub') || undefined,
      brandSlug: params.get('brand') || undefined,
      dealOnly: params.get('deals') === '1' || undefined,
    };
  }
  if (rawPath === '/deals') return { name: 'catalog', dealOnly: true };
  if (rawPath === '/categories') return { name: 'categories' };
  if (rawPath === '/brands') return { name: 'brands' };
  if (rawPath === '/cart') return { name: 'cart' };
  if (rawPath === '/payment-return') return { name: 'payment-return', paymentRef: params.get('ref') || '' };
  if (rawPath === '/checkout') return { name: 'checkout' };
  if (rawPath === '/account') return { name: 'account' };
  if (rawPath === '/bulk-orders') return { name: 'bulk-orders' };
  if (rawPath === '/track-order') return { name: 'track-order', initialOrderNumber: params.get('order') || undefined };
  if (rawPath === '/support') return { name: 'support' };

  if (rawPath === '/') return { name: 'home' };
  const slug = rawPath.replace(/^\//, '');
  if (slug === 'terms-of-service') return { name: 'cms', slug: 'terms-conditions' };
  // An unknown address shows "Page not found" through the same page component
  return { name: 'cms', slug };
}

function routeToPath(route: ViewRoute): string {
  switch (route.name) {
    case 'home':
      return '/';
    case 'admin':
      return '/admin';
    case 'product':
      return `/product/${encodeURIComponent(route.slug)}`;
    case 'catalog': {
      if (route.dealOnly && !route.categorySlug && !route.brandSlug && !route.searchQuery) {
        return '/deals';
      }
      if (route.categorySlug && !route.brandSlug && !route.searchQuery && !route.dealOnly) {
        return route.subcategorySlug
          ? `/category/${encodeURIComponent(route.categorySlug)}/${encodeURIComponent(route.subcategorySlug)}`
          : `/category/${encodeURIComponent(route.categorySlug)}`;
      }
      if (route.brandSlug && !route.categorySlug && !route.searchQuery && !route.dealOnly) {
        return `/brand/${encodeURIComponent(route.brandSlug)}`;
      }
      const sp = new URLSearchParams();
      if (route.categorySlug) sp.set('category', route.categorySlug);
      if (route.subcategorySlug) sp.set('sub', route.subcategorySlug);
      if (route.brandSlug) sp.set('brand', route.brandSlug);
      if (route.dealOnly) sp.set('deals', '1');
      if (route.searchQuery) sp.set('q', route.searchQuery);
      const qs = sp.toString();
      return qs ? `/catalog?${qs}` : '/catalog';
    }
    case 'categories':
      return '/categories';
    case 'brands':
      return '/brands';
    case 'cart':
      return '/cart';
    case 'checkout':
      return '/checkout';
    case 'payment-return':
      return `/payment-return?ref=${encodeURIComponent(route.paymentRef)}`;
    case 'order-confirmation':
      return '/checkout';
    case 'account':
      return '/account';
    case 'bulk-orders':
      return '/bulk-orders';
    case 'track-order':
      return route.initialOrderNumber
        ? `/track-order?order=${encodeURIComponent(route.initialOrderNumber)}`
        : '/track-order';
    case 'support':
      return '/support';
    case 'cms':
      return `/${encodeURIComponent(route.slug)}`;
  }
}

export default function App() {
  const [route, setRoute] = useState<ViewRoute>(() => getInitialRouteFromUrl());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [cmsPages, setCmsPages] = useState<CmsPage[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [settings, setSettings] = useState<SiteSettings>(DEFAULT_SETTINGS);
  const [gateways, setGateways] = useState<PaymentGateway[]>([]);
  const [loginChannel, setLoginChannel] = useState<LoginChannel>('whatsapp');
  const [adTracking, setAdTracking] = useState(false);
  const [adConsent, setAdConsent] = useState<AdChoice | null>(() => adChoice());

  const [user, setUser] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<CartItem[]>(() => loadLocal<CartItem[]>('machinzo_cart', []));
  const [wishlistIds, setWishlistIds] = useState<number[]>(() => loadLocal<number[]>('machinzo_wishlist', []));
  const [recentIds, setRecentIds] = useState<number[]>(() => loadLocal<number[]>('machinzo_recent', []));
  const [compareIds, setCompareIds] = useState<number[]>([]);

  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  // Items whose photo is still on its way to the cart icon: the badge counts them on landing
  const [qtyInFlight, setQtyInFlight] = useState(0);
  const pageVisit = useRef(0);
  const [otpModalOpen, setOtpModalOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [docModal, setDocModal] = useState<{
    type: 'invoice' | 'credit_note' | 'packing_slip' | 'shipping_label' | 'quotation' | 'challan';
    order?: Order;
    quotation?: Quotation;
  } | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2800);
  };

  const fetchBootstrap = useCallback(async () => {
    try {
      const res = await fetch('/api/bootstrap');
      if (!res.ok) throw new Error('Unable to load storefront catalog.');
      const data = await res.json();
      setCategories(data.categories || []);
      setBrands(data.brands || []);
      setProducts(data.products || []);
      setBanners(data.banners || []);
      setCmsPages(data.cmsPages || []);
      setReviews(data.reviews || []);
      if (data.settings) setSettings(data.settings);
      setAdTracking(Boolean(data.adTracking));
      // Before the pages are drawn, so that the first product view is already counted
      if (data.settings) setUpTracking(data.settings, Boolean(data.adTracking) && !window.location.pathname.startsWith('/admin'));
      setGateways(data.paymentGateways || []);
      if (data.loginChannel) setLoginChannel(data.loginChannel);
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to connect to IND First Choice catalog.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBootstrap();
  }, [fetchBootstrap]);

  // Sync URL on browser Back / Forward navigation
  useEffect(() => {
    const onPopState = () => {
      pageVisit.current += 1;
      setRoute(getInitialRouteFromUrl());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Firebase Auth listener (ignored when signed in with a WhatsApp code)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        if (!hasPhoneSession()) {
          setUser(null);
        }
        return;
      }
      if (hasPhoneSession()) {
        return;
      }
      try {
        const res = await authFetch('/api/account/me');
        if (res.ok) {
          const data = await res.json();
          setUser(data.user);
          if (Array.isArray(data.user?.wishlist) && data.user.wishlist.length > 0) {
            setWishlistIds(data.user.wishlist);
          }
        }
      } catch {
        // ignore
      }
    });
    return () => unsub();
  }, []);

  // Restore a WhatsApp code sign-in after a page refresh
  useEffect(() => {
    if (!hasPhoneSession()) return;
    (async () => {
      try {
        const res = await authFetch('/api/account/me');
        if (res.status === 401) {
          setPhoneSession(false);
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        setUser(data.user);
        if (Array.isArray(data.user?.wishlist) && data.user.wishlist.length > 0) {
          setWishlistIds(data.user.wishlist);
        }
      } catch {
        // offline: try again on the next visit
      }
    })();
  }, []);

  const [deliveryPin, setDeliveryPin] = useState<DeliveryPin | null>(() => loadLocal('ifc_delivery_pin', null));
  useEffect(() => {
    try {
      if (deliveryPin) localStorage.setItem('ifc_delivery_pin', JSON.stringify(deliveryPin));
    } catch {
      // ignore
    }
  }, [deliveryPin]);

  useEffect(() => {
    try {
      localStorage.setItem('machinzo_cart', JSON.stringify(cart));
    } catch {
      // ignore
    }
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem('machinzo_wishlist', JSON.stringify(wishlistIds));
    } catch {
      // ignore
    }
  }, [wishlistIds]);

  useEffect(() => {
    try {
      localStorage.setItem('machinzo_recent', JSON.stringify(recentIds));
    } catch {
      // ignore
    }
  }, [recentIds]);

  // Dynamic SEO Title, Meta Description, Canonical, OpenGraph, Twitter & Breadcrumbs
  useEffect(() => {
    const defaultTitle =
      settings.defaultSeoTitle?.trim() || 'IND First Choice – Industrial Machinery & Rigging India';
    const defaultDesc =
      settings.defaultSeoDescription?.trim() ||
      'Buy concrete mixers, pallet trucks, stackers, electric hoists, winches & rigging hardware across India with GST invoices and PAN India delivery.';
    const siteKeywords = settings.seoKeywords?.trim() || undefined;
    const verification = settings.googleSiteVerification?.trim() || undefined;
    const currentPath = routeToPath(route).split('?')[0] || '/';
    const sharedSeo = { keywords: siteKeywords, googleSiteVerification: verification };

    if (route.name === 'product') {
      const p = products.find((item) => item.slug === route.slug);
      if (p) {
        const cat = categories.find((c) => c.id === p.categoryId);
        applyDynamicSeo({
          ...sharedSeo,
          title: p.seoTitle || `${p.name} | IND First Choice`,
          description: p.seoDescription || p.shortDescription || defaultDesc,
          canonicalPath: `/product/${p.slug}`,
          ogType: 'product',
          productPriceInr: p.sellingPriceInr,
          imageUrl: p.images[0] || '/assets/og-ind-first-choice.jpg',
          breadcrumbs: [
            { name: 'Home', path: '/' },
            ...(cat ? [{ name: cat.name, path: `/category/${cat.slug}` }] : []),
            { name: p.name, path: `/product/${p.slug}` },
          ],
        });
      }
      return;
    }

    if (route.name === 'catalog') {
      const cat = categories.find((c) => c.slug === route.categorySlug);
      const brand = brands.find((b) => b.slug === route.brandSlug);
      const sub = cat?.subcategories.find((s) => s.slug === route.subcategorySlug);
      if (sub && cat) {
        applyDynamicSeo({
          ...sharedSeo,
          title: `${sub.name} — ${cat.name} | IND First Choice`,
          description: `Shop ${sub.name} under ${cat.name} at IND First Choice India with GST tax invoices, bulk pricing, and PAN India delivery.`,
          canonicalPath: `/category/${cat.slug}/${sub.slug}`,
          imageUrl: sub.imageUrl || cat.imageUrl || '/assets/og-ind-first-choice.jpg',
          breadcrumbs: [
            { name: 'Home', path: '/' },
            { name: cat.name, path: `/category/${cat.slug}` },
            { name: sub.name, path: `/category/${cat.slug}/${sub.slug}` },
          ],
        });
      } else if (cat) {
        applyDynamicSeo({
          ...sharedSeo,
          title: `${cat.name} | IND First Choice India`,
          description: cat.description || defaultDesc,
          canonicalPath: `/category/${cat.slug}`,
          imageUrl: cat.imageUrl || '/assets/og-ind-first-choice.jpg',
          breadcrumbs: [
            { name: 'Home', path: '/' },
            { name: cat.name, path: `/category/${cat.slug}` },
          ],
        });
      } else if (brand) {
        applyDynamicSeo({
          ...sharedSeo,
          title: `${brand.name} Machinery & Equipment | IND First Choice`,
          description: brand.description || `Explore genuine ${brand.name} industrial machinery and material handling equipment at IND First Choice India.`,
          canonicalPath: `/brand/${brand.slug}`,
          breadcrumbs: [
            { name: 'Home', path: '/' },
            { name: 'Brands', path: '/brands' },
            { name: brand.name, path: `/brand/${brand.slug}` },
          ],
        });
      } else if (route.dealOnly) {
        applyDynamicSeo({
          ...sharedSeo,
          title: 'Industrial Machinery Deals & Offers | IND First Choice',
          description: 'Save on concrete mixers, pallet trucks, stackers, electric hoists, and lifting hardware with PAN India GST delivery.',
          canonicalPath: '/deals',
          breadcrumbs: [
            { name: 'Home', path: '/' },
            { name: 'Deals & Offers', path: '/deals' },
          ],
        });
      } else {
        applyDynamicSeo({
          ...sharedSeo,
          title: route.searchQuery
            ? `Search: ${route.searchQuery} | IND First Choice`
            : 'Industrial Equipment Catalog | IND First Choice',
          description: defaultDesc,
          canonicalPath: '/catalog',
          robots: route.searchQuery ? 'noindex, follow' : 'index, follow, max-image-preview:large',
          breadcrumbs: [
            { name: 'Home', path: '/' },
            { name: 'Catalog', path: '/catalog' },
          ],
        });
      }
      return;
    }

    if (route.name === 'cms') {
      const page = cmsPages.find((p) => p.slug === route.slug);
      applyDynamicSeo({
        ...sharedSeo,
        title: page?.metaTitle || `${page?.title || 'Information'} | IND First Choice`,
        description: page ? page.metaDescription || plainPageText(fillDetails(page.content, settings)).slice(0, 160) : defaultDesc,
        canonicalPath: `/${route.slug}`,
        ...(page ? {} : { robots: 'noindex' }),
        breadcrumbs: [
          { name: 'Home', path: '/' },
          { name: page?.title || route.slug, path: `/${route.slug}` },
        ],
      });
      return;
    }

    if (route.name === 'categories') {
      applyDynamicSeo({
        ...sharedSeo,
        title: 'All Machinery Categories | IND First Choice India',
        description: 'Browse Construction Machinery, Material Handling, Winches & Hoists, Rigging Hardware, and industrial accessories across India.',
        canonicalPath: '/categories',
      });
      return;
    }

    if (route.name === 'brands') {
      applyDynamicSeo({
        ...sharedSeo,
        title: 'Authorized Industrial Brands | IND First Choice',
        description: 'Shop authorized construction and material handling brands including IND First Choice, Talwar Industries, and XCMG across India.',
        canonicalPath: '/brands',
      });
      return;
    }

    if (route.name === 'bulk-orders') {
      applyDynamicSeo({
        ...sharedSeo,
        title: 'B2B Bulk Orders & GST Quote | IND First Choice',
        description: 'Request competitive wholesale B2B quotations for construction machinery, hoists, stackers, and rigging equipment across India.',
        canonicalPath: '/bulk-orders',
      });
      return;
    }

    if (route.name === 'track-order') {
      applyDynamicSeo({
        ...sharedSeo,
        title: 'Track Your Machinery Order | IND First Choice',
        description: 'Track your industrial machinery shipment live across India using your IND First Choice order number.',
        canonicalPath: '/track-order',
      });
      return;
    }

    if (route.name === 'support') {
      applyDynamicSeo({
        ...sharedSeo,
        title: 'Customer Support & Help | IND First Choice',
        description: `Contact IND First Choice sales, dispatch, spare parts, and warranty support on ${DEFAULT_SUPPORT_PHONE}.`,
        canonicalPath: '/support',
      });
      return;
    }

    const isPrivate = ['admin', 'cart', 'checkout', 'account', 'order-confirmation', 'payment-return'].includes(route.name);
    if (isPrivate) {
      applyDynamicSeo({
        ...sharedSeo,
        title: route.name === 'admin' ? 'Admin Console | IND First Choice' : `${route.name.charAt(0).toUpperCase() + route.name.slice(1)} | IND First Choice`,
        description: defaultDesc,
        canonicalPath: currentPath,
        robots: 'noindex, nofollow',
      });
      return;
    }

    applyDynamicSeo({
      ...sharedSeo,
      title: defaultTitle,
      description: defaultDesc,
      canonicalPath: '/',
    });
  }, [route, products, categories, brands, cmsPages, settings]);

  const asksForAds = adTracking && hasAdTags(settings);
  const inAdmin = route.name === 'admin';
  useEffect(() => {
    setUpTracking(settings, adTracking && !inAdmin);
  }, [settings, adTracking, inAdmin]);
  useEffect(() => trackContactClicks(), []);
  useEffect(() => {
    if (!loading && route.name === 'checkout' && cart.length > 0) trackCheckout(cart);
    // once per visit to the checkout page, not for every change of the cart
  }, [route.name, loading]);

  const handleAdChoice = (choice: AdChoice) => {
    setAdConsent(choice);
    chooseAds(choice);
  };

  const navigate = (nextRoute: ViewRoute) => {
    if (nextRoute.name === 'order-confirmation') trackPurchase(nextRoute.order);
    pageVisit.current += 1;
    setRoute(nextRoute);
    const targetPath = routeToPath(nextRoute);
    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (nextRoute.name === 'product') {
      const found = products.find((p) => p.slug === nextRoute.slug);
      if (found) {
        setRecentIds((prev) => [found.id, ...prev.filter((id) => id !== found.id)].slice(0, 8));
      }
    }
  };

  const handleOpenSignIn = () => {
    setOtpModalOpen(true);
  };

  const handleOtpAuthenticated = (loggedInUser: UserProfile, isNewUser: boolean) => {
    setPhoneSession(true);
    setUser(loggedInUser);
    if (Array.isArray(loggedInUser.wishlist) && loggedInUser.wishlist.length > 0) {
      setWishlistIds(loggedInUser.wishlist);
    }
    showToast(
      isNewUser
        ? 'Mobile verified! Add your Email ID in Profile for GST invoices.'
        : 'Signed in.',
    );
  };

  /** Returns null once signed in, otherwise the message to show next to the button that was pressed. */
  const handleGoogleSignIn = async (): Promise<string | null> => {
    try {
      await signInWithGoogle();
      if (hasPhoneSession()) await endPhoneSession().catch(() => undefined); // Google's own sign-in counts from here on
      showToast('Signed in successfully.');
      return null;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return 'The Google window was closed before sign-in finished. Please try again.';
      }
      if (code === 'auth/popup-blocked') {
        return 'Your browser blocked the Google window. Allow popups for this site and try again.';
      }
      if (code === 'auth/unauthorized-domain') {
        return `Google sign-in is not switched on for "${window.location.hostname}" yet (Firebase authorized domains).`;
      }
      if (code === 'auth/network-request-failed') {
        return 'Could not reach Google. Check your internet connection and try again.';
      }
      return `Google sign-in could not be completed${code ? ` (${code})` : ''}. Please try again.`;
    }
  };

  const handleSignOut = async () => {
    try {
      if (hasPhoneSession()) await endPhoneSession();
    } catch {
      setPhoneSession(true);
      showToast('Could not sign out. Check your internet connection and try again.');
      return;
    }
    await logOut();
    setInMemoryAdminToken(null);
    setTwoFactorProof(null);
    setUser(null);
    showToast('Signed out.');
    navigate({ name: 'home' });
  };

  const addToCart = (product: Product, variantId?: string, qty = 1, photo?: HTMLImageElement | null) => {
    const variant = product.variants.find((v) => v.id === variantId) || product.variants[0];
    // A product card shows the first option's price, so let the buyer pick another one on the product page
    if (!variantId && variant && variant.stock <= 0) {
      showToast('That option is out of stock. Please choose another one.');
      navigate({ name: 'product', slug: product.slug });
      return;
    }
    const sku = itemSku(product, variant);
    const unitPriceInr = unitPrice(product, variant);
    if (unitPriceInr === null) {
      showToast('This product is sold on quotation. Ask us for a price.');
      navigate({ name: 'product', slug: product.slug });
      return;
    }

    setCart((prev) => {
      const existing = prev.find((i) => i.sku === sku);
      if (existing) {
        return prev.map((i) => (i.sku === sku ? { ...i, qty: i.qty + qty } : i));
      }
      return [
        ...prev,
        {
          productId: product.id,
          variantId: variant?.id || '',
          variantLabel: variant?.label || 'Standard',
          sku,
          modelNumber: product.modelNumber,
          name: product.name,
          slug: product.slug,
          imageUrl: product.images[0] || '/src/assets/images/cat_power_tools_1797526951614.jpg',
          unitPriceInr,
          mrpInr: product.mrpInr + (variant?.priceDeltaInr ?? 0),
          gstRate: product.gstRate,
          hsnCode: product.hsnCode,
          weightKg: product.weightKg || 10,
          qty,
        },
      ];
    });
    trackAddToCart({ sku, name: product.name, unitPriceInr, qty });
    showToast(`Added ${product.name} to cart.`);

    const flight = flyToCart(photo);
    if (!flight) {
      setCartDrawerOpen(true);
      return;
    }
    const visit = pageVisit.current;
    setQtyInFlight((n) => n + qty);
    void flight.then(() => {
      setQtyInFlight((n) => n - qty);
      // Let the badge bounce before the drawer covers it, and don't open over another page
      setTimeout(() => {
        if (pageVisit.current === visit) setCartDrawerOpen(true);
      }, 350);
    });
  };

  const handleBuyNow = (product: Product, variantId?: string, qty = 1) => {
    addToCart(product, variantId, qty);
    setCartDrawerOpen(false);
    navigate({ name: 'checkout' });
  };

  const updateCartQty = (sku: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => i.sku !== sku));
      return;
    }
    setCart((prev) => prev.map((i) => (i.sku === sku ? { ...i, qty } : i)));
  };

  const removeFromCart = (sku: string) => {
    setCart((prev) => prev.filter((i) => i.sku !== sku));
  };

  const toggleWishlist = async (productId: number) => {
    const next = wishlistIds.includes(productId)
      ? wishlistIds.filter((id) => id !== productId)
      : [...wishlistIds, productId];
    setWishlistIds(next);
    showToast(wishlistIds.includes(productId) ? 'Removed from wishlist.' : 'Saved to wishlist.');
    if (user) {
      try {
        await authFetch('/api/account/wishlist', {
          method: 'PUT',
          body: JSON.stringify({ wishlist: next }),
        });
      } catch {
        // silent
      }
    }
  };

  const toggleCompare = (productId: number) => {
    setCompareIds((prev) => {
      if (prev.includes(productId)) return prev.filter((id) => id !== productId);
      if (prev.length >= 4) {
        showToast('You can compare up to 4 machines at once.');
        return prev;
      }
      return [...prev, productId];
    });
  };

  const cartCount = cart.reduce((s, i) => s + i.qty, 0);
  const cartTotal = cart.reduce((s, i) => s + i.unitPriceInr * i.qty, 0);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <div className="text-center space-y-2">
          <div className="h-8 w-8 mx-auto rounded-full border-4 border-[#FFC107] border-t-[#101419] animate-spin" />
          <p className="text-xs font-bold text-[#101419]">Loading IND First Choice...</p>
        </div>
      </div>
    );
  }

  if (loadError && products.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F5F6F8] p-6">
        <div className="max-w-md rounded-xl border border-neutral-200 bg-white p-8 text-center space-y-4">
          <h1 className="text-lg font-extrabold text-[#101419]">Unable to Load Storefront</h1>
          <p className="text-xs text-neutral-600">{loadError}</p>
          <button
            type="button"
            onClick={fetchBootstrap}
            className="rounded-lg bg-[#FFC107] px-5 py-2.5 text-xs font-extrabold text-[#101419] cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  const activeProduct = route.name === 'product' ? products.find((p) => p.slug === route.slug) : undefined;

  return (
    <div className="min-h-screen flex flex-col bg-white">
      {route.name !== 'admin' && (
        <Header
          categories={categories}
          cartCount={Math.max(0, cartCount - qtyInFlight)}
          wishlistCount={wishlistIds.length}
          user={user}
          settings={settings}
          activeCategorySlug={route.name === 'catalog' ? route.categorySlug : undefined}
          onNavigate={navigate}
          deliveryPin={deliveryPin}
          onDeliveryPinChange={setDeliveryPin}
          onOpenCartDrawer={() => setCartDrawerOpen(true)}
          onSignIn={handleOpenSignIn}
        />
      )}

      {toastMsg && (
        <div className="fixed top-24 right-5 z-50 rounded-lg bg-[#101419] px-4 py-2.5 text-xs font-bold text-[#FFC107] shadow-lg border border-neutral-700">
          {toastMsg}
        </div>
      )}

      <main className="flex-1">
        {route.name === 'home' && (
          <HomePage
            categories={categories}
            brands={brands}
            products={products}
            banners={banners}
            reviews={reviews}
            wishlistIds={wishlistIds}
            compareIds={compareIds}
            recentlyViewedIds={recentIds}
            onNavigate={navigate}
            onAddToCart={addToCart}
            onToggleWishlist={toggleWishlist}
            onToggleCompare={toggleCompare}
          />
        )}

        {route.name === 'catalog' && (
          <CatalogPage
            key={`${route.categorySlug || ''}-${route.subcategorySlug || ''}-${route.brandSlug || ''}-${route.dealOnly ? 'd' : ''}-${route.searchQuery || ''}`}
            categories={categories}
            brands={brands}
            products={products}
            initialCategorySlug={route.categorySlug}
            initialSubcategorySlug={route.subcategorySlug}
            initialBrandSlug={route.brandSlug}
            initialDealOnly={route.dealOnly}
            initialSearchQuery={route.searchQuery}
            wishlistIds={wishlistIds}
            compareIds={compareIds}
            onNavigate={navigate}
            onAddToCart={addToCart}
            onToggleWishlist={toggleWishlist}
            onToggleCompare={toggleCompare}
            onClearCompare={() => setCompareIds([])}
          />
        )}

        {route.name === 'product' && activeProduct && (
          <ProductDetailPage
            product={activeProduct}
            brand={brands.find((b) => b.id === activeProduct.brandId)}
            category={categories.find((c) => c.id === activeProduct.categoryId)}
            allProducts={products}
            brands={brands}
            categories={categories}
            reviews={reviews}
            settings={settings}
            deliveryPin={deliveryPin}
            onDeliveryPinChange={setDeliveryPin}
            isWishlisted={wishlistIds.includes(activeProduct.id)}
            compareIds={compareIds}
            onNavigate={navigate}
            onAddToCart={addToCart}
            onBuyNow={handleBuyNow}
            onToggleWishlist={toggleWishlist}
            onToggleCompare={toggleCompare}
            onRefreshBootstrap={fetchBootstrap}
          />
        )}

        {(route.name === 'cart' || route.name === 'checkout') && (
          <CartCheckoutPage
            mode={route.name}
            cart={cart}
            user={user}
            settings={settings}
            gateways={gateways}
            deliveryPin={deliveryPin}
            onUpdateQty={updateCartQty}
            onRemoveItem={removeFromCart}
            onClearCart={() => setCart([])}
            onNavigate={navigate}
            onSignIn={handleOpenSignIn}
            onOpenInvoice={(order) => setDocModal({ type: 'invoice', order })}
          />
        )}

        {route.name === 'payment-return' && (
          <PaymentReturnPage
            paymentRef={route.paymentRef}
            onPaid={(order) => {
              // The cart belongs to the next order when this payment was the balance of an earlier one
              if (!order.balancePaymentId) setCart([]);
              navigate({ name: 'order-confirmation', order });
            }}
            onNavigate={navigate}
          />
        )}

        {route.name === 'order-confirmation' && (
          <OrderConfirmationPage
            order={route.order}
            onNavigate={navigate}
            onOpenInvoice={(order) => setDocModal({ type: 'invoice', order })}
          />
        )}

        {route.name === 'bulk-orders' && (
          <BulkOrdersPage
            user={user}
            settings={settings}
            prefillProduct={route.prefillProduct}
            onOpenQuoteDoc={(quotation) => setDocModal({ type: 'quotation', quotation })}
          />
        )}

        {route.name === 'account' && (
          <AccountPage
            initialTab={route.tab}
            user={user}
            products={products}
            brands={brands}
            categories={categories}
            wishlistIds={wishlistIds}
            recentlyViewedIds={recentIds}
            compareIds={compareIds}
            onSignIn={handleOpenSignIn}
            onSignOut={handleSignOut}
            onNavigate={navigate}
            onOpenInvoice={(order) => setDocModal({ type: 'invoice', order })}
            onOpenCreditNote={(order) => setDocModal({ type: 'credit_note', order })}
            onOpenQuote={(quotation) => setDocModal({ type: 'quotation', quotation })}
            onAddToCart={addToCart}
            onToggleWishlist={toggleWishlist}
            onToggleCompare={toggleCompare}
            onUserUpdated={(u) => setUser(u)}
          />
        )}

        {route.name === 'categories' && <AllCategoriesPage categories={categories} onNavigate={navigate} />}
        {route.name === 'brands' && <BrandsPage brands={brands} onNavigate={navigate} />}
        {route.name === 'track-order' && <TrackOrderPage initialOrderNumber={route.initialOrderNumber} />}
        {route.name === 'support' && <SupportPage settings={settings} />}
        {route.name === 'cms' && (
          <CmsContentPage
            page={cmsPages.find((p) => p.slug === route.slug)}
            settings={settings}
            onNavigate={navigate}
          />
        )}

        {route.name === 'admin' && (
          <AdminPage
            onOpenDoc={(type, order, quotation) => setDocModal({ type, order, quotation })}
            onRefreshStorefront={fetchBootstrap}
            onSignInGoogle={handleGoogleSignIn}
            onViewStore={() => navigate({ name: 'home' })}
            onSignOut={handleSignOut}
          />
        )}
      </main>

      {route.name !== 'admin' && (
        <Footer
          categories={categories}
          pages={cmsPages}
          settings={settings}
          onNavigate={navigate}
          onOpenAdChoices={asksForAds ? () => setAdConsent(null) : undefined}
        />
      )}

      {asksForAds && !inAdmin && adConsent === null && (
        <AdConsentBanner onChoose={handleAdChoice} onReadPolicy={() => navigate({ name: 'cms', slug: 'privacy-policy' })} />
      )}

      {/* Slide-Over Cart Drawer: always mounted so that it can also slide out */}
      <div
        className={`fixed inset-0 z-50 flex justify-end overflow-hidden bg-black/55 transition-[opacity,visibility] duration-300 motion-reduce:transition-none ${
          cartDrawerOpen ? 'visible opacity-100' : 'invisible opacity-0'
        }`}
      >
        <div
          className={`flex h-full w-full max-w-md flex-col bg-white shadow-2xl transition-transform duration-300 ease-out motion-reduce:transition-none ${
            cartDrawerOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4 bg-[#101419] text-white">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-[#FFC107]" />
              <span className="text-sm font-extrabold">Shopping Cart ({cartCount})</span>
            </div>
            <button
              type="button"
              onClick={() => setCartDrawerOpen(false)}
              aria-label="Close cart"
              className="rounded p-1 hover:bg-neutral-800 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {cart.length === 0 ? (
              <div className="py-16 text-center text-xs text-neutral-500">
                Your cart is empty. Add power tools or machinery to begin checkout.
              </div>
            ) : (
              cart.map((item) => (
                <div key={item.sku} className="flex gap-3 border-b border-neutral-100 pb-4">
                  <img
                    src={item.imageUrl}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className="h-16 w-16 rounded-lg object-contain bg-white shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-bold text-[#101419] line-clamp-2">{item.name}</div>
                    <div className="mt-0.5 font-mono text-[11px] text-neutral-500">{item.sku}</div>
                    <div className="mt-2 flex items-center justify-between">
                      <div className="inline-flex items-center rounded border border-neutral-300 text-xs">
                        <button type="button" onClick={() => updateCartQty(item.sku, item.qty - 1)} className="px-2 py-0.5 font-bold cursor-pointer">−</button>
                        <span className="px-2 font-mono font-bold">{item.qty}</span>
                        <button type="button" onClick={() => updateCartQty(item.sku, item.qty + 1)} className="px-2 py-0.5 font-bold cursor-pointer">+</button>
                      </div>
                      <span className="font-mono text-xs font-extrabold">{formatINR(item.unitPriceInr * item.qty)}</span>
                    </div>
                  </div>
                  <button type="button" onClick={() => removeFromCart(item.sku)} className="text-neutral-400 hover:text-red-600 h-fit cursor-pointer">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          {cart.length > 0 && (
            <div className="border-t border-neutral-200 bg-[#F5F6F8] p-5 space-y-3">
              <div className="flex items-center justify-between text-sm font-extrabold text-[#101419]">
                <span>Subtotal (Incl. GST)</span>
                <span className="font-mono tabular-nums">{formatINR(cartTotal)}</span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setCartDrawerOpen(false);
                    navigate({ name: 'cart' });
                  }}
                  className="rounded-lg border border-[#101419] bg-white py-2.5 text-xs font-extrabold text-[#101419] cursor-pointer"
                >
                  View Full Cart
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCartDrawerOpen(false);
                    navigate({ name: 'checkout' });
                  }}
                  className="rounded-lg bg-[#FFC107] py-2.5 text-xs font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer"
                >
                  Checkout Now
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Login with a code on WhatsApp, or with Google */}
      <OtpLoginModal
        open={otpModalOpen}
        channel={loginChannel}
        onClose={() => setOtpModalOpen(false)}
        onAuthenticated={handleOtpAuthenticated}
        onGoogleSignIn={handleGoogleSignIn}
      />

      {/* Printable GST Tax Invoice / Packing Slip / Shipping Label / B2B Quotation */}
      {docModal && (
        <DocumentModal
          type={docModal.type}
          order={docModal.order}
          quotation={docModal.quotation}
          settings={settings}
          onClose={() => setDocModal(null)}
        />
      )}
    </div>
  );
}
