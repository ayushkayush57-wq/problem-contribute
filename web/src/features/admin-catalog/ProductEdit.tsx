import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FormProvider, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { PageHeader } from '@/components/admin/kit';
import { ErrorState, PageSpinner } from '@/components/feedback/feedback';
import { useAuth } from '@/lib/auth/AuthProvider';
import {
  createProduct,
  getFieldSchema,
  getProduct,
  listCategories,
  listPartners,
  qk,
  updateProduct,
} from './api';
import { sectionsFor } from './field-form';
import { SectionFields } from './FieldInputs';
import { EligibilityPanel, FeesPanel, RidersPanel, SlabsPanel } from './ProductTabs';
import {
  blankBlocks,
  buildProductPayload,
  emptyProductForm,
  productToForm,
  type FieldErrors,
  type ProductForm,
} from './product-form';
import { mapServerMessages, messagesOf } from './server-errors';
import { PreviewCard, RevisionsPanel, WorkflowPanel } from './ProductWorkflow';
import { ErrorList, FormGrid, Note, Section, useAction } from './ui';
import type { CategoryFieldSchema, Product, Vertical } from './types';

type Tab = 'details' | 'fees' | 'slabs' | 'riders' | 'eligibility';

export default function ProductEdit() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const q = useQuery({
    queryKey: qk.product(id ?? ''),
    queryFn: () => getProduct(id!),
    enabled: !isNew,
  });
  const typed = q.data?.category.vertical === 'LOAN' || q.data?.category.vertical === 'INSURANCE';
  const sq = useQuery({
    queryKey: qk.fieldSchema(q.data?.categoryId ?? ''),
    queryFn: () => getFieldSchema(q.data!.categoryId),
    enabled: !isNew && !!q.data && typed,
  });
  if (!isNew && q.isPending) return <PageSpinner />;
  if (!isNew && q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!isNew && typed && sq.isPending) return <PageSpinner />;
  if (!isNew && typed && sq.error)
    return <ErrorState error={sq.error} onRetry={() => void sq.refetch()} />;
  // the key includes the version so a saved product reloads the form with what the server stored
  return (
    <ProductEditor
      key={`${q.data?.id ?? 'new'}:${q.data?.version ?? 0}`}
      product={q.data ?? null}
      existingSchema={sq.data ?? null}
    />
  );
}

