import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  DataTable,
  FilterSelect,
  PageHeader,
  Pagination,
  SearchBox,
  type Column,
} from '@/components/admin/kit';
import { Modal } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge, Card, Input } from '@/components/ui/primitives';
import { ApiError, http } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';

const P = '/admin/seo';
const clean = (o: object) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined));
const err = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');

interface Meta {
  total: number;
  page: number;
  pageSize: number;
  [k: string]: unknown;
}
function useList<T>(key: string, url: string, params: object = {}) {
  return useQuery({
    queryKey: ['seo', key, params],
    queryFn: async () =>
      (await http.get<{ data: T[]; meta?: Meta }>(`${P}${url}`, { params: clean(params) })).data,
    placeholderData: (p) => p,
  });
}
function useAct<V = void>(
  url: (v: V) => string,
  onDone?: (r: unknown) => void,
  body?: (v: V) => object | undefined,
  method: 'post' | 'delete' = 'post',
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: V) =>
      (await http.request({ method, url: `${P}${url(v)}`, data: body?.(v) })).data?.data,
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['seo'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'today'] });
      onDone?.(r);
    },
    onError: (e) => toast.error(err(e)),
  });
}
async function download(path: string, name: string, params: object = {}) {
  const r = await http.get<Blob>(`${P}${path}`, { params: clean(params), responseType: 'blob' });
  const url = URL.createObjectURL(r.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
const SEV = { critical: 'danger', warning: 'warning', info: 'neutral' } as const;
const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN') : 'never');

// ───────────────────────────── Overview ─────────────────────────────
interface Overview {
  pages: number;
  crawled: number;
  openIssues: { critical: number; warning: number; info: number };
  movedThisWeek: { newIssues: number; resolved: number };
  openAlerts: number;
  pagesServedAsEmptyShell: number;
  scheduler: string;
  crawlBase: string;
  integrations: {
    searchConsole: { configured: boolean; note: string };
    pageSpeed: { configured: boolean; note: string };
  };
}
export function SeoOverview() {
  const q = useQuery({
    queryKey: ['seo', 'overview'],
    queryFn: async () => (await http.get<{ data: Overview }>(`${P}/overview`)).data.data,
  });
  const { can } = useAuth();
  const crawl = useAct<void>(
    () => '/jobs/site_crawl/run',
    () => toast.success('Crawl finished'),
  );
  const o = q.data;
  const stat = (label: string, v: number | string, tone?: string) => (
    <Card className="p-4">
      <p className={`font-display text-3xl font-extrabold ${tone ?? 'text-ink'}`}>{v}</p>
      <p className="mt-1 text-sm text-muted">{label}</p>
    </Card>
  );
  return (
    <div>
      <PageHeader
        title="SEO overview"
        description="What a search engine sees when it fetches your pages: the raw server response, before any JavaScript runs."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => download('/report.csv', 'seo-open-issues.csv')}
            >
              <Download className="size-4" aria-hidden /> Report (CSV)
            </Button>
            {can('seo:run') && (
              <Button size="sm" loading={crawl.isPending} onClick={() => crawl.mutate()}>
                Crawl now
              </Button>
            )}
          </>
        }
      />
      {o && (
        <>
          {o.pagesServedAsEmptyShell > 0 && (
            <Card
              className="mb-5 border-danger/40 bg-surface-gold p-4 text-sm text-ink"
              role="alert"
            >
              <strong>
                {o.pagesServedAsEmptyShell} pages are served to crawlers as an empty shell.
              </strong>{' '}
              Their content only appears after JavaScript runs, so search engines cannot read it.
              The site must serve prerendered HTML (see the deployment notes) before the other
              findings matter.
            </Card>
          )}
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {stat('Pages registered', o.pages)}
            {stat('Pages crawled', o.crawled)}
            {stat(
              'Critical issues',
              o.openIssues.critical,
              o.openIssues.critical ? 'text-danger' : undefined,
            )}
            {stat('Warnings', o.openIssues.warning)}
            {stat('New this week', o.movedThisWeek.newIssues)}
            {stat('Resolved this week', o.movedThisWeek.resolved)}
            {stat('Open alerts', o.openAlerts)}
            {stat('Scheduler', o.scheduler)}
          </div>
          <Card className="p-4 text-sm">
            <p className="mb-2 font-semibold text-ink">Integrations</p>
            <p>
              <Badge tone={o.integrations.searchConsole.configured ? 'success' : 'warning'}>
                Search Console{' '}
                {o.integrations.searchConsole.configured ? 'connected' : 'not connected'}
              </Badge>{' '}
              <span className="text-muted">{o.integrations.searchConsole.note}</span>
            </p>
            <p className="mt-2">
              <Badge tone={o.integrations.pageSpeed.configured ? 'success' : 'neutral'}>
                PageSpeed {o.integrations.pageSpeed.configured ? 'key set' : 'no key'}
              </Badge>{' '}
              <span className="text-muted">{o.integrations.pageSpeed.note}</span>
            </p>
            <p className="mt-2 text-muted">Crawling: {o.crawlBase}</p>
          </Card>
        </>
      )}
    </div>
  );
}

