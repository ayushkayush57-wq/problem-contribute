import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, TextAreaField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog, DataTable, PageHeader } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { formatDate } from '@/lib/formatting';
import {
  createAuthor,
  createConsent,
  createFaq,
  createRedirect,
  deleteRedirect,
  listAuthors,
  listFaqs,
  listRedirects,
  publishFaq,
  qk,
  updateFaq,
  uploadMedia,
} from './api';
import { friendlyServerError, mapServerMessages, messagesOf } from './server-errors';
import { ErrorList, FormGrid, Note, Section, useAction } from './ui';
import type { Author, FaqItem, MediaItem, Redirect } from './types';

type Errs = Record<string, string>;
const useFormErrors = () => {
  const [errs, setErrs] = useState<Errs>({});
  const [gen, setGen] = useState<string[]>([]);
  return {
    errs,
    gen,
    set: (e: Errs, g: string[] = []) => {
      setErrs(e);
      setGen(g);
    },
    fromServer: (er: unknown, friendly?: string | null) => {
      if (friendly) {
        setErrs({});
        setGen([friendly]);
        return;
      }
      const m = mapServerMessages(messagesOf(er));
      setErrs(m.fields);
      setGen(m.general);
    },
  };
};

/* ---------- FAQs ---------- */
export function Faqs() {
  const q = useQuery({ queryKey: qk.faqs, queryFn: listFaqs });
  const [edit, setEdit] = useState<FaqItem | 'new' | null>(null);
  const pub = useAction((v: { id: string; p: boolean }) => publishFaq(v.id, v.p), {
    invalidate: [qk.faqs],
    success: 'FAQ updated',
  });
  return (
    <>
      <PageHeader
        title="FAQs"
        description="Global FAQ library shown on the public site. New FAQs start unpublished. Editing a published FAQ takes effect immediately."
        actions={
          <Can perm="cms:edit">
            <Button onClick={() => setEdit('new')}>
              <Plus className="size-4" />
              New FAQ
            </Button>
          </Can>
        }
      />
      <DataTable<FaqItem>
        caption="FAQs"
        rows={q.data}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 'q',
            header: 'Question',
            cell: (r) => (
              <button
                className="text-left font-semibold text-ink hover:underline"
                onClick={() => setEdit(r)}
              >
                {r.question}
              </button>
            ),
          },
          { key: 'c', header: 'Category', cell: (r) => r.category ?? '—' },
          { key: 's', header: 'Order', cell: (r) => r.sortOrder },
          {
            key: 'p',
            header: 'Status',
            cell: (r) => (
              <Badge tone={r.published ? 'success' : 'neutral'}>
                {r.published ? 'Published' : 'Unpublished'}
              </Badge>
            ),
          },
          {
            key: 'a',
            header: '',
            cell: (r) => (
              <Can perm="cms:publish">
                <Button
                  size="sm"
                  variant="outline"
                  loading={pub.isPending && pub.variables?.id === r.id}
                  onClick={() => pub.mutate({ id: r.id, p: !r.published })}
                >
                  {r.published ? 'Unpublish' : 'Publish'}
                </Button>
              </Can>
            ),
          },
        ]}
      />
      <Note>The API cannot delete FAQs.</Note>
      {edit && <FaqModal faq={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}
function FaqModal({ faq, onClose }: { faq: FaqItem | null; onClose: () => void }) {
  const [v, setV] = useState({
    question: faq?.question ?? '',
    answer: faq?.answer ?? '',
    category: faq?.category ?? '',
    sortOrder: String(faq?.sortOrder ?? 0),
  });
  const fe = useFormErrors();
  const save = useAction(
    (b: Record<string, unknown>) => (faq ? updateFaq(faq.id, b) : createFaq(b)),
    {
      silent: true,
      invalidate: [qk.faqs],
      success: faq ? 'FAQ saved' : 'FAQ created (unpublished)',
      onSuccess: onClose,
    },
  );
  const submit = () => {
    const e: Errs = {};
    const so = Number(v.sortOrder);
    if (v.question.trim().length < 5 || v.question.length > 300) e.question = '5 to 300 characters';
    if (v.answer.trim().length < 5 || v.answer.length > 5000) e.answer = '5 to 5000 characters';
    if (v.category.length > 60) e.category = 'At most 60 characters';
    if (!Number.isInteger(so) || so < 0 || so > 10000) e.sortOrder = '0 to 10000';
    fe.set(e);
    if (Object.keys(e).length) return;
    save.mutate(
      {
        question: v.question.trim(),
        answer: v.answer.trim(),
        sortOrder: so,
        ...(v.category.trim() ? { category: v.category.trim() } : {}),
      },
      {
        onError: (er) =>
          fe.fromServer(
            er,
            friendlyServerError(er, {
              unknownId: 'This FAQ could not be saved; it may no longer exist.',
            }),
          ),
      },
    );
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={faq ? 'Edit FAQ' : 'New FAQ'}>
      <div className="space-y-4">
        <ErrorList items={fe.gen} />
        <TextField
          label="Question"
          required
          value={v.question}
          onChange={(e) => setV({ ...v, question: e.target.value })}
          error={fe.errs.question}
        />
        <TextAreaField
          label="Answer"
          required
          rows={5}
          value={v.answer}
          onChange={(e) => setV({ ...v, answer: e.target.value })}
          error={fe.errs.answer}
        />
        <FormGrid>
          <TextField
            label="Category"
            value={v.category}
            onChange={(e) => setV({ ...v, category: e.target.value })}
            error={fe.errs.category}
          />
          <TextField
            label="Sort order"
            inputMode="numeric"
            value={v.sortOrder}
            onChange={(e) => setV({ ...v, sortOrder: e.target.value })}
            error={fe.errs.sortOrder}
          />
        </FormGrid>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- Authors ---------- */
export function Authors() {
  const q = useQuery({ queryKey: qk.authors, queryFn: listAuthors });
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader
        title="Authors"
        description="Bylines for articles. Authors cannot be edited or deleted once created."
        actions={
          <Can perm="cms:edit">
            <Button onClick={() => setOpen(true)}>
              <Plus className="size-4" />
              New author
            </Button>
          </Can>
        }
      />
      <DataTable<Author>
        caption="Authors"
        rows={q.data}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          { key: 'n', header: 'Name', cell: (r) => <b>{r.name}</b> },
          { key: 's', header: 'Slug', cell: (r) => <code className="text-xs">{r.slug}</code> },
          { key: 'c', header: 'Credentials', cell: (r) => r.credentials ?? '—' },
          { key: 'd', header: 'Created', cell: (r) => formatDate(r.createdAt) },
        ]}
      />
      {open && <AuthorModal onClose={() => setOpen(false)} />}
    </>
  );
}
function AuthorModal({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState({ name: '', slug: '', bio: '', credentials: '' });
  const fe = useFormErrors();
  const save = useAction((b: unknown) => createAuthor(b), {
    silent: true,
    invalidate: [qk.authors],
    success: 'Author created',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Errs = {};
    if (v.name.trim().length < 2 || v.name.length > 100) e.name = '2 to 100 characters';
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.slug)) e.slug = 'Lowercase kebab-case';
    if (v.bio.length > 1000) e.bio = 'At most 1000';
    if (v.credentials.length > 300) e.credentials = 'At most 300';
    fe.set(e);
    if (Object.keys(e).length) return;
    save.mutate(
      {
        name: v.name.trim(),
        slug: v.slug,
        ...(v.bio ? { bio: v.bio } : {}),
        ...(v.credentials ? { credentials: v.credentials } : {}),
      },
      { onError: (er) => fe.fromServer(er) },
    );
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New author">
      <div className="space-y-4">
        <ErrorList items={fe.gen} />
        <TextField
          label="Name"
          required
          value={v.name}
          onChange={(e) => setV({ ...v, name: e.target.value })}
          error={fe.errs.name}
        />
        <TextField
          label="Slug"
          required
          value={v.slug}
          onChange={(e) => setV({ ...v, slug: e.target.value })}
          error={fe.errs.slug}
        />
        <TextField
          label="Credentials"
          value={v.credentials}
          onChange={(e) => setV({ ...v, credentials: e.target.value })}
          error={fe.errs.credentials}
        />
        <TextAreaField
          label="Bio"
          rows={3}
          value={v.bio}
          onChange={(e) => setV({ ...v, bio: e.target.value })}
          error={fe.errs.bio}
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Create
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- Redirects ---------- */
export function Redirects() {
  const q = useQuery({ queryKey: qk.redirects, queryFn: listRedirects });
  const [open, setOpen] = useState(false);
  const [del, setDel] = useState<Redirect | null>(null);
  const rm = useAction((id: string) => deleteRedirect(id), {
    invalidate: [qk.redirects],
    success: 'Redirect deactivated',
    onSuccess: () => setDel(null),
  });
  return (
    <>
      <PageHeader
        title="Redirects"
        description="Deleting deactivates a redirect permanently: it cannot be reactivated and its from-path cannot be reused."
        actions={
          <Can perm="seo:manage">
            <Button onClick={() => setOpen(true)}>
              <Plus className="size-4" />
              New redirect
            </Button>
          </Can>
        }
      />
      <DataTable<Redirect>
        caption="Redirects"
        rows={q.data}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          { key: 'f', header: 'From', cell: (r) => <code className="text-xs">{r.fromPath}</code> },
          { key: 't', header: 'To', cell: (r) => <code className="text-xs">{r.toPath}</code> },
          { key: 'c', header: 'Code', cell: (r) => r.statusCode },
          {
            key: 'a',
            header: 'Status',
            cell: (r) => (
              <Badge tone={r.active ? 'success' : 'neutral'}>
                {r.active ? 'Active' : 'Inactive'}
              </Badge>
            ),
          },
          {
            key: 'x',
            header: '',
            cell: (r) =>
              r.active ? (
                <Can perm="seo:manage">
                  <Button size="sm" variant="ghost" onClick={() => setDel(r)}>
                    Delete
                  </Button>
                </Can>
              ) : null,
          },
        ]}
      />
      {open && <RedirectModal onClose={() => setOpen(false)} />}
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title="Delete redirect?"
        danger
        confirmLabel="Delete"
        loading={rm.isPending}
        body={`${del?.fromPath} will stop redirecting. This is permanent.`}
        onConfirm={() => del && rm.mutate(del.id)}
      />
    </>
  );
}
function RedirectModal({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState({ fromPath: '', toPath: '', statusCode: '301' });
  const fe = useFormErrors();
  const save = useAction((b: unknown) => createRedirect(b), {
    silent: true,
    invalidate: [qk.redirects],
    success: 'Redirect created',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Errs = {};
    if (!/^\/[A-Za-z0-9\-._~/%]*$/.test(v.fromPath) || v.fromPath === '/')
      e.fromPath = 'Path starting with /, not the homepage';
    if (!/^\/[A-Za-z0-9\-._~/%?=&]*$/.test(v.toPath)) e.toPath = 'Internal path starting with /';
    if (v.fromPath === v.toPath) e.toPath = 'Must differ from the from-path';
    fe.set(e);
    if (Object.keys(e).length) return;
    save.mutate({ ...v, statusCode: Number(v.statusCode) }, { onError: (er) => fe.fromServer(er) });
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New redirect">
      <div className="space-y-4">
        <ErrorList items={fe.gen} />
        <TextField
          label="From path"
          required
          value={v.fromPath}
          onChange={(e) => setV({ ...v, fromPath: e.target.value })}
          error={fe.errs.fromPath}
          placeholder="/old-page"
        />
        <TextField
          label="To path"
          required
          value={v.toPath}
          onChange={(e) => setV({ ...v, toPath: e.target.value })}
          error={fe.errs.toPath}
          placeholder="/new-page"
        />
        <label className="block text-sm font-medium text-ink">
          Status code
          <select
            value={v.statusCode}
            onChange={(e) => setV({ ...v, statusCode: e.target.value })}
            className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
          >
            {['301', '302', '307', '308'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <Note>
          Rejected if it loops, targets a reserved prefix, or a published page lives at the
          from-path.
        </Note>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Create
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- Media ---------- */
const MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export function Media() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState('');
  const fe = useFormErrors();
  const up = useAction(() => uploadMedia(file!, alt.trim()), {
    silent: true,
    success: 'Uploaded',
    onSuccess: (m) => {
      setItems((x) => [m, ...x]);
      setFile(null);
      setAlt('');
    },
  });
  const submit = () => {
    const e: Errs = {};
    if (!file) e.file = 'Choose an image';
    else if (!MEDIA_TYPES.includes(file.type)) e.file = 'Only PNG, JPEG or WebP (no SVG)';
    else if (file.size > 2 * 1024 * 1024) e.file = 'File is larger than 2 MB';
    if (alt.trim().length < 3) e.alt = 'Alt text of at least 3 characters is required';
    fe.set(e);
    if (Object.keys(e).length) return;
    up.mutate(undefined, { onError: (er) => fe.fromServer(er) });
  };
  const copy = (u: string) => {
    void navigator.clipboard
      ?.writeText(new URL(u, window.location.origin).toString())
      .then(() => toast.success('URL copied'));
  };
  return (
    <>
      <PageHeader title="Media" description="Upload PNG, JPEG or WebP images up to 2 MB." />
      <div className="space-y-5">
        <Section title="Upload">
          <div className="space-y-4">
            <ErrorList items={fe.gen} />
            <label className="block text-sm font-medium text-ink">
              Image
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="mt-1.5 block w-full text-sm"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {fe.errs.file && (
              <p role="alert" className="text-xs text-danger">
                {fe.errs.file}
              </p>
            )}
            <TextField
              label="Alt text"
              required
              value={alt}
              onChange={(e) => setAlt(e.target.value)}
              error={fe.errs.alt ?? fe.errs.altText}
              hint="Describe the image for screen readers (at least 3 characters)."
            />
            <Can perm="media:manage">
              <Button loading={up.isPending} onClick={submit}>
                Upload
              </Button>
            </Can>
          </div>
        </Section>
        <Section title="Uploaded in this session">
          <Note>
            The API has no media list, so only images uploaded since you opened this page are shown.
            Save the media id: it is used for Open Graph images.
          </Note>
          {items.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Nothing uploaded yet.</p>
          ) : (
            <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((m) => (
                <li key={m.id} className="rounded-xl border border-line p-3">
                  <img src={m.url} alt={m.altText} className="h-32 w-full rounded object-contain" />
                  <p className="mt-2 break-all text-xs">
                    <b>ID</b> {m.id}
                  </p>
                  <p className="break-all text-xs text-muted">
                    {m.url} · {m.mime}
                  </p>
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => copy(m.url)}>
                    <Copy className="size-4" />
                    Copy URL
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}

/* ---------- Consent ---------- */
export function Consent() {
  const [v, setV] = useState({ purpose: '', text: '' });
  const fe = useFormErrors();
  const [done, setDone] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const save = useAction((b: unknown) => createConsent(b), {
    silent: true,
    success: 'Consent text published',
    onSuccess: (r) => {
      setDone(`${r.purpose} is now at version ${r.version}.`);
      setOk(false);
      setV({ purpose: '', text: '' });
    },
  });
  const submit = () => {
    const e: Errs = {};
    if (!/^[A-Z][A-Z0-9_]{2,60}$/.test(v.purpose))
      e.purpose = 'Upper-case letters, digits and underscores, e.g. LEAD_SUBMISSION';
    if (v.text.trim().length < 20 || v.text.length > 20000) e.text = '20 to 20,000 characters';
    fe.set(e);
    if (Object.keys(e).length) return;
    setOk(true);
  };
  return (
    <>
      <PageHeader
        title="Consent texts"
        description="Publishing a new text retires the current version for that purpose and takes effect immediately."
      />
      <Section title="Publish new consent text">
        <div className="space-y-4">
          <ErrorList items={fe.gen} />
          {done && (
            <p role="status" className="text-sm text-success">
              {done}
            </p>
          )}
          <Note tone="warn">
            The API has no way to list purposes or past versions, so make sure the purpose key is
            exact. Publishing asks for step-up verification.
          </Note>
          <TextField
            label="Purpose"
            required
            value={v.purpose}
            onChange={(e) => setV({ ...v, purpose: e.target.value })}
            error={fe.errs.purpose}
            hint="e.g. LEAD_SUBMISSION, PARTNER_SHARING, MARKETING_SMS"
          />
          <TextAreaField
            label="Consent text"
            required
            rows={8}
            value={v.text}
            onChange={(e) => setV({ ...v, text: e.target.value })}
            error={fe.errs.text}
          />
          <Can perm="consent:manage">
            <Button onClick={submit}>Review and publish…</Button>
          </Can>
        </div>
      </Section>
      <ConfirmDialog
        open={ok}
        onOpenChange={setOk}
        title="Publish this consent text?"
        confirmLabel="Publish"
        loading={save.isPending}
        body={`This becomes the current version of ${v.purpose} right away, for everyone.`}
        onConfirm={() =>
          save.mutate(
            { purpose: v.purpose, text: v.text.trim() },
            {
              onError: (er) => {
                setOk(false);
                fe.fromServer(er);
              },
            },
          )
        }
      />
    </>
  );
}
