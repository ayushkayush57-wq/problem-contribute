import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import {
  ConfirmDialog,
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { ErrorState, PageSpinner } from '@/components/feedback/feedback';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { useUrlFilters, usePagedQuery } from '@/lib/api/hooks';
import { formatDate } from '@/lib/formatting';
import {
  contentAction,
  createContent,
  getContent,
  getContentRevisions,
  listAuthors,
  qk,
  updateContent,
} from './api';
import { buildContentPayload, emptyContentForm, type ContentForm } from './cms-form';
import { listToLines } from './convert';
import { mapServerMessages, messagesOf } from './server-errors';
import { ErrorList, FormGrid, Note, Section, shortId, toIso, useAction } from './ui';
import type { ContentPage, ContentRow } from './types';

const TYPES = ['PAGE', 'ARTICLE', 'LANDING', 'GLOSSARY', 'COMPARISON', 'CATEGORY'];
const DEFAULTS = { status: '', type: '', q: '' };

export function ContentList() {
  const f = useUrlFilters(DEFAULTS);
  const nav = useNavigate();
  const q = usePagedQuery<ContentRow>(qk.content, '/admin/content', {
    ...f.values,
    page: f.page,
    pageSize: 25,
  });
  return (
    <>
      <PageHeader
        title="Pages and articles"
        description="Content goes through draft, review and publish with three different people."
        actions={
          <Can perm="cms:edit">
            <Button asChild>
              <Link to="/admin/content/new">
                <Plus className="size-4" />
                New content
              </Link>
            </Button>
          </Can>
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SearchBox
          value={f.values.q}
          onChange={(v) => f.set({ q: v })}
          placeholder="Search by title"
          label="Search content by title"
        />
        <FilterSelect
          label="Type"
          value={f.values.type}
          onChange={(v) => f.set({ type: v })}
          options={TYPES}
        />
        <FilterSelect
          label="Status"
          value={f.values.status}
          onChange={(v) => f.set({ status: v })}
          options={['DRAFT', 'IN_REVIEW', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED']}
        />
      </div>
      <DataTable<ContentRow>
        caption="Content"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={(r) => nav(`/admin/content/${r.id}`)}
        columns={[
          {
            key: 't',
            header: 'Title',
            cell: (r) => (
              <Link
                className="font-semibold text-ink hover:underline"
                to={`/admin/content/${r.id}`}
              >
                {r.title}
              </Link>
            ),
          },
          { key: 's', header: 'Slug', cell: (r) => <code className="text-xs">/{r.slug}</code> },
          { key: 'ty', header: 'Type', cell: (r) => r.type },
          { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'n', header: 'Indexing', cell: (r) => (r.noindex ? 'noindex' : 'indexed') },
          { key: 'u', header: 'Updated', cell: (r) => formatDate(r.updatedAt, true) },
        ]}
      />
      {q.data && (
        <Pagination
          page={q.data.page}
          pageSize={q.data.pageSize}
          total={q.data.total}
          onPage={(p) => f.set({ page: String(p) })}
        />
      )}
    </>
  );
}

export function ContentEdit() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const q = useQuery({
    queryKey: qk.contentItem(id ?? ''),
    queryFn: () => getContent(id!),
    enabled: !isNew,
  });
  if (!isNew && q.isPending) return <PageSpinner />;
  if (!isNew && q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <Editor key={q.data?.id ?? 'new'} page={q.data ?? null} />;
}

const toForm = (p: ContentPage): ContentForm => ({
  type: p.type,
  slug: p.slug,
  title: p.title,
  bodyMarkdown: p.bodyMarkdown,
  excerpt: p.excerpt ?? '',
  authorId: p.authorId ?? '',
  metaTitle: p.metaTitle ?? '',
  metaDescription: p.metaDescription ?? '',
  canonicalPath: p.canonicalPath ?? '',
  ogTitle: p.ogTitle ?? '',
  ogDescription: p.ogDescription ?? '',
  ogImageMediaId: p.ogImageMediaId ?? '',
  noindex: p.noindex,
  parentSlug: p.parentSlug ?? '',
  relatedSlugs: p.relatedSlugs.join(', '),
  containsFinancialClaims: p.containsFinancialClaims,
  sources: listToLines(p.sources),
});

function Editor({ page }: { page: ContentPage | null }) {
  const nav = useNavigate();
  const { can } = useAuth();
  const isNew = !page;
  const [f, setF] = useState<ContentForm>(page ? toForm(page) : emptyContentForm());
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const authors = useQuery({ queryKey: qk.authors, queryFn: listAuthors, retry: false });
  const locked = !!page && (page.status === 'PUBLISHED' || page.status === 'ARCHIVED');
  const canWrite = can('cms:edit') && !locked;
  const save = useAction(
    (p: Record<string, unknown>) => (page ? updateContent(page.id, p) : createContent(p)),
    {
      silent: true,
      success: isNew ? 'Created as draft' : 'Saved (back to draft)',
      invalidate: [qk.content, ...(page ? [qk.contentItem(page.id)] : [])],
      onSuccess: (r) => {
        if (isNew) nav(`/admin/content/${(r as ContentPage).id}`, { replace: true });
      },
    },
  );
  const set = <K extends keyof ContentForm>(k: K, v: ContentForm[K]) =>
    setF((x) => ({ ...x, [k]: v }));
  const T = (
    k: keyof ContentForm,
    label: string,
    extra: { hint?: string; required?: boolean; readOnly?: boolean } = {},
  ) => (
    <TextField
      label={label}
      value={String(f[k])}
      onChange={(e) => set(k, e.target.value as never)}
      error={errs[k]}
      disabled={!canWrite}
      {...extra}
    />
  );
  const submit = () => {
    const { payload, errors } = buildContentPayload(f, isNew ? 'create' : 'update');
    setErrs(errors);
    setGen([]);
    if (Object.keys(errors).length) {
      setGen(['Fix the highlighted fields.']);
      return;
    }
    save.mutate(payload, {
      onError: (e) => {
        const m = mapServerMessages(messagesOf(e));
        setErrs(m.fields);
        setGen(m.general);
      },
    });
  };
  return (
    <>
      <PageHeader
        title={isNew ? 'New content' : page.title}
        breadcrumbs={[
          { label: 'Content', to: '/admin/content' },
          { label: isNew ? 'New' : page.title },
        ]}
        description={page ? `${page.type} · ${page.publicId} · v${page.version}` : undefined}
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="space-y-5">
          {locked && (
            <Note tone="warn">
              {page.status === 'PUBLISHED'
                ? 'Published content must be unpublished before editing.'
                : 'Archived content is terminal and read-only.'}
            </Note>
          )}
          {page && (page.status === 'IN_REVIEW' || page.status === 'SCHEDULED') && (
            <Note tone="warn">
              Saving returns this page to draft and clears review and schedule.
            </Note>
          )}
          <ErrorList items={gen} />
          <Section title="Content">
            <FormGrid>
              <SelectField
                label="Type"
                required
                value={f.type}
                disabled={!isNew}
                onChange={(e) => set('type', e.target.value)}
                options={TYPES.map((t) => ({ value: t, label: t }))}
                hint={isNew ? undefined : 'Fixed after creation.'}
              />
              {T('slug', 'Slug', {
                required: true,
                hint: 'e.g. guides/personal-loan-basics. Reserved first segments: admin, api, portal, me, r, files, sitemap, robots, customer, webhooks, health.',
              })}
            </FormGrid>
            <div className="mt-4 space-y-4">
              {T('title', 'Title', { required: true })}
              {T('excerpt', 'Excerpt')}
              <TextAreaField
                label="Body (Markdown)"
                required
                rows={16}
                value={f.bodyMarkdown}
                onChange={(e) => set('bodyMarkdown', e.target.value)}
                error={errs.bodyMarkdown}
                disabled={!canWrite}
                className="font-mono"
                hint="Raw markdown; raw HTML is escaped on the public site. Allowed: headings, lists, links, tables, quotes, code, https images."
              />
              <details className="rounded-xl border border-line p-3">
                <summary className="cursor-pointer text-sm font-semibold text-ink">
                  Raw preview
                </summary>
                <p className="mt-2 text-xs text-muted">
                  No rendering is done here (no markdown library is installed and the API has no
                  preview endpoint), so this shows the source as plain text.
                </p>
                <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap text-sm">
                  {f.bodyMarkdown}
                </pre>
              </details>
              <label className="block text-sm font-medium text-ink">
                Author
                <select
                  value={f.authorId}
                  onChange={(e) => set('authorId', e.target.value)}
                  disabled={!canWrite}
                  className="mt-1.5 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
                >
                  <option value="">No author</option>
                  {authors.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </Section>
          <Section
            title="Financial claims"
            hint="Pages with rate, return or savings claims need sources before review."
          >
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={f.containsFinancialClaims}
                disabled={!canWrite}
                onChange={(e) => set('containsFinancialClaims', e.target.checked)}
              />
              This page contains financial claims
            </label>
            <div className="mt-3">
              <TextAreaField
                label="Sources"
                rows={3}
                value={f.sources}
                onChange={(e) => set('sources', e.target.value)}
                error={errs.sources}
                disabled={!canWrite}
                hint="One per line (max 30)."
              />
            </div>
          </Section>
          <Section title="SEO">
            <FormGrid>
              {T('metaTitle', 'Meta title', {
                hint: 'Up to 70. Required to publish with meta description.',
              })}
              {T('metaDescription', 'Meta description', { hint: 'Up to 170' })}
              {T('canonicalPath', 'Canonical path', { hint: 'Internal, e.g. /guides/x' })}
              {T('parentSlug', 'Parent slug')}
              {T('ogTitle', 'Open Graph title')}
              {T('ogDescription', 'Open Graph description')}
            </FormGrid>
            <div className="mt-4 space-y-4">
              {T('relatedSlugs', 'Related slugs', { hint: 'Comma-separated (max 20)' })}
              {isNew ? (
                T('ogImageMediaId', 'Open Graph image media id', {
                  hint: 'Can only be set now; it cannot be changed later.',
                })
              ) : (
                <TextField
                  label="Open Graph image media id"
                  value={f.ogImageMediaId}
                  readOnly
                  hint="Cannot be changed after creation."
                />
              )}
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={f.noindex}
                  disabled={!canWrite}
                  onChange={(e) => set('noindex', e.target.checked)}
                />
                noindex (hide from search engines)
              </label>
            </div>
          </Section>
          {canWrite && (
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => nav('/admin/content')}>
                Cancel
              </Button>
              <Button loading={save.isPending} onClick={submit}>
                {isNew ? 'Create draft' : 'Save changes'}
              </Button>
            </div>
          )}
        </div>
        <aside className="space-y-5">
          {page ? (
            <>
              <ContentWorkflow page={page} />
              <ContentRevisions id={page.id} />
            </>
          ) : (
            <Note>Workflow appears after the draft is created.</Note>
          )}
        </aside>
      </div>
    </>
  );
}

function ContentWorkflow({ page }: { page: ContentPage }) {
  const { principal } = useAuth();
  const inv = [qk.content, qk.contentItem(page.id), qk.contentRevisions(page.id)];
  const [dlg, setDlg] = useState<'publish' | 'unpublish' | 'archive' | null>(null);
  const [publishAt, setPublishAt] = useState('');
  const [err, setErr] = useState<string[]>([]);
  const act = useAction(
    (v: { a: 'submit' | 'review' | 'publish' | 'unpublish' | 'archive'; body?: unknown }) =>
      contentAction(page.id, v.a, v.body),
    {
      silent: true,
      invalidate: inv,
      success: 'Done',
      onSuccess: () => {
        setDlg(null);
        setErr([]);
      },
    },
  );
  const run = (a: 'submit' | 'review' | 'publish' | 'unpublish' | 'archive', body?: unknown) =>
    act.mutate({ a, body }, { onError: (e) => setErr(messagesOf(e)) });
  const me = principal?.id;
  const s = page.status;
  const mine = me && (me === page.createdBy || me === page.submittedBy || me === page.updatedBy);
  return (
    <Section title="Workflow" hint="Author, reviewer and publisher must be three different people.">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <StatusBadge status={s} />
        {page.reviewedAt && (
          <span className="text-xs text-success">
            Approved {formatDate(page.reviewedAt, true)} by {shortId(page.reviewedBy)}
          </span>
        )}
        {page.publishAt && (
          <span className="text-xs text-muted">Scheduled {formatDate(page.publishAt, true)}</span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {s === 'DRAFT' && (
          <Can perm="cms:edit">
            <Button size="sm" loading={act.isPending} onClick={() => run('submit')}>
              Submit for review
            </Button>
          </Can>
        )}
        {s === 'IN_REVIEW' && !page.reviewedAt && (
          <Can perm="cms:review">
            <Button
              size="sm"
              disabled={!!mine}
              title={
                mine
                  ? 'You wrote, submitted or edited this page; someone else must review it.'
                  : undefined
              }
              loading={act.isPending}
              onClick={() => run('review', { verdict: 'APPROVED' })}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!!mine}
              loading={act.isPending}
              onClick={() => run('review', { verdict: 'CHANGES_REQUESTED' })}
            >
              Request changes
            </Button>
          </Can>
        )}
        {s === 'IN_REVIEW' && (
          <Can perm="cms:publish">
            <Button
              size="sm"
              disabled={!page.reviewedAt || me === page.reviewedBy}
              onClick={() => {
                setErr([]);
                setDlg('publish');
              }}
            >
              Publish…
            </Button>
          </Can>
        )}
        {(s === 'PUBLISHED' || s === 'SCHEDULED') && (
          <Can perm="cms:publish">
            <Button size="sm" variant="outline" onClick={() => setDlg('unpublish')}>
              Unpublish
            </Button>
          </Can>
        )}
        {s !== 'ARCHIVED' && (
          <Can perm="cms:publish">
            <Button size="sm" variant="danger" onClick={() => setDlg('archive')}>
              Archive
            </Button>
          </Can>
        )}
      </div>
      <div className="mt-3 space-y-2">
        {mine && s === 'IN_REVIEW' && (
          <Note tone="warn">You worked on this page, so you cannot review it.</Note>
        )}
        {s === 'IN_REVIEW' && page.reviewedAt && me === page.reviewedBy && (
          <Note tone="warn">You approved this page, so another person must publish it.</Note>
        )}
        {s === 'IN_REVIEW' && !page.reviewedAt && (
          <Note>Publishing unlocks after an independent approval.</Note>
        )}
        {!dlg && err.length > 0 && <ErrorList items={err} />}
      </div>
      <Modal
        open={dlg === 'publish'}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Publish content"
        description="Needs meta title and description, and sources for financial claims. Asks for step-up."
      >
        <div className="space-y-4">
          <label className="block text-sm font-medium text-ink">
            Publish at (optional)
            <Input
              type="datetime-local"
              value={publishAt}
              onChange={(e) => setPublishAt(e.target.value)}
              className="mt-1.5"
            />
          </label>
          <ErrorList items={err} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDlg(null)}>
              Cancel
            </Button>
            <Button
              loading={act.isPending}
              onClick={() => run('publish', publishAt ? { publishAt: toIso(publishAt) } : {})}
            >
              {publishAt ? 'Schedule' : 'Publish now'}
            </Button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={dlg === 'unpublish'}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Unpublish?"
        body={
          <>
            <p>Returns the page to draft and clears its approval.</p>
            <ErrorList items={err} />
          </>
        }
        confirmLabel="Unpublish"
        loading={act.isPending}
        onConfirm={() => run('unpublish')}
      />
      <ConfirmDialog
        open={dlg === 'archive'}
        onOpenChange={(o) => !o && setDlg(null)}
        title="Archive?"
        danger
        body={
          <>
            <p>Archived is terminal: it cannot be restored.</p>
            <ErrorList items={err} />
          </>
        }
        confirmLabel="Archive"
        loading={act.isPending}
        onConfirm={() => run('archive')}
      />
    </Section>
  );
}

function ContentRevisions({ id }: { id: string }) {
  const q = useQuery({ queryKey: qk.contentRevisions(id), queryFn: () => getContentRevisions(id) });
  return (
    <Section title="Revisions" hint="Read-only. Snapshots are not exposed, so no diff or restore.">
      {q.isPending ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : q.error ? (
        <ErrorList items={messagesOf(q.error)} />
      ) : (
        <ul className="divide-y divide-line text-sm">
          {q.data.map((r) => (
            <li key={r.id} className="flex justify-between py-1.5">
              <b>v{r.version}</b>
              <span className="text-xs text-muted">
                {formatDate(r.createdAt, true)} · {shortId(r.changedBy)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
