import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Headphones, Package, Search, Truck } from 'lucide-react';
import type { Brand, Category, CmsPage, SiteSettings, ViewRoute } from '../types.ts';
import { formatINR } from '../utils/format.ts';
import { revealOnScroll } from '../utils/motion.ts';
import { optionalAuthFetch } from '../lib/firebase.ts';
import { PageText } from '../components/PageText.tsx';
import { SocialLinks } from '../components/SocialLinks.tsx';
import { telHref } from '../utils/contact.ts';
import { showsUpdateDate } from '../utils/page-text.ts';

export function AllCategoriesPage({
  categories,
  onNavigate,
}: {
  categories: Category[];
  onNavigate: (route: ViewRoute) => void;
}) {
  return (
    <div className="bg-white min-h-screen py-10">
      <div className="mx-auto max-w-[1440px] px-4 lg:px-8 space-y-8">
        <div>
          <h1 className="text-3xl font-extrabold text-[#101419]">All Industrial Categories</h1>
          <p className="text-sm text-neutral-600 mt-1">
            Explore every machinery family and specialized subcategory stocked by IND First Choice.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {categories.map((cat) => (
            <div key={cat.id} ref={revealOnScroll} className="rounded-xl border border-neutral-200 bg-[#F5F6F8] p-6 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#101419]">{cat.name}</h2>
                    <p className="mt-1 text-xs text-neutral-600">{cat.description}</p>
                  </div>
                  <img
                    src={cat.imageUrl}
                    alt={cat.name}
                    referrerPolicy="no-referrer"
                    className="h-16 w-20 rounded-lg object-cover border border-neutral-200 shrink-0"
                  />
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  {cat.subcategories.map((sub) => (
                    <button
                      key={sub.slug}
                      type="button"
                      onClick={() => onNavigate({ name: 'catalog', categorySlug: cat.slug, subcategorySlug: sub.slug })}
                      className="flex items-center gap-2 rounded-lg bg-white border border-neutral-200 px-2.5 py-2 text-left text-xs font-semibold text-[#101419] hover:border-[#101419] hover:text-[#FF8500] cursor-pointer"
                    >
                      <img
                        src={sub.imageUrl || cat.imageUrl}
                        alt={sub.name}
                        referrerPolicy="no-referrer"
                        className="h-7 w-7 rounded object-cover shrink-0 bg-[#F5F6F8]"
                      />
                      <span className="truncate">{sub.name}</span>
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'catalog', categorySlug: cat.slug })}
                className="w-fit inline-flex items-center gap-1.5 text-xs font-extrabold text-[#101419] hover:text-[#FF8500] cursor-pointer"
              >
                Shop All {cat.name}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function BrandsPage({
  brands,
  onNavigate,
}: {
  brands: Brand[];
  onNavigate: (route: ViewRoute) => void;
}) {
  return (
    <div className="bg-white min-h-screen py-10">
      <div className="mx-auto max-w-[1440px] px-4 lg:px-8 space-y-8">
        <div>
          <h1 className="text-3xl font-extrabold text-[#101419]">Authorized Industrial Brands</h1>
          <p className="text-sm text-neutral-600 mt-1">
            Select a manufacturer below to view stocked machinery, power tools, and genuine accessories.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {brands.map((brand) => (
            <div key={brand.id} className="rounded-xl border border-neutral-200 bg-[#F5F6F8] p-6 flex flex-col justify-between gap-4">
              <div>
                <div className="text-xs font-bold text-[#FF8500]">{brand.country}</div>
                <h2 className="mt-1 text-xl font-extrabold text-[#101419]">{brand.name}</h2>
                <p className="mt-2 text-xs text-neutral-600 leading-relaxed">{brand.description}</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate({ name: 'catalog', brandSlug: brand.slug })}
                className="w-fit rounded-lg bg-[#FFC107] px-4 py-2 text-xs font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer"
              >
                View {brand.name} Equipment
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TrackOrderPage({ initialOrderNumber }: { initialOrderNumber?: string }) {
  const [orderNumber, setOrderNumber] = useState(initialOrderNumber || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [trackingData, setTrackingData] = useState<{
    orderNumber: string;
    orderStatus: string;
    courierStatus: string;
    paymentStatus: string;
    courierPartner: string;
    awbNumber: string;
    lrnNumber: string;
    city: string;
    state: string;
    totalInr: number;
    itemsCount: number;
    trackingHistory: Array<{ status: string; location: string; description: string; timestamp: string }>;
  } | null>(null);

  const lookupOrder = async (num: string) => {
    if (!num.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/orders/track/${encodeURIComponent(num.trim())}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Order not found');
        setTrackingData(null);
      } else {
        setTrackingData(data);
      }
    } catch {
      setError('Unable to reach tracking service.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialOrderNumber) {
      lookupOrder(initialOrderNumber);
    }
  }, [initialOrderNumber]);

  // Keeps an open page current while the parcel is on its way
  const followed = trackingData && ['shipped', 'in_transit'].includes(trackingData.orderStatus) ? trackingData.orderNumber : '';
  useEffect(() => {
    if (!followed) return;
    let stopped = false;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/orders/track/${encodeURIComponent(followed)}`);
        const fresh = res.ok ? await res.json() : null;
        if (fresh && !stopped) setTrackingData(fresh);
      } catch {
        // offline for a moment: the last known status stays on screen
      }
    }, 2 * 60_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [followed]);

  return (
    <div className="bg-[#F5F6F8] min-h-screen py-10">
      <div className="mx-auto max-w-3xl px-4 space-y-6">
        <div className="rounded-xl border border-neutral-200 bg-white p-6 lg:p-8 space-y-4">
          <div className="flex items-center gap-2 text-xs font-bold text-[#FF8500]">
            <Truck className="h-4 w-4" />
            <span>DELHIVERY & FREIGHT SHIPMENT TRACKER</span>
          </div>
          <h1 className="text-2xl font-extrabold text-[#101419]">Track Your Machinery Order</h1>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              lookupOrder(orderNumber);
            }}
            className="flex gap-2"
          >
            <input
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value.toUpperCase())}
              placeholder="Enter Order ID (e.g. IFC-2026-AB12CD)"
              className="flex-1 rounded-lg border border-neutral-300 px-4 py-2.5 font-mono text-sm uppercase"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg bg-[#FFC107] px-5 py-2.5 text-xs font-extrabold text-[#101419] cursor-pointer"
            >
              <Search className="h-4 w-4" />
              {loading ? 'Searching...' : 'Track'}
            </button>
          </form>
          {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
        </div>

        {trackingData && (
          <div className="rounded-xl border border-neutral-200 bg-white p-6 lg:p-8 space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 rounded-xl bg-[#F5F6F8] p-4 text-xs">
              <div>
                <div className="text-neutral-500">Order ID</div>
                <div className="font-mono font-bold text-[#101419]">{trackingData.orderNumber}</div>
              </div>
              <div>
                <div className="text-neutral-500">Status</div>
                <div className="font-bold text-[#FF8500] uppercase">{trackingData.courierStatus || trackingData.orderStatus.replace(/_/g, ' ')}</div>
              </div>
              <div>
                <div className="text-neutral-500">Courier & AWB</div>
                <div className="font-mono font-bold text-[#101419]">{trackingData.awbNumber || 'Pending AWB'}</div>
              </div>
              <div>
                <div className="text-neutral-500">Order Value</div>
                <div className="font-mono font-bold text-[#101419]">{formatINR(trackingData.totalInr)}</div>
              </div>
            </div>

            <div className="space-y-4">
              <h2 className="text-sm font-extrabold text-[#101419]">Shipment Milestones</h2>
              <div className="space-y-4 border-l-2 border-[#FFC107] pl-5">
                {[...trackingData.trackingHistory].reverse().map((ev, idx) => (
                  <div key={idx} className="space-y-0.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-extrabold text-[#101419]">{ev.status}</span>
                      <span className="font-mono text-neutral-500">{ev.timestamp}</span>
                    </div>
                    <div className="text-xs text-neutral-600">{ev.description}</div>
                    <div className="text-[11px] font-semibold text-neutral-500">{ev.location}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function SupportPage({ settings }: { settings: SiteSettings }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [ticketRef, setTicketRef] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await optionalAuthFetch('/api/support/tickets', {
        method: 'POST',
        body: JSON.stringify({ name, email, phone, orderNumber, subject, message }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to submit ticket');
      } else {
        setTicketRef(data.ticket.ticketNumber);
        setSubject('');
        setMessage('');
      }
    } catch {
      setError('Network error submitting ticket.');
    }
  };

  return (
    <div className="bg-[#F5F6F8] min-h-screen py-10">
      <div className="mx-auto max-w-[1440px] px-4 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-xl bg-[#101419] text-white p-7 space-y-4">
            <Headphones className="h-8 w-8 text-[#FFC107]" />
            <h1 className="text-2xl font-extrabold">Customer Support & Technical Desk</h1>
            <p className="text-xs text-neutral-300 leading-relaxed">
              Need spare parts compatibility checks, GST invoice corrections, or Delhivery freight status? Raise a ticket and our support desk responds promptly.
            </p>
            <div className="space-y-1.5 font-mono text-xs text-neutral-300 pt-2 border-t border-neutral-800">
              <div>Email: <a href={`mailto:${settings.supportEmail}`} className="hover:text-[#FFC107]">{settings.supportEmail}</a></div>
              <div>Phone: <a href={telHref(settings.supportPhone)} className="hover:text-[#FFC107]">{settings.supportPhone}</a></div>
              <div>Warehouse: {settings.warehouseAddress}</div>
            </div>
            <div className="pt-3 border-t border-neutral-800 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wide text-neutral-400">Follow IND First Choice</div>
              <SocialLinks settings={settings} variant="support" />
            </div>
          </div>
        </div>

        <div className="lg:col-span-7">
          {ticketRef ? (
            <div className="rounded-xl border border-neutral-200 bg-white p-8 space-y-4">
              <CheckCircle2 className="h-8 w-8 text-emerald-700" />
              <h2 className="text-xl font-extrabold text-[#101419]">
                Ticket Raised: <span className="font-mono">{ticketRef}</span>
              </h2>
              <p className="text-sm text-neutral-600">Our support team can review and reply to your ticket from the Admin Support Console.</p>
              <button type="button" onClick={() => setTicketRef('')} className="rounded-lg bg-[#FFC107] px-5 py-2.5 text-xs font-extrabold text-[#101419] cursor-pointer">
                Raise Another Ticket
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="rounded-xl border border-neutral-200 bg-white p-6 lg:p-8 space-y-4 text-xs">
              <h2 className="text-lg font-extrabold text-[#101419]">Submit a Support Ticket</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Your Name *" className="rounded-lg border border-neutral-300 px-3 py-2.5 text-sm" />
                <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email Address *" className="rounded-lg border border-neutral-300 px-3 py-2.5 text-sm" />
                <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone Number" className="rounded-lg border border-neutral-300 px-3 py-2.5 text-sm" />
                <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} placeholder="Order ID (Optional)" className="rounded-lg border border-neutral-300 px-3 py-2.5 font-mono text-sm" />
              </div>
              <input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject *" className="w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-sm" />
              <textarea required rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Describe your query, spare part model, or delivery issue *" className="w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-sm" />
              {error && <p className="text-red-600 font-semibold">{error}</p>}
              <button type="submit" className="rounded-lg bg-[#FFC107] px-6 py-3 text-xs font-extrabold text-[#101419] cursor-pointer">
                Submit Support Ticket
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function CmsContentPage({ page, settings, onNavigate }: { page?: CmsPage; settings: SiteSettings; onNavigate: (r: ViewRoute) => void }) {
  return (
    <div className="bg-white min-h-screen py-12">
      <div className="mx-auto max-w-4xl px-4 lg:px-8 space-y-6">
        <div className="border-b border-neutral-200 pb-5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#FF8500]">
            <Package className="h-4 w-4" />
            <span>IND FIRST CHOICE INFORMATION CENTER</span>
          </div>
          <h1 className="mt-2 text-3xl font-extrabold text-[#101419]">
            {page?.title || 'Page not found'}
          </h1>
          {page && showsUpdateDate(page.slug) && (
            <p className="mt-2 text-xs text-neutral-500">
              Last updated {new Date(page.updatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}
            </p>
          )}
        </div>

        <PageText
          text={page?.content || 'This page does not exist or has moved. Browse the catalog or contact support for help.'}
          settings={settings}
          onNavigate={onNavigate}
        />

        <div className="pt-6 border-t border-neutral-200 flex gap-3">
          <button type="button" onClick={() => onNavigate({ name: 'catalog' })} className="rounded-lg bg-[#FFC107] px-5 py-2.5 text-xs font-extrabold text-[#101419] cursor-pointer">
            Browse Catalog
          </button>
          <button type="button" onClick={() => onNavigate({ name: 'support' })} className="rounded-lg border border-neutral-300 px-5 py-2.5 text-xs font-bold text-[#101419] cursor-pointer">
            Contact Support
          </button>
        </div>
      </div>
    </div>
  );
}
