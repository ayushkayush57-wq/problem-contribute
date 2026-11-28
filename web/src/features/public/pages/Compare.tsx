import { useQuery } from '@tanstack/react-query';
import { Copy, Eye, Plus, Repeat, X } from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ErrorState } from '@/components/feedback/feedback';
import { Modal } from '@/components/ui/dialog';
import { Badge, EmptyState, Skeleton } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/formatting';
import { compareProducts, listProducts, pk } from '../api';
import {
  classifyRow,
  formatCell,
  groupRows,
  MAX_COMPARE,
  MIN_COMPARE,
  parseSlugs,
  setTray,
  summariseRows,
} from '../compare';
import { StaleWarning } from '../components/ProductSections';
import { CategoryArt, ProviderLogo } from '../components/ProviderLogo';
import { Seo } from '../components/Seo';
import type { Vertical } from '../types';
import { Breadcrumbs, Container, Disclosure } from '../components/ui';

function Picker({
  category,
  exclude,
  onPick,
  onClose,
  open,
}: {
  category: string | null;
  exclude: string[];
  onPick: (slug: string, name: string) => void;
  onClose: () => void;
  open: boolean;
}) {
  const [term, setTerm] = useState('');
  const q = useQuery({
    queryKey: ['public', 'picker', category, term],
    enabled: open,
    queryFn: () =>
      listProducts({
        ...(category ? { category } : {}),
        ...(term.trim() ? { q: term.trim() } : {}),
        pageSize: 20,
      }),
  });
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Choose a product"
      description={category ? 'Only products from the same category can be compared.' : undefined}
    >
      <input
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder="Search by name"
        aria-label="Search products"
        className="mb-3 h-10 w-full rounded-lg border border-line px-3 text-sm"
      />
      <ul className="max-h-80 space-y-1 overflow-y-auto">
        {q.isLoading ? (
          <li>
            <Skeleton className="h-10" />
          </li>
        ) : (
          (q.data?.items ?? [])
            .filter((p) => !exclude.includes(p.slug))
            .map((p) => (
              <li key={p.slug}>
                <button
                  type="button"
                  className="w-full rounded-lg px-3 py-2 text-left hover:bg-surface-blue"
                  onClick={() => onPick(p.slug, p.name)}
                >
                  <span className="block text-sm font-semibold">{p.name}</span>
                  <span className="text-xs text-muted">{p.provider.name}</span>
                </button>
              </li>
            ))
        )}
        {q.data && q.data.items.filter((p) => !exclude.includes(p.slug)).length === 0 && (
          <li className="p-3 text-sm text-muted">No other products available in this category.</li>
        )}
      </ul>
    </Modal>
  );
}

