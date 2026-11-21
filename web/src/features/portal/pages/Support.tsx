import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/dialog';
import { StatusBadge } from '@/components/admin/kit';
import { formatDate, titleCase } from '@/lib/formatting';
import { createTicket, fetchTicket, fetchTickets, qk, replyTicket } from '../api';
import { replySchema, ticketSchema } from '../schemas';
import { PortalHeader, QueryView } from '../ui';

const CATS = ['GENERAL', 'APPLICATION', 'PAYOUT', 'ACCOUNT', 'TECHNICAL', 'PRIVACY'].map((c) => ({
  value: c,
  label: titleCase(c),
}));
type TV = {
  subject: string;
  category: 'GENERAL' | 'APPLICATION' | 'PAYOUT' | 'ACCOUNT' | 'TECHNICAL' | 'PRIVACY';
  body: string;
  relatedRef: string;
};

function NewTicket({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<TV>({
    resolver: zodResolver(ticketSchema),
    defaultValues: { subject: '', category: 'GENERAL', body: '', relatedRef: '' },
  });
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (v: TV) =>
      createTicket({
        subject: v.subject.trim(),
        category: v.category,
        body: v.body.trim(),
        ...(v.relatedRef.trim() ? { relatedRef: v.relatedRef.trim() } : {}),
      }),
    onSuccess: () => {
      toast.success('Ticket created');
      reset();
      void qc.invalidateQueries({ queryKey: qk.tickets });
      onClose();
    },
  });
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="New support ticket"
      description="Do not include passwords, full account numbers or identity documents."
    >
      <form className="space-y-4" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
        <TextField
          label="Subject"
          required
          maxLength={150}
          error={errors.subject?.message}
          {...register('subject')}
        />
        <SelectField label="Category" options={CATS} {...register('category')} />
        <TextAreaField
          label="Message"
          required
          rows={5}
          maxLength={5000}
          error={errors.body?.message}
          {...register('body')}
        />
        <TextField
          label="Related reference (optional)"
          hint="For example a payout or campaign ID."
          error={errors.relatedRef?.message}
          {...register('relatedRef')}
        />
        {m.isError && (
          <p role="alert" className="text-sm text-danger">
            {m.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={m.isPending}>
            Create ticket
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Detail({ id }: { id: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: qk.ticket(id), queryFn: () => fetchTicket(id) });
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<{ body: string }>({ resolver: zodResolver(replySchema) });
  const m = useMutation({
    meta: { silent: true },
    mutationFn: (v: { body: string }) => replyTicket(id, v.body.trim()),
    onSuccess: () => {
      reset();
      void qc.invalidateQueries({ queryKey: qk.ticket(id) });
      void qc.invalidateQueries({ queryKey: qk.tickets });
    },
  });
  const t = q.data;
  return (
    <>
      <PortalHeader
        title={t?.subject ?? 'Ticket'}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/portal/support">All tickets</Link>
          </Button>
        }
      />
      <QueryView q={q}>
        {t && (
          <div className="space-y-4">
            <p className="flex items-center gap-2 text-sm text-muted">
              <StatusBadge status={t.status} />
              {titleCase(t.category)} · opened {formatDate(t.createdAt, true)}
            </p>
            <ol className="space-y-3">
              {t.messages.map((msg, i) => (
                <li
                  key={i}
                  className={`max-w-[85%] rounded-2xl p-4 text-sm ${msg.from === 'YOU' ? 'ml-auto bg-surface-blue' : 'border border-line bg-surface'}`}
                >
                  <p className="mb-1 text-xs font-semibold text-muted">
                    {msg.from === 'YOU' ? 'You' : 'Support'} · {formatDate(msg.at, true)}
                  </p>
                  <p className="whitespace-pre-wrap break-words text-ink">{msg.body}</p>
                </li>
              ))}
            </ol>
            {t.status === 'CLOSED' ? (
              <p className="text-sm text-muted">
                This ticket is closed. Create a new ticket if you need more help.
              </p>
            ) : (
              <form className="space-y-3" noValidate onSubmit={handleSubmit((v) => m.mutate(v))}>
                <TextAreaField
                  label="Reply"
                  rows={4}
                  maxLength={5000}
                  error={errors.body?.message}
                  {...register('body')}
                />
                {m.isError && (
                  <p role="alert" className="text-sm text-danger">
                    {m.error.message}
                  </p>
                )}
                <Button type="submit" loading={m.isPending}>
                  Send reply
                </Button>
              </form>
            )}
          </div>
        )}
      </QueryView>
    </>
  );
}

export default function Support() {
  const { id } = useParams();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: qk.tickets, queryFn: fetchTickets, enabled: !id });
  if (id) return <Detail id={id} />;
  return (
    <>
      <PortalHeader
        title="Support"
        description="Contact our partner support team. You can open up to 10 new tickets a day."
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            New ticket
          </Button>
        }
      />
      <QueryView q={q}>
        {q.data &&
          (q.data.length === 0 ? (
            <EmptyState
              title="No tickets"
              body="Open a ticket if you need help with your account, campaigns or payouts."
            />
          ) : (
            <ul className="space-y-3">
              {q.data.map((t) => (
                <li key={t.id}>
                  <Link
                    to={`/portal/support/${t.id}`}
                    className="block rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-card hover:bg-surface-blue/60 focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-navy">{t.subject}</p>
                      <StatusBadge status={t.status} />
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {titleCase(t.category)} · updated {formatDate(t.updatedAt, true)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          ))}
      </QueryView>
      <NewTicket open={open} onClose={() => setOpen(false)} />
    </>
  );
}
