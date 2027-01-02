import { useState } from 'react';
import type { CmsPage, SiteSettings } from '../types.ts';
import { authFetch } from '../lib/firebase.ts';
import { PAGE_DETAILS, footerPages, isBuiltInPage, slugFromTitle } from '../utils/page-text.ts';
import { PageText } from './PageText.tsx';

const FIELD = 'mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-normal';
const PRIMARY = 'rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] hover:bg-[#E5AC00] disabled:opacity-50 cursor-pointer';
const SECONDARY = 'rounded-lg border border-neutral-300 px-4 py-2 font-bold text-[#101419] hover:border-[#101419] cursor-pointer';

interface PanelProps {
  pages: CmsPage[];
  settings: SiteSettings;
  notify: (message: string) => void;
  onSaved: () => Promise<void>;
}

async function send(path: string, method: string, body?: unknown): Promise<string> {
  try {
    const res = await authFetch(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (res.ok) return '';
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return data.error || 'Unable to save. Please try again.';
  } catch {
    return 'Network error. Nothing was saved.';
  }
}

/** The policies and other information pages: edit, preview, add and delete. */
export function AdminPagesPanel({ pages, settings, notify, onSaved }: PanelProps) {
  const [openSlug, setOpenSlug] = useState('');
  const policies = footerPages(pages);
  const others = pages.filter((p) => !policies.includes(p));

  const toggle = (slug: string) => setOpenSlug((open) => (open === slug ? '' : slug));
  const list = (items: CmsPage[]) =>
    items.map((page) => (
      <div key={page.id} className="rounded-lg border border-neutral-200">
        <button
          type="button"
          aria-expanded={openSlug === page.slug}
          onClick={() => toggle(page.slug)}
          className="flex w-full flex-wrap items-center justify-between gap-2 p-3 text-left font-bold cursor-pointer"
        >
          <span>{page.title} <span className="font-mono font-normal text-neutral-500">/{page.slug}</span></span>
          <span className="font-normal text-neutral-500">
            {page.metaTitle.trim() && page.metaDescription.trim() ? '' : 'Google text missing · '}
            {openSlug === page.slug ? 'Close' : 'Edit'}
          </span>
        </button>
        {/* Stays mounted while closed, so that unsaved text is not lost. Starts again when the saved page changes. */}
        <div className={openSlug === page.slug ? 'border-t border-neutral-200 p-3' : 'hidden'}>
          <PageForm
            key={[page.title, page.content, page.metaTitle, page.metaDescription].join('\n')}
            page={page}
            settings={settings}
            notify={notify}
            onSaved={onSaved}
          />
        </div>
      </div>
    ));

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-5 text-xs">
      <div className="space-y-1">
        <h3 className="text-base font-extrabold text-[#101419]">Policies &amp; Information Pages</h3>
        <p className="text-neutral-600">
          Phone, email, address, grievance officer and legal advisor are changed once in <strong>Website Settings</strong>, and every page follows.
        </p>
      </div>
      <div className="space-y-2">
        <h4 className="text-sm font-extrabold text-[#101419]">Policies in the footer</h4>
        {list(policies)}
      </div>
      <div className="space-y-2">
        <h4 className="text-sm font-extrabold text-[#101419]">Other pages</h4>
        {list(others)}
      </div>
      {openSlug === '+' ? (
        <div className="rounded-lg border border-[#FFC107] p-3">
          <PageForm
            settings={settings}
            notify={notify}
            onSaved={async () => {
              setOpenSlug('');
              await onSaved();
            }}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setOpenSlug('+')} className={SECONDARY}>Add a New Page</button>
      )}
    </div>
  );
}

