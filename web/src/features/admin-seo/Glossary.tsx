import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import {
  ConfirmDialog,
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { friendlyServerError } from '@/features/admin-catalog/server-errors';
import { ErrorList, Note, useAction } from '@/features/admin-catalog/ui';
import { useUrlFilters } from '@/lib/api/hooks';
import { Can } from '@/lib/auth/guards';
import { formatDate } from '@/lib/formatting';
import {
  createGlossary,
  deleteGlossary,
  listGlossary,
  seedGlossary,
  sk,
  updateGlossary,
  type GlossaryRow,
  type TStatus,
} from './api';

const SIZE = 25;
const STATUSES: TStatus[] = ['DRAFT', 'REVIEW', 'PUBLISHED'];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export default function GlossaryAdmin() {
  const { values, set, page } = useUrlFilters({ q: '', locale: '', status: '' });
  const params = {
    page,
    pageSize: SIZE,
    ...(values.q ? { q: values.q } : {}),
    ...(values.locale ? { locale: values.locale } : {}),
    ...(values.status ? { status: values.status } : {}),
  };
  const q = useQuery({
    queryKey: [...sk.glossary, params],
    queryFn: () => listGlossary(params),
    placeholderData: (p) => p,
  });
  const [edit, setEdit] = useState<GlossaryRow | 'new' | null>(null);
  const [del, setDel] = useState<GlossaryRow | null>(null);
  const seed = useAction(seedGlossary, {
    invalidate: [sk.glossary],
    success: (r) =>
      r.created ? `Loaded ${r.created} starter terms` : 'All starter terms already exist',
  });
  const remove = useAction((id: string) => deleteGlossary(id), {
    invalidate: [sk.glossary],
    success: 'Term deleted',
    onSuccess: () => setDel(null),
  });
  return (
    <>
      <PageHeader
        title="Glossary"
        description="Plain-language finance terms shown at /glossary. Only PUBLISHED terms are public; a Hindi term falls back to English until it is published."
        actions={
          <Can perm="glossary:manage">
            <Button variant="outline" loading={seed.isPending} onClick={() => seed.mutate()}>
              <Sparkles className="size-4" />
              Load starter terms
            </Button>
            <Button onClick={() => setEdit('new')}>
              <Plus className="size-4" />
              New term
            </Button>
          </Can>
        }
      />
      <div className="mb-5 flex flex-wrap items-end gap-3 rounded-[var(--radius-card)] border border-line bg-surface p-3 shadow-card sm:p-4">
        <SearchBox
          value={values.q}
          onChange={(v) => set({ q: v })}
          placeholder="Search term or slug"
        />
        <FilterSelect
          label="Locale"
          value={values.locale}
          onChange={(v) => set({ locale: v })}
          options={['en', 'hi']}
        />
        <FilterSelect
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={STATUSES}
        />
      </div>
      <DataTable<GlossaryRow>
        caption="Glossary terms"
        rows={q.data?.items}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        columns={[
          {
            key: 't',
            header: 'Term',
            cell: (r) => (
              <button
                className="text-left font-semibold text-ink hover:underline"
                onClick={() => setEdit(r)}
              >
                {r.term}
              </button>
            ),
          },
          { key: 's', header: 'Slug', cell: (r) => <code className="text-xs">{r.slug}</code> },
          { key: 'l', header: 'Locale', cell: (r) => r.locale },
          { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { key: 'u', header: 'Updated', cell: (r) => formatDate(r.updatedAt) },
          {
            key: 'a',
            header: '',
            cell: (r) => (
              <Can perm="glossary:manage">
                <Button size="sm" variant="ghost" onClick={() => setDel(r)}>
                  Delete
                </Button>
              </Can>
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
      <Note>
        Hindi definitions drafted by an assistant must be reviewed by a fluent translator before you
        set them to PUBLISHED.
      </Note>
      {edit && <TermModal term={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      <ConfirmDialog
        open={!!del}
        onOpenChange={(o) => !o && setDel(null)}
        title="Delete this term?"
        body={
          del ? `“${del.term}” (${del.locale}) will disappear from the public glossary.` : undefined
        }
        danger
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={() => del && remove.mutate(del.id)}
      />
    </>
  );
}

function TermModal({ term, onClose }: { term: GlossaryRow | null; onClose: () => void }) {
  const [v, setV] = useState({
    slug: term?.slug ?? '',
    locale: term?.locale ?? 'en',
    term: term?.term ?? '',
    definition: term?.definition ?? '',
    status: (term?.status ?? 'DRAFT') as TStatus,
  });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [gen, setGen] = useState<string[]>([]);
  const save = useAction((b: unknown) => (term ? updateGlossary(term.id, b) : createGlossary(b)), {
    silent: true,
    invalidate: [sk.glossary],
    success: term ? 'Term saved' : 'Term created',
    onSuccess: onClose,
  });
  const submit = () => {
    const e: Record<string, string> = {};
    if (!term && !SLUG.test(v.slug)) e.slug = 'Lowercase letters, numbers and hyphens';
    if (v.term.trim().length < 2) e.term = 'At least 2 characters';
    if (v.definition.trim().length < 10 || v.definition.length > 2000)
      e.definition = '10 to 2000 characters';
    setErrs(e);
    setGen([]);
    if (Object.keys(e).length) return;
    const body = term
      ? { term: v.term.trim(), definition: v.definition.trim(), status: v.status }
      : { ...v, term: v.term.trim(), definition: v.definition.trim() };
    save.mutate(body, {
      onError: (er) =>
        setGen([
          friendlyServerError(er, {}) ?? (er instanceof Error ? er.message : 'Could not save'),
        ]),
    });
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={term ? 'Edit term' : 'New term'}>
      <div className="space-y-4">
        <ErrorList items={gen} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label="Slug"
            required
            value={v.slug}
            disabled={!!term}
            onChange={(e) => setV({ ...v, slug: e.target.value })}
            error={errs.slug}
            hint="Same slug across languages"
          />
          <SelectField
            label="Locale"
            value={v.locale}
            disabled={!!term}
            onChange={(e) => setV({ ...v, locale: e.target.value })}
            options={[
              { value: 'en', label: 'English' },
              { value: 'hi', label: 'Hindi' },
            ]}
          />
        </div>
        <TextField
          label="Term"
          required
          value={v.term}
          onChange={(e) => setV({ ...v, term: e.target.value })}
          error={errs.term}
          lang={v.locale}
        />
        <TextAreaField
          label="Definition"
          required
          rows={5}
          value={v.definition}
          onChange={(e) => setV({ ...v, definition: e.target.value })}
          error={errs.definition}
          lang={v.locale}
        />
        <SelectField
          label="Status"
          value={v.status}
          onChange={(e) => setV({ ...v, status: e.target.value as TStatus })}
          options={STATUSES.map((s) => ({ value: s, label: s }))}
        />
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
