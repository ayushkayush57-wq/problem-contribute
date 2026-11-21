import RequestCallback from '@/components/public/RequestCallback';
import { useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, ShieldCheck } from 'lucide-react';
import { ApiError } from '@/lib/api/client';
import { getClickId } from '@/features/public/attribution';
import { Button } from '@/components/ui/button';
import { Card, Skeleton, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { titleCase } from '@/lib/formatting';
import { fetchConsent, fetchProduct, leadKeys, submitLead, type ConsentCurrent } from './lead/api';
import { buildLeadBody, IdempotencyKeys, leadFormSchema, type ConsentChoice, type LeadFormValues } from './lead/schema';

type Step = 'details' | 'consent' | 'done';
const STEPS: { id: Step; label: string }[] = [{ id: 'details', label: 'Your details' }, { id: 'consent', label: 'Consent' }, { id: 'done', label: 'Confirmation' }];

function Progress({ step }: { step: Step }) {
  const idx = STEPS.findIndex((s) => s.id === step);
  return (
    <ol className="mb-8 flex items-center gap-2" aria-label="Progress">
      {STEPS.map((s, i) => (
        <li key={s.id} aria-current={i === idx ? 'step' : undefined} className="flex flex-1 items-center gap-2 text-sm">
          <span className={`grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold transition ${i < idx ? 'bg-accent-deep text-white' : i === idx ? 'bg-grad-brand text-white shadow-[var(--shadow-glow)] ring-4 ring-brand/15' : 'border border-line bg-surface-alt text-muted'}`}>{i < idx ? '✓' : i + 1}</span>
          <span className={`${i === idx ? 'font-semibold text-navy' : 'hidden text-muted sm:inline'}`}>{s.label}<span className="sr-only">{i < idx ? ' (completed)' : i === idx ? ' (current step)' : ' (upcoming)'}</span></span>
          {i < STEPS.length - 1 && <span className={`h-1 flex-1 rounded-full ${i < idx ? 'bg-accent-deep' : 'bg-line'}`} aria-hidden />}
        </li>))}
    </ol>
  );
}

export default function EnquiryPage() {
  const { slug } = useParams();
  const [sp] = useSearchParams();
  const categoryKey = sp.get('category') ?? undefined;
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>('details');
  const [reference, setReference] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [drift, setDrift] = useState(false);
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const keys = useRef(new IdempotencyKeys());

  const product = useQuery({ queryKey: leadKeys.product(slug ?? ''), queryFn: () => fetchProduct(slug!), enabled: !!slug, retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2 });
  const lead = useQuery({ queryKey: leadKeys.consent('LEAD_SUBMISSION'), queryFn: () => fetchConsent('LEAD_SUBMISSION'), staleTime: 0, refetchOnWindowFocus: true });
  const partner = useQuery({ queryKey: leadKeys.consent('PARTNER_SHARING'), queryFn: () => fetchConsent('PARTNER_SHARING'), staleTime: 0 });
  const marketing = useQuery({ queryKey: leadKeys.consent('MARKETING_COMMS'), queryFn: () => fetchConsent('MARKETING_COMMS'), staleTime: 0 });

  const form = useForm<LeadFormValues>({ resolver: zodResolver(leadFormSchema), mode: 'onTouched', defaultValues: { name: '', phone: '', email: '', city: '', requestedAmount: '', promoCode: '' } });

  const optional = useMemo(() => [partner.data, marketing.data].filter((c): c is ConsentCurrent => !!c), [partner.data, marketing.data]);
  const target = slug ? { productSlug: slug } : categoryKey ? { categoryKey } : null;

  const send = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      const lc = lead.data; if (!lc || !target) throw new Error('unavailable');
      const consents: ConsentChoice[] = [{ purpose: lc.purpose, version: lc.version, granted: true }, ...optional.map((c) => ({ purpose: c.purpose, version: c.version, granted: !!accepted[c.purpose] }))];
      const body = buildLeadBody(form.getValues(), target, consents, { clickId: getClickId(), landingPage: window.location.pathname });
      return submitLead(body, keys.current.keyFor(body));
    },
    onSuccess: (r) => { setReference(r.reference); setStep('done'); keys.current.reset(); form.reset(); },
    onError: (e) => {
      if (!(e instanceof ApiError)) { setFormError('We could not reach the server. Check your connection and try again; your details are kept.'); return; }
      if (e.status === 409) { setDrift(true); setAccepted({}); setFormError(null); void qc.invalidateQueries({ queryKey: ['lead', 'consent'] }); return; }
      if (e.status === 422) { keys.current.reset(); setFormError('Your previous attempt conflicted with this one. Please review and submit again.'); return; }
      if (e.status === 429) { setFormError('Too many requests. Please wait a minute and try again.'); return; }
      if (e.status === 404) { setFormError('This product or category is no longer available.'); return; }
      if (e.status === 503) { setFormError('We cannot accept enquiries right now because the consent text is not configured. Please try again later.'); return; }
      if (e.status === 400) { setFormError(e.message); setStep('details'); return; }
      setFormError(e.message);
    },
  });

  const name = product.data?.name ?? (categoryKey ? titleCase(categoryKey) : 'a loan');
  const title = `Enquire about ${name}`;

  if (!target) {
    return <Shell title="Enquiry"><Card className="p-8 text-center"><p>Choose a product or category first.</p><Button asChild className="mt-4"><Link to="/loans">Browse loans</Link></Button></Card></Shell>;
  }
  if (slug && product.isError) {
    const nf = product.error instanceof ApiError && product.error.status === 404;
    return <Shell title="Enquiry">{nf ? <Card className="p-8 text-center"><h1 className="text-xl font-bold">This product is not available</h1><p className="mt-2 text-sm text-muted">It may have been withdrawn or is not currently listed.</p><Button asChild className="mt-4"><Link to="/loans">Browse loans</Link></Button></Card> : <ErrorState error={product.error} onRetry={() => product.refetch()} />}</Shell>;
  }

  const leadMissing = lead.isSuccess && lead.data === null;
  const consentDisabled = !lead.data || !accepted[lead.data.purpose] || send.isPending;

  return (
    <Shell title={title}>
      <Progress step={step} />
      {step !== 'done' && (
        <Card className="mb-4 border-brand/20 bg-surface-blue p-4 text-sm">
          {slug && product.isLoading ? <Skeleton className="h-10" /> : (
            <p><span className="font-semibold text-navy">{name}</span>{product.data && <> · {product.data.provider.name} · {product.data.category.name}</>}</p>)}
          {product.data?.notice && <p className="mt-1 text-xs text-muted">{product.data.notice}</p>}
        </Card>)}

      {step === 'details' && (
        <Card className="p-5 shadow-pop sm:p-8">
          <form noValidate className="space-y-4" onSubmit={form.handleSubmit(() => { setFormError(null); setStep('consent'); })}>
            <p className="text-sm text-muted">Tell us how to reach you. We will never ask for your password, OTP, card number or PAN here.</p>
            <TextField label="Full name" autoComplete="name" required error={form.formState.errors.name?.message} {...form.register('name')} />
            <TextField label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" required hint="Indian mobile number, with or without +91" error={form.formState.errors.phone?.message} {...form.register('phone')} />
            <TextField label="Email (optional)" type="email" autoComplete="email" error={form.formState.errors.email?.message} {...form.register('email')} />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField label="City (optional)" autoComplete="address-level2" error={form.formState.errors.city?.message} {...form.register('city')} />
              <TextField label="Amount needed in ₹ (optional)" inputMode="decimal" error={form.formState.errors.requestedAmount?.message} {...form.register('requestedAmount')} />
            </div>
            <TextField label="Promo code (optional)" error={form.formState.errors.promoCode?.message} {...form.register('promoCode')} />
            {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
            <Button type="submit" size="lg" className="glow-btn w-full rounded-full sm:w-auto">Continue</Button>
          </form>
        </Card>)}

      {step === 'consent' && (
        <Card className="p-5 shadow-pop sm:p-8">
          <h2 className="flex items-center gap-2 text-lg font-bold"><ShieldCheck className="size-5 text-brand" aria-hidden />Review and consent</h2>
          {drift && <p role="alert" className="mt-3 flex gap-2 rounded-lg bg-amber-50 p-3 text-sm text-warning"><AlertTriangle className="size-4 shrink-0 mt-0.5" aria-hidden />The consent text was updated while you were filling this in. Please read it again and accept to continue.</p>}
          {lead.isLoading ? <div className="mt-4 space-y-2"><Skeleton className="h-4" /><Skeleton className="h-4" /><Skeleton className="h-4 w-2/3" /></div>
            : lead.isError ? <div className="mt-4"><ErrorState compact error={lead.error} onRetry={() => lead.refetch()} /></div>
            : leadMissing ? <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-4 text-sm text-warning">Enquiries are temporarily unavailable because our consent notice is not published. We cannot collect your details without it. Please try again later.</p>
            : lead.data && (
              <div className="mt-4 space-y-4">
                <ConsentBlock c={lead.data} required checked={!!accepted[lead.data.purpose]} onChange={(v) => setAccepted((a) => ({ ...a, [lead.data!.purpose]: v }))} label="I have read and agree to the above" />
                {optional.map((c) => <ConsentBlock key={c.purpose} c={c} checked={!!accepted[c.purpose]} onChange={(v) => setAccepted((a) => ({ ...a, [c.purpose]: v }))} label={`${titleCase(c.purpose)} (optional)`} />)}
              </div>)}
          {formError && <p role="alert" className="mt-4 text-sm text-danger">{formError}</p>}
          <div className="mt-6 flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => { setStep('details'); setFormError(null); }} disabled={send.isPending}>Back</Button>
            <Button size="lg" className="glow-btn rounded-full" loading={send.isPending} disabled={consentDisabled || leadMissing} onClick={() => { setFormError(null); setDrift(false); send.mutate(); }}>Submit enquiry</Button>
          </div>
        </Card>)}

      {step === 'done' && (
        <Card className="p-6 text-center sm:p-8" role="status">
          <span className="mx-auto grid size-20 place-items-center rounded-full bg-surface-green"><CheckCircle2 className="size-12 text-accent-deep" aria-hidden /></span>
          <h2 className="mt-3 font-display text-3xl font-extrabold">Enquiry received</h2>
          <p className="mt-2 text-sm text-muted">Your reference</p>
          <p className="mt-1 select-all font-mono text-lg font-bold text-navy">{reference}</p>
          <div className="mx-auto mt-6 max-w-md text-left text-sm text-ink">
            <p className="font-semibold text-navy">What happens next</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>We review your enquiry and may contact you on the mobile number you gave.</li>
              <li>Your details are shared with the provider only as described in the consent you accepted.</li>
              <li>The provider decides on eligibility and final terms. This enquiry is not an application, offer or approval.</li>
            </ol>
          </div>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Button asChild variant="outline"><Link to="/login">Customer login</Link></Button>
            <Button asChild><Link to="/loans">Keep browsing</Link></Button>
          </div>
        </Card>)}
    </Shell>
  );
}

function ConsentBlock({ c, checked, onChange, label, required }: { c: ConsentCurrent; checked: boolean; onChange: (v: boolean) => void; label: string; required?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-surface-alt p-4">
      <p className="whitespace-pre-line text-sm text-ink">{c.text}</p>
      <p className="mt-1 text-xs text-muted">Version {c.version}</p>
      <label className="mt-3 flex items-start gap-2 text-sm font-medium text-navy"><input type="checkbox" className="mt-0.5 size-5 accent-[var(--color-brand)]" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-required={required} />{label}</label>
    </div>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <Helmet><title>{`${title} · Fincaploan`}</title><meta name="robots" content="noindex,follow" /></Helmet>
      <h1 className="mb-6 font-display text-3xl font-extrabold sm:text-4xl">{title}</h1>
      {children}
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl bg-surface-blue p-4 text-sm"><span>Would you rather talk to someone?</span><RequestCallback topic="ELIGIBILITY_HELP" /></div>
    </div>
  );
}