// ───────────────────────────── Pages (register) ─────────────────────────────
interface PageRow {
  id: string;
  url: string;
  entityType: string;
  priority: number;
  source: string;
  lastCrawledAt: string | null;
  status: number | null;
  title: string | null;
  words: number | null;
  emptyShell: boolean;
  ms: number | null;
  fetchError: string | null;
  issues: { critical: number; warning: number };
}
export function SeoPages() {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');
  const [page, setPage] = useState(1);
  const q = useList<PageRow>('pages', '/pages', { search, entityType, page, pageSize: 50 });
  const sync = useAct<void>(
    () => '/pages/sync',
    (r) => toast.success(`Register now holds ${(r as { total: number }).total} pages`),
  );
  const [newUrl, setNewUrl] = useState('');
  const add = useAct<string>(
    () => '/pages',
    () => setNewUrl(''),
    (u) => ({ url: u }),
  );
  const crawl = useAct<string>(
    () => '/crawl',
    () => toast.success('Recrawled'),
    (u) => ({ urls: [u] }),
  );
  const cols: Column<PageRow>[] = [
    {
      key: 'u',
      header: 'URL',
      cell: (r) => <span className="font-semibold text-ink">{r.url}</span>,
    },
    { key: 't', header: 'Type', cell: (r) => <Badge tone="neutral">{r.entityType}</Badge> },
    {
      key: 's',
      header: 'Crawled as',
      cell: (r) =>
        r.fetchError ? (
          <Badge tone="warning">fetch failed</Badge>
        ) : r.emptyShell ? (
          <Badge tone="danger">empty shell</Badge>
        ) : r.status ? (
          <Badge tone={r.status < 300 ? 'success' : 'warning'}>{r.status}</Badge>
        ) : (
          '—'
        ),
    },
    { key: 'ti', header: 'Title', cell: (r) => <span className="text-xs">{r.title ?? '—'}</span> },
    { key: 'w', header: 'Words', cell: (r) => r.words ?? '—' },
    {
      key: 'i',
      header: 'Issues',
      cell: (r) =>
        r.issues.critical || r.issues.warning ? (
          <span className="text-xs">
            {r.issues.critical > 0 && <Badge tone="danger">{r.issues.critical} critical</Badge>}{' '}
            {r.issues.warning > 0 && <Badge tone="warning">{r.issues.warning} warnings</Badge>}
          </span>
        ) : (
          <span className="text-xs text-muted">none</span>
        ),
    },
    {
      key: 'c',
      header: 'Last crawl',
      cell: (r) => <span className="text-xs">{when(r.lastCrawledAt)}</span>,
    },
    {
      key: 'a',
      header: '',
      cell: (r) =>
        can('seo:run') && (
          <Button size="sm" variant="outline" onClick={() => crawl.mutate(r.url)}>
            Recrawl
          </Button>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Pages"
        description="Every URL the site owns, with what the crawler last saw. Recrawl one after you edit it."
        actions={
          can('seo:run') && (
            <Button
              size="sm"
              variant="outline"
              loading={sync.isPending}
              onClick={() => sync.mutate()}
            >
              Sync from sitemap
            </Button>
          )
        }
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search URLs"
          label="Search URLs"
        />
        <FilterSelect
          label="Type"
          value={entityType}
          onChange={(v) => {
            setEntityType(v);
            setPage(1);
          }}
          all="All"
          options={['product', 'category', 'lender', 'city', 'content', 'hub', 'other'].map(
            (v) => ({ value: v, label: v }),
          )}
        />
        {can('seo:manage') && (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (newUrl.startsWith('/')) add.mutate(newUrl);
            }}
          >
            <label className="grid flex-1 gap-1 text-xs font-semibold text-muted">
              Register a URL
              <Input
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="/path"
              />
            </label>
            <Button type="submit" size="sm" disabled={!newUrl.startsWith('/')}>
              Add
            </Button>
          </form>
        )}
      </div>
      <DataTable
        caption="Registered pages"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No pages yet. Use Sync from sitemap."
      />
      {q.data?.meta && (
        <Pagination
          page={page}
          pageSize={q.data.meta.pageSize}
          total={q.data.meta.total}
          onPage={setPage}
        />
      )}
    </div>
  );
}

