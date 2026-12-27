import { useEffect, useState } from 'react';
import { authFetch, setTwoFactorProof } from '../lib/firebase.ts';

interface TwoFactorInfo {
  enabled: boolean;
  recoveryLeft: number;
  staff: Array<{ id: number; name: string; role: string; enabled: boolean }>;
}

interface BackupInfo {
  folder: string;
  problem: string;
  files: Array<{ name: string; kind: 'auto' | 'manual' | 'before-restore'; createdAt: string; sizeBytes: number }>;
}

interface AdminSecurityPanelProps {
  isFullAdmin: boolean;
  notify: (message: string) => void;
  onTwoFactorChange: (enabled: boolean) => void;
  onRestored: () => void;
}

const KIND_LABEL = { auto: 'Automatic', manual: 'Made by you', 'before-restore': 'Saved before a restore' };
const PRIMARY = 'rounded-lg bg-[#FFC107] px-5 py-2.5 font-extrabold text-[#101419] disabled:opacity-50 cursor-pointer';
const SECONDARY = 'rounded-lg border border-neutral-300 bg-white px-4 py-2 font-bold disabled:opacity-50 cursor-pointer';
const DANGER = 'rounded-lg bg-[#C01818] px-4 py-2 font-bold text-white disabled:opacity-50 cursor-pointer';

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authFetch(path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || 'Something went wrong. Please try again.');
  return body as T;
}

const post = <T,>(path: string, body: unknown = {}) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