export default function ComparePage() {
  const [sp, setSp] = useSearchParams();
  const slugs = useMemo(() => parseSlugs(sp.get('slugs')), [sp]);
  const [diffOnly, setDiffOnly] = useState(false);
  const [picker, setPicker] = useState<{ replace: string | null } | null>(null);
  const q = useQuery({
    queryKey: pk.compare(slugs),
    queryFn: () => compareProducts(slugs),
    enabled: slugs.length >= MIN_COMPARE,
    retry: false,
  });
  const data = q.data;
  const vertical: Vertical =
    data?.vertical ?? (data?.category.endsWith('_insurance') ? 'INSURANCE' : 'LOAN');

  // keep the tray in step with a shared URL
  useEffect(() => {
    if (data)
      setTray(
        data.products.map((p) => ({
          slug: p.slug,
          name: p.name,
          category: data.category,
          provider: p.provider,
        })),
      );
  }, [data]);

  const setSlugs = (next: string[]) =>
    setSp(next.length ? { slugs: next.join(',') } : {}, { replace: true });
  const rows = data?.rows ?? [];
  const summary = summariseRows(rows);
  const shown = diffOnly ? rows.filter((r) => classifyRow(r) !== 'common') : rows;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      toast.success('Comparison link copied');
    } catch {
      toast.error('Could not copy. Copy the address bar instead.');
    }
  };

  return (
    <Container className="py-8">
      <Seo
        title="Compare products"
        description="Compare loans or insurance products side by side."
        canonical="/compare"
        robots="noindex, follow"
      />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Compare' }]} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-navy sm:text-4xl">
          Compare products
        </h1>
        {slugs.length > 0 && (
          <div className="flex gap-2">
            {slugs.length < MAX_COMPARE && data && (
              <Button variant="outline" size="sm" onClick={() => setPicker({ replace: null })}>
                <Plus className="size-4" />
                Add
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => void copy()}>
              <Copy className="size-4" />
              Copy link
            </Button>
          </div>
        )}
      </div>
      {slugs.length < MIN_COMPARE ? (
        <div className="mt-8">
          <EmptyState
            title="Pick at least two products to compare"
            body="Use the Compare button on any product card. You can compare 2 to 4 products from the same category."
            action={
              <Button asChild>
                <Link to="/products">Browse products</Link>
              </Button>
            }
          />
        </div>
      ) : q.isLoading ? (
        <div className="mt-8 space-y-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      ) : q.isError || !data ? (
        <div className="mt-8">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </div>
      ) : (
        <>
          <p className="mt-2 text-sm text-muted" aria-live="polite">
            {summary.different} differing, {summary.common} common
            {summary.missing ? `, ${summary.missing} not supplied by any` : ''}. Products are shown
            in the order selected; this is not a ranking.
          </p>
          <label className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={diffOnly}
              onChange={(e) => setDiffOnly(e.target.checked)}
              className="size-4"
            />
            <Eye className="size-4" aria-hidden />
            Show only differences
          </label>
          <div className="card-premium mt-4 overflow-x-auto p-0 hover:translate-y-0 md:overflow-visible">
            <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
              <caption className="sr-only">Product comparison</caption>
              <thead className="sticky top-16 z-20">
                <tr>
                  <th
                    scope="col"
                    className="w-40 border-b border-line bg-surface-alt p-4 text-left text-xs font-semibold uppercase tracking-wide text-muted"
                  >
                    Feature
                  </th>
                  {data.products.map((p) => (
                    <th
                      key={p.slug}
                      scope="col"
                      className="border-b border-line bg-surface-alt p-4 text-left align-top"
                    >
                      <div className="relative mb-2.5 w-fit">
                        <CategoryArt
                          categoryKey={data.category}
                          vertical={vertical}
                          className="size-16 rounded-2xl ring-1 ring-line"
                          imgClassName="p-1.5"
                        />
                        <ProviderLogo
                          name={p.provider}
                          logoUrl={p.providerLogoUrl}
                          size="sm"
                          decorative
                          className="absolute -bottom-1.5 -right-3 ring-2 ring-surface"
                        />
                      </div>
                      <Link
                        to={`/products/${p.slug}`}
                        className="u-link font-bold text-navy hover:text-brand"
                      >
                        {p.name}
                      </Link>
                      <div className="text-xs font-normal text-muted">{p.provider}</div>
                      {p.freshness?.stale && (
                        <div className="mt-1 font-normal">
                          <StaleWarning lastVerifiedAt={p.freshness.lastVerifiedAt} compact />
                        </div>
                      )}
                      <div className="mt-2 flex gap-1">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 min-h-11 rounded-full border border-line bg-surface px-3 py-1 text-xs hover:border-brand hover:bg-surface-blue"
                          onClick={() => setPicker({ replace: p.slug })}
                        >
                          <Repeat className="size-3" aria-hidden />
                          Replace
                        </button>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 min-h-11 rounded-full border border-line bg-surface px-3 py-1 text-xs hover:border-brand hover:bg-surface-blue"
                          onClick={() => setSlugs(slugs.filter((s) => s !== p.slug))}
                          aria-label={`Remove ${p.name}`}
                        >
                          <X className="size-3" aria-hidden />
                          Remove
                        </button>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={data.products.length + 1} className="p-6 text-center text-muted">
                      These products have no differing rows.
                    </td>
                  </tr>
                )}
                {groupRows(shown).map((g) => (
                  <Fragment key={g.group ?? 'ungrouped'}>
                    {g.group && (
                      <tr>
                        <th
                          scope="colgroup"
                          colSpan={data.products.length + 1}
                          className="border-b border-line bg-surface-blue p-2.5 text-left text-xs font-bold uppercase tracking-wide text-navy"
                        >
                          {g.group}
                        </th>
                      </tr>
                    )}
                    {g.rows.map((r) => {
                      const kind = classifyRow(r);
                      return (
                        <tr key={r.key} className={kind === 'different' ? 'bg-surface-gold' : ''}>
                          <th
                            scope="row"
                            className="border-b border-line p-3 text-left font-medium text-navy"
                          >
                            {r.label}
                            {kind === 'different' && (
                              <Badge tone="warning" className="ml-2">
                                Differs
                              </Badge>
                            )}
                            {kind === 'common' && (
                              <Badge tone="neutral" className="ml-2">
                                Same
                              </Badge>
                            )}
                          </th>
                          {data.products.map((p) => {
                            const c = r.cells.find((x) => x.slug === p.slug);
                            return (
                              <td key={p.slug} className="border-b border-line p-3 align-top">
                                {c && c.available ? (
                                  <span className="font-display font-bold text-navy">
                                    {formatCell(r.format, c)}
                                  </span>
                                ) : (
                                  <span className="text-muted">Not supplied</span>
                                )}
                                {c?.available && c.source && r.key.startsWith('csr') && (
                                  <div className="text-xs text-muted">Source: {c.source}</div>
                                )}
                                {c?.verifiedAt && (
                                  <div className="text-xs text-muted">
                                    Verified {formatDate(c.verifiedAt)}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-6">
            <Disclosure>
              {data.notice} {data.ranking}
            </Disclosure>
          </div>
        </>
      )}
      <Picker
        open={!!picker}
        category={data?.category ?? null}
        exclude={slugs}
        onClose={() => setPicker(null)}
        onPick={(slug) => {
          if (picker) {
            setSlugs(
              picker.replace
                ? slugs.map((s) => (s === picker.replace ? slug : s))
                : [...slugs, slug],
            );
            setPicker(null);
          }
        }}
      />
    </Container>
  );
}
