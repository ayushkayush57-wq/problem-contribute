import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Phone, Plus, ShieldCheck } from 'lucide-react';
import { Badge, Card, EmptyState, SelectField, TextField } from '@/components/ui/primitives';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { ConfirmDialog } from '@/components/admin/kit';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, formatPaise, titleCase } from '@/lib/formatting';
import { ListSkeleton, Page } from '@/features/account/pages/common';
import {
  createPolicy,
  deletePolicy,
  getPolicy,
  listPolicies,
  muteSubject,
  policySuggestions,
  rk,
  updatePolicy,
} from './api';
import { MuteButton, RemindersPanel, SourceBadge } from './components';
import { FREQUENCIES, isRupees, POLICY_TYPES, renewalLabel, rupeesToPaiseString } from './logic';
import type { Policy, PolicyInput } from './types';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date');
const schema = z
  .object({
    insurerName: z.string().trim().min(2, 'Enter the insurer name').max(100),
    type: z.string().min(1),
    policyNumber: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z0-9][A-Za-z0-9 /-]{3,39}$/,
        'Policy number: 4 to 40 letters, digits, spaces, - or /',
      ),
    startDate: day,
    endDate: day,
    premium: z
      .string()
      .refine(isRupees, 'Enter an amount in rupees, for example 12500 or 12500.50'),
    sumAssured: z.string().refine(isRupees, 'Enter an amount in rupees'),
    premiumFrequency: z.string(),
    nextPremiumDue: z
      .string()
      .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Choose a date'),
  })
  .refine((v) => v.endDate >= v.startDate, {
    path: ['endDate'],
    message: 'The end date cannot be before the start date',
  });
type Form = z.infer<typeof schema>;