export function AdminSecurityPanel({ isFullAdmin, notify, onTwoFactorChange, onRestored }: AdminSecurityPanelProps) {
  const [info, setInfo] = useState<TwoFactorInfo | null>(null);
  const [backups, setBackups] = useState<BackupInfo | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [codesSaved, setCodesSaved] = useState(false);
  const [codeAction, setCodeAction] = useState<'disable' | 'recovery-codes' | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<{ label: string; name?: string; file?: File } | null>(null);
  const [restoreWord, setRestoreWord] = useState('');
  const [resetTarget, setResetTarget] = useState<TwoFactorInfo['staff'][number] | null>(null);
  const [showAll, setShowAll] = useState(false);

  const loadTwoFactor = async () => setInfo(await call<TwoFactorInfo>('/api/admin/2fa'));
  const loadBackups = async () => {
    if (isFullAdmin) setBackups(await call<BackupInfo>('/api/admin/backups'));
  };

  /** Runs one action at a time and shows its problem, if any. */
  const run = async (job: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await job();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void run(async () => {
      await Promise.all([loadTwoFactor(), loadBackups()]);
    });
  }, []);

  const startSetup = () =>
    run(async () => {
      const { secret, uri } = await post<{ secret: string; uri: string }>('/api/admin/2fa/setup');
      const { default: QRCode } = await import('qrcode');
      setSetup({ secret, qr: await QRCode.toDataURL(uri, { width: 220, margin: 1 }) });
      setCode('');
    });

  const confirmSetup = () =>
    run(async () => {
      const d = await post<{ recoveryCodes: string[]; proof: string }>('/api/admin/2fa/enable', { code });
      setTwoFactorProof(d.proof);
      setSetup(null);
      setCode('');
      setCodesSaved(false);
      setRecoveryCodes(d.recoveryCodes);
      onTwoFactorChange(true);
      await loadTwoFactor();
    });

  const submitCodeAction = () =>
    run(async () => {
      if (codeAction === 'disable') {
        await post('/api/admin/2fa/disable', { code });
        setTwoFactorProof(null);
        onTwoFactorChange(false);
        notify('2-step login is off.');
      } else {
        const d = await post<{ recoveryCodes: string[] }>('/api/admin/2fa/recovery-codes', { code });
        setCodesSaved(false);
        setRecoveryCodes(d.recoveryCodes);
      }
      setCodeAction(null);
      setCode('');
      await loadTwoFactor();
    });

  const downloadCodes = () => {
    const text = [
      'IND First Choice admin: recovery codes',
      'Use one of these instead of the 6-digit code if you lose your phone. Each code works once.',
      'Keep this file away from your phone and do not send it to anyone.',
      '',
      ...recoveryCodes,
      '',
    ].join('\r\n');
    saveFile(new Blob([text], { type: 'text/plain' }), 'ind-first-choice-recovery-codes.txt');
    setCodesSaved(true);
  };

  const backUpNow = () =>
    run(async () => {
      await post('/api/admin/backups');
      await loadBackups();
      notify('Backup saved.');
    });

  const downloadBackup = (name: string) =>
    run(async () => {
      const res = await authFetch(`/api/admin/backups/${name}`);
      if (!res.ok) throw new Error('Unable to download the backup.');
      saveFile(await res.blob(), name);
    });

  const restore = () =>
    run(async () => {
      if (!restoreTarget) return;
      if (restoreTarget.file) {
        await call('/api/admin/backups/upload-restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/gzip' },
          body: restoreTarget.file,
        });
      } else {
        await post(`/api/admin/backups/${restoreTarget.name}/restore`);
      }
      setRestoreTarget(null);
      setRestoreWord('');
      await Promise.all([loadBackups(), loadTwoFactor()]);
      notify('Backup restored.');
      onRestored();
    });

  const codeInput = (allowRecovery: boolean) => (
    <input
      autoFocus
      required
      inputMode={allowRecovery ? 'text' : 'numeric'}
      autoComplete="one-time-code"
      aria-label="Code"
      value={code}
      onChange={(e) => setCode(e.target.value)}
      placeholder={allowRecovery ? '6-digit or recovery code' : '6-digit code'}
      className="w-56 rounded-lg border border-neutral-300 px-3 py-2.5 font-mono text-sm"
    />
  );

  const files = backups?.files || [];
  const lastBackup = files[0];

  return (
    <div className="space-y-6 text-[13px]">
      {error && !restoreTarget && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 font-semibold text-red-700">{error}</p>
      )}

      <section className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-extrabold text-[#101419]">2-Step Login</h2>
          {info && (
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${info.enabled ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>
              {info.enabled ? 'On' : 'Off'}
            </span>
          )}
        </div>
        <p className="max-w-2xl text-neutral-600">
          After your passcode or Google sign-in, the admin panel also asks for a 6-digit code from an app on your phone. Someone who only knows the passcode can't get in.
        </p>

        {recoveryCodes.length > 0 ? (
          <div className="space-y-4 rounded-lg border border-amber-300 bg-amber-50 p-5">
            <h3 className="font-extrabold">Save these recovery codes now</h3>
            <p>If you lose your phone, one of these codes opens the admin panel. Each works once. They are not shown again.</p>
            <div className="grid max-w-md grid-cols-1 gap-x-8 gap-y-1.5 font-mono text-sm sm:grid-cols-2">
              {recoveryCodes.map((c) => <span key={c}>{c}</span>)}
            </div>
            <button type="button" onClick={downloadCodes} className={SECONDARY}>Download as a file</button>
            <label className="flex items-center gap-2 font-bold">
              <input type="checkbox" checked={codesSaved} onChange={(e) => setCodesSaved(e.target.checked)} />
              I have saved or written down these codes
            </label>
            <button type="button" disabled={!codesSaved} onClick={() => setRecoveryCodes([])} className={PRIMARY}>Done</button>
          </div>
        ) : setup ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void confirmSetup();
            }}
            className="space-y-4"
          >
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>Install <strong>Google Authenticator</strong> from the Play Store or App Store.</li>
              <li>In the app press <strong>+</strong>, choose <strong>Scan a QR code</strong> and scan this picture.</li>
              <li>Type the 6-digit code that the app shows.</li>
            </ol>
            <img src={setup.qr} alt="QR code for the authenticator app" width={220} height={220} className="rounded-lg border border-neutral-200" />
            <p className="text-neutral-600">
              Can't scan? Choose "Enter a setup key" in the app and type: <span className="break-all font-mono font-bold text-[#101419]">{setup.secret.match(/.{1,4}/g)?.join(' ')}</span>
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {codeInput(false)}
              <button type="submit" disabled={busy} className={PRIMARY}>Turn On</button>
              <button type="button" onClick={() => setSetup(null)} className={SECONDARY}>Cancel</button>
            </div>
          </form>
        ) : info && !info.enabled ? (
          <button type="button" disabled={busy} onClick={startSetup} className={PRIMARY}>Set Up 2-Step Login</button>
        ) : info ? (
          <div className="space-y-4">
            <p className={info.recoveryLeft <= 3 ? 'font-bold text-[#C01818]' : ''}>
              Recovery codes left: <strong>{info.recoveryLeft}</strong>{info.recoveryLeft <= 3 ? '. Make new ones soon.' : ''}
            </p>
            {codeAction ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitCodeAction();
                }}
                className="flex flex-wrap items-center gap-3"
              >
                {codeInput(codeAction === 'disable')}
                <button type="submit" disabled={busy} className={codeAction === 'disable' ? DANGER : PRIMARY}>
                  {codeAction === 'disable' ? 'Turn Off' : 'Make New Codes'}
                </button>
                <button type="button" onClick={() => setCodeAction(null)} className={SECONDARY}>Cancel</button>
              </form>
            ) : (
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={() => { setCode(''); setCodeAction('recovery-codes'); }} className={SECONDARY}>New Recovery Codes</button>
                <button type="button" onClick={() => { setCode(''); setCodeAction('disable'); }} className={SECONDARY}>Turn Off</button>
              </div>
            )}
          </div>
        ) : null}

        {info && info.staff.length > 0 && (
          <div className="border-t border-neutral-200 pt-4">
            <h3 className="font-extrabold">Staff</h3>
            <p className="text-neutral-600">Each person turns it on for themselves here, after signing in.</p>
            <ul className="mt-2 divide-y divide-neutral-200">
              {info.staff.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span><strong>{s.name}</strong> · {s.role} · {s.enabled ? 'On' : 'Off'}</span>
                  {s.enabled &&
                    (resetTarget?.id === s.id ? (
                      <span className="flex flex-wrap items-center gap-2">
                        They will sign in without a code until they set it up again.
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await post(`/api/admin/2fa/reset/${s.id}`);
                              setResetTarget(null);
                              await loadTwoFactor();
                              notify(`2-step login reset for ${s.name}.`);
                            })
                          }
                          className={DANGER}
                        >
                          Reset
                        </button>
                        <button type="button" onClick={() => setResetTarget(null)} className={SECONDARY}>Cancel</button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setResetTarget(s)} className={SECONDARY}>Lost phone: reset</button>
                    ))}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {isFullAdmin && (
        <section className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
          <h2 className="text-lg font-extrabold text-[#101419]">Database Backup</h2>
          <p className="max-w-2xl text-neutral-600">
            Orders, customers, products and settings are saved by themselves every 6 hours while the app is running. Download a copy to a pen drive regularly, because a backup on the same computer is lost if the computer breaks.
          </p>
          {backups?.problem && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 font-semibold text-red-700">{backups.problem}</p>}
          {backups && (
            <p>
              Last backup: <strong>{lastBackup ? formatTime(lastBackup.createdAt) : 'none yet'}</strong>
              <br />
              <span className="break-all text-neutral-600">Folder: {backups.folder}</span>
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={busy} onClick={backUpNow} className={PRIMARY}>{busy ? 'Please wait...' : 'Back Up Now'}</button>
            <label className={`${SECONDARY} inline-block`}>
              Restore from a file
              <input
                type="file"
                accept=".gz"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  setError('');
                  if (file) setRestoreTarget({ label: file.name, file });
                }}
              />
            </label>
          </div>
          <ul className="divide-y divide-neutral-200 border-t border-neutral-200">
            {files.slice(0, showAll ? undefined : 10).map((f) => (
              <li key={f.name} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <span><strong>{formatTime(f.createdAt)}</strong> · {KIND_LABEL[f.kind]} · {formatSize(f.sizeBytes)}</span>
                <span className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => downloadBackup(f.name)} className={SECONDARY}>Download</button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setRestoreTarget({ label: formatTime(f.createdAt), name: f.name });
                    }}
                    className={SECONDARY}
                  >
                    Restore
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {files.length > 10 && !showAll && (
            <button type="button" onClick={() => setShowAll(true)} className="font-semibold underline underline-offset-2 cursor-pointer">Show all {files.length}</button>
          )}
          <p className="text-neutral-600">A backup file has your customers' names, phone numbers and addresses. Don't send it to anyone. It doesn't contain your passcode or 2-step login.</p>
        </section>
      )}

      {restoreTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void restore();
            }}
            className="w-full max-w-md space-y-4 rounded-xl bg-white p-6"
          >
            <h3 className="text-base font-extrabold">Restore this backup?</h3>
            <p className="break-words"><strong>{restoreTarget.label}</strong></p>
            <p>
              All orders, customers, products and settings go back to how they were in this backup. Anything newer disappears from the app. Today's data is saved first, so you can go back to it.
            </p>
            <label className="block font-bold">
              Type RESTORE to continue
              <input
                autoFocus
                value={restoreWord}
                onChange={(e) => setRestoreWord(e.target.value)}
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal"
              />
            </label>
            {error && <p role="alert" className="font-semibold text-red-700">{error}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" disabled={busy} onClick={() => { setRestoreTarget(null); setRestoreWord(''); }} className={SECONDARY}>Cancel</button>
              <button type="submit" disabled={busy || restoreWord.trim().toUpperCase() !== 'RESTORE'} className={DANGER}>{busy ? 'Restoring...' : 'Restore'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
