import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card } from '@/components/ui/primitives';
import { fetchPrefs, qk, savePref } from '../api';
import { mergePrefs } from '../logic';
import type { Category, Channel } from '../types';
import { PortalHeader, QueryView } from '../ui';

const CHANNELS: { id: Channel; label: string }[] = [
  { id: 'EMAIL', label: 'Email' },
  { id: 'SMS', label: 'SMS' },
  { id: 'WHATSAPP', label: 'WhatsApp' },
];
const CATS: { id: Category; label: string; help: string }[] = [
  {
    id: 'TRANSACTIONAL',
    label: 'Account and activity updates',
    help: 'Approvals, payouts and other updates about your account.',
  },
  {
    id: 'MARKETING',
    label: 'Marketing',
    help: 'Offers and news. Marketing messages also need your marketing consent, which cannot be changed from this portal yet.',
  },
];
export default function Notifications() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.prefs, queryFn: fetchPrefs });
  const merged = useMemo(() => mergePrefs(q.data?.rows), [q.data]);
  const m = useMutation({
    mutationFn: savePref,
    onSuccess: () => {
      toast.success('Preference saved');
      void qc.invalidateQueries({ queryKey: qk.prefs });
    },
  });
  return (
    <>
      <PortalHeader
        title="Notification preferences"
        description="Choose how we contact you. Channels you have not set are on by default."
      />
      <QueryView q={q}>
        {q.data && (
          <Card className="space-y-6 p-5">
            {CATS.map((c) => (
              <fieldset key={c.id}>
                <legend className="font-semibold text-navy">{c.label}</legend>
                <p className="mb-2 text-sm text-muted">{c.help}</p>
                <div className="flex flex-wrap gap-4">
                  {CHANNELS.map((ch) => {
                    const key = `${ch.id}:${c.id}` as const;
                    return (
                      <label key={key} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={merged[key]}
                          disabled={m.isPending}
                          onChange={(e) =>
                            m.mutate({ channel: ch.id, category: c.id, enabled: e.target.checked })
                          }
                        />
                        {ch.label}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            <p className="text-sm text-muted">{q.data.note}</p>
          </Card>
        )}
      </QueryView>
    </>
  );
}
