import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy } from 'lucide-react';
import { Card } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, titleCase } from '@/lib/formatting';
import { applyReferral, cx, getReferral } from '../api-cx';
import { ListSkeleton, Page } from './common';

export default function Referral() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: cx.referral, queryFn: getReferral });
  const [code, setCode] = useState('');
  const apply = useMutation({
    mutationFn: () => applyReferral(code.trim().toUpperCase()),
    onSuccess: () => {
      toast.success('Referral code applied');
      setCode('');
      void qc.invalidateQueries({ queryKey: cx.referral });
    },
  });
  return (
    <Page
      title="Invite friends"
      description="Share your code. We only track who joined; no rewards are paid at the moment."
    >
      {q.isLoading ? (
        <ListSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        q.data && (
          <div className="space-y-5">
            <Card className="overflow-hidden border-0 bg-grad-hero p-6 text-white">
              <h2 className="font-bold !text-white">Your code</h2>
              <p className="mt-2 flex flex-wrap items-center gap-3">
                <span
                  className="rounded-xl border border-white/20 bg-white/10 px-4 py-2 font-mono text-xl font-bold tracking-widest text-white"
                  data-testid="referral-code"
                >
                  {q.data.code}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(q.data.shareUrl)
                      .then(() => toast.success('Link copied'));
                  }}
                >
                  <Copy className="size-4" aria-hidden />
                  Copy invite link
                </Button>
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                {(
                  [
                    ['Joined', q.data.stats.signedUp],
                    ['Qualified', q.data.stats.qualified],
                    ['Rewarded', q.data.stats.rewarded],
                    ['Not eligible', q.data.stats.rejected],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k} className="min-w-0 rounded-xl bg-white/10 p-3">
                    <dt className="text-xs text-white/80">{k}</dt>
                    <dd className="text-2xl font-extrabold text-white">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 rounded-xl bg-surface-gold p-3 text-xs text-ink" role="note">
                {q.data.rewards.note}
              </p>
            </Card>
            {q.data.rewards.ledger.length > 0 && (
              <Card className="p-5">
                <h2 className="mb-2 font-bold text-ink">Invitations</h2>
                <ul className="divide-y divide-line text-sm">
                  {q.data.rewards.ledger.map((l, i) => (
                    <li key={i} className="flex justify-between py-2">
                      <span>{titleCase(l.status)}</span>
                      <span className="text-muted">{formatDate(l.at)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            {!q.data.alreadyReferred && (
              <Card className="p-5">
                <h2 className="font-bold text-ink">Were you invited?</h2>
                <form
                  className="mt-2 flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (/^[A-Za-z0-9]{9}$/.test(code.trim())) apply.mutate();
                  }}
                >
                  <TextField
                    label="Friend's code"
                    value={code}
                    maxLength={9}
                    onChange={(e) => setCode(e.target.value)}
                  />
                  <Button
                    type="submit"
                    loading={apply.isPending}
                    disabled={!/^[A-Za-z0-9]{9}$/.test(code.trim())}
                  >
                    Apply
                  </Button>
                </form>
                <p className="mt-2 text-xs text-muted">
                  Codes can be applied within 14 days of creating your account.
                </p>
              </Card>
            )}
          </div>
        )
      )}
    </Page>
  );
}
