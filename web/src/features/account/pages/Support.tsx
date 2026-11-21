import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { LifeBuoy } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, titleCase } from '@/lib/formatting';
import { acc, createTicket, getTicket, listTickets, replyTicket } from '../api';
import { TICKET_CATEGORIES } from '../logic';
import type { TicketCategory } from '../types';
import { ListSkeleton, Page } from './common';

export const ticketSchema = z.object({
  subject: z
    .string()
    .trim()
    .min(5, 'Subject must be at least 5 characters')
    .max(150, 'Subject must be 150 characters or fewer'),
  category: z.enum(TICKET_CATEGORIES),
  body: z
    .string()
    .trim()
    .min(5, 'Message must be at least 5 characters')
    .max(5000, 'Message must be 5000 characters or fewer'),
  relatedRef: z
    .string()
    .trim()
    .refine(
      (v) => v === '' || /^[A-Za-z0-9_-]{3,40}$/.test(v),
      'Reference may contain letters, numbers, - and _ (3-40)',
    ),
});
type V = z.infer<typeof ticketSchema>;

function NewTicket({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const f = useForm<V>({
    resolver: zodResolver(ticketSchema),
    defaultValues: { subject: '', category: 'GENERAL', body: '', relatedRef: '' },
  });
  const m = useMutation({
    mutationFn: (v: V) =>
      createTicket({
        subject: v.subject,
        body: v.body,
        category: v.category as TicketCategory,
        ...(v.relatedRef ? { relatedRef: v.relatedRef } : {}),
      }),
    onSuccess: () => {
      toast.success('Ticket created');
      void qc.invalidateQueries({ queryKey: acc.tickets });
      f.reset();
      onDone();
    },
  });
  return (
    <Card className="mb-5 p-5">
      <form noValidate className="space-y-3" onSubmit={f.handleSubmit((v) => m.mutate(v))}>
        <TextField
          label="Subject"
          required
          error={f.formState.errors.subject?.message}
          {...f.register('subject')}
        />
        <SelectField
          label="Topic"
          options={TICKET_CATEGORIES.map((c) => ({ value: c, label: titleCase(c) }))}
          {...f.register('category')}
        />
        <TextAreaField
          label="How can we help?"
          required
          rows={5}
          error={f.formState.errors.body?.message}
          {...f.register('body')}
        />
        <TextField
          label="Application or enquiry reference (optional)"
          error={f.formState.errors.relatedRef?.message}
          {...f.register('relatedRef')}
        />
        <p className="text-xs text-muted">Do not include passwords, OTPs, card numbers or PAN.</p>
        <div className="flex gap-2">
          <Button type="submit" loading={m.isPending}>
            Create ticket
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Detail({ id }: { id: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const q = useQuery({ queryKey: acc.ticket(id), queryFn: () => getTicket(id) });
  const m = useMutation({
    mutationFn: () => replyTicket(id, text.trim()),
    onSuccess: () => {
      setText('');
      void qc.invalidateQueries({ queryKey: acc.ticket(id) });
      void qc.invalidateQueries({ queryKey: acc.tickets });
    },
  });
  if (q.isLoading) return <ListSkeleton rows={2} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const t = q.data!;
  const closed = t.status === 'CLOSED';
  return (
    <Page
      title={t.subject}
      description={`${titleCase(t.category)} · opened ${formatDate(t.createdAt, true)}`}
      actions={<Badge tone={closed ? 'neutral' : 'info'}>{titleCase(t.status)}</Badge>}
    >
      <Link to="/account/support" className="mb-3 inline-block text-sm text-brand hover:underline">
        Back to tickets
      </Link>
      <ul className="space-y-3">
        {t.messages.map((x, i) => (
          <li
            key={i}
            className={`max-w-[85%] rounded-xl p-3 text-sm ${x.from === 'YOU' ? 'ml-auto bg-brand text-white' : 'bg-surface text-ink border border-line'}`}
          >
            <p className="text-xs opacity-80">
              {x.from === 'YOU' ? 'You' : 'Support'} · {formatDate(x.at, true)}
            </p>
            <p className="mt-1 whitespace-pre-wrap">{x.body}</p>
          </li>
        ))}
      </ul>
      {closed ? (
        <p className="mt-4 text-sm text-muted">
          This ticket is closed. Create a new ticket if you still need help.
        </p>
      ) : (
        <form
          className="mt-4 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) m.mutate();
          }}
        >
          <TextAreaField
            label="Reply"
            rows={3}
            maxLength={5000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button type="submit" loading={m.isPending} disabled={!text.trim()}>
            Send reply
          </Button>
        </form>
      )}
    </Page>
  );
}

export default function Support() {
  const { id } = useParams();
  const [creating, setCreating] = useState(false);
  const q = useQuery({ queryKey: acc.tickets, queryFn: listTickets, enabled: !id });
  if (id) return <Detail id={id} />;
  return (
    <Page
      title="Support"
      description="Get help with your enquiries, applications or account."
      actions={!creating && <Button onClick={() => setCreating(true)}>New ticket</Button>}
    >
      {creating && <NewTicket onDone={() => setCreating(false)} />}
      {q.isLoading ? (
        <ListSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={<LifeBuoy className="size-8 text-brand" />}
          title="No tickets"
          body="Create a ticket and our team will reply here."
        />
      ) : (
        <ul className="space-y-3">
          {q.data.map((t) => (
            <li key={t.id}>
              <Link to={`/account/support/${t.id}`} className="block">
                <Card className="flex flex-wrap items-center justify-between gap-2 p-4 hover:shadow-pop">
                  <div>
                    <p className="font-semibold text-ink">{t.subject}</p>
                    <p className="text-xs text-muted">
                      {titleCase(t.category)} · updated {formatDate(t.updatedAt, true)}
                    </p>
                  </div>
                  <Badge
                    tone={t.status === 'CLOSED' || t.status === 'RESOLVED' ? 'neutral' : 'info'}
                  >
                    {titleCase(t.status)}
                  </Badge>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