// ───────────────────────────── Issues ─────────────────────────────
interface Issue {
  id: string;
  url: string;
  code: string;
  label: string;
  severity: 'critical' | 'warning' | 'info';
  detail: string;
  firstSeenAt: string;
  dismissedReason: string | null;
}
export function SeoIssues() {
  const { can } = useAuth();
  const [severity, setSeverity] = useState('');
  const [state, setState] = useState('open');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [dismiss, setDismiss] = useState<Issue | null>(null);
  const [reason, setReason] = useState('');
  const q = useList<Issue>('issues', '/issues', { severity, state, search, page, pageSize: 50 });
  const act = useAct<Issue>(
    (i) => `/issues/${i.id}/dismiss`,
    () => {
      setDismiss(null);
      setReason('');
    },
    () => ({ reason }),
  );
  const summary = (q.data?.meta?.summary ?? []) as {
    code: string;
    label: string;
    severity: string;
    count: number;
  }[];
  const cols: Column<Issue>[] = [
    {
      key: 's',
      header: 'Severity',
      cell: (r) => <Badge tone={SEV[r.severity]}>{r.severity}</Badge>,
    },
    {
      key: 'l',
      header: 'Issue',
      cell: (r) => (
        <span>
          <span className="font-semibold text-ink">{r.label}</span>
          <span className="block text-xs text-muted">{r.detail}</span>
        </span>
      ),
    },
    { key: 'u', header: 'Page', cell: (r) => r.url },
    {
      key: 'f',
      header: 'First seen',
      cell: (r) => <span className="text-xs">{when(r.firstSeenAt)}</span>,
    },
    {
      key: 'a',
      header: '',
      cell: (r) =>
        can('seo:manage') && state === 'open' ? (
          <Button size="sm" variant="outline" onClick={() => setDismiss(r)}>
            Dismiss
          </Button>
        ) : (
          <span className="text-xs text-muted">{r.dismissedReason}</span>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Issues"
        description="What the crawl found, one row per page and problem. A page that could not be fetched is reported as a crawl problem, never as a content verdict."
      />
      {summary.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {summary.map((s) => (
            <Badge key={s.code} tone={SEV[s.severity as keyof typeof SEV]}>
              {s.label}: {s.count}
            </Badge>
          ))}
        </div>
      )}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Filter by URL"
          label="Filter by URL"
        />
        <FilterSelect
          label="Severity"
          value={severity}
          onChange={(v) => {
            setSeverity(v);
            setPage(1);
          }}
          all="All"
          options={['critical', 'warning', 'info'].map((v) => ({ value: v, label: v }))}
        />
        <FilterSelect
          label="State"
          value={state}
          onChange={(v) => {
            setState(v);
            setPage(1);
          }}
          all="Open"
          options={[
            { value: 'resolved', label: 'Resolved' },
            { value: 'dismissed', label: 'Dismissed' },
          ]}
        />
      </div>
      <DataTable
        caption="SEO issues"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No issues. Either the pages are healthy or nothing has been crawled yet."
      />
      {q.data?.meta && (
        <Pagination
          page={page}
          pageSize={q.data.meta.pageSize}
          total={q.data.meta.total}
          onPage={setPage}
        />
      )}
      <Modal
        open={!!dismiss}
        onOpenChange={(o) => !o && setDismiss(null)}
        title="Dismiss this issue"
      >
        {dismiss && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim().length >= 5) act.mutate(dismiss);
            }}
          >
            <p className="text-sm">
              {dismiss.label} on <strong>{dismiss.url}</strong>
            </p>
            <label className="grid gap-1 text-sm font-medium text-ink">
              Why is this acceptable?
              <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
            </label>
            <Button type="submit" loading={act.isPending} disabled={reason.trim().length < 5}>
              Dismiss
            </Button>
          </form>
        )}
      </Modal>
    </div>
  );
}

// ───────────────────────────── Broken links ─────────────────────────────
interface Broken {
  url: string;
  status: number | null;
  linkedFrom: string[];
  redirectedTo: string | null;
}
export function SeoBrokenLinks() {
  const { can } = useAuth();
  const q = useList<Broken>('broken', '/broken-links');
  const [to, setTo] = useState<Record<string, string>>({});
  const act = useAct<Broken>(
    () => '/broken-links/redirect',
    () => toast.success('Redirect created'),
    (b) => ({ from: b.url, to: to[b.url] }),
  );
  const cols: Column<Broken>[] = [
    {
      key: 'u',
      header: 'Broken URL',
      cell: (r) => <span className="font-semibold text-ink">{r.url}</span>,
    },
    { key: 's', header: 'Status', cell: (r) => <Badge tone="danger">{r.status}</Badge> },
    {
      key: 'f',
      header: 'Linked from',
      cell: (r) => <span className="text-xs">{r.linkedFrom.join(', ') || '—'}</span>,
    },
    {
      key: 'a',
      header: 'Redirect to',
      cell: (r) =>
        r.redirectedTo ? (
          <Badge tone="success">→ {r.redirectedTo}</Badge>
        ) : can('seo:manage') ? (
          <span className="flex gap-2">
            <Input
              aria-label={`Redirect ${r.url} to`}
              placeholder="/new-path"
              value={to[r.url] ?? ''}
              onChange={(e) => setTo({ ...to, [r.url]: e.target.value })}
            />
            <Button
              size="sm"
              disabled={!(to[r.url] ?? '').startsWith('/')}
              onClick={() => act.mutate(r)}
            >
              Create
            </Button>
          </span>
        ) : null,
    },
  ];
  return (
    <div>
      <PageHeader
        title="Broken links"
        description="Internal links that lead to a page that does not exist. Fix the link, or create a permanent redirect in one step."
      />
      <DataTable
        caption="Broken internal links"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.url}
        empty="No broken internal links found in the last crawl."
      />
    </div>
  );
}