function ProductEditor({
  product,
  existingSchema,
}: {
  product: Product | null;
  existingSchema: CategoryFieldSchema | null;
}) {
  const nav = useNavigate();
  const { can } = useAuth();
  const isNew = !product;
  const cats = useQuery({ queryKey: qk.categories, queryFn: listCategories });
  const partners = useQuery({
    queryKey: [...qk.partners, 'options'],
    queryFn: () => listPartners({ pageSize: 100 }),
    retry: false,
  });
  const form = useForm<ProductForm>({
    defaultValues: product ? productToForm(product, existingSchema) : emptyProductForm(),
  });
  const { register, control, handleSubmit, setValue } = form;
  const faqs = useFieldArray({ control, name: 'faqs' });
  const feeCount = useWatch({ control, name: 'fees' })?.length ?? 0;
  const riderCount = useWatch({ control, name: 'riders' })?.length ?? 0;
  const attrs = useFieldArray({ control, name: 'attributes' });
  const [errs, setErrs] = useState<FieldErrors>({});
  const [general, setGeneral] = useState<string[]>([]);
  const categoryId = useWatch({ control, name: 'categoryId' });
  const attrValues = useWatch({ control, name: 'attributes' });
  const category = useMemo(
    () => product?.category ?? cats.data?.find((c) => c.id === categoryId) ?? null,
    [product, cats.data, categoryId],
  );
  const vertical: Vertical | null = category?.vertical ?? null;
  const typedVertical = vertical === 'LOAN' || vertical === 'INSURANCE';
  const newSchemaQ = useQuery({
    queryKey: qk.fieldSchema(categoryId),
    queryFn: () => getFieldSchema(categoryId),
    enabled: isNew && !!categoryId && typedVertical,
  });
  const schema: CategoryFieldSchema | null = isNew ? (newSchemaQ.data ?? null) : existingSchema;
  const [tab, setTab] = useState<Tab>('details');
  // choosing a category on a new product starts the typed fields from empty values (plus the category's default type code)
  useEffect(() => {
    if (!isNew || !newSchemaQ.data) return;
    const b = blankBlocks(newSchemaQ.data);
    setValue('core', b.core);
    setValue('details', b.details);
  }, [isNew, newSchemaQ.data, setValue]);
  const locked = !!product && (product.status === 'PUBLISHED' || product.status === 'ARCHIVED');
  const canWrite = can(isNew ? 'products:create' : 'products:edit') && !locked;

  const save = useAction(
    (payload: Record<string, unknown>) =>
      product ? updateProduct(product.id, payload) : createProduct(payload),
    {
      silent: true,
      success: () => (isNew ? 'Product created' : 'Product saved'),
      invalidate: [qk.products, ...(product ? [qk.product(product.id)] : [])],
      onSuccess: (p) => {
        if (isNew) nav(`/admin/products/${(p as Product).id}`, { replace: true });
      },
    },
  );

  const onSubmit = handleSubmit((values) => {
    setGeneral([]);
    if (isNew && !vertical) {
      setErrs({ categoryId: 'Select a category' });
      return;
    }
    if (typedVertical && !schema) {
      setGeneral(['The category field definitions are still loading. Try again in a moment.']);
      return;
    }
    const { payload, errors } = buildProductPayload(
      values,
      vertical,
      isNew ? 'create' : 'update',
      schema,
    );
    setErrs(errors);
    if (Object.keys(errors).length) {
      setGeneral(['Fix the highlighted fields.']);
      return;
    }
    save.mutate(payload, {
      onError: (e) => {
        const m = mapServerMessages(messagesOf(e));
        setErrs(m.fields);
        setGeneral(
          m.general.length || !Object.keys(m.fields).length
            ? m.general
            : ['Some fields were rejected by the server.'],
        );
      },
    });
  });

  const E = (p: string) => errs[p];
  const T = (
    name: Parameters<typeof register>[0],
    label: string,
    extra: {
      hint?: string;
      type?: string;
      required?: boolean;
      inputMode?: 'decimal' | 'numeric';
      placeholder?: string;
    } = {},
  ) => (
    <TextField label={label} {...register(name)} error={E(name)} disabled={!canWrite} {...extra} />
  );
  const A = (name: Parameters<typeof register>[0], label: string, hint?: string, rows = 3) => (
    <TextAreaField
      label={label}
      rows={rows}
      hint={hint}
      {...register(name)}
      error={E(name)}
      disabled={!canWrite}
    />
  );

  return (
    <>
      <PageHeader
        title={isNew ? 'New product' : product.name}
        breadcrumbs={[
          { label: 'Products', to: '/admin/products' },
          { label: isNew ? 'New' : product.name },
        ]}
        description={
          isNew
            ? 'Pick a category first; its vertical decides which detail block is required.'
            : `Slug ${product.slug} · ${product.publicId}`
        }
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_22rem] [&>*]:min-w-0">
        <FormProvider {...form}>
          <form onSubmit={onSubmit} noValidate className="space-y-5">
            {locked && (
              <Note tone="warn">
                This product is {product.status.toLowerCase()} and cannot be edited.{' '}
                {product.status === 'PUBLISHED'
                  ? 'Use Revise in the workflow panel to return it to draft.'
                  : 'Archived is terminal.'}
              </Note>
            )}
            {!!product && product.status === 'IN_REVIEW' && (
              <Note tone="warn">
                Saving an in-review product returns it to draft and cancels any scheduled publish.
              </Note>
            )}
            <ErrorList items={general} />
            {typedVertical && (
              <div
                role="tablist"
                aria-label="Product sections"
                className="flex flex-wrap gap-1 border-b border-line"
              >
                {(
                  [
                    ['details', 'Details'],
                    ...(vertical === 'LOAN'
                      ? [
                          ['fees', `Fees (${feeCount})`],
                          ['slabs', 'Rate slabs'],
                        ]
                      : []),
                    ...(vertical === 'INSURANCE' ? [['riders', `Riders (${riderCount})`]] : []),
                    ['eligibility', 'Eligibility'],
                  ] as [Tab, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    id={`tab-${k}`}
                    aria-selected={tab === k}
                    aria-controls={`panel-${k}`}
                    onClick={() => setTab(k)}
                    className={`-mb-px rounded-t-lg border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {typedVertical && vertical === 'LOAN' && (
              <div
                role="tabpanel"
                id="panel-fees"
                aria-labelledby="tab-fees"
                hidden={tab !== 'fees'}
              >
                <FeesPanel errors={errs} disabled={!canWrite} />
              </div>
            )}
            {typedVertical && vertical === 'LOAN' && (
              <div
                role="tabpanel"
                id="panel-slabs"
                aria-labelledby="tab-slabs"
                hidden={tab !== 'slabs'}
              >
                <SlabsPanel errors={errs} disabled={!canWrite} product={product} />
              </div>
            )}
            {typedVertical && vertical === 'INSURANCE' && (
              <div
                role="tabpanel"
                id="panel-riders"
                aria-labelledby="tab-riders"
                hidden={tab !== 'riders'}
              >
                <RidersPanel errors={errs} disabled={!canWrite} />
              </div>
            )}
            {typedVertical && (
              <div
                role="tabpanel"
                id="panel-eligibility"
                aria-labelledby="tab-eligibility"
                hidden={tab !== 'eligibility'}
              >
                <EligibilityPanel product={product} />
              </div>
            )}
            <div
              role={typedVertical ? 'tabpanel' : undefined}
              id="panel-details"
              aria-labelledby={typedVertical ? 'tab-details' : undefined}
              hidden={typedVertical && tab !== 'details'}
              className="space-y-5"
            >
              <Section title="Basics">
                <FormGrid>
                  {isNew ? (
                    <>
                      <SelectField
                        label="Category"
                        required
                        {...register('categoryId')}
                        error={E('categoryId')}
                        placeholder="Select a category"
                        options={(cats.data ?? [])
                          .filter((c) => c.active)
                          .map((c) => ({ value: c.id, label: `${c.name} (${c.vertical})` }))}
                        hint="Cannot be changed after creation."
                      />
                      <SelectField
                        label="Partner"
                        required
                        {...register('partnerId')}
                        error={E('partnerId')}
                        placeholder="Select a partner"
                        options={(partners.data?.items ?? []).map((p) => ({
                          value: p.id,
                          label: `${p.displayName} (${p.type}, ${p.status})`,
                        }))}
                        hint={
                          partners.error
                            ? 'Partner list unavailable for your role.'
                            : vertical === 'LOAN'
                              ? 'Needs a lender or distributor.'
                              : vertical === 'INSURANCE'
                                ? 'Needs an insurer or distributor.'
                                : 'Cannot be changed after creation.'
                        }
                      />
                    </>
                  ) : (
                    <>
                      <TextField
                        label="Category"
                        value={`${product.category.name} (${product.category.vertical})`}
                        readOnly
                        hint="Fixed after creation."
                      />
                      <TextField
                        label="Partner"
                        value={`${product.partner.displayName} (${product.partner.status})`}
                        readOnly
                        hint="Fixed after creation."
                      />
                    </>
                  )}
                  {T('name', 'Name', { required: true })}
                  {T('slug', 'Slug', {
                    hint: 'Lowercase-kebab. Leave blank on create to auto-generate.',
                  })}
                </FormGrid>
                <div className="mt-4 space-y-4">
                  {A('summary', 'Summary', 'Up to 400 characters.', 2)}
                  {A(
                    'description',
                    'Description',
                    'Plain text or markdown, up to 10,000 characters. Not rendered by the API.',
                    6,
                  )}
                  {A('benefits', 'Benefits', 'One per line (max 30).', 4)}
                  <FormGrid>
                    {T('sortOrder', 'Sort order', { inputMode: 'numeric' })}
                    {T('partnerApplyUrl', 'Partner apply URL', {
                      hint: 'https only.',
                      placeholder: 'https://…',
                    })}
                  </FormGrid>
                </div>
              </Section>

              {typedVertical &&
                !schema &&
                (newSchemaQ.error ? (
                  <ErrorList items={['Could not load the category field definitions.']} />
                ) : categoryId || !isNew ? (
                  <p role="status" className="text-sm text-muted">
                    Loading category fields…
                  </p>
                ) : null)}
              {typedVertical &&
                schema &&
                sectionsFor(schema, vertical === 'LOAN' ? 'loan' : 'insurance').map((sec) => (
                  <Section
                    key={sec.key}
                    title={sec.label}
                    hint={
                      sec.key === (vertical === 'LOAN' ? 'amount_rate' : 'cover_terms')
                        ? 'Money is entered in rupees (stored as paise), rates in percent (stored as basis points). Leave a field empty when the provider has not supplied it: customers see "not supplied", never zero. The whole block is sent on every save.'
                        : undefined
                    }
                  >
                    <SectionFields section={sec} prefix="core" errors={errs} disabled={!canWrite} />
                  </Section>
                ))}
              {typedVertical &&
                schema &&
                sectionsFor(schema, 'categoryDetails').map((sec) => (
                  <Section
                    key={sec.key}
                    title={`Category details: ${sec.label}`}
                    hint="Typed fields specific to this category. Fields marked * are required to publish."
                  >
                    <SectionFields
                      section={sec}
                      prefix="details"
                      errors={errs}
                      disabled={!canWrite}
                    />
                  </Section>
                ))}
              {isNew && !vertical && <Note>Choose a category to see its detail fields.</Note>}
              {vertical === 'OTHER' && (
                <Note>This category has no loan or insurance block; use attributes below.</Note>
              )}

              <Section
                title="Attributes"
                hint="Saving replaces ALL attributes with the list below. Keys are not validated against the category schema."
                actions={
                  canWrite && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        attrs.append({
                          key: '',
                          kind: 'text',
                          value: '',
                          unit: '',
                          source: '',
                          verifiedAt: '',
                        })
                      }
                    >
                      <Plus className="size-4" />
                      Add
                    </Button>
                  )
                }
              >
                {category && category.attributeSchema.length > 0 && (
                  <datalist id="attr-keys">
                    {category.attributeSchema.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </datalist>
                )}
                {category && category.attributeSchema.length > 0 && (
                  <p className="mb-3 text-xs text-muted">
                    Category schema keys:{' '}
                    {category.attributeSchema.map((s) => `${s.key} (${s.type})`).join(', ')}
                  </p>
                )}
                {attrs.fields.length === 0 && <p className="text-sm text-muted">No attributes.</p>}
                <div className="space-y-4">
                  {attrs.fields.map((f, i) => (
                    <fieldset key={f.id} className="rounded-xl border border-line p-3">
                      <legend className="px-1 text-xs text-muted">Attribute {i + 1}</legend>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                        <TextField
                          label="Key"
                          list="attr-keys"
                          {...register(`attributes.${i}.key`)}
                          error={E(`attributes.${i}.key`)}
                          disabled={!canWrite}
                        />
                        <SelectField
                          label="Type"
                          {...register(`attributes.${i}.kind`)}
                          disabled={!canWrite}
                          options={[
                            { value: 'text', label: 'Text' },
                            { value: 'num', label: 'Number' },
                            { value: 'bool', label: 'Yes/No' },
                          ]}
                        />
                        {attrValues?.[i]?.kind === 'bool' ? (
                          <SelectField
                            label="Value"
                            {...register(`attributes.${i}.value`)}
                            disabled={!canWrite}
                            placeholder="—"
                            options={[
                              { value: 'true', label: 'Yes' },
                              { value: 'false', label: 'No' },
                            ]}
                          />
                        ) : (
                          <TextField
                            label="Value"
                            {...register(`attributes.${i}.value`)}
                            error={E(`attributes.${i}.value`)}
                            disabled={!canWrite}
                          />
                        )}
                        <TextField
                          label="Unit"
                          {...register(`attributes.${i}.unit`)}
                          disabled={!canWrite}
                        />
                        <TextField
                          label="Source"
                          wrapperClassName="sm:col-span-2"
                          {...register(`attributes.${i}.source`)}
                          disabled={!canWrite}
                        />
                        <TextField
                          label="Verified on"
                          type="date"
                          {...register(`attributes.${i}.verifiedAt`)}
                          disabled={!canWrite}
                        />
                        {canWrite && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="self-end"
                            onClick={() => attrs.remove(i)}
                          >
                            <Trash2 className="size-4" />
                            Remove
                          </Button>
                        )}
                      </div>
                    </fieldset>
                  ))}
                </div>
                {E('attributes') && (
                  <p role="alert" className="mt-2 text-xs text-danger">
                    {E('attributes')}
                  </p>
                )}
              </Section>

              <Section
                title="Compliance and sourcing"
                hint="Required to publish: data source, fresh verification date and at least one disclaimer."
              >
                <FormGrid>
                  {T('dataSource', 'Data source', { hint: 'e.g. Partner rate card 2026-01' })}
                  {T('lastVerifiedAt', 'Last verified on', { type: 'date' })}
                </FormGrid>
                <div className="mt-4 space-y-4">
                  {A('disclaimers', 'Disclaimers', 'One per line (max 20).', 3)}
                  {A('documentsRequired', 'Documents required', 'One per line (max 40).', 3)}
                </div>
              </Section>

              <Section
                title="FAQs"
                actions={
                  canWrite && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => faqs.append({ q: '', a: '' })}
                    >
                      <Plus className="size-4" />
                      Add
                    </Button>
                  )
                }
              >
                {faqs.fields.length === 0 && <p className="text-sm text-muted">No FAQs.</p>}
                <div className="space-y-4">
                  {faqs.fields.map((f, i) => (
                    <div key={f.id} className="space-y-2 rounded-xl border border-line p-3">
                      <TextField
                        label={`Question ${i + 1}`}
                        {...register(`faqs.${i}.q`)}
                        error={E(`faqs.${i}.q`)}
                        disabled={!canWrite}
                      />
                      <TextAreaField
                        label="Answer"
                        rows={2}
                        {...register(`faqs.${i}.a`)}
                        error={E(`faqs.${i}.a`)}
                        disabled={!canWrite}
                      />
                      {canWrite && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => faqs.remove(i)}
                        >
                          <Trash2 className="size-4" />
                          Remove
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </Section>

              <Section title="SEO">
                <FormGrid>
                  {T('metaTitle', 'Meta title', { hint: 'Up to 70 characters' })}
                  {T('metaDescription', 'Meta description', { hint: 'Up to 170 characters' })}
                </FormGrid>
              </Section>
            </div>

            {canWrite && (
              <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 border-t border-line bg-surface/95 p-3 backdrop-blur">
                <Button type="button" variant="ghost" onClick={() => nav('/admin/products')}>
                  Cancel
                </Button>
                <Button type="submit" loading={save.isPending}>
                  {isNew ? 'Create draft' : 'Save changes'}
                </Button>
              </div>
            )}
          </form>
        </FormProvider>

        <aside className="space-y-5">
          {product ? (
            <>
              <WorkflowPanel product={product} />
              <PreviewCard product={product} />
              <RevisionsPanel id={product.id} />
            </>
          ) : (
            <Note>Workflow, preview and revisions appear after the draft is created.</Note>
          )}
        </aside>
      </div>
    </>
  );
}