function PageForm({ page, settings, notify, onSaved }: Omit<PanelProps, 'pages'> & { page?: CmsPage }) {
  const [draft, setDraft] = useState({
    title: page?.title ?? '',
    slug: '',
    content: page?.content ?? '',
    metaTitle: page?.metaTitle ?? '',
    metaDescription: page?.metaDescription ?? '',
  });
  const [preview, setPreview] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));

  const run = async (path: string, method: string, done: string, body?: unknown) => {
    setBusy(true);
    setError('');
    const problem = await send(path, method, body);
    if (problem) setError(problem);
    else {
      notify(done);
      await onSaved();
    }
    setBusy(false);
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const { slug, ...fields } = draft;
        void (page
          ? run(`/api/admin/cms/${page.id}`, 'PUT', `Saved ${draft.title}.`, fields)
          : run('/api/admin/cms', 'POST', `Added ${draft.title}. It is in the footer now.`, { ...fields, slug }));
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block font-bold text-neutral-700">
          Page Title
          <input required value={draft.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} className={FIELD} />
        </label>
        {!page && (
          <label className="block font-bold text-neutral-700">
            Page Address (can't be changed later)
            <input
              value={draft.slug}
              maxLength={60}
              onChange={(e) => set({ slug: e.target.value })}
              placeholder={slugFromTitle(draft.title) || 'bulk-order-terms'}
              className={`${FIELD} font-mono`}
            />
          </label>
        )}
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-neutral-700">Page Text</span>
          <button type="button" aria-pressed={preview} onClick={() => setPreview(!preview)} className="font-bold text-[#101419] underline underline-offset-2 cursor-pointer">
            {preview ? 'Back to editing' : 'Preview'}
          </button>
        </div>
        {preview ? (
          <div className="mt-1 max-h-[32rem] overflow-y-auto rounded-lg border border-neutral-300 p-4">
            <PageText text={draft.content} settings={settings} />
          </div>
        ) : (
          <textarea
            required
            aria-label="Page Text"
            rows={18}
            value={draft.content}
            onChange={(e) => set({ content: e.target.value })}
            className={`${FIELD} text-sm leading-relaxed`}
          />
        )}
        <details className="mt-1 text-neutral-600">
          <summary className="font-semibold cursor-pointer">How to write headings, lists, links and contact details</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li><code>## Heading</code> makes a heading, and <code>- text</code> makes a list item.</li>
            <li><code>[Contact Us](/contact-us)</code> makes a link to another page.</li>
            <li>
              These fill themselves in from Website Settings:
              <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
                {Object.entries(PAGE_DETAILS).map(([name, detail]) => (
                  <div key={name} className="contents">
                    <dt className="font-mono font-bold text-[#101419]">{`{{${name}}}`}</dt>
                    <dd>{detail.label}: {detail.value(settings) || 'blank'}</dd>
                  </div>
                ))}
              </dl>
            </li>
          </ul>
        </details>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block font-bold text-neutral-700">
          Title in Google ({draft.metaTitle.trim().length}/60)
          <input value={draft.metaTitle} maxLength={120} onChange={(e) => set({ metaTitle: e.target.value })} placeholder={`${draft.title || 'Page title'} | IND First Choice`} className={FIELD} />
        </label>
        <label className="block font-bold text-neutral-700">
          Description in Google ({draft.metaDescription.trim().length}/160)
          <input value={draft.metaDescription} maxLength={260} onChange={(e) => set({ metaDescription: e.target.value })} placeholder="Taken from the page text when blank" className={FIELD} />
        </label>
      </div>

      {error && <p role="alert" className="font-semibold text-red-600">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className={PRIMARY}>{page ? 'Save Page' : 'Add Page'}</button>
        {page && (
          <a href={`/${page.slug}`} target="_blank" rel="noopener noreferrer" className={SECONDARY}>Open on the Website</a>
        )}
        {page && !isBuiltInPage(page.slug) && (
          confirmDelete ? (
            <>
              <button type="button" disabled={busy} onClick={() => void run(`/api/admin/cms/${page.id}`, 'DELETE', `Deleted ${page.title}.`)} className="rounded-lg bg-red-600 px-4 py-2 font-bold text-white cursor-pointer">
                Delete This Page
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className={SECONDARY}>Keep It</button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="rounded-lg border border-red-300 px-4 py-2 font-bold text-red-700 cursor-pointer">Delete</button>
          )
        )}
      </div>
    </form>
  );
}