// ───────────────────────────── Suggestions (meta writer + links) ─────────────────────────────
interface Sug {
  id: string;
  kind: string;
  targetUrl: string | null;
  current: string | null;
  proposed: string;
  reason: string;
  status: string;
}
export function SeoSuggestions() {
  const { can } = useAuth();
  const [status, setStatus] = useState('PENDING');
  const q = useList<Sug>('sug', '/suggestions', { status, pageSize: 100 });
  const meta = useAct<void>(
    () => '/suggestions/meta',
    (r) => toast.success(`${(r as { created: number }).created} proposals created`),
  );
  const links = useAct<void>(
    () => '/suggestions/links',
    (r) => toast.success(`${(r as { created: number }).created} link proposals created`),
  );
  const decide = useAct<{ id: string; d: 'apply' | 'reject' }>(
    (v) => `/suggestions/${v.id}/decision`,
    undefined,
    (v) => ({ decision: v.d }),
  );
  const cols: Column<Sug>[] = [
    {
      key: 'k',
      header: 'Kind',
      cell: (r) => <Badge tone="neutral">{r.kind.replace('_', ' ')}</Badge>,
    },
    { key: 'u', header: 'Page', cell: (r) => r.targetUrl },
    {
      key: 'c',
      header: 'Now',
      cell: (r) => <span className="text-xs text-muted">{r.current ?? 'none'}</span>,
    },
    {
      key: 'p',
      header: 'Proposed',
      cell: (r) => (
        <span className="text-sm font-medium text-ink">
          {r.proposed}
          <span className="block text-xs font-normal text-muted">{r.reason}</span>
        </span>
      ),
    },
    {
      key: 'a',
      header: '',
      cell: (r) =>
        r.status === 'PENDING' && can('seo:manage') ? (
          <span className="flex gap-2">
            <Button size="sm" onClick={() => decide.mutate({ id: r.id, d: 'apply' })}>
              Accept
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => decide.mutate({ id: r.id, d: 'reject' })}
            >
              Reject
            </Button>
          </span>
        ) : (
          <Badge tone="neutral">{r.status.toLowerCase()}</Badge>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Suggestions"
        description="Proposed titles, descriptions and internal links, drawn only from text already on the page. Nothing changes until a person accepts it."
        actions={
          can('seo:run') && (
            <>
              <Button
                size="sm"
                variant="outline"
                loading={meta.isPending}
                onClick={() => meta.mutate()}
              >
                Propose meta
              </Button>
              <Button
                size="sm"
                variant="outline"
                loading={links.isPending}
                onClick={() => links.mutate()}
              >
                Propose links
              </Button>
            </>
          )
        }
      />
      <div className="mb-4 max-w-xs">
        <FilterSelect
          label="Status"
          value={status}
          onChange={setStatus}
          all="Pending"
          options={[
            { value: 'APPLIED', label: 'Applied' },
            { value: 'REJECTED', label: 'Rejected' },
          ]}
        />
      </div>
      <DataTable
        caption="Suggestions"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No suggestions. Use Propose meta or Propose links."
      />
    </div>
  );
}

// ───────────────────────────── Gaps ─────────────────────────────
interface Gap {
  url: string;
  entity: string;
  gap: string;
  fixable: boolean;
}
export function SeoGaps() {
  const q = useQuery({
    queryKey: ['seo', 'gaps'],
    queryFn: async () => (await http.get<{ data: Gap[] }>(`${P}/gaps`)).data.data,
  });
  const cols: Column<Gap>[] = [
    {
      key: 'u',
      header: 'Page',
      cell: (r) => <span className="font-semibold text-ink">{r.url}</span>,
    },
    { key: 'e', header: 'Kind', cell: (r) => <Badge tone="neutral">{r.entity}</Badge> },
    { key: 'g', header: 'Gap', cell: (r) => r.gap },
    {
      key: 'f',
      header: 'Proposal',
      cell: (r) =>
        r.fixable ? (
          <span className="text-xs text-success">can be proposed</span>
        ) : (
          <span className="text-xs text-muted">needs writing</span>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Gaps"
        description="What each page is missing: titles, descriptions, body, FAQs, internal links, and pages nothing links to."
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => download('/gaps/sheet', 'seo-gaps.xlsx')}
          >
            <Download className="size-4" aria-hidden /> Gap sheet
          </Button>
        }
      />
      <DataTable
        caption="Content gaps"
        columns={cols}
        rows={q.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.url + r.gap}
        empty="No gaps found."
      />
    </div>
  );
}

// ───────────────────────────── Content sheet ─────────────────────────────
interface SheetDiff {
  slug: string;
  field: string;
  before: string | null;
  after: string;
  allowed: boolean;
  reason?: string;
}
export function SeoContentSheet() {
  const [file, setFile] = useState<File | null>(null);
  const [res, setRes] = useState<{
    diffs: SheetDiff[];
    errors: { slug: string; problem: string }[];
    applied: number;
  } | null>(null);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const send = useMutation({
    mutationFn: async (accept: string[]) => {
      const fd = new FormData();
      fd.append('file', file!);
      if (accept.length) fd.append('accept', accept.join(','));
      return (await http.post<{ data: NonNullable<typeof res> }>(`${P}/content-sheet/import`, fd))
        .data.data;
    },
    onSuccess: (r) => {
      setRes(r);
      if (r.applied) toast.success(`Applied ${r.applied} pages`);
    },
    onError: (e) => toast.error(err(e)),
  });
  const slugs = [...new Set((res?.diffs ?? []).filter((d) => d.allowed).map((d) => d.slug))];
  return (
    <div>
      <PageHeader
        title="Content sheet"
        description="Export every page's copy, edit it in a spreadsheet, and import it back. You see a diff and accept row by row. Body edits are only accepted on drafts; meta fields on any page."
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => download('/content-sheet', 'seo-content.xlsx')}
          >
            <Download className="size-4" aria-hidden /> Export
          </Button>
        }
      />
      <Card className="p-5">
        <input
          type="file"
          accept=".xlsx"
          aria-label="Content sheet file"
          className="mb-3 block text-sm"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setRes(null);
            setAccepted(new Set());
          }}
        />
        <Button
          variant="outline"
          disabled={!file}
          loading={send.isPending}
          onClick={() => send.mutate([])}
        >
          Show diff (writes nothing)
        </Button>
      </Card>
      {res && (
        <Card className="mt-5 p-5">
          {res.errors.map((e) => (
            <p key={e.slug} className="text-sm text-danger">
              {e.slug}: {e.problem}
            </p>
          ))}
          {res.diffs.length === 0 && <p className="text-sm text-muted">No differences.</p>}
          <ul className="space-y-3">
            {slugs
              .concat(
                [...new Set(res.diffs.filter((d) => !d.allowed).map((d) => d.slug))].filter(
                  (s) => !slugs.includes(s),
                ),
              )
              .map((slug) => (
                <li key={slug} className="rounded-xl border border-line p-3">
                  <label className="flex items-center gap-2 font-semibold text-ink">
                    <input
                      type="checkbox"
                      className="size-4"
                      disabled={!slugs.includes(slug)}
                      checked={accepted.has(slug)}
                      onChange={(e) => {
                        const n = new Set(accepted);
                        if (e.target.checked) n.add(slug);
                        else n.delete(slug);
                        setAccepted(n);
                      }}
                    />
                    {slug}
                  </label>
                  {res.diffs
                    .filter((d) => d.slug === slug)
                    .map((d) => (
                      <div key={d.field} className="mt-2 text-sm">
                        <span className="font-medium">{d.field}</span>
                        {!d.allowed && (
                          <Badge tone="warning" className="ml-2">
                            {d.reason}
                          </Badge>
                        )}
                        <p className="whitespace-pre-wrap text-muted line-through">
                          {d.before ?? 'empty'}
                        </p>
                        <p className="whitespace-pre-wrap text-ink">{d.after}</p>
                      </div>
                    ))}
                </li>
              ))}
          </ul>
          {accepted.size > 0 && (
            <Button
              className="mt-4"
              loading={send.isPending}
              onClick={() => send.mutate([...accepted])}
            >
              Apply {accepted.size} accepted
            </Button>
          )}
        </Card>
      )}
    </div>
  );
}