function PolicyForm({
  prefill,
  onDone,
}: {
  prefill?: { insurerName?: string | null; applicationId?: string };
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const f = useForm<Form>({
    resolver: zodResolver(schema),
    defaultValues: {
      insurerName: prefill?.insurerName ?? '',
      type: 'HEALTH',
      policyNumber: '',
      startDate: '',
      endDate: '',
      premium: '',
      sumAssured: '',
      premiumFrequency: '',
      nextPremiumDue: '',
    },
  });
  const save = useMutation({
    mutationFn: (v: Form) => {
      const b: PolicyInput = {
        insurerName: v.insurerName,
        type: v.type as PolicyInput['type'],
        policyNumber: v.policyNumber,
        startDate: v.startDate,
        endDate: v.endDate,
      };
      const premium = rupeesToPaiseString(v.premium);
      const sum = rupeesToPaiseString(v.sumAssured);
      if (premium) b.premiumMinor = premium;
      if (sum) b.sumAssuredMinor = sum;
      if (v.premiumFrequency)
        b.premiumFrequency = v.premiumFrequency as PolicyInput['premiumFrequency'];
      if (v.nextPremiumDue) b.nextPremiumDue = v.nextPremiumDue;
      if (prefill?.applicationId) b.applicationId = prefill.applicationId;
      return createPolicy(b);
    },
    onSuccess: () => {
      toast.success('Policy saved to your locker');
      void qc.invalidateQueries({ queryKey: rk.policies });
      void qc.invalidateQueries({ queryKey: rk.suggestions });
      void qc.invalidateQueries({ queryKey: rk.reminders });
      onDone();
    },
  });
  const e = f.formState.errors;
  return (
    <form onSubmit={f.handleSubmit((v) => save.mutate(v))} className="space-y-3" noValidate>
      <p className="rounded-lg bg-surface-blue p-3 text-xs text-muted">
        You are typing in what is on your policy document. We do not check it with the insurer. Do
        not enter anything else from the document.
      </p>
      <TextField
        label="Insurer"
        required
        error={e.insurerName?.message}
        {...f.register('insurerName')}
      />
      <SelectField
        label="Type of policy"
        options={POLICY_TYPES.map(([value, label]) => ({ value, label }))}
        {...f.register('type')}
      />
      <TextField
        label="Policy number"
        required
        autoComplete="off"
        error={e.policyNumber?.message}
        hint="Stored encrypted. Only the last four characters are shown on screen."
        {...f.register('policyNumber')}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <TextField
          label="Start date"
          type="date"
          required
          error={e.startDate?.message}
          {...f.register('startDate')}
        />
        <TextField
          label="End / renewal date"
          type="date"
          required
          error={e.endDate?.message}
          {...f.register('endDate')}
        />
        <TextField
          label="Premium (₹, optional)"
          inputMode="decimal"
          error={e.premium?.message}
          {...f.register('premium')}
        />
        <SelectField
          label="Premium paid"
          placeholder="Not sure"
          options={FREQUENCIES.map(([value, label]) => ({ value, label }))}
          {...f.register('premiumFrequency')}
        />
        <TextField
          label="Sum assured (₹, optional)"
          inputMode="decimal"
          error={e.sumAssured?.message}
          {...f.register('sumAssured')}
        />
        <TextField
          label="Next premium due (optional)"
          type="date"
          error={e.nextPremiumDue?.message}
          {...f.register('nextPremiumDue')}
        />
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={save.isPending}>
          Save policy
        </Button>
      </div>
    </form>
  );
}

function Detail({ id }: { id: string }) {
  const q = useQuery({ queryKey: rk.policy(id), queryFn: () => getPolicy(id) });
  if (q.isLoading) return <ListSkeleton rows={2} />;
  if (q.isError || !q.data)
    return <ErrorState compact error={q.error} onRetry={() => void q.refetch()} />;
  const p = q.data;
  const g = p.claimGuide;
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted">Policy number</dt>
          <dd className="font-mono">{p.policyNumber}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Period</dt>
          <dd>
            {formatDate(p.startDate)} to {formatDate(p.endDate)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Premium</dt>
          <dd>
            {p.premiumMinor
              ? `${formatPaise(p.premiumMinor)}${p.premiumFrequency ? ` · ${titleCase(p.premiumFrequency)}` : ''}`
              : 'Not entered'}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Sum assured</dt>
          <dd>{p.sumAssuredMinor ? formatPaise(p.sumAssuredMinor) : 'Not entered'}</dd>
        </div>
        {p.nextPremiumDue && (
          <div>
            <dt className="text-xs text-muted">Next premium due</dt>
            <dd>{formatDate(p.nextPremiumDue)}</dd>
          </div>
        )}
        <div>
          <dt className="text-xs text-muted">Where this came from</dt>
          <dd>
            {p.sourceLabel}
            {p.application ? ` (application ${p.application.reference})` : ''}
          </dd>
        </div>
      </dl>
      <section aria-label="Insurer customer care" className="rounded-2xl bg-surface-blue p-4">
        <h3 className="flex items-center gap-1.5 font-semibold text-navy">
          <Phone className="size-4" aria-hidden />
          Insurer customer care
        </h3>
        {p.insurerContact ? (
          <ul className="mt-1 space-y-0.5">
            <li>{p.insurerContact.insurer}</li>
            {p.insurerContact.phone && (
              <li>
                Phone:{' '}
                <a
                  className="underline"
                  href={`tel:${p.insurerContact.phone.replace(/[^+\d]/g, '')}`}
                >
                  {p.insurerContact.phone}
                </a>
              </li>
            )}
            {p.insurerContact.email && (
              <li>
                Email:{' '}
                <a className="underline" href={`mailto:${p.insurerContact.email}`}>
                  {p.insurerContact.email}
                </a>
              </li>
            )}
            {p.insurerContact.url && (
              <li>
                <a
                  className="underline"
                  href={p.insurerContact.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Insurer website<span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
            )}
            <li className="text-xs text-muted">
              Contact details published by the insurer to Fincaploan. Check them against your policy
              document.
            </li>
          </ul>
        ) : (
          <p className="mt-1 text-muted">
            We do not hold published customer-care details for this insurer. Use the helpline
            printed on your policy document.
          </p>
        )}
      </section>
      {g && (
        <section aria-label="Claim help">
          <h3 className="font-semibold text-navy">{g.title}</h3>
          <p className="text-xs text-muted">
            General guidance written by Fincaploan. It is not advice from your insurer; your policy
            wording always decides.
          </p>
          {g.before.length > 0 && (
            <>
              <h4 className="mt-2 font-medium">Before you need it</h4>
              <ul className="list-disc pl-5">
                {g.before.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </>
          )}
          <h4 className="mt-2 font-medium">Steps</h4>
          <ol className="list-decimal pl-5">
            {g.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <h4 className="mt-2 font-medium">Documents usually asked for</h4>
          <ul className="list-disc pl-5">
            {g.documents.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <h4 className="mt-2 font-medium">Good to know</h4>
          <ul className="list-disc pl-5">
            {g.tips.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function PolicyCard({ p, onOpen }: { p: Policy; onOpen: () => void }) {
  const qc = useQueryClient();
  const r = renewalLabel(p.daysToRenewal);
  const mute = useMutation({
    mutationFn: () =>
      muteSubject({ subjectType: 'policy', subjectId: p.id, muted: !p.remindersMuted }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rk.policies });
      void qc.invalidateQueries({ queryKey: rk.reminders });
    },
  });
  const [del, setDel] = useState(false);
  const remove = useMutation({
    mutationFn: () => deletePolicy(p.id),
    onSuccess: () => {
      toast.success('Policy removed');
      setDel(false);
      void qc.invalidateQueries({ queryKey: rk.policies });
      void qc.invalidateQueries({ queryKey: rk.reminders });
    },
  });
  const mark = useMutation({
    mutationFn: (status: string) => updatePolicy(p.id, { status }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: rk.policies });
    },
  });
  return (
    <li>
      <Card className="card-premium relative overflow-hidden p-5 pl-6">
        <span
          className={`absolute inset-y-0 left-0 w-1.5 ${p.status === 'ACTIVE' ? 'bg-grad-brand' : 'bg-line'}`}
          aria-hidden="true"
        />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 gap-3">
            <span
              className="grid size-11 shrink-0 place-items-center rounded-2xl bg-surface-blue text-brand"
              aria-hidden="true"
            >
              <ShieldCheck className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="font-display text-lg font-bold text-navy dark:text-white">
                {p.insurerName}{' '}
                <span className="font-normal text-muted">
                  · {titleCase(p.type)} · {p.policyNumberMasked}
                </span>
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={p.status === 'ACTIVE' ? r.tone : 'neutral'}>
                  {p.status === 'ACTIVE' ? r.text : titleCase(p.status)}
                </Badge>
                <span className="text-muted">Ends {formatDate(p.endDate)}</span>
                <SourceBadge label={p.sourceLabel} platform={p.source === 'PLATFORM'} />
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={onOpen}>
              Details and claim help
              <span className="sr-only">
                {' '}
                for {p.insurerName} {p.policyNumberMasked}
              </span>
            </Button>
            <MuteButton
              muted={p.remindersMuted}
              busy={mute.isPending}
              onToggle={() => mute.mutate()}
              what={`${p.insurerName} ${p.policyNumberMasked}`}
            />
            {p.status === 'ACTIVE' && (
              <Button
                size="sm"
                variant="ghost"
                loading={mark.isPending}
                onClick={() => mark.mutate('EXPIRED')}
              >
                Mark as ended<span className="sr-only"> {p.insurerName}</span>
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setDel(true)}>
              Remove
              <span className="sr-only">
                {' '}
                {p.insurerName} {p.policyNumberMasked}
              </span>
            </Button>
          </div>
        </div>
        <ConfirmDialog
          open={del}
          onOpenChange={setDel}
          title="Remove this policy?"
          danger
          confirmLabel="Remove"
          loading={remove.isPending}
          onConfirm={() => remove.mutate()}
          body="It leaves your locker and its pending reminders are deleted. Your actual policy with the insurer is not affected."
        />
      </Card>
    </li>
  );
}

export default function PoliciesPage() {
  const q = useQuery({ queryKey: rk.policies, queryFn: listPolicies });
  const sug = useQuery({ queryKey: rk.suggestions, queryFn: policySuggestions });
  const [adding, setAdding] = useState<null | {
    insurerName?: string | null;
    applicationId?: string;
  }>(null);
  const [open, setOpen] = useState<Policy | null>(null);
  return (
    <Page
      title="Policy locker"
      description="Keep track of insurance policies you already hold and get a heads-up before they end. Everything marked “Added by you” is what you typed in; we do not verify it."
      actions={
        <Button className="glow-btn rounded-full" onClick={() => setAdding({})}>
          <Plus className="size-4" aria-hidden />
          Add a policy
        </Button>
      }
    >
      {sug.data && sug.data.length > 0 && (
        <Card
          className="mb-5 rounded-2xl border-brand/30 bg-surface-blue p-5"
          role="region"
          aria-label="Policies bought through Fincaploan"
        >
          <h2 className="font-semibold text-navy">Policies you bought through Fincaploan</h2>
          <ul className="mt-2 space-y-2">
            {sug.data.map((s) => (
              <li
                key={s.applicationId}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span>
                  {s.productName ?? 'Policy'}
                  {s.insurerName ? ` · ${s.insurerName}` : ''}{' '}
                  <span className="text-muted">({s.reference})</span>
                  <span className="block text-xs text-muted">{s.note}</span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setAdding({ insurerName: s.insurerName, applicationId: s.applicationId })
                  }
                >
                  Add details<span className="sr-only"> for {s.reference}</span>
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {q.isLoading ? (
        <ListSkeleton rows={2} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data?.length ? (
        <EmptyState
          icon={<ShieldCheck className="size-8 text-brand" />}
          title="No policies saved yet"
          body="Add a policy to see its renewal date, get reminders and read claim guidance."
          action={<Button onClick={() => setAdding({})}>Add a policy</Button>}
        />
      ) : (
        <ul className="space-y-3">
          {q.data.map((p) => (
            <PolicyCard key={p.id} p={p} onOpen={() => setOpen(p)} />
          ))}
        </ul>
      )}
      <RemindersPanel
        kinds={['POLICY_RENEWAL', 'PREMIUM_DUE']}
        heading="Renewal and premium reminders"
      />
      <Modal open={!!adding} onOpenChange={(o) => !o && setAdding(null)} title="Add a policy">
        {adding && <PolicyForm prefill={adding} onDone={() => setAdding(null)} />}
      </Modal>
      <Modal
        side
        open={!!open}
        onOpenChange={(o) => !o && setOpen(null)}
        title={open ? `${open.insurerName} · ${open.policyNumberMasked}` : 'Policy'}
      >
        {open && <Detail id={open.id} />}
      </Modal>
    </Page>
  );
}
