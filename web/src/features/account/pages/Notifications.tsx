import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { acc, getNotificationPrefs, putNotificationPref } from '../api';
import { CATEGORIES, CHANNELS, mergeNotificationDefaults } from '../notifications';
import type { NotifPref } from '../types';
import { ListSkeleton, Page } from './common';

const CHANNEL_LABEL = { EMAIL: 'Email', SMS: 'SMS', WHATSAPP: 'WhatsApp' } as const;
const CAT_LABEL = { TRANSACTIONAL: 'Service updates', MARKETING: 'Offers and marketing' } as const;

export default function Notifications() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: acc.notif, queryFn: getNotificationPrefs });
  const merged = useMemo(() => mergeNotificationDefaults(q.data?.rows ?? []), [q.data]);
  const m = useMutation({ mutationFn: putNotificationPref, onSuccess: () => { toast.success('Preference saved'); void qc.invalidateQueries({ queryKey: acc.notif }); } });
  const find = (c: string, k: string) => merged.find((x) => x.channel === c && x.category === k) as NotifPref;
  return (
    <Page title="Notification preferences" description="Choose how we contact you.">
      {q.isLoading ? <ListSkeleton rows={2} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <Card className="overflow-x-auto p-4">
          <table className="w-full min-w-[420px] text-sm">
            <caption className="sr-only">Notification channels by category</caption>
            <thead><tr><th scope="col" className="p-2 text-left font-medium text-muted">Category</th>{CHANNELS.map((c) => <th key={c} scope="col" className="p-2 text-center font-medium text-muted">{CHANNEL_LABEL[c]}</th>)}</tr></thead>
            <tbody>{CATEGORIES.map((k) => <tr key={k} className="border-t border-line"><th scope="row" className="p-2 text-left font-medium text-navy">{CAT_LABEL[k]}</th>
              {CHANNELS.map((c) => { const p = find(c, k); return <td key={c} className="p-2 text-center"><input type="checkbox" className="size-5" checked={p.enabled} disabled={m.isPending} aria-label={`${CAT_LABEL[k]} via ${CHANNEL_LABEL[c]}`} onChange={(e) => m.mutate({ channel: c, category: k, enabled: e.target.checked })} /></td>; })}</tr>)}</tbody>
          </table>
          <p className="mt-3 text-xs text-muted">{q.data?.note ?? 'Security messages are always delivered and cannot be switched off.'} Marketing messages are also sent only if you allowed marketing under Consents &amp; privacy.</p>
        </Card>)}
    </Page>
  );
}
