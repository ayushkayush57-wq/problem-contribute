import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Bell, BellRing, CheckCheck } from 'lucide-react';
import { Badge, Card, EmptyState } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate } from '@/lib/formatting';
import {
  currentEndpoint,
  isPushSupported,
  subscribeBrowser,
  unsubscribeBrowser,
} from '@/lib/pwa/push';
import {
  cx,
  getChannelPrefs,
  getInbox,
  getPushConfig,
  markAllRead,
  markRead,
  putChannelPref,
  subscribePush,
  testPush,
  unsubscribePush,
} from '../api-cx';
import type { ChannelPrefs, ChannelState } from '../types-cx';
import { ListSkeleton, Page } from './common';

function Inbox() {
  const qc = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: [...cx.inbox, unreadOnly, page],
    queryFn: () => getInbox({ page, unread: unreadOnly }),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: cx.inbox });
    void qc.invalidateQueries({ queryKey: cx.unread });
  };
  const one = useMutation({ mutationFn: markRead, onSuccess: refresh });
  const all = useMutation({
    mutationFn: markAllRead,
    onSuccess: () => {
      toast.success('All marked as read');
      refresh();
    },
  });
  return (
    <Card className="p-4 sm:p-6" aria-labelledby="inbox-h">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="inbox-h" className="flex items-center gap-2 font-bold text-ink">
          <Bell className="size-5 text-brand" aria-hidden />
          Inbox
          {q.data ? (
            <Badge tone={q.data.unread ? 'info' : 'neutral'}>{q.data.unread} unread</Badge>
          ) : null}
        </h2>
        <div className="flex gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={unreadOnly}
              onChange={(e) => {
                setUnreadOnly(e.target.checked);
                setPage(1);
              }}
            />
            Unread only
          </label>
          <Button
            size="sm"
            variant="outline"
            loading={all.isPending}
            disabled={!q.data?.unread}
            onClick={() => all.mutate()}
          >
            <CheckCheck className="size-4" aria-hidden />
            Mark all read
          </Button>
        </div>
      </div>
      {q.isLoading ? (
        <ListSkeleton rows={3} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data?.items.length ? (
        <EmptyState
          icon={<Bell className="size-8 text-brand" />}
          title={unreadOnly ? 'No unread notifications' : 'Nothing here yet'}
          body="Updates about your enquiries, applications and reviews will appear here."
        />
      ) : (
        <>
          <ul className="divide-y divide-line">
            {q.data.items.map((n) => (
              <li key={n.id} className="flex flex-wrap items-start justify-between gap-2 py-3.5">
                <div className="min-w-0">
                  <p className={`text-sm ${n.readAt ? 'text-ink' : 'font-semibold text-ink'}`}>
                    {!n.readAt && (
                      <span
                        className="mr-2 inline-block size-2 rounded-full bg-brand align-middle"
                        aria-hidden
                      />
                    )}
                    {n.title}
                    {!n.readAt && <span className="sr-only"> (unread)</span>}
                  </p>
                  {n.body && <p className="text-sm text-muted">{n.body}</p>}
                  <p className="text-xs text-muted">
                    <time dateTime={n.createdAt}>{formatDate(n.createdAt, true)}</time>
                  </p>
                </div>
                <div className="flex gap-2">
                  {n.link && n.link.startsWith('/') && (
                    <Button asChild size="sm" variant="outline">
                      <Link to={n.link} onClick={() => !n.readAt && one.mutate(n.id)}>
                        Open
                      </Link>
                    </Button>
                  )}
                  {!n.readAt && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={one.isPending && one.variables === n.id}
                      onClick={() => one.mutate(n.id)}
                    >
                      Mark read
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {q.data.total > q.data.pageSize && (
            <div className="mt-3 flex items-center justify-between text-sm">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <span className="text-muted">
                Page {page} of {Math.ceil(q.data.total / q.data.pageSize)}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={page * q.data.pageSize >= q.data.total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

const PURPOSE_LABEL = {
  TRANSACTIONAL: 'Service updates',
  MARKETING: 'Offers and marketing',
} as const;

function PushControls() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: cx.push, queryFn: getPushConfig });
  const supported = isPushSupported();
  const enable = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      if (!cfg.data?.publicKey) throw new Error('Notifications are not available right now.');
      return subscribePush(await subscribeBrowser(cfg.data.publicKey));
    },
    onSuccess: () => {
      toast.success('This browser can now receive notifications');
      void qc.invalidateQueries({ queryKey: cx.push });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not enable notifications'),
  });
  const disable = useMutation({
    mutationFn: async () => {
      const ep = (await unsubscribeBrowser()) ?? (await currentEndpoint());
      if (ep) await unsubscribePush(ep);
    },
    onSuccess: () => {
      toast.success('Notifications turned off for this browser');
      void qc.invalidateQueries({ queryKey: cx.push });
    },
  });
  const test = useMutation({
    mutationFn: testPush,
    onSuccess: (r) =>
      r.delivered
        ? toast.success('Test notification sent')
        : toast.message('Not sent: turn on browser notifications above first'),
  });
  if (!cfg.data?.available)
    return (
      <p className="mt-2 text-xs text-muted">
        Browser notifications are not available on this service right now.
      </p>
    );
  return (
    <div className="mt-3 rounded-xl bg-surface-blue p-3 text-sm">
      <p className="font-medium text-ink">This browser</p>
      {!supported ? (
        <p className="text-xs text-muted">
          Your browser does not support notifications. Everything else still works.
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" loading={enable.isPending} onClick={() => enable.mutate()}>
            <BellRing className="size-4" aria-hidden />
            Allow on this browser
          </Button>
          <Button
            size="sm"
            variant="outline"
            loading={disable.isPending}
            onClick={() => disable.mutate()}
          >
            Turn off here
          </Button>
          <Button size="sm" variant="ghost" loading={test.isPending} onClick={() => test.mutate()}>
            Send a test
          </Button>
        </div>
      )}
      <p className="mt-2 text-xs text-muted">
        {cfg.data.subscriptions} device{cfg.data.subscriptions === 1 ? '' : 's'} registered.
        Notifications never include personal or financial details; open the app to read them.
      </p>
    </div>
  );
}

function ChannelCard({ ch, prefs }: { ch: ChannelState; prefs: ChannelPrefs }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: putChannelPref,
    onSuccess: () => {
      toast.success('Preference saved');
      void qc.invalidateQueries({ queryKey: cx.channels });
    },
  });
  const explicit = ch.channel === 'WHATSAPP' || ch.channel === 'PUSH';
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-bold text-ink">{ch.label}</h3>
        {!ch.available && <Badge>Not available</Badge>}
        {ch.simulated && <Badge tone="warning">Simulated data - nothing real is delivered</Badge>}
      </div>
      <ul className="mt-2 space-y-3">
        {ch.purposes.map((p) => {
          const stmt = explicit
            ? prefs.statements[ch.channel as 'WHATSAPP' | 'PUSH'][p.purpose]
            : null;
          const id = `ch-${ch.channel}-${p.purpose}`;
          const blocked = !ch.available || (p.requiresMarketingConsent && !p.optedIn);
          return (
            <li key={p.purpose} className="rounded-xl bg-surface-alt p-3">
              <label htmlFor={id} className="flex min-h-11 items-start gap-3 text-sm">
                <input
                  id={id}
                  type="checkbox"
                  className="peer sr-only"
                  checked={p.optedIn}
                  disabled={m.isPending || blocked}
                  onChange={(e) =>
                    m.mutate({
                      channel: ch.channel,
                      purpose: p.purpose,
                      optIn: e.target.checked,
                      ...(e.target.checked && stmt
                        ? { explicit: true, statementHash: stmt.hash }
                        : {}),
                    })
                  }
                />
                <span
                  aria-hidden
                  className="relative mt-0.5 inline-block h-6 w-11 shrink-0 rounded-full bg-muted/50 transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:bg-brand peer-checked:after:translate-x-5 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand peer-disabled:opacity-50"
                />
                <span className="min-w-0">
                  <span className="font-medium">{PURPOSE_LABEL[p.purpose]}</span>
                  <span className="sr-only"> via {ch.label}</span>
                  {stmt && <span className="block text-xs text-muted">{stmt.text}</span>}
                  {p.requiresMarketingConsent && (
                    <span className="block text-xs text-muted">
                      Allow marketing under{' '}
                      <Link className="text-brand underline" to="/account/privacy">
                        Consents &amp; privacy
                      </Link>{' '}
                      first.
                    </span>
                  )}
                  {p.optedIn && p.since && explicit && (
                    <span className="block text-xs text-muted">Opted in {formatDate(p.since)}</span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {ch.channel === 'PUSH' && <PushControls />}
    </Card>
  );
}

export default function Notifications() {
  const q = useQuery({ queryKey: cx.channels, queryFn: getChannelPrefs });
  return (
    <Page title="Notifications" description="Your inbox, and how we are allowed to contact you.">
      <div className="space-y-5">
        <Inbox />
        <section aria-labelledby="chan-h">
          <h2 id="chan-h" className="mb-2 text-base font-bold text-ink">
            How we contact you
          </h2>
          {q.isLoading ? (
            <ListSkeleton rows={2} />
          ) : q.isError ? (
            <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : (
            q.data && (
              <>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {q.data.channels.map((ch) => (
                    <ChannelCard key={ch.channel} ch={ch} prefs={q.data} />
                  ))}
                </div>
                <ul className="mt-3 space-y-1 text-xs text-muted">
                  {q.data.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                  <li>
                    {q.data.quietHours.enabled
                      ? `Marketing is held between ${String(q.data.quietHours.startHour).padStart(2, '0')}:00 and ${String(q.data.quietHours.endHour).padStart(2, '0')}:00 IST.`
                      : 'Quiet hours are switched off.'}
                  </li>
                </ul>
              </>
            )
          )}
        </section>
      </div>
    </Page>
  );
}
