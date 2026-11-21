import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Minus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ConfirmDialog, DataTable, PageHeader, type Column } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/primitives';
import { ApiError, http } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';

interface Row {
  key: string;
  label: string;
  enabled: boolean;
  seoPages: number;
  event: string | null;
  uses30d: number | null;
  copy: { where: string; to: string } | null;
}

/** Every interactive public feature, with its switch and the three things each must have: copy control, SEO pages, analytics. */
export default function PublicFeatures() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['public-features'],
    queryFn: async () => (await http.get<{ data: Row[] }>('/admin/public-features')).data.data,
  });
  const [target, setTarget] = useState<Row | null>(null);
  const toggle = useMutation({
    mutationFn: async (r: Row) => {
      const off = (q.data ?? []).filter((x) => !x.enabled).map((x) => x.key);
      const next = r.enabled ? [...off, r.key] : off.filter((k) => k !== r.key);
      await http.put('/admin/settings/features.disabled', { value: next });
    },
    onSuccess: () => {
      toast.success('Saved. The site picks it up within a minute.');
      setTarget(null);
      void qc.invalidateQueries({ queryKey: ['public-features'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save'),
  });
  const tick = (ok: boolean, label: string) =>
    ok ? (
      <span className="inline-flex items-center gap-1 text-success">
        <Check className="size-4" aria-hidden /> {label}
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-warning">
        <Minus className="size-4" aria-hidden /> {label}
      </span>
    );

  const cols: Column<Row>[] = [
    {
      key: 'f',
      header: 'Feature',
      cell: (r) => <span className="font-semibold text-ink">{r.label}</span>,
    },
    {
      key: 'on',
      header: 'Switch',
      cell: (r) =>
        can('settings:manage') ? (
          <Button
            size="sm"
            variant={r.enabled ? 'outline' : 'primary'}
            onClick={() => setTarget(r)}
          >
            {r.enabled ? 'Turn off' : 'Turn on'}
          </Button>
        ) : (
          <Badge tone={r.enabled ? 'success' : 'warning'}>{r.enabled ? 'on' : 'off'}</Badge>
        ),
    },
    {
      key: 'st',
      header: 'State',
      cell: (r) => (
        <Badge tone={r.enabled ? 'success' : 'warning'}>{r.enabled ? 'on' : 'off'}</Badge>
      ),
    },
    {
      key: 'c',
      header: 'Copy managed in',
      cell: (r) =>
        r.copy ? (
          <Link className="font-semibold text-brand hover:underline" to={r.copy.to}>
            {r.copy.where}
          </Link>
        ) : (
          <span className="text-xs text-warning">no admin control yet</span>
        ),
    },
    {
      key: 's',
      header: 'SEO pages',
      cell: (r) => tick(r.seoPages > 0, `${r.seoPages} registered`),
    },
    {
      key: 'a',
      header: 'Analytics (30 days)',
      cell: (r) =>
        r.event ? (
          tick((r.uses30d ?? 0) > 0, `${r.uses30d ?? 0} × ${r.event}`)
        ) : (
          <span className="text-xs text-warning">no event defined</span>
        ),
    },
  ];
  return (
    <div>
      <PageHeader
        title="Public features"
        description="Every interactive feature on the public site. Turning one off hides it from visitors; each should also have admin-managed copy, SEO pages in the register, and a usage event on the Traffic screen. Gaps are shown as gaps."
      />
      <DataTable
        caption="Public features"
        columns={cols}
        rows={q.data}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => q.refetch()}
        rowKey={(r) => r.key}
      />
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title={target?.enabled ? `Turn off ${target.label}?` : `Turn on ${target?.label}?`}
        body={
          target?.enabled
            ? 'Visitors will see a notice instead of this feature. Nothing is deleted.'
            : 'Visitors will see this feature again.'
        }
        confirmLabel={target?.enabled ? 'Turn off' : 'Turn on'}
        danger={target?.enabled}
        loading={toggle.isPending}
        onConfirm={() => target && toggle.mutate(target)}
      />
    </div>
  );
}
