import { useEffect, useState } from 'react';
import { authFetch } from '../lib/firebase.ts';
import type { SiteSettings } from '../types.ts';
import { AD_ID_FIELDS, hasAdTags, type AdIdField, type AdIds } from '../utils/ads.ts';
import { formatINR } from '../utils/format.ts';

interface AdsInfo {
  testMode: boolean;
  conversionsApi: boolean;
  feedUrl: string;
  campaigns: Array<{ label: string; orders: number; salesInr: number; enquiries: number }>;
}

const WHERE: Record<AdIdField, string> = {
  metaPixelId: 'Meta Events Manager > Data sources',
  metaDomainVerification: 'Meta Business settings > Brand safety > Domains > Meta tag',
  ga4MeasurementId: 'Google Analytics > Admin > Data streams',
  googleAdsConversionId: 'Google Ads > Goals > Conversions > Tag setup',
  googleAdsPurchaseLabel: 'Google Ads, in the tag setup of your "Purchase" conversion',
  googleAdsLeadLabel: 'Google Ads, in the tag setup of your "Lead" conversion',
};
const FIELDS = Object.keys(AD_ID_FIELDS) as AdIdField[];

const LINK_ENDINGS = [
  ['Google Ads: Campaign settings > Final URL suffix', 'utm_source=google&utm_medium=cpc&utm_campaign={campaignid}&utm_content={creative}&utm_term={keyword}'],
  ['Meta Ads: Ad > Tracking > URL parameters', 'utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}'],
] as const;

interface AdminAdsPanelProps {
  settings: SiteSettings;
  onSaved: () => void;
  notify: (message: string) => void;
}

export function AdminAdsPanel({ settings, onSaved, notify }: AdminAdsPanelProps) {
  const [ids, setIds] = useState<AdIds>(() => Object.fromEntries(FIELDS.map((f) => [f, settings[f] || ''])));
  const [info, setInfo] = useState<AdsInfo | null>(null);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        const res = await authFetch(`/api/admin/ads?days=${days}`);
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        if (stale) return;
        setInfo(body as AdsInfo);
        setLoadError('');
      } catch (err) {
        if (!stale) setLoadError((err instanceof Error && err.message) || 'Unable to load the ads report.');
      }
    })();
    return () => {
      stale = true;
    };
  }, [days]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await authFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(ids) });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error || 'Unable to save.');
        return;
      }
      setIds(Object.fromEntries(FIELDS.map((f) => [f, body.settings[f] || ''])));
      notify('Ads settings saved.');
      onSaved();
    } catch {
      setError('Unable to save. Check your internet connection.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify('Copied.');
    } catch {
      notify('Could not copy. Select the text and copy it by hand.');
    }
  };

  const status = !hasAdTags(settings)
    ? { label: 'Off', note: 'No ID is saved yet, so nothing is sent to Meta or Google and visitors are not asked for cookies.', style: 'bg-neutral-200 text-neutral-800' }
    : info?.testMode
      ? { label: 'Paused (test mode)', note: 'The IDs are saved. Tracking starts when the site runs live, so trial orders are not counted as sales.', style: 'bg-amber-100 text-amber-900' }
      : { label: 'On', note: 'Visitors who choose "Accept" are measured.', style: 'bg-green-100 text-green-800' };

  const card = 'rounded-xl border border-neutral-200 bg-white p-6 space-y-4';
  const copyRow = (text: string) => (
    <div className="flex items-start gap-2">
      <code className="min-w-0 flex-1 break-all rounded-lg bg-[#F5F6F8] px-3 py-2 font-mono text-xs">{text}</code>
      <button type="button" onClick={() => void copy(text)} className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-bold cursor-pointer">Copy</button>
    </div>
  );

  return (
    <div className="space-y-6 text-[13px]">
      <section className={card}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-extrabold text-[#101419]">Ads &amp; Tracking</h2>
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${status.style}`}>{status.label}</span>
        </div>
        <p className="max-w-2xl text-neutral-600">{status.note}</p>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {FIELDS.map((f) => (
              <label key={f} className="block font-bold text-neutral-700">
                {AD_ID_FIELDS[f].label}
                <input
                  value={ids[f] || ''}
                  onChange={(e) => setIds({ ...ids, [f]: e.target.value })}
                  placeholder={AD_ID_FIELDS[f].example}
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm font-normal"
                />
                <span className="mt-1 block text-xs font-normal text-neutral-500">{WHERE[f]}</span>
              </label>
            ))}
          </div>
          {error && <p role="alert" className="font-semibold text-red-700">{error}</p>}
          <button type="submit" disabled={busy} className="rounded-lg bg-[#FFC107] px-5 py-2.5 font-extrabold text-[#101419] disabled:opacity-50 cursor-pointer">
            {busy ? 'Saving...' : 'Save'}
          </button>
        </form>
        {info && (
          <p className="max-w-2xl text-neutral-600">
            <strong className="text-[#101419]">Meta Conversions API: {info.conversionsApi ? 'token is set' : 'no token'}.</strong>{' '}
            {info.conversionsApi
              ? 'Paid orders and enquiries are also reported from the server.'
              : 'Optional. It also catches sales that the browser misses. Its token is secret, so it goes into the server settings as META_CAPI_ACCESS_TOKEN, not here.'}
          </p>
        )}
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold text-[#101419]">Which ad brought what</h2>
          <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-lg border border-neutral-300 bg-white px-3 py-2 font-bold">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={0}>All time</option>
          </select>
        </div>
        {loadError && <p role="alert" className="font-semibold text-red-700">{loadError}</p>}
        {info && info.campaigns.length === 0 && <p className="font-semibold text-neutral-600">No orders or enquiries in this period.</p>}
        {info && info.campaigns.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left">
              <thead>
                <tr className="border-b border-neutral-300 text-xs text-neutral-600">
                  <th className="py-2 pr-4">Source / type / campaign</th>
                  <th className="py-2 pr-4 text-right">Orders</th>
                  <th className="py-2 pr-4 text-right">Sales</th>
                  <th className="py-2 text-right">Enquiries</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {info.campaigns.map((c) => (
                  <tr key={c.label}>
                    <td className="break-words py-2.5 pr-4 font-bold text-[#101419]">{c.label}</td>
                    <td className="py-2.5 pr-4 text-right font-mono">{c.orders}</td>
                    <td className="py-2.5 pr-4 text-right font-mono">{formatINR(c.salesInr)}</td>
                    <td className="py-2.5 text-right font-mono">{c.enquiries}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="max-w-2xl text-neutral-600">
          Only orders that are paid or due on delivery count. Orders from before this feature, and ones you enter by hand, are under "Direct / unknown".
        </p>
      </section>

      <section className={card}>
        <h2 className="text-lg font-extrabold text-[#101419]">Paste these into your ad accounts</h2>
        {LINK_ENDINGS.map(([place, text]) => (
          <div key={place} className="space-y-1">
            <div className="font-bold text-neutral-700">{place}</div>
            {copyRow(text)}
          </div>
        ))}
        {info && (
          <div className="space-y-1">
            <div className="font-bold text-neutral-700">Product feed, for Google Merchant Center and the Meta catalog</div>
            {copyRow(info.feedUrl)}
            <p className="text-neutral-600">It works once the site is live on your own domain.</p>
          </div>
        )}
      </section>
    </div>
  );
}
