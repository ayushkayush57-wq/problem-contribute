import { useState } from 'react';
import { useMutation, useQueries } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Skeleton, TextField } from '@/components/ui/primitives';
import { ApiError } from '@/lib/api/client';
import { formatPaise } from '@/lib/formatting';
import { fetchConsent, qk, selectQuote } from '../api';
import { repricePaise } from '../lib';
import { loadContact } from '../storage';
import type { Quote, Selection } from '../types';
import { contactSchema, validateStep } from '../verticals';

interface Props {
  open: boolean;
  onClose: () => void;
  publicId: string;
  token: string;
  /** null = "talk to an advisor" without choosing a plan */
  quote: Quote | null;
  addOns: ReadonlySet<string>;
  onDone: (s: Selection) => void;
}

const LABELS: Record<string, string> = {
  LEAD_SUBMISSION: 'Contact me about this request',
  QUOTE_PROCESSING: 'Use my quote details',
  PARTNER_SHARING: 'Share with the insurer',
};

/** Confirms contact details and the three consents, then creates the lead (or an advisor-call request). */
export function SelectDialog({ open, onClose, publicId, token, quote, addOns, onDone }: Props) {
  const advisor = quote === null;
  const purposes = advisor
    ? ['LEAD_SUBMISSION', 'QUOTE_PROCESSING']
    : ['LEAD_SUBMISSION', 'QUOTE_PROCESSING', 'PARTNER_SHARING'];
  const consents = useQueries({
    queries: purposes.map((p) => ({
      queryKey: qk.consent(p),
      queryFn: () => fetchConsent(p),
      staleTime: 0,
      enabled: open,
    })),
  });
  const [contact, setContact] = useState(
    () => loadContact(publicId) ?? { name: '', mobile: '', email: '' },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [ok, setOk] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [drift, setDrift] = useState(false);

  const loading = consents.some((c) => c.isLoading);
  const missing = consents.some((c) => c.isSuccess && c.data === null);
  const all = consents.map((c) => c.data).filter((c): c is NonNullable<typeof c> => !!c);

  const send = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      selectQuote(publicId, token, {
        ...(quote ? { quoteId: quote.id, addOnKeys: [...addOns] } : { advisor: true }),
        name: contact.name.trim(),
        phone: contact.mobile.trim(),
        ...(contact.email.trim() ? { email: contact.email.trim() } : {}),
        consents: all.map((c) => ({
          purpose: c.purpose,
          version: c.version,
          granted: !!ok[c.purpose],
        })),
      }),
    onSuccess: (s) => onDone(s),
    onError: (e) => {
      if (!(e instanceof ApiError)) {
        setMsg('We could not reach the server. Check your connection and try again.');
        return;
      }
      if (e.status === 409 && /expired|no longer available/i.test(e.message)) {
        setMsg(e.message);
        return;
      }
      if (e.status === 409) {
        setDrift(true);
        setOk({});
        setMsg(null);
        consents.forEach((c) => void c.refetch());
        return;
      }
      if (e.status === 429) {
        setMsg('Too many requests. Please wait a minute and try again.');
        return;
      }
      setMsg(e.message);
    },
  });

  const ready = all.length === purposes.length && all.every((c) => ok[c.purpose]);
  function submit() {
    setMsg(null);
    const errs = validateStep(contactSchema, contact);
    setErrors(errs);
    if (Object.keys(errs).length === 0 && ready) {
      setDrift(false);
      send.mutate();
    }
  }
  const total = quote ? repricePaise(quote, addOns).total : null;

  return (
    <Modal
      open={open}
      className="max-h-[90vh] overflow-y-auto"
      onOpenChange={(o) => {
        if (!o && !send.isPending) onClose();
      }}
      title={advisor ? 'Talk to an advisor' : 'Continue with this plan'}
      description={
        advisor
          ? 'Leave your details and an advisor will call you. No plan is chosen.'
          : 'Confirm your details. We pass your selection to the insurer only as described below.'
      }
    >
      {quote && (
        <div className="mb-4 rounded-2xl border border-line bg-surface-blue p-4 text-sm">
          <p className="font-semibold text-navy">
            {quote.insurer.name}: {quote.planName}
          </p>
          <p>
            {formatPaise(total)} per year incl. GST{' '}
            {quote.simulated && <Badge tone="warning">Simulated quote</Badge>}
          </p>
          {quote.simulated && (
            <p className="mt-1 text-xs text-muted">
              This is a simulated premium. Continuing creates an enquiry for follow-up; nothing will
              be issued.
            </p>
          )}
        </div>
      )}
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <TextField
          label="Full name"
          autoComplete="name"
          required
          value={contact.name}
          error={errors.name}
          onChange={(e) => setContact({ ...contact, name: e.target.value })}
        />
        <TextField
          label="Mobile number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          required
          value={contact.mobile}
          error={errors.mobile}
          onChange={(e) => setContact({ ...contact, mobile: e.target.value })}
        />
        <TextField
          label="Email (optional)"
          type="email"
          autoComplete="email"
          value={contact.email}
          error={errors.email}
          onChange={(e) => setContact({ ...contact, email: e.target.value })}
        />
        {drift && (
          <p
            role="alert"
            className="flex gap-2 rounded-lg bg-surface-gold p-3 text-sm text-warning dark:text-amber-300"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />A consent text was
            updated. Please read and accept again.
          </p>
        )}
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-4" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : missing ? (
          <p
            role="alert"
            className="rounded-lg bg-surface-gold p-3 text-sm text-warning dark:text-amber-300"
          >
            A required consent notice is not published, so we cannot continue right now.
          </p>
        ) : (
          all.map((c) => (
            <div key={c.purpose} className="rounded-2xl border border-line bg-surface-alt p-3">
              <p className="whitespace-pre-line text-sm">{c.text}</p>
              <label className="mt-2 flex items-start gap-2 text-sm font-medium text-navy">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={!!ok[c.purpose]}
                  onChange={(e) => setOk({ ...ok, [c.purpose]: e.target.checked })}
                />
                I agree: {LABELS[c.purpose] ?? c.purpose}
              </label>
            </div>
          ))
        )}
        {msg && (
          <p role="alert" className="text-sm text-danger">
            {msg}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            className="glow-btn rounded-full"
            loading={send.isPending}
            disabled={!ready || send.isPending || missing}
          >
            {advisor ? 'Request a call' : 'Confirm and continue'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