// ───────────────────────────── Keywords ─────────────────────────────
interface Kw {
  id: string;
  term: string;
  pageUrl: string;
  isFocus: boolean;
  crawled: boolean;
  inTitle: boolean | null;
  inH1: boolean | null;
  inDescription: boolean | null;
}
const tick = (v: boolean | null) =>
  v === null ? '—' : v ? <Badge tone="success">yes</Badge> : <Badge tone="danger">no</Badge>;
export function SeoKeywords() {
  const { can } = useAuth();
  const q = useList<Kw>('kw', '/keywords');
  const [term, setTerm] = useState('');
  const [pageUrl, setPageUrl] = useState('');
  const add = useAct<void>(
    () => '/keywords',
    () => {
      setTerm('');
      setPageUrl('');
    },
    () => ({ term, ...(pageUrl ? { pageUrl } : {}), isFocus: !!pageUrl }),
  );
  const del = useAct<string>((id) => `/keywords/${id}`, undefined, undefined, 'delete');
  const research = (q.data?.meta?.research ?? null) as { note: string } | null;
  const cols: Column<Kw>[] = [
    {
      key: 't',
      header: 'Keyword',
      cell: (r) => <span className="font-semibold text-ink">{r.term}</span>,
    },
    {
      key: 'p',
      header: 'Assigned page',
      cell: (r) => r.pageUrl || <span className="text-muted">none</span>,
    },
    { key: 'a', header: 'In title', cell: (r) => tick(r.crawled ? r.inTitle : null) },
    { key: 'b', header: 'In H1', cell: (r) => tick(r.crawled ? r.inH1 : null) },
    { key: 'c', header: 'In description', cell: (r) => tick(r.crawled ? r.inDescription : null) },
    {
      key: 'd',
      header: '',
      cell: (r) =>
        can('seo:manage') && (
          <Button size="sm" variant="outline" onClick={() => del.mutate(r.id)}>
            Remove
          </Button>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Keywords"
        description="Assign a focus keyword to a page and check that the page actually uses it where search engines look."
      />
      {research && (
        <Card className="mb-4 border-warning/40 bg-surface-gold p-3 text-sm text-ink">
          {research.note}
        </Card>
      )}
      {can('seo:manage') && (
        <form
          className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (term.trim().length >= 2) add.mutate();
          }}
        >
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Keyword
            <Input value={term} onChange={(e) => setTerm(e.target.value)} />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Assign to page (optional)
            <Input
              value={pageUrl}
              onChange={(e) => setPageUrl(e.target.value)}
              placeholder="/category/personal_loan"
            />
          </label>
          <Button type="submit" className="self-end" disabled={term.trim().length < 2}>
            Add
          </Button>
        </form>
      )}
      <DataTable
        caption="Keywords"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No keywords yet."
      />
    </div>
  );
}

