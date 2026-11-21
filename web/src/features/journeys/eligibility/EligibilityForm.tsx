import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Lock } from 'lucide-react';
import { ApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { evaluate, eligKeys, fetchConsent } from './api';
import { CATEGORY_BY_SLUG, stepsFor, type StepDef, type Values } from './config';
import { clearForm, loadForm, saveForm } from './draftStore';
import { Field, fieldId } from './Field';
import { toProfile, validateStep, visible, type Errors } from './schema';
import { CreditConsentSlot } from './CreditConsentSlot';

const CONSENT_PURPOSE = 'ELIGIBILITY_PROCESSING';
const CONSENT_STEP: StepDef = { id: 'consent', title: 'Your consent', fields: [] };

function Progress({ steps, idx }: { steps: StepDef[]; idx: number }) {
  return (
    <ol className="mb-8 flex items-center gap-2" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s.id} aria-current={i === idx ? 'step' : undefined} className="flex flex-1 items-center gap-1.5 text-sm">
          <span className={`grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold transition ${i < idx ? 'bg-accent-deep text-white' : i === idx ? 'bg-grad-brand text-white shadow-[var(--shadow-glow)] ring-4 ring-brand/15' : 'border border-line bg-surface-alt text-muted'}`}>{i < idx ? '✓' : i + 1}</span>
          <span className={i === idx ? 'hidden font-semibold text-navy sm:inline' : 'hidden text-muted lg:inline'}>{s.title}<span className="sr-only">{i < idx ? ' (completed)' : i === idx ? ' (current step)' : ' (upcoming)'}</span></span>
          {i < steps.length - 1 && <span className={`h-1 flex-1 rounded-full ${i < idx ? 'bg-accent-deep' : 'bg-line'}`} aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

export default function EligibilityForm() {
  const { category } = useParams();
  const cat = category ? CATEGORY_BY_SLUG.get(category) : undefined;
  if (!cat) return <Navigate to="/check-eligibility" replace />;
  return <FormBody key={cat.slug} slug={cat.slug} />;
}

function FormBody({ slug }: { slug: string }) {
  const cat = CATEGORY_BY_SLUG.get(slug)!;
  const nav = useNavigate();
  const qc = useQueryClient();
  const steps = useMemo(() => [...stepsFor(cat), CONSENT_STEP], [cat]);
  const saved = useMemo(() => loadForm(slug), [slug]);
  const [values, setValues] = useState<Values>(saved?.values ?? {});
  const [idx, setIdx] = useState(Math.min(saved?.step ?? 0, steps.length - 1));
  const [errors, setErrors] = useState<Errors>({});
  const [accepted, setAccepted] = useState(false);
  const [serverError, setServerError] = useState<string[] | null>(null);
  const [resumed, setResumed] = useState(!!saved && Object.keys(saved.values).length > 0);
  const summaryRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  // autosave (debounced); a failure to write storage is silent
  useEffect(() => {
    const t = setTimeout(() => saveForm(slug, { values, step: idx }), 250);
    return () => clearTimeout(t);
  }, [slug, values, idx]);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    headingRef.current?.focus();
  }, [idx]);

  const consent = useQuery({ queryKey: eligKeys.consent(CONSENT_PURPOSE), queryFn: () => fetchConsent(CONSENT_PURPOSE), staleTime: 0, enabled: idx === steps.length - 1 });

  const step = steps[idx]!;
  const isConsent = step.id === 'consent';
  const set = (name: string, v: string) => {
    setValues((p) => ({ ...p, [name]: v }));
    if (errors[name]) setErrors((e) => { const { [name]: _drop, ...rest } = e; return rest; });
  };
  const fail = (e: Errors) => { setErrors(e); requestAnimationFrame(() => summaryRef.current?.focus()); };

  const next = () => {
    const e = validateStep(step, values);
    if (Object.keys(e).length) return fail(e);
    setErrors({}); setIdx((i) => i + 1);
  };
  const back = () => { setErrors({}); setServerError(null); setIdx((i) => Math.max(0, i - 1)); };

  const submit = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      // validate every earlier step again: a stale draft must not reach the API
      for (let i = 0; i < steps.length - 1; i++) {
        const e = validateStep(steps[i]!, values);
        if (Object.keys(e).length) { setIdx(i); throw Object.assign(new Error('step'), { errors: e }); }
      }
      const c = consent.data;
      if (!c) throw new Error('consent-missing');
      return evaluate(toProfile(cat, values), [{ purpose: c.purpose, version: c.version, granted: true }]);
    },
    onSuccess: (r) => {
      qc.setQueryData(eligKeys.result(r.id, r.accessToken ?? null), r);
      nav(`/check-eligibility/results/${r.id}?t=${encodeURIComponent(r.accessToken ?? '')}`, { replace: true });
    },
    onError: (e) => {
      const stepErr = (e as { errors?: Errors }).errors;
      if (stepErr) return fail(stepErr);
      if (!(e instanceof ApiError)) { setServerError(['We could not reach the server. Check your connection and try again; your answers are kept.']); return; }
      if (e.status === 409) { setAccepted(false); void qc.invalidateQueries({ queryKey: eligKeys.consent(CONSENT_PURPOSE) }); setServerError(['The consent text has just been updated. Please read it again and accept to continue.']); return; }
      if (e.status === 429) { setServerError(['Too many checks from your network. Please wait a minute and try again.']); return; }
      if (e.status === 404) { setServerError([`${cat.title} checks are not available right now.`]); return; }
      if (e.status === 503) { setServerError(['We cannot run checks right now because the consent text is not configured. Please try again later.']); return; }
      setServerError(e.validationMessages.length ? e.validationMessages : [e.message]);
    },
  });

  const onConsentSubmit = () => {
    if (!accepted) return fail({ consent: 'Tick the box to agree, or choose “No, thanks”.' });
    setErrors({}); setServerError(null); submit.mutate();
  };

  const startOver = () => { clearForm(slug); setValues({}); setIdx(0); setErrors({}); setResumed(false); setAccepted(false); };
  const shown = step.fields.filter((f) => visible(f, values));
  const main = shown.filter((f) => !f.advanced);
  const more = shown.filter((f) => f.advanced);
  const errList = Object.entries(errors);

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-12">
      <Helmet><title>{`${cat.title}: check eligibility · Fincaploan`}</title><meta name="description" content={`Find ${cat.title.toLowerCase()} options you may qualify for, with indicative amount, EMI and rate. No impact on your credit score.`} /></Helmet>
      <nav aria-label="Breadcrumb" className="mb-3 text-sm"><Link to="/check-eligibility" className="u-link text-brand">All loan types</Link></nav>
      <h1 className="font-display text-3xl font-extrabold sm:text-4xl">{cat.title}: check eligibility</h1>
      <p className="mt-1 text-sm text-muted">{cat.blurb} Takes about 2 minutes. This is not a credit check and does not affect your credit score.</p>

      {resumed && (
        <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-blue px-4 py-3 text-sm">
          <span>We restored the answers you entered earlier in this browser tab.</span>
          <button type="button" onClick={startOver} className="u-link font-semibold text-brand">Start over</button>
        </div>
      )}

      <Card className="mt-6 p-5 shadow-pop sm:p-9">
        <Progress steps={steps} idx={idx} />
        <h2 ref={headingRef} tabIndex={-1} className="font-display text-2xl font-bold outline-none">{step.title}</h2>
        {step.intro && <p className="mt-1 text-sm text-muted">{step.intro}</p>}

        {errList.length > 0 && (
          <div ref={summaryRef} tabIndex={-1} role="alert" className="mt-4 rounded-xl border border-danger bg-red-50 p-4 text-sm outline-none">
            <p className="font-semibold text-danger">Please fix {errList.length === 1 ? 'this' : `these ${errList.length}`} before continuing</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {errList.map(([name, msg]) => (
                <li key={name}>{name === 'consent' ? <a href="#consent-check" className="u-link">{msg}</a> : <a href={`#${fieldId(name)}`} className="u-link" onClick={(ev) => { ev.preventDefault(); document.getElementById(fieldId(name))?.focus(); }}>{step.fields.find((f) => f.name === name)?.label ?? name}: {msg}</a>}</li>
              ))}
            </ul>
          </div>
        )}

        {!isConsent ? (
          <form className="mt-5 space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); next(); }}>
            {main.map((f) => <Field key={f.name} def={f} value={values[f.name] ?? ''} error={errors[f.name]} onChange={(v) => set(f.name, v)} />)}
            {more.length > 0 && (
              <details className="rounded-xl border border-line px-4 py-3" open={more.some((f) => errors[f.name])}>
                <summary className="cursor-pointer text-sm font-semibold text-navy">More details (optional): helps us match you better</summary>
                <div className="mt-4 space-y-5">{more.map((f) => <Field key={f.name} def={f} value={values[f.name] ?? ''} error={errors[f.name]} onChange={(v) => set(f.name, v)} />)}</div>
              </details>
            )}
            <div className="flex items-center justify-between gap-3 pt-2">
              {idx > 0 ? <Button type="button" variant="outline" className="rounded-full" onClick={back}><ArrowLeft className="size-4" aria-hidden />Back</Button> : <span />}
              <Button type="submit" size="lg" className="glow-btn rounded-full">Continue<ArrowRight className="size-4" aria-hidden /></Button>
            </div>
          </form>
        ) : (
          <form className="mt-5 space-y-5" noValidate onSubmit={(e) => { e.preventDefault(); onConsentSubmit(); }}>
            <ul className="space-y-1.5 text-sm text-muted">
              <li>We use your answers only to work out which lenders’ rules you meet and to estimate amount, EMI and rate.</li>
              <li>This is not a credit check. Your credit score is not touched, and we do not ask for your PAN or Aadhaar here.</li>
              <li>Nothing is shared with any lender until you choose an offer and agree separately.</li>
            </ul>
            <CreditConsentSlot />
            {consent.isLoading ? <Skeleton className="h-24" /> : consent.isError ? <ErrorState error={consent.error} onRetry={() => void consent.refetch()} compact /> : !consent.data ? (
              <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-warning">The consent text is not available at the moment, so we cannot run the check. Please try again later.</p>
            ) : (
              <div className="rounded-xl border border-line p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Consent text, version {consent.data.version}</p>
                <p className="mt-2 text-sm">{consent.data.text}</p>
                <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm">
                  <input id="consent-check" type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--color-brand)]" checked={accepted} onChange={(e) => { setAccepted(e.target.checked); setErrors({}); }} aria-describedby={errors.consent ? 'consent-err' : undefined} aria-invalid={!!errors.consent} />
                  <span>I have read and agree to the above.</span>
                </label>
                {errors.consent && <p id="consent-err" className="mt-2 text-xs text-danger">{errors.consent}</p>}
              </div>
            )}
            {serverError && <div role="alert" className="rounded-xl border border-danger bg-red-50 p-4 text-sm text-danger">{serverError.map((m, i) => <p key={i}>{m}</p>)}</div>}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <Button type="button" variant="outline" onClick={back}><ArrowLeft className="size-4" aria-hidden />Back</Button>
              <div className="flex flex-wrap items-center gap-3">
                <Button asChild variant="ghost"><Link to="/loans">No, thanks</Link></Button>
                <Button type="submit" size="lg" className="glow-btn rounded-full" loading={submit.isPending} disabled={!consent.data}><Lock className="size-4" aria-hidden />Check my eligibility</Button>
              </div>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
