import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronRight, Info, Loader2, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  ConfirmDialog,
  FilterSelect,
  PageHeader,
  SearchBox,
  StatusBadge,
} from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { ApiError } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import {
  getCompleteness,
  getFields,
  getImpact,
  GROUPS,
  pdKey,
  revise,
  setField,
  type FieldItem,
  type FieldsResult,
  type Group,
  type Impact,
  type SourceEntry,
} from './product-data-api';

/** Tint for a percentage: operators scan the list for the red ones first. */
const tone = (pct: number) =>
  pct >= 90 ? 'bg-accent-deep' : pct >= 60 ? 'bg-brand' : pct >= 30 ? 'bg-gold' : 'bg-danger';

function Bar({ pct, className }: { pct: number; className?: string }) {
  return (
    <div
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-line', className)}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cn('h-full rounded-full transition-all duration-300', tone(pct))}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

const rupees = (paise: string) => {
  const n = Number(paise.replace(/[,\s]/g, ''));
  return Number.isFinite(n) && paise.trim() !== '' ? `₹${(n / 100).toLocaleString('en-IN')}` : '';
};

const INPUT =
  'w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink shadow-sm outline-none transition-colors focus:border-brand focus-visible:ring-2 focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:bg-surface-alt disabled:opacity-70';

type Status = 'idle' | 'saving' | 'saved' | 'error';

/**
 * One field. Saves when focus leaves the row (blur) if anything changed, so the operator just types and tabs.
 * Lives on its own draft state: saving one field never overwrites what is being typed in another, and the row is
 * never remounted, so focus and scroll position stay put.
 */
function FieldRow({
  field,
  productId,
  editable,
  isSample,
  onSave,
}: {
  field: FieldItem;
  productId: string;
  editable: boolean;
  isSample: boolean;
  onSave: (f: FieldItem, value: string | null, source: SourceEntry | undefined) => Promise<void>;
}) {
  const [value, setValue] = useState(field.value);
  const [src, setSrc] = useState<SourceEntry>(field.source ?? {});
  const [saved, setSaved] = useState({ value: field.value, src: field.source ?? {} });
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState<string | null>(null);
  const [impact, setImpact] = useState<Impact | null>(null);
  const dirty = value !== saved.value || JSON.stringify(src) !== JSON.stringify(saved.src);

  // The server value changed under us (another operator, or this row's own save): adopt it unless we are
  // mid-edit. Done during render (React's documented "adjust state on prop change" pattern), not in an effect.
  const [seen, setSeen] = useState({ value: field.value, source: field.source });
  if (seen.value !== field.value || seen.source !== field.source) {
    setSeen({ value: field.value, source: field.source });
    if (!dirty) {
      setValue(field.value);
      setSrc(field.source ?? {});
      setSaved({ value: field.value, src: field.source ?? {} });
    }
  }

  const save = async () => {
    if (!dirty || status === 'saving') return;
    setStatus('saving');
    setError(null);
    try {
      const hasSrc = src.url || src.fact || src.year || src.note;
      await onSave(field, value.trim() === '' ? null : value, hasSrc ? src : undefined);
      setSaved({ value, src });
      setStatus('saved');
      setTimeout(() => setStatus((s) => (s === 'saved' ? 'idle' : s)), 2200);
    } catch (e) {
      setStatus('error');
      setError(e instanceof ApiError ? e.message : 'Could not save');
    }
  };

  const onBlur = (e: React.FocusEvent<HTMLElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return; // still inside this row
    void save();
  };

  const next = (el: HTMLElement) => {
    const all = Array.from(document.querySelectorAll<HTMLElement>('[data-field-input]'));
    all[all.indexOf(el) + 1]?.focus();
  };

  const common = {
    'data-field-input': true,
    disabled: !editable || !field.editable,
    'aria-label': field.label,
    id: `f-${field.key}`,
  } as const;
  const single = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      next(e.currentTarget);
    }
  };
  const multi = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      next(e.currentTarget);
    }
  };

  let input: React.ReactNode;
  switch (field.type) {
    case 'textarea':
    case 'list':
    case 'intlist':
    case 'faqs':
    case 'rows':
      input = (
        <textarea
          {...common}
          rows={Math.min(8, Math.max(2, value.split('\n').length + 1))}
          className={cn(INPUT, 'py-2 leading-relaxed')}
          value={value}
          placeholder={field.example}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={multi}
        />
      );
      break;
    case 'bool':
      input = (
        <select
          {...common}
          className={cn(INPUT, 'h-11')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={single}
        >
          <option value="">Not published</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </select>
      );
      break;
    case 'enum':
      input = (
        <select
          {...common}
          className={cn(INPUT, 'h-11')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={single}
        >
          <option value="">Not published</option>
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
      break;
    case 'date':
      input = (
        <Input
          {...common}
          type="date"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={single}
        />
      );
      break;
    default:
      input = (
        <Input
          {...common}
          inputMode={['int', 'money', 'percent'].includes(field.type) ? 'numeric' : undefined}
          value={value}
          placeholder={field.example}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={single}
        />
      );
  }

  const hint =
    field.type === 'money'
      ? `whole paise (INR × 100)${rupees(value) ? ` = ${rupees(value)}` : ''}`
      : field.type === 'percent'
        ? `whole basis points (10.5% = 1050)${value && Number.isFinite(Number(value)) ? ` = ${(Number(value) / 100).toFixed(2)}%` : ''}`
        : field.type === 'list' || field.type === 'intlist'
          ? 'one item per line'
          : field.type === 'faqs'
            ? 'one “question | answer” per line'
            : field.type === 'rows'
              ? 'one “key | label | note” per line'
              : field.unit
                ? field.unit
                : '';

  const needsSource = field.regulated && value.trim() !== '';
  const showImpact = async () => {
    if (impact) return setImpact(null);
    try {
      setImpact(await getImpact(productId, field.key));
    } catch {
      toast.error('Could not load the impact');
    }
  };

  return (
    <div
      onBlur={onBlur}
      data-empty={!field.filled}
      className={cn(
        'rounded-2xl border p-4 transition-colors',
        field.scored ? 'border-line bg-surface' : 'border-dashed border-line/80 bg-surface-alt/60',
        status === 'error' && 'border-danger/50',
        field.scored && !field.filled && 'border-l-4 border-l-gold',
      )}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={`f-${field.key}`} className="text-sm font-semibold text-ink">
          {field.label}
          {field.regulated && (
            <span
              className="ml-2 align-middle text-[10px] font-bold uppercase tracking-wider text-warning"
              title="Regulated figure: needs a source"
            >
              regulated
            </span>
          )}
        </label>
        <span className="flex items-center gap-2 text-xs" aria-live="polite">
          {status === 'saving' && (
            <span className="inline-flex items-center gap-1 text-muted">
              <Loader2 className="size-3.5 animate-spin" aria-hidden /> Saving
            </span>
          )}
          {status === 'saved' && (
            <span className="inline-flex items-center gap-1 font-semibold text-success">
              <Check className="size-3.5" aria-hidden /> Saved
            </span>
          )}
          {!field.scored && <Badge tone="neutral">not scored</Badge>}
          {field.scored && field.filled && status !== 'saving' && status !== 'saved' && (
            <Check className="size-4 text-success" aria-label="filled" />
          )}
          <button
            type="button"
            onClick={showImpact}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 font-semibold text-brand hover:bg-surface-blue focus-visible:outline-2"
          >
            <Info className="size-3.5" aria-hidden /> Impact
          </button>
        </span>
      </div>
      {input}
      {hint && <p className="mt-1.5 text-xs text-muted">{hint}</p>}
      {field.note && <p className="mt-1.5 text-xs text-muted">{field.note}</p>}
      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-sm font-medium text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
        </p>
      )}
      {needsSource && (
        <div
          className={cn(
            'mt-3 grid grid-cols-1 gap-2 rounded-xl bg-surface-alt p-3 sm:grid-cols-2',
            field.sourced === false && 'ring-1 ring-warning/40',
          )}
        >
          <Input
            aria-label={`${field.label}: source URL`}
            data-field-input
            placeholder="Source URL (provider's own document)"
            value={src.url ?? ''}
            onChange={(e) => setSrc({ ...src, url: e.target.value || undefined })}
            disabled={!editable}
          />
          <Input
            aria-label={`${field.label}: fact name`}
            data-field-input
            placeholder="Fact name (e.g. Rate card, row 3)"
            value={src.fact ?? ''}
            onChange={(e) => setSrc({ ...src, fact: e.target.value || undefined })}
            disabled={!editable}
          />
          {field.needsYear && (
            <Input
              aria-label={`${field.label}: year`}
              data-field-input
              inputMode="numeric"
              placeholder="Year this figure describes"
              value={src.year ?? ''}
              onChange={(e) =>
                setSrc({ ...src, year: e.target.value ? Number(e.target.value) : undefined })
              }
              disabled={!editable}
            />
          )}
          {isSample && (
            <Input
              aria-label={`${field.label}: sample note`}
              data-field-input
              placeholder="Sample note (sample products only)"
              value={src.note ?? ''}
              onChange={(e) => setSrc({ ...src, note: e.target.value || undefined })}
              disabled={!editable}
            />
          )}
          {field.sourced === false && (
            <p className="col-span-full flex items-center gap-1.5 text-xs font-medium text-warning">
              <ShieldAlert className="size-3.5" aria-hidden /> No source recorded for this figure
              yet.
            </p>
          )}
        </div>
      )}
      {impact && (
        <div className="mt-3 rounded-xl bg-surface-blue p-3 text-sm">
          {impact.reasons.map((r) => (
            <p key={r}>{r}</p>
          ))}
          {impact.pages.map((p) => (
            <p key={p.url + p.reason}>
              <span className="font-semibold">{p.url}</span>: {p.reason}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function Editor({ id, focusKey }: { id: string; focusKey: string | null }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: pdKey.fields(id), queryFn: () => getFields(id) });
  const data: FieldsResult | undefined = q.data;
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const reviseM = useMutation({
    mutationFn: () => revise(id),
    onSuccess: async () => {
      setConfirm(false);
      toast.success('Product is now a draft and can be edited');
      await q.refetch();
      void qc.invalidateQueries({ queryKey: ['product-data', 'list'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not revise'),
  });

  const onSave = useCallback(
    async (f: FieldItem, value: string | null, source: SourceEntry | undefined) => {
      const cur = qc.getQueryData<FieldsResult>(pdKey.fields(id));
      const r = await setField(id, {
        key: f.key,
        value,
        source,
        expectedVersion: cur?.product.version,
      });
      // Merge only the saved field and the header into the cache: the other rows are never replaced, because
      // they may hold unsaved typing and must keep focus and scroll position.
      qc.setQueryData<FieldsResult>(pdKey.fields(id), (d) =>
        d
          ? {
              ...d,
              product: r.product,
              score: r.score,
              fields: d.fields.map((x) =>
                x.key === f.key ? (r.fields.find((y) => y.key === f.key) ?? x) : x,
              ),
            }
          : d,
      );
      void qc.invalidateQueries({ queryKey: ['product-data', 'list'] });
    },
    [id, qc],
  );

  useEffect(() => {
    if (!data || !focusKey) return;
    document.getElementById(`f-${focusKey}`)?.focus({ preventScroll: false });
    // only on first load of a deep link
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.product.id, focusKey]);

  const grouped = useMemo(() => {
    const m = new Map<Group, FieldItem[]>();
    for (const g of GROUPS) m.set(g, []);
    for (const f of data?.fields ?? []) if (!onlyEmpty || !f.filled) m.get(f.group)?.push(f);
    return m;
  }, [data, onlyEmpty]);

  if (q.isLoading || !data)
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (q.error)
    return <EmptyState title="Could not load this product" body={(q.error as Error).message} />;

  const { product, score } = data;
  const firstEmpty = () =>
    document
      .querySelector<HTMLElement>('[data-empty="true"] [data-field-input]:not([disabled])')
      ?.focus();

  return (
    <div>
      <Card className="mb-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-bold text-ink">{product.name}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
              {product.provider} · {product.category.name}
              <StatusBadge status={product.status} />
              {product.isSample && <Badge tone="warning">Sample</Badge>}
              <Link
                className="font-semibold text-brand hover:underline"
                to={`/admin/products/${product.id}`}
              >
                Full editor
              </Link>
            </p>
          </div>
          <div className="min-w-[10rem] text-right">
            <p
              className="font-display text-3xl font-extrabold text-ink"
              aria-label={`Completeness ${score.pct} percent`}
            >
              {score.pct}%
            </p>
            <p className="text-xs text-muted">
              {score.filled} of {score.total} scored fields
            </p>
          </div>
        </div>
        <Bar pct={score.pct} className="mt-3 h-2" />
        <div className="mt-4 flex flex-wrap gap-2">
          {GROUPS.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() =>
                document
                  .getElementById(`g-${g}`)
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              className="min-h-9 rounded-full border border-line bg-surface px-3 text-xs font-semibold text-ink hover:border-brand/40 hover:bg-surface-blue focus-visible:outline-2"
            >
              {g}{' '}
              <span
                className={cn('ml-1', score.byGroup[g].pct >= 90 ? 'text-success' : 'text-muted')}
              >
                {score.byGroup[g].pct}%
              </span>
            </button>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" onClick={firstEmpty}>
            Jump to next empty field
          </Button>
          <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium text-ink">
            <input
              type="checkbox"
              className="size-4"
              checked={onlyEmpty}
              onChange={(e) => setOnlyEmpty(e.target.checked)}
            />
            Show empty fields only
          </label>
          <span className="text-xs text-muted">
            Enter moves to the next field and saves. In long text, Ctrl+Enter does.
          </span>
        </div>
      </Card>

      {!product.editable && (
        <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 border-warning/40 bg-surface-gold p-4">
          <p className="text-sm font-medium text-ink">
            This product is <strong>{product.status}</strong>. Editing takes it off the public site
            until it is reviewed and published again.
          </p>
          <Button size="sm" variant="outline" onClick={() => setConfirm(true)}>
            Revise to edit
          </Button>
        </Card>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Revise this product?"
        body="It returns to DRAFT and is withdrawn from public pages until someone else reviews and publishes it again."
        confirmLabel="Revise"
        loading={reviseM.isPending}
        onConfirm={() => reviseM.mutate()}
      />

      <div className="space-y-8">
        {GROUPS.map((g) => {
          const fs = grouped.get(g) ?? [];
          if (!fs.length) return null;
          return (
            <section key={g} id={`g-${g}`} aria-labelledby={`h-${g}`} className="scroll-mt-24">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 id={`h-${g}`} className="font-display text-lg font-bold text-ink">
                  {g}
                </h3>
                <span className="text-xs font-semibold text-muted">
                  {score.byGroup[g].filled}/{score.byGroup[g].total} · {score.byGroup[g].pct}%
                </span>
              </div>
              <div className="space-y-3">
                {fs.map((f) => (
                  <FieldRow
                    key={f.key}
                    field={f}
                    productId={product.id}
                    editable={product.editable}
                    isSample={product.isSample}
                    onSave={onSave}
                  />
                ))}
              </div>
            </section>
          );
        })}
        {onlyEmpty && Array.from(grouped.values()).every((x) => !x.length) && (
          <EmptyState
            title="Nothing left to fill"
            body="Every field on this product has a value."
          />
        )}
      </div>
    </div>
  );
}

export default function FillInFields() {
  const [sp, setSp] = useSearchParams();
  const selected = sp.get('product');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [family, setFamily] = useState('');
  const params = { search, category, family, pageSize: 100 };
  const list = useQuery({
    queryKey: pdKey.list(params),
    queryFn: () => getCompleteness(params),
    placeholderData: (p) => p,
  });

  const open = (id: string) => {
    const n = new URLSearchParams(sp);
    n.set('product', id);
    n.delete('field');
    setSp(n, { replace: true });
  };

  return (
    <div>
      <PageHeader
        title="Fill in fields"
        description="Lowest-scoring products first. Each field saves on its own as you move away from it, with its source."
        breadcrumbs={[{ label: 'Product data' }, { label: 'Fill in fields' }]}
        actions={
          <>
            <Link to="/admin/product-data/audit">
              <Button variant="outline" size="sm">
                Data audit
              </Button>
            </Link>
            <Link to="/admin/product-data/workbook">
              <Button variant="outline" size="sm">
                Workbook
              </Button>
            </Link>
          </>
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <aside className="min-w-0">
          <Card className="mb-3 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-muted">
              Catalogue average
            </p>
            <p className="mt-1 font-display text-3xl font-extrabold text-ink">
              {list.data ? `${list.data.meta.catalogueAveragePct}%` : '…'}
            </p>
            <p className="text-xs text-muted">
              {list.data ? `${list.data.meta.productCount} products` : ''}
            </p>
            {list.data && <Bar pct={list.data.meta.catalogueAveragePct} className="mt-2" />}
          </Card>
          <div className="mb-3 grid grid-cols-1 gap-2">
            <SearchBox
              value={search}
              onChange={setSearch}
              placeholder="Search products"
              label="Search products"
            />
            <FilterSelect
              label="Family"
              value={family}
              onChange={setFamily}
              all="All"
              options={[
                { value: 'loan', label: 'Loans' },
                { value: 'insurance', label: 'Insurance' },
              ]}
            />
            <FilterSelect
              label="Category"
              value={category}
              onChange={setCategory}
              all="All categories"
              options={(list.data?.meta.categories ?? []).map((c) => ({
                value: c.key,
                label: `${c.name} (${c.averagePct}%)`,
              }))}
            />
          </div>
          <ul
            className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-1"
            aria-label="Products, lowest score first"
          >
            {list.isLoading &&
              Array.from({ length: 6 }, (_, i) => (
                <li key={i}>
                  <Skeleton className="h-16 w-full" />
                </li>
              ))}
            {list.data?.data.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => open(r.id)}
                  aria-current={selected === r.id ? 'true' : undefined}
                  className={cn(
                    'w-full rounded-xl border p-3 text-left transition-colors hover:border-brand/40 hover:bg-surface-blue focus-visible:outline-2',
                    selected === r.id ? 'border-brand bg-surface-blue' : 'border-line bg-surface',
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-semibold text-ink">
                      {r.name}
                    </span>
                    <span className="text-sm font-bold text-ink">{r.pct}%</span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                    {r.category.name} <ChevronRight className="size-3" aria-hidden /> {r.provider}
                  </span>
                  <Bar pct={r.pct} className="mt-2" />
                </button>
              </li>
            ))}
            {list.data && !list.data.data.length && (
              <li className="p-3 text-sm text-muted">No products match.</li>
            )}
          </ul>
        </aside>
        <main className="min-w-0">
          {selected ? (
            <Editor key={selected} id={selected} focusKey={sp.get('field')} />
          ) : (
            <EmptyState
              title="Pick a product"
              body="Choose a product on the left. The ones furthest from complete are at the top."
            />
          )}
        </main>
      </div>
    </div>
  );
}
