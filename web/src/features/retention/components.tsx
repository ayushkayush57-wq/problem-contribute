import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bell, BellOff } from 'lucide-react';
import { Badge, Card, Skeleton } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, titleCase } from '@/lib/formatting';
import { getRules, listReminders, putRule, rk, skipReminder } from './api';
import { parseLeadDays } from './logic';
import type { ReminderChannel, ReminderKind, ReminderRule } from './types';

const CHANNELS: { id: ReminderChannel; label: string }[] = [
  { id: 'SMS', label: 'SMS' },
  { id: 'EMAIL', label: 'Email' },
  { id: 'PUSH', label: 'App push' },
  { id: 'WHATSAPP', label: 'WhatsApp' },
];
const KIND_LABEL: Record<ReminderKind, string> = {
  EMI_DUE: 'EMI due',
  POLICY_RENEWAL: 'Policy renewal',
  PREMIUM_DUE: 'Premium due',
  DOC_EXPIRY: 'Document expiry',
};
const STATUS_TONE = {
  PENDING: 'info',
  SENT: 'success',
  SKIPPED: 'warning',
  FAILED: 'danger',
  CANCELLED: 'neutral',
} as const;

/** Shown on every record the customer typed in. Nothing here is verified by a provider. */
export const SourceBadge = ({ label, platform }: { label: string; platform?: boolean }) => (
  <Badge tone={platform ? 'info' : 'neutral'}>{label}</Badge>
);

export function MuteButton({
  muted,
  busy,
  onToggle,
  what,
}: {
  muted: boolean;
  busy: boolean;
  onToggle: () => void;
  what: string;
}) {
  return (
    <Button size="sm" variant="outline" loading={busy} aria-pressed={muted} onClick={onToggle}>
      {muted ? <BellOff className="size-4" aria-hidden /> : <Bell className="size-4" aria-hidden />}
      {muted ? 'Reminders muted' : 'Mute reminders'}
      <span className="sr-only"> for {what}</span>
    </Button>
  );
}

