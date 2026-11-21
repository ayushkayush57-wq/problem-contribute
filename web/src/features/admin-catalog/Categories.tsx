import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, SelectField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { DataTable, PageHeader } from '@/components/admin/kit';
import { Can } from '@/lib/auth/guards';
import { useAuth } from '@/lib/auth/AuthProvider';
import { createCategory, listCategories, qk, updateCategory } from './api';
import { friendlyServerError, mapServerMessages, messagesOf } from './server-errors';
import { ErrorList, FormGrid, Note, useAction } from './ui';
import type { AttributeSchemaItem, ProductCategory, Vertical } from './types';

interface Draft {
  id?: string;
  key: string;
  name: string;
  vertical: Vertical;
  sortOrder: string;
  active: boolean;
  attrs: AttributeSchemaItem[];
}
const blank = (): Draft => ({
  key: '',
  name: '',
  vertical: 'LOAN',
  sortOrder: '0',
  active: true,
  attrs: [],
});

export default function Categories() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: qk.categories, queryFn: listCategories });
  const [draft, setDraft] = useState<Draft | null>(null);
  const edit = (c: ProductCategory): Draft => ({
    id: c.id,
    key: c.key,
    name: c.name,
    vertical: c.vertical,
    sortOrder: String(c.sortOrder),
    active: c.active,
    attrs: c.attributeSchema.map((a) => ({ ...a })),
  });
  return (
    <>
      <PageHeader
        title="Categories"
        description="Categories carry the vertical (Loan, Insurance, Other) that decides a product's required details."
        actions={
          <Can perm="categories:manage">
            <Button onClick={() => setDraft(blank())}>
              <Plus className="size-4" />
              New category
            </Button>
          </Can>
        }
      />
      <DataTable<ProductCategory>
        caption="Categories"
        rows={q.data}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowKey={(r) => r.id}
        onRowClick={can('categories:manage') ? (r) => setDraft(edit(r)) : undefined}
        columns={[
          {
            key: 'name',
            header: 'Name',
            cell: (r) => <span className="font-semibold text-ink">{r.name}</span>,
          },
          { key: 'key', header: 'Key', cell: (r) => <code className="text-xs">{r.key}</code> },
          { key: 'v', header: 'Vertical', cell: (r) => <Badge>{r.vertical}</Badge> },
          { key: 's', header: 'Sort', cell: (r) => r.sortOrder },
          {
            key: 'a',
            header: 'Active',
            cell: (r) => (
              <Badge tone={r.active ? 'success' : 'neutral'}>
                {r.active ? 'Active' : 'Inactive'}
              </Badge>
            ),
          },
          { key: 'n', header: 'Attributes', cell: (r) => r.attributeSchema.length },
        ]}
      />
      {draft && <CategoryModal draft={draft} onClose={() => setDraft(null)} />}
    </>
  );
}

