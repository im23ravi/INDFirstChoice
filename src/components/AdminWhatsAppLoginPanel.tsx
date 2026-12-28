import { useEffect, useState } from 'react';
import { authFetch } from '../lib/firebase.ts';
import type { LoginChannel } from '../lib/login-code.ts';
import type { WhatsAppSettingStatus } from '../lib/whatsapp.ts';

interface WhatsAppLoginInfo {
  channel: LoginChannel;
  settings: WhatsAppSettingStatus[];
  deliveries: Array<{ id: number; createdAt: string; phoneMasked: string; channel: string; status: 'sent' | 'failed'; reason: string }>;
}

const CHANNEL: Record<LoginChannel, { label: string; note: string; style: string }> = {
  whatsapp: { label: 'On', note: 'Customers get their login code on WhatsApp.', style: 'bg-green-100 text-green-800' },
  console: {
    label: 'Test mode',
    note: 'WhatsApp is not set up. Codes are printed in the server window and nothing is sent.',
    style: 'bg-amber-100 text-amber-900',
  },
  off: {
    label: 'Off',
    note: 'WhatsApp is not set up, so the login page tells customers that this login is not available.',
    style: 'bg-red-100 text-red-800',
  },
};

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kolkata' });

function settingLabel(s: WhatsAppSettingStatus): { text: string; style: string } {
  if (s.problem) return { text: `Set, but it ${s.problem}`, style: 'text-[#C01818]' };
  if (s.isSet) return { text: 'Set', style: 'text-green-800' };
  return s.hasDefault ? { text: 'Not set (default is used)', style: 'text-neutral-600' } : { text: 'Not set', style: 'text-[#C01818]' };
}

export function AdminWhatsAppLoginPanel() {
  const [info, setInfo] = useState<WhatsAppLoginInfo | null>(null);
  const [error, setError] = useState('');

  const load = async () => {
    setError('');
    try {
      const res = await authFetch('/api/admin/whatsapp-login');
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setInfo(body as WhatsAppLoginInfo);
    } catch (err) {
      setError((err instanceof Error && err.message) || 'Unable to load the WhatsApp login status.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6 text-[13px]">
      {error && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 font-semibold text-red-700">{error}</p>}

      {info && (
        <>
          <section className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-extrabold text-[#101419]">WhatsApp Login</h2>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${CHANNEL[info.channel].style}`}>{CHANNEL[info.channel].label}</span>
            </div>
            <p className="max-w-2xl text-neutral-600">{CHANNEL[info.channel].note}</p>
            <ul className="max-w-2xl divide-y divide-neutral-200">
              {info.settings.map((s) => {
                const { text, style } = settingLabel(s);
                return (
                  <li key={s.name} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2.5">
                    <span className="break-all font-mono text-xs font-bold">{s.name}</span>
                    <span className={`font-bold ${style}`}>{text}</span>
                  </li>
                );
              })}
            </ul>
            <p className="max-w-2xl text-neutral-600">These are changed only in the server's settings. Their values are never shown here.</p>
          </section>

          <section className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-extrabold text-[#101419]">Delivery Log</h2>
              <button type="button" onClick={() => void load()} className="rounded-lg border border-neutral-300 bg-white px-4 py-2 font-bold cursor-pointer">Refresh</button>
            </div>
            <p className="max-w-2xl text-neutral-600">
              The last 100 codes. "Sent" means that Meta accepted the message. It does not prove that the phone received it.
            </p>
            {info.deliveries.length === 0 ? (
              <p className="font-semibold text-neutral-600">No code has been sent yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left">
                  <thead>
                    <tr className="border-b border-neutral-300 text-xs text-neutral-600">
                      <th className="py-2 pr-4">Time</th>
                      <th className="py-2 pr-4">Number</th>
                      <th className="py-2 pr-4">Result</th>
                      <th className="py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {info.deliveries.map((d) => (
                      <tr key={d.id} className="align-top">
                        <td className="whitespace-nowrap py-2.5 pr-4">{formatTime(d.createdAt)}</td>
                        <td className="whitespace-nowrap py-2.5 pr-4 font-mono">{d.phoneMasked}</td>
                        <td className={`whitespace-nowrap py-2.5 pr-4 font-bold ${d.status === 'sent' ? 'text-green-800' : 'text-[#C01818]'}`}>
                          {d.status === 'failed' ? 'Failed' : d.channel === 'console' ? 'Printed (test mode)' : 'Sent'}
                        </td>
                        <td className="break-words py-2.5">{d.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
