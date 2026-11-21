import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, TextField } from '@/components/ui/primitives';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { formatDate } from '@/lib/formatting';
import { trackAnonymous } from '../api';
import { ComplaintStatusBadge, ComplaintTimeline, GrievanceOfficerCard } from '../shared';

export default function TrackComplaint() {
  const [reference, setReference] = useState('');
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState('');
  const track = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      trackAnonymous({ reference: reference.trim(), phone: phone.replace(/\D/g, '').slice(-10) }),
    onSuccess: () => setErr(''),
    onError: () =>
      setErr(
        'We could not find a complaint with that reference and phone number. Check both and try again.',
      ),
  });
  const ok =
    /^cmp_[a-z0-9]{12}$/.test(reference.trim()) &&
    /^[6-9]\d{9}$/.test(phone.replace(/\D/g, '').slice(-10));
  const c = track.data;
  return (
    <Container className="max-w-2xl py-10">
      <Seo
        title="Track a complaint"
        description="Check the status of a complaint you filed with Fincaploan using your reference number and phone number."
        canonical="/complaints/track"
        robots="noindex, follow"
      />
      <Breadcrumbs
        items={[
          { name: 'Home', to: '/' },
          { name: 'Complaints', to: '/complaints' },
          { name: 'Track a complaint' },
        ]}
      />
      <h1 className="text-3xl font-extrabold">Track a complaint</h1>
      <form
        className="mt-6 space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (ok && !track.isPending) track.mutate();
        }}
      >
        <TextField
          label="Reference number"
          required
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="cmp_xxxxxxxxxxxx"
          hint="You received it when you filed the complaint."
          autoComplete="off"
        />
        <TextField
          label="Mobile number used when filing"
          required
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        {err && (
          <p role="alert" className="text-sm text-danger">
            {err}
          </p>
        )}
        <Button type="submit" loading={track.isPending} disabled={!ok}>
          Show status
        </Button>
      </form>
      {c && (
        <Card className="mt-8 space-y-4 p-6" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold">{c.subject}</h2>
            <ComplaintStatusBadge status={c.status} />
          </div>
          <p className="text-xs text-muted">
            {c.categoryLabel} · filed {formatDate(c.openedAt)} · response due{' '}
            {formatDate(c.slaDueAt)}
          </p>
          {c.resolution && (
            <p className="rounded-lg bg-surface-blue p-3 text-sm">
              <span className="font-semibold text-ink">Our response: </span>
              {c.resolution}
            </p>
          )}
          <ComplaintTimeline entries={c.timeline} />
          {c.grievanceOfficer && (
            <div>
              <h3 className="mb-2 font-bold text-ink">Grievance officer</h3>
              <GrievanceOfficerCard officer={c.grievanceOfficer} />
            </div>
          )}
          <p className="text-xs text-muted">
            To add information or ask for a review,{' '}
            <Link className="font-semibold text-brand hover:underline" to="/contact">
              contact us
            </Link>{' '}
            and quote your reference number. If you file complaints while signed in, you can also
            message us and reopen them from your account.
          </p>
        </Card>
      )}
    </Container>
  );
}