function CategoryModal({ draft: initial, onClose }: { draft: Draft; onClose: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string[]>([]);
  const isNew = !d.id;
  const save = useAction(
    (body: Record<string, unknown>) => (d.id ? updateCategory(d.id, body) : createCategory(body)),
    {
      silent: true,
      invalidate: [qk.categories],
      success: isNew ? 'Category created' : 'Category saved',
      onSuccess: onClose,
    },
  );
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const setAttr = (i: number, patch: Partial<AttributeSchemaItem>) =>
    setD((x) => ({ ...x, attrs: x.attrs.map((a, k) => (k === i ? { ...a, ...patch } : a)) }));

  const submit = () => {
    const e: Record<string, string> = {};
    if (!/^[a-z][a-z0-9_]{1,50}$/.test(d.key))
      e.key =
        'Lowercase letters, digits and underscores; 2 to 51 characters, starting with a letter';
    if (d.name.trim().length < 2 || d.name.trim().length > 100)
      e.name = 'Name must be 2 to 100 characters';
    const so = Number(d.sortOrder);
    if (!Number.isInteger(so) || so < 0 || so > 10000) e.sortOrder = '0 to 10000';
    if (d.attrs.length > 60) e.attrs = 'At most 60 attributes';
    const seen = new Set<string>();
    d.attrs.forEach((a, i) => {
      if (!/^[a-z][a-z0-9_]{1,50}$/.test(a.key)) e[`a${i}.key`] = 'Invalid key';
      else if (seen.has(a.key)) e[`a${i}.key`] = 'Duplicate key';
      else seen.add(a.key);
      if (!a.label.trim()) e[`a${i}.label`] = 'Required';
    });
    setErrs(e);
    setGeneral([]);
    if (Object.keys(e).length) return;
    const attributeSchema = d.attrs.map((a) => ({
      key: a.key,
      label: a.label.trim(),
      type: a.type,
      ...(a.unit ? { unit: a.unit } : {}),
      ...(a.comparable ? { comparable: true } : {}),
    }));
    save.mutate(
      {
        key: d.key,
        name: d.name.trim(),
        vertical: d.vertical,
        sortOrder: so,
        active: d.active,
        attributeSchema,
      },
      {
        onError: (err) => {
          const friendly = friendlyServerError(
            err,
            isNew
              ? {
                  dupKey:
                    'A category with this key probably already exists. Choose a different key.',
                }
              : {
                  unknownId:
                    'The category could not be saved; it may no longer exist. Refresh the list.',
                },
          );
          if (friendly) {
            setGeneral([friendly]);
            return;
          }
          const m = mapServerMessages(messagesOf(err));
          setErrs(m.fields);
          setGeneral(m.general);
        },
      },
    );
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={isNew ? 'New category' : `Edit ${initial.name}`}
      className="max-h-[90vh] max-w-2xl overflow-y-auto"
    >
      <div className="space-y-4">
        <ErrorList items={general} />
        {!isNew && (
          <Note>
            Only name, sort order, active and attribute schema are saved. Key and vertical are
            fixed.
          </Note>
        )}
        <FormGrid>
          <TextField
            label="Key"
            required
            value={d.key}
            onChange={(e) => set('key', e.target.value)}
            error={errs.key}
            readOnly={!isNew}
            hint="e.g. personal_loan"
          />
          <TextField
            label="Name"
            required
            value={d.name}
            onChange={(e) => set('name', e.target.value)}
            error={errs.name}
          />
          <SelectField
            label="Vertical"
            required
            value={d.vertical}
            disabled={!isNew}
            onChange={(e) => set('vertical', e.target.value as Vertical)}
            options={[
              { value: 'LOAN', label: 'Loan' },
              { value: 'INSURANCE', label: 'Insurance' },
              { value: 'OTHER', label: 'Other' },
            ]}
          />
          <TextField
            label="Sort order"
            inputMode="numeric"
            value={d.sortOrder}
            onChange={(e) => set('sortOrder', e.target.value)}
            error={errs.sortOrder}
          />
        </FormGrid>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={d.active}
            onChange={(e) => set('active', e.target.checked)}
            className="size-4"
          />
          Active (products can only be created in active categories)
        </label>
        <fieldset className="space-y-3">
          <legend className="mb-1 flex w-full items-center justify-between text-sm font-semibold text-ink">
            Attribute schema
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => set('attrs', [...d.attrs, { key: '', label: '', type: 'text' }])}
            >
              <Plus className="size-4" />
              Add
            </Button>
          </legend>
          <p className="text-xs text-muted">
            Suggests attribute keys on products. It is not enforced by the server.
          </p>
          {errs.attrs && (
            <p role="alert" className="text-xs text-danger">
              {errs.attrs}
            </p>
          )}
          {d.attrs.map((a, i) => (
            <div
              key={i}
              className="grid grid-cols-1 gap-2 rounded-xl border border-line p-3 sm:grid-cols-5"
            >
              <TextField
                label="Key"
                value={a.key}
                onChange={(e) => setAttr(i, { key: e.target.value })}
                error={errs[`a${i}.key`]}
              />
              <TextField
                label="Label"
                value={a.label}
                onChange={(e) => setAttr(i, { label: e.target.value })}
                error={errs[`a${i}.label`]}
              />
              <SelectField
                label="Type"
                value={a.type}
                onChange={(e) =>
                  setAttr(i, { type: e.target.value as AttributeSchemaItem['type'] })
                }
                options={[
                  { value: 'text', label: 'Text' },
                  { value: 'number', label: 'Number' },
                  { value: 'bool', label: 'Yes/No' },
                ]}
              />
              <TextField
                label="Unit"
                value={a.unit ?? ''}
                onChange={(e) => setAttr(i, { unit: e.target.value })}
              />
              <div className="flex flex-col justify-end gap-1">
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={!!a.comparable}
                    onChange={(e) => setAttr(i, { comparable: e.target.checked })}
                  />
                  Comparable
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    set(
                      'attrs',
                      d.attrs.filter((_, k) => k !== i),
                    )
                  }
                >
                  <Trash2 className="size-4" />
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            {isNew ? 'Create' : 'Save'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
