import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Languages } from 'lucide-react';
import { DataTable, PageHeader, Pagination, SearchBox, StatusBadge } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { SelectField, Skeleton, TextAreaField, TextField } from '@/components/ui/primitives';
import { ErrorList, Note, useAction } from '@/features/admin-catalog/ui';
import { useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { ApiError } from '@/lib/api/client';
import {
  listContentPages,
  listTranslations,
  removeTranslation,
  saveTranslation,
  sk,
  type TStatus,
} from './api';

type Row = { id: string; slug: string; title: string; status: string; type: string };
const SIZE = 20;

export default function TranslationsAdmin() {
  const { values, set, page } = useUrlFilters({ q: '' });
  const params = { page, pageSize: SIZE, ...(values.q ? { q: values.q } : {}) };
  const q = useQuery({
    queryKey: [...sk.content, params],
    queryFn: () => listContentPages(params),
    placeholderData: (p) => p,
  });
  const [open, setOpen] = useState<Row | null>(null);
  return (
    <>
      <PageHeader
        title="Content translations"
        description="Add a Hindi version of any CMS page. A translation replaces the title, summary and body on the public page only while its status is PUBLISHED; otherwise visitors see the default language."
      />
      <div className="mb-4">
        <SearchBox
          value={values.q}
          onChange={(v) => set({ q: v })}
          placeholder="Search pages by title"
        />
      </div>
      <DataTable<Row>
        caption="CMS pages"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 't',
            header: 'Page',
            cell: (r) => <span className="font-semibold text-ink">{r.title}</span>,
          },
          { key: 's', header: 'Slug', cell: (r) => <code className="text-xs">/{r.slug}</code> },
          { key: 'ty', header: 'Type', cell: (r) => r.type },
          { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'a',
            header: '',
            cell: (r) => (
              <Button size="sm" variant="outline" onClick={() => setOpen(r)}>
                <Languages className="size-4" />
                Hindi
              </Button>
            ),
          },
        ]}
      />
      {q.data && (
        <Pagination
          page={page}
          pageSize={SIZE}
          total={q.data.total}
          onPage={(n) => set({ page: String(n) })}
        />
      )}
      {open && <Editor page={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Editor({ page, onClose }: { page: Row; onClose: () => void }) {
  const q = useQuery({
    queryKey: sk.translations(page.id),
    queryFn: () => listTranslations(page.id),
  });
  const current = q.data?.find((t) => t.locale === 'hi');
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Hindi translation: ${page.title}`}
      className="max-w-3xl"
    >
      {q.isPending ? (
        <Skeleton className="h-48" />
      ) : q.isError ? (
        <ErrorList
          items={[q.error instanceof ApiError ? q.error.message : 'Could not load translations']}
        />
      ) : (
        <Form key={current?.id ?? 'new'} pageId={page.id} initial={current} onClose={onClose} />
      )}
    </Modal>
  );
}

function Form({
  pageId,
  initial,
  onClose,
}: {
  pageId: string;
  initial?: { title: string; excerpt: string | null; bodyMarkdown: string; status: TStatus };
  onClose: () => void;
}) {
  const [v, setV] = useState({
    title: initial?.title ?? '',
    excerpt: initial?.excerpt ?? '',
    bodyMarkdown: initial?.bodyMarkdown ?? '',
    status: (initial?.status ?? 'DRAFT') as TStatus,
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const save = useAction((b: unknown) => saveTranslation(pageId, 'hi', b), {
    silent: true,
    invalidate: [sk.translations(pageId)],
    success: 'Translation saved',
    onSuccess: onClose,
  });
  const remove = useAction(() => removeTranslation(pageId, 'hi'), {
    invalidate: [sk.translations(pageId)],
    success: 'Translation removed',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (v.title.trim().length < 3 || v.title.length > 200) e.title = '3 to 200 characters';
    if (v.excerpt.length > 500) e.excerpt = 'At most 500 characters';
    if (!v.bodyMarkdown.trim()) e.bodyMarkdown = 'Required';
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    save.mutate(
      {
        title: v.title.trim(),
        ...(v.excerpt.trim() ? { excerpt: v.excerpt.trim() } : {}),
        bodyMarkdown: v.bodyMarkdown,
        status: v.status,
      },
      { onError: (er) => setGen([er instanceof Error ? er.message : 'Could not save']) },
    );
  };
  return (
    <div className="space-y-4">
      <ErrorList items={gen} />
      <TextField
        label="Title (Hindi)"
        required
        lang="hi"
        value={v.title}
        onChange={(e) => setV({ ...v, title: e.target.value })}
        error={errs.title}
      />
      <TextField
        label="Summary (Hindi)"
        lang="hi"
        value={v.excerpt}
        onChange={(e) => setV({ ...v, excerpt: e.target.value })}
        error={errs.excerpt}
      />
      <TextAreaField
        label="Body (Hindi, Markdown)"
        required
        lang="hi"
        rows={12}
        value={v.bodyMarkdown}
        onChange={(e) => setV({ ...v, bodyMarkdown: e.target.value })}
        error={errs.bodyMarkdown}
      />
      <SelectField
        label="Status"
        value={v.status}
        onChange={(e) => setV({ ...v, status: e.target.value as TStatus })}
        options={[
          { value: 'DRAFT', label: 'Draft' },
          { value: 'REVIEW', label: 'Needs translator review' },
          { value: 'PUBLISHED', label: 'Published (visible to visitors)' },
        ]}
      />
      <Note>
        Money amounts, rates and legal wording must match the English page exactly. Set PUBLISHED
        only after a fluent reviewer has checked the text.
      </Note>
      <div className="flex justify-between gap-2">
        <div>
          {initial && (
            <Can perm="glossary:manage">
              <Button
                variant="danger"
                loading={remove.isPending}
                onClick={() => remove.mutate(undefined)}
              >
                Remove translation
              </Button>
            </Can>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