// ───────────────────────────── Competitors ─────────────────────────────
interface Comp {
  id: string;
  topic: string;
  url: string;
  ourUrl: string | null;
  title: string | null;
  h1: string | null;
  wordCount: number | null;
  ourWords: number | null;
  wordGap: number | null;
  lastFetchedAt: string | null;
  error: string | null;
}
export function SeoCompetitors() {
  const { can } = useAuth();
  const q = useList<Comp>('comp', '/competitors');
  const [f, setF] = useState({ topic: '', url: '', ourUrl: '' });
  const add = useAct<void>(
    () => '/competitors',
    () => setF({ topic: '', url: '', ourUrl: '' }),
    () => ({ topic: f.topic, url: f.url, ...(f.ourUrl ? { ourUrl: f.ourUrl } : {}) }),
  );
  const del = useAct<string>((id) => `/competitors/${id}`, undefined, undefined, 'delete');
  const refresh = useAct<void>(
    () => '/jobs/competitor_refresh/run',
    () => toast.success('Refreshed'),
  );
  const cols: Column<Comp>[] = [
    {
      key: 't',
      header: 'Topic',
      cell: (r) => <span className="font-semibold text-ink">{r.topic}</span>,
    },
    {
      key: 'u',
      header: 'Competitor page',
      cell: (r) => (
        <span className="text-xs">
          {r.url}
          <span className="block text-muted">{r.title ?? ''}</span>
        </span>
      ),
    },
    { key: 'w', header: 'Their words', cell: (r) => r.wordCount ?? '—' },
    {
      key: 'o',
      header: 'Ours',
      cell: (r) => (r.ourUrl ? `${r.ourUrl} (${r.ourWords ?? '—'} words)` : '—'),
    },
    {
      key: 'g',
      header: 'Gap',
      cell: (r) =>
        r.wordGap === null ? (
          '—'
        ) : r.wordGap > 0 ? (
          <Badge tone="warning">they have {r.wordGap} more</Badge>
        ) : (
          <Badge tone="success">we have {-r.wordGap} more</Badge>
        ),
    },
    {
      key: 'e',
      header: 'Fetched',
      cell: (r) =>
        r.error ? (
          <Badge tone="warning">{r.error}</Badge>
        ) : (
          <span className="text-xs">{when(r.lastFetchedAt)}</span>
        ),
    },
    {
      key: 'd',
      header: '',
      cell: (r) =>
        can('seo:manage') && (
          <Button size="sm" variant="outline" onClick={() => del.mutate(r.id)}>
            Remove
          </Button>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Competitors"
        description="Named competitor pages, re-fetched weekly, set against ours. Measures length and headings only."
        actions={
          can('seo:run') && (
            <Button
              size="sm"
              variant="outline"
              loading={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              Refresh now
            </Button>
          )
        }
      />
      {can('seo:manage') && (
        <form
          className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Topic
            <Input value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Their URL
            <Input
              value={f.url}
              onChange={(e) => setF({ ...f, url: e.target.value })}
              placeholder="https://"
            />
          </label>
          <label className="grid gap-1 text-xs font-semibold text-muted">
            Our page
            <Input
              value={f.ourUrl}
              onChange={(e) => setF({ ...f, ourUrl: e.target.value })}
              placeholder="/category/..."
            />
          </label>
          <Button
            type="submit"
            className="self-end"
            disabled={!f.topic || !f.url.startsWith('http')}
          >
            Add
          </Button>
        </form>
      )}
      <DataTable
        caption="Competitors"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No competitors tracked."
      />
    </div>
  );
}

// ───────────────────────────── PageSpeed ─────────────────────────────
interface Ps {
  id: string;
  template: string;
  url: string;
  strategy: string;
  perfScore: number | null;
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
  error: string | null;
  fetchedAt: string;
}
export function SeoPageSpeed() {
  const { can } = useAuth();
  const q = useList<Ps>('ps', '/pagespeed');
  const run = useAct<void>(
    () => '/jobs/pagespeed/run',
    () => toast.success('Measured'),
  );
  const cols: Column<Ps>[] = [
    {
      key: 't',
      header: 'Template',
      cell: (r) => (
        <span className="font-semibold text-ink">
          {r.template}
          <span className="block text-xs font-normal text-muted">{r.url}</span>
        </span>
      ),
    },
    {
      key: 's',
      header: 'Score',
      cell: (r) => (r.error ? <Badge tone="warning">{r.error}</Badge> : r.perfScore),
    },
    {
      key: 'l',
      header: 'LCP',
      cell: (r) => (r.lcpMs === null ? '—' : `${(r.lcpMs / 1000).toFixed(1)} s`),
    },
    { key: 'c', header: 'CLS', cell: (r) => r.cls ?? '—' },
    { key: 'b', header: 'TBT', cell: (r) => (r.tbtMs === null ? '—' : `${r.tbtMs} ms`) },
    {
      key: 'f',
      header: 'Measured',
      cell: (r) => <span className="text-xs">{when(r.fetchedAt)}</span>,
    },
  ];
  return (
    <div>
      <PageHeader
        title="PageSpeed"
        description="Lab measurements for one page of each template, weekly. A failed measurement is shown as a failure, never as a number."
        actions={
          can('seo:run') && (
            <Button
              size="sm"
              variant="outline"
              loading={run.isPending}
              onClick={() => run.mutate()}
            >
              Measure now
            </Button>
          )
        }
      />
      <DataTable
        caption="PageSpeed history"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="Nothing measured yet."
      />
    </div>
  );
}

// ───────────────────────────── Alerts + annotations ─────────────────────────────
interface Alert {
  id: string;
  code: string;
  detail: string;
  createdAt: string;
}
interface Annot {
  id: string;
  at: string;
  note: string;
}
export function SeoAlerts() {
  const { can } = useAuth();
  const q = useList<Alert>('alerts', '/alerts');
  const an = useList<Annot>('annot', '/annotations');
  const [dis, setDis] = useState<Alert | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const dismiss = useAct<Alert>(
    (a) => `/alerts/${a.id}/dismiss`,
    () => {
      setDis(null);
      setReason('');
    },
    () => ({ reason }),
  );
  const add = useAct<void>(
    () => '/annotations',
    () => setNote(''),
    () => ({ note }),
  );
  const cols: Column<Alert>[] = [
    {
      key: 'c',
      header: 'Alert',
      cell: (r) => <Badge tone="danger">{r.code.replace(/_/g, ' ')}</Badge>,
    },
    { key: 'd', header: 'Detail', cell: (r) => r.detail },
    {
      key: 'w',
      header: 'Raised',
      cell: (r) => <span className="text-xs">{when(r.createdAt)}</span>,
    },
    {
      key: 'a',
      header: '',
      cell: (r) =>
        can('seo:manage') && (
          <Button size="sm" variant="outline" onClick={() => setDis(r)}>
            Dismiss
          </Button>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Alerts"
        description="Regressions found by the daily checks. Add a note on the timeline when something changes, so a traffic move can be explained later."
      />
      <DataTable
        caption="Open alerts"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.id}
        empty="No open alerts."
      />
      <h2 className="mb-2 mt-8 font-display text-lg font-bold text-ink">Timeline notes</h2>
      {can('seo:manage') && (
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (note.trim().length >= 3) add.mutate();
          }}
        >
          <Input
            aria-label="Timeline note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Switched to prerendered pages"
          />
          <Button type="submit" disabled={note.trim().length < 3}>
            Add note
          </Button>
        </form>
      )}
      <ul className="space-y-1 text-sm">
        {an.data?.data.map((a) => (
          <li key={a.id}>
            <span className="text-muted">{when(a.at)}</span> {a.note}
          </li>
        ))}
      </ul>
      <Modal open={!!dis} onOpenChange={(o) => !o && setDis(null)} title="Dismiss alert">
        {dis && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim().length >= 5) dismiss.mutate(dis);
            }}
          >
            <p className="text-sm">{dis.detail}</p>
            <label className="grid gap-1 text-sm font-medium text-ink">
              Reason
              <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
            </label>
            <Button type="submit" loading={dismiss.isPending} disabled={reason.trim().length < 5}>
              Dismiss
            </Button>
          </form>
        )}
      </Modal>
    </div>
  );
}