function RuleRow({ rule }: { rule: ReminderRule }) {
  const qc = useQueryClient();
  const [days, setDays] = useState(rule.leadDays.join(', '));
  const [channels, setChannels] = useState<ReminderChannel[]>(rule.channels);
  const [active, setActive] = useState(rule.active);
  const parsed = parseLeadDays(days);
  const save = useMutation({
    mutationFn: () =>
      putRule(rule.kind, { leadDays: parsed.ok ? parsed.days : undefined, channels, active }),
    onSuccess: () => {
      toast.success(`${KIND_LABEL[rule.kind]} reminders saved`);
      void qc.invalidateQueries({ queryKey: rk.rules });
      void qc.invalidateQueries({ queryKey: rk.reminders });
    },
  });
  const id = `rule-${rule.kind}`;
  return (
    <fieldset className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <legend className="px-1 text-sm font-semibold text-navy">{KIND_LABEL[rule.kind]}</legend>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          className="size-4"
        />{' '}
        Remind me
      </label>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-days`} className="text-sm font-medium text-navy">
            Days before
          </label>
          <input
            id={`${id}-days`}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            aria-invalid={!parsed.ok}
            aria-describedby={`${id}-days-hint`}
            className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm"
            inputMode="numeric"
          />
          <p
            id={`${id}-days-hint`}
            className={`mt-1 text-xs ${parsed.ok ? 'text-muted' : 'text-danger'}`}
            role={parsed.ok ? undefined : 'alert'}
          >
            {parsed.ok ? 'Comma separated, for example 30, 15, 7, 1' : parsed.error}
          </p>
        </div>
        <div role="group" aria-label={`${KIND_LABEL[rule.kind]} channels`}>
          <p className="text-sm font-medium text-navy">Channels</p>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {CHANNELS.map((c) => (
              <label key={c.id} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={channels.includes(c.id)}
                  onChange={(e) =>
                    setChannels((cur) =>
                      e.target.checked ? [...cur, c.id] : cur.filter((x) => x !== c.id),
                    )
                  }
                />
                {c.label}
              </label>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="text-xs text-muted">
          {rule.isDefault ? 'Default settings.' : 'Your settings.'}{' '}
          {channels.length === 0 && 'With no channel selected we use SMS.'}
        </p>
        <Button
          size="sm"
          loading={save.isPending}
          disabled={!parsed.ok}
          onClick={() => save.mutate()}
        >
          Save<span className="sr-only"> {KIND_LABEL[rule.kind]}</span>
        </Button>
      </div>
    </fieldset>
  );
}

/** Reminder preferences and the next/previous reminders for the given kinds. */
export function RemindersPanel({ kinds, heading }: { kinds: ReminderKind[]; heading: string }) {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: rk.rules, queryFn: getRules });
  const rows = useQuery({ queryKey: rk.reminders, queryFn: listReminders });
  const skip = useMutation({
    mutationFn: (id: string) => skipReminder(id),
    onSuccess: () => {
      toast.success('That reminder will not be sent');
      void qc.invalidateQueries({ queryKey: rk.reminders });
    },
  });
  const mine = (rows.data ?? []).filter((r) => kinds.includes(r.kind));
  return (
    <section aria-labelledby="rem-h" className="mt-8">
      <h2 id="rem-h" className="text-xl font-bold text-navy dark:text-white">
        {heading}
      </h2>
      <p className="mt-1 text-sm text-muted">
        Reminders are service messages about dates you saved. We always add them to your{' '}
        <Link className="underline" to="/account/notifications">
          notification inbox
        </Link>
        . WhatsApp and app push need your explicit opt-in on that page; quiet hours and
        Do-Not-Disturb rules are applied for any promotional message.
      </p>
      <div className="mt-4 space-y-3">
        {rules.isLoading ? (
          <Skeleton className="h-28 rounded-xl" />
        ) : rules.isError ? (
          <ErrorState compact error={rules.error} onRetry={() => void rules.refetch()} />
        ) : (
          rules.data
            ?.filter((r) => kinds.includes(r.kind))
            .map((r) => (
              <RuleRow
                key={`${r.kind}-${r.isDefault}-${r.leadDays.join()}-${r.channels.join()}-${r.active}`}
                rule={r}
              />
            ))
        )}
      </div>
      <h3 className="mt-6 text-base font-semibold text-navy">Reminder history and upcoming</h3>
      {rows.isLoading ? (
        <Skeleton className="mt-2 h-16 rounded-xl" />
      ) : rows.isError ? (
        <ErrorState compact error={rows.error} onRetry={() => void rows.refetch()} />
      ) : mine.length === 0 ? (
        <p className="mt-2 text-sm text-muted">
          Nothing scheduled yet. Reminders appear here a few days before each date.
        </p>
      ) : (
        <ul className="mt-3 space-y-2 border-l-2 border-line pl-4">
          {mine.map((r) => (
            <li key={r.id}>
              <Card className="relative flex flex-wrap items-center justify-between gap-2 rounded-2xl p-3 text-sm before:absolute before:-left-[1.4rem] before:top-1/2 before:size-2.5 before:-translate-y-1/2 before:rounded-full before:bg-brand before:ring-4 before:ring-surface">
                <span>
                  <span className="font-medium text-navy">{KIND_LABEL[r.kind]}</span>
                  {r.subject.label ? ` · ${r.subject.label}` : ''} · due {formatDate(r.dueDate)} ·{' '}
                  {titleCase(r.channel)}
                  {r.marketing ? ' · promotional' : ''}
                  {r.note && <span className="block text-xs text-muted">{r.note}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone={STATUS_TONE[r.status]}>{titleCase(r.status)}</Badge>
                  {r.status === 'PENDING' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={skip.isPending && skip.variables === r.id}
                      onClick={() => skip.mutate(r.id)}
                    >
                      Skip<span className="sr-only"> this reminder</span>
                    </Button>
                  )}
                </span>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