// ───────────────────────────── Quoted figures ─────────────────────────────
interface FigRow {
  store: string;
  label: string;
  field: string;
  name: string;
  stored: string;
  live: string | null;
  stale: boolean;
  unknown: boolean;
}
export function SeoFigures() {
  const { can } = useAuth();
  const q = useQuery({
    queryKey: ['seo', 'figures'],
    queryFn: async () =>
      (
        await http.get<{
          data: {
            live: Record<string, string>;
            quoted: number;
            stale: number;
            unknown: number;
            rows: FigRow[];
          };
        }>(`${P}/figures`)
      ).data.data,
  });
  const pass = useAct<boolean>(
    () => '/figures/correct',
    (r) =>
      toast.success(
        `${(r as { applied: boolean }).applied ? 'Corrected' : 'Would change'} ${(r as { changed: number }).changed} figure(s)`,
      ),
    (apply) => ({ apply }),
  );
  const cols: Column<FigRow>[] = [
    {
      key: 's',
      header: 'Where',
      cell: (r) => (
        <span>
          {r.label}
          <span className="block text-xs text-muted">
            {r.store} · {r.field}
          </span>
        </span>
      ),
    },
    { key: 'n', header: 'Figure', cell: (r) => r.name },
    { key: 'st', header: 'Stored', cell: (r) => r.stored },
    {
      key: 'l',
      header: 'Live',
      cell: (r) => r.live ?? <Badge tone="danger">unknown figure</Badge>,
    },
    {
      key: 'x',
      header: '',
      cell: (r) =>
        r.stale ? (
          <Badge tone="warning">stale</Badge>
        ) : r.unknown ? (
          <Badge tone="danger">matches nothing</Badge>
        ) : (
          <Badge tone="success">current</Badge>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Quoted figures"
        description="Numbers quoted in copy are tokens ([[fig:products.total=129]]). Readers always see the live value; this pass keeps the stored body AND the meta title and description in step, and reports any token that matches nothing."
        actions={
          can('seo:manage') && (
            <>
              <Button
                size="sm"
                variant="outline"
                loading={pass.isPending}
                onClick={() => pass.mutate(false)}
              >
                Dry run
              </Button>
              <Button size="sm" loading={pass.isPending} onClick={() => pass.mutate(true)}>
                Correct stored copy
              </Button>
            </>
          )
        }
      />
      {q.data && (
        <p className="mb-3 text-sm text-muted">
          {q.data.quoted} quoted · {q.data.stale} stale · {q.data.unknown} unknown
        </p>
      )}
      <DataTable
        caption="Quoted figures"
        columns={cols}
        rows={q.data?.rows}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.label + r.field + r.name + r.stored}
        empty="No quoted figures in stored copy."
      />
    </div>
  );
}

// ───────────────────────────── Jobs ─────────────────────────────
interface JobRow {
  key: string;
  label: string;
  cron: string;
  schedulerOn: boolean;
  lastRun: {
    status: string;
    trigger: string;
    startedAt: string;
    durationMs: number | null;
    result: unknown;
  } | null;
}
export function SeoJobs() {
  const { can } = useAuth();
  const q = useList<JobRow>('jobs', '/jobs');
  const run = useAct<string>(
    (k) => `/jobs/${k}/run`,
    (r) => toast.message(`Run finished: ${(r as { status: string }).status}`),
  );
  const cols: Column<JobRow>[] = [
    {
      key: 'j',
      header: 'Job',
      cell: (r) => (
        <span className="font-semibold text-ink">
          {r.label}
          <span className="block text-xs font-normal text-muted">{r.key}</span>
        </span>
      ),
    },
    { key: 'c', header: 'Schedule', cell: (r) => <code className="text-xs">{r.cron}</code> },
    {
      key: 's',
      header: 'Last run',
      cell: (r) =>
        r.lastRun ? (
          <span className="text-xs">
            <Badge
              tone={
                r.lastRun.status === 'OK'
                  ? 'success'
                  : r.lastRun.status === 'FAILED' || r.lastRun.status === 'INTERRUPTED'
                    ? 'danger'
                    : 'warning'
              }
            >
              {r.lastRun.status.toLowerCase()}
            </Badge>{' '}
            {when(r.lastRun.startedAt)}
            {r.lastRun.durationMs !== null && ` · ${(r.lastRun.durationMs / 1000).toFixed(1)} s`}
            <span className="block max-w-md truncate text-muted">
              {JSON.stringify(r.lastRun.result)}
            </span>
          </span>
        ) : (
          <span className="text-xs text-muted">never run</span>
        ),
    },
    {
      key: 'a',
      header: '',
      cell: (r) =>
        can('seo:run') && (
          <Button size="sm" variant="outline" onClick={() => run.mutate(r.key)}>
            Run now
          </Button>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Jobs"
        description="Scheduled work, one timezone (IST), staggered start times. A job already running is never started twice, and one interrupted by a restart is marked as such."
      />
      {q.data?.data[0] && !q.data.data[0].schedulerOn && (
        <Card className="mb-4 border-warning/40 bg-surface-gold p-3 text-sm text-ink">
          The scheduler is <strong>off</strong> (set SEO_SCHEDULER=on). Jobs only run when you press
          Run now.
        </Card>
      )}
      <DataTable
        caption="SEO jobs"
        columns={cols}
        rows={q.data?.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.key}
      />
    </div>
  );
}

// ───────────────────────────── Settings ─────────────────────────────
interface Setting {
  key: string;
  value: unknown;
  description: string;
  isDefault: boolean;
}
export function SeoSettings() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['seo', 'settings'],
    queryFn: async () =>
      (await http.get<{ data: Setting[] }>('/admin/settings')).data.data.filter((s) =>
        s.key.startsWith('seo.'),
      ),
  });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: async (s: Setting) => {
      const raw = draft[s.key] ?? String(s.value ?? '');
      const value = typeof s.value === 'number' ? Number(raw) : raw;
      await http.put(`/admin/settings/${s.key}`, { value });
    },
    onSuccess: () => {
      toast.success('Saved');
      void qc.invalidateQueries({ queryKey: ['seo', 'settings'] });
    },
    onError: (e) => toast.error(err(e)),
  });
  return (
    <div>
      <PageHeader
        title="SEO settings"
        description="Crawl limits and the internal-link cap. The scheduler switch, the crawl origin and the PageSpeed key are environment variables (SEO_SCHEDULER, SEO_CRAWL_BASE_URL, PAGESPEED_API_KEY), not stored here."
      />
      <div className="space-y-3">
        {q.data?.map((s) => (
          <Card key={s.key} className="p-4">
            <label className="grid gap-1 text-sm font-medium text-ink">
              {s.key}
              <span className="text-xs font-normal text-muted">{s.description}</span>
              <span className="flex gap-2">
                <Input
                  value={draft[s.key] ?? String(s.value ?? '')}
                  onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })}
                />
                <Button size="sm" onClick={() => save.mutate(s)}>
                  Save
                </Button>
              </span>
            </label>
          </Card>
        ))}
      </div>
    </div>
  );
}
