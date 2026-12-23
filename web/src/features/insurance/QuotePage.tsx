import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, Skeleton, TextField } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { ApiError } from '@/lib/api/client';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container, Disclosure } from '@/features/public/components/ui';
import { createQuote, fetchConsent, qk } from './api';
import { StepFields } from './components/StepFields';
import { clearDraft, loadDraft, saveContact, saveDraft, saveToken } from './storage';
import { isVertical } from './types';
import { useQuoteAvailability } from './useQuoteAvailability';
import { VERTICAL_DEFS, contactSchema, validateStep, type Values } from './verticals';

export const SOLICITATION = 'Insurance is the subject matter of solicitation.';

function Progress({ titles, index }: { titles: string[]; index: number }) {
  return (
    <ol
      className="mb-6 flex items-center gap-2 rounded-2xl border border-line bg-surface p-3 shadow-card"
      aria-label="Progress"
    >
      {titles.map((t, i) => (
        <li
          key={t}
          aria-current={i === index ? 'step' : undefined}
          className="flex flex-1 items-center gap-2 text-sm"
        >
          <span
            className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold transition-colors ${i < index ? 'bg-accent-deep text-white' : i === index ? 'bg-grad-brand text-white ring-4 ring-brand/20' : 'bg-surface-blue text-muted'}`}
          >
            {i < index ? '✓' : i + 1}
          </span>
          <span className={i === index ? 'font-semibold text-navy' : 'hidden text-muted md:inline'}>
            {t}
            <span className="sr-only">
              {i < index ? ' (completed)' : i === index ? ' (current step)' : ' (upcoming)'}
            </span>
          </span>
          {i < titles.length - 1 && <span className="h-px flex-1 bg-line" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

export default function QuotePage() {
  const { vertical } = useParams();
  const avail = useQuoteAvailability();
  if (!isVertical(vertical)) return <Navigate to="/insurance" replace />;
  if (!avail.settled)
    return (
      <Container className="py-10">
        <Skeleton className="h-64 rounded-3xl" />
      </Container>
    );
  if (!avail.available(vertical)) return <QuoteUnavailable vertical={vertical} />;
  return <QuoteForm key={vertical} vertical={vertical} />;
}

/** No insurer can quote this cover here: no form (we would collect details we cannot act on); compare plans instead. */
function QuoteUnavailable({ vertical }: { vertical: keyof typeof VERTICAL_DEFS }) {
  const def = VERTICAL_DEFS[vertical];
  const plural = def.title.toLowerCase();
  return (
    <Container className="max-w-2xl py-10">
      <Seo title={`${def.title} quote`} robots="noindex, follow" />
      <Breadcrumbs
        items={[
          { name: 'Home', to: '/' },
          { name: 'Insurance', to: '/insurance' },
          { name: def.title },
        ]}
      />
      <Card className="mt-4 rounded-3xl p-6 shadow-pop sm:p-8">
        <h1 className="text-xl font-bold sm:text-2xl">
          Online quotes for {plural} are not available yet
        </h1>
        <p className="mt-3 text-sm text-muted">
          Fincaploan does not have a quote connection with any insurer for {plural} yet, so we do
          not ask for your details here. You can compare plans using the details each insurer
          publishes (cover, waiting periods, exclusions and claim process), then get your exact
          premium and buy on the insurer&apos;s own website.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link
            to={`/insurance/${def.category}`}
            className="inline-flex h-11 items-center rounded-full bg-grad-brand px-5 font-semibold text-white shadow-card"
          >
            Compare {plural} plans
          </Link>
          <Link
            to="/insurance"
            className="inline-flex h-11 items-center rounded-full border border-line px-5 font-semibold text-navy"
          >
            All insurance
          </Link>
        </div>
        <p className="mt-4 text-xs text-muted">{SOLICITATION}</p>
      </Card>
    </Container>
  );
}

function QuoteForm({ vertical }: { vertical: keyof typeof VERTICAL_DEFS }) {
  const def = VERTICAL_DEFS[vertical];
  const nav = useNavigate();
  const steps = def.steps;
  const total = steps.length + 1; // + contact & consent
  const [draft] = useState(() => loadDraft(vertical));
  const [resumeAsked, setResumeAsked] = useState(!!draft);
  const [values, setValues] = useState<Values>(def.defaults);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [contact, setContact] = useState({ name: '', mobile: '', email: '' });
  const [agree, setAgree] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [drift, setDrift] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const consent = useQuery({
    queryKey: qk.consent('QUOTE_PROCESSING'),
    queryFn: () => fetchConsent('QUOTE_PROCESSING'),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  // autosave answers (never contact details) once the user has started
  useEffect(() => {
    if (!resumeAsked) saveDraft(vertical, values, step);
  }, [values, step, vertical, resumeAsked]);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  const titles = useMemo(() => [...steps.map((s) => s.title), 'Contact and consent'], [steps]);
  const isContact = step === steps.length;
  const cur = steps[step];

  const send = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      const c = consent.data;
      if (!c) throw new Error('consent unavailable');
      const body = {
        vertical,
        inputs: def.toRequest(values),
        contact: {
          name: contact.name.trim(),
          mobile: contact.mobile.trim(),
          ...(contact.email.trim() ? { email: contact.email.trim() } : {}),
        },
        consents: [{ purpose: c.purpose, version: c.version, granted: true }],
      };
      return createQuote(body);
    },
    onSuccess: (r) => {
      saveToken(r.publicId, r.token);
      saveContact(r.publicId, contact);
      clearDraft(vertical);
      nav(`/insurance/quote/${vertical}/results/${r.publicId}`);
    },
    onError: (e) => {
      if (!(e instanceof ApiError)) {
        setFormError(
          'We could not reach the server. Check your connection and try again; your answers are kept.',
        );
        return;
      }
      if (e.status === 409) {
        setDrift(true);
        setAgree(false);
        setFormError(null);
        void consent.refetch();
        return;
      }
      if (e.status === 429) {
        setFormError('Too many requests. Please wait a minute and try again.');
        return;
      }
      if (e.status === 404) {
        setFormError('Insurance quotes are not available right now.');
        return;
      }
      if (e.status === 503) {
        setFormError(
          'We cannot accept quote requests right now because the consent text is not configured. Please try again later.',
        );
        return;
      }
      setFormError(e.message);
    },
  });

  function next() {
    setFormError(null);
    if (isContact) {
      const errs = validateStep(contactSchema, contact);
      if (Object.keys(errs).length) {
        setErrors(errs);
        return;
      }
      setErrors({});
      send.mutate();
      return;
    }
    const errs = validateStep(cur!.schema, values);
    setErrors(errs);
    if (Object.keys(errs).length === 0) setStep(step + 1);
  }

  const patch = (p: Values) => {
    setValues((v) => ({ ...v, ...p }));
    setErrors({});
  };

  if (resumeAsked && draft)
    return (
      <Container className="max-w-2xl py-10">
        <Seo title={`${def.title} quote`} robots="noindex, follow" />
        <Card
          className="rounded-3xl p-6 shadow-pop sm:p-8"
          role="region"
          aria-label="Resume your quote"
        >
          <h1 className="text-xl font-bold">Continue where you left off?</h1>
          <p className="mt-2 text-sm text-muted">
            You started a {def.title.toLowerCase()} quote on this device. Your answers are saved
            here only, and contact details are never saved.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button
              onClick={() => {
                setValues({ ...def.defaults(), ...draft.values });
                setStep(Math.min(draft.step, steps.length - 1));
                setResumeAsked(false);
              }}
            >
              Resume
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                clearDraft(vertical);
                setResumeAsked(false);
              }}
            >
              Start over
            </Button>
          </div>
        </Card>
      </Container>
    );

  return (
    <Container className="max-w-2xl py-8 sm:py-12">
      <Seo
        title={`${def.title}: get quotes`}
        description={def.blurb}
        canonical={`/insurance/quote/${vertical}`}
        robots="noindex, follow"
      />
      <Breadcrumbs
        items={[
          { name: 'Home', to: '/' },
          { name: 'Insurance', to: '/insurance' },
          { name: def.title },
        ]}
      />
      <h1
        ref={heading}
        tabIndex={-1}
        className="mb-1 font-display text-3xl font-extrabold outline-none sm:text-4xl"
      >
        {def.title}: get quotes
      </h1>
      <p className="mb-5 text-sm text-muted">
        {def.blurb} Step {step + 1} of {total}.
      </p>
      <Progress titles={titles} index={step} />

      <Card className="rounded-3xl p-5 shadow-pop sm:p-8">
        {!isContact && cur ? (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              next();
            }}
          >
            <h2 className="mb-1 text-xl font-bold">{cur.title}</h2>
            {cur.blurb && <p className="mb-4 text-sm text-muted">{cur.blurb}</p>}
            <StepFields
              fields={cur.fields}
              values={values}
              errors={errors}
              onChange={patch}
              vertical={vertical}
            />
            <div className="mt-6 flex flex-wrap gap-2">
              {step > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setErrors({});
                    setStep(step - 1);
                  }}
                >
                  Back
                </Button>
              )}
              <Button type="submit" className="glow-btn rounded-full">
                Continue
              </Button>
            </div>
          </form>
        ) : (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              next();
            }}
            className="space-y-4"
          >
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <ShieldCheck className="size-5 text-brand" aria-hidden />
              Contact and consent
            </h2>
            <p className="text-sm text-muted">
              We use these to show your quotes and, only if you choose a plan, to follow up. We
              never ask for OTPs, card numbers or PAN here.
            </p>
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
              hint="Indian mobile number, with or without +91"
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
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                The consent text was updated while you were filling this in. Please read it again
                and accept to continue.
              </p>
            )}
            {consent.isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4" />
                <Skeleton className="h-4" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : consent.isError ? (
              <ErrorState compact error={consent.error} onRetry={() => void consent.refetch()} />
            ) : consent.data === null ? (
              <p
                role="alert"
                className="rounded-lg bg-surface-gold p-4 text-sm text-warning dark:text-amber-300"
              >
                Quotes are temporarily unavailable because our consent notice is not published. We
                cannot process your details without it.
              </p>
            ) : (
              consent.data && (
                <div className="rounded-2xl border border-line bg-surface-alt p-4">
                  <p className="whitespace-pre-line text-sm">{consent.data.text}</p>
                  <p className="mt-1 text-xs text-muted">Version {consent.data.version}</p>
                  <label className="mt-3 flex items-start gap-2 text-sm font-medium text-navy">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={agree}
                      onChange={(e) => setAgree(e.target.checked)}
                      aria-required
                    />
                    I have read and agree to the above
                  </label>
                </div>
              )
            )}
            {formError && (
              <p role="alert" className="text-sm text-danger">
                {formError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={send.isPending}
                onClick={() => {
                  setErrors({});
                  setStep(step - 1);
                }}
              >
                Back
              </Button>
              <Button
                type="submit"
                className="glow-btn rounded-full"
                loading={send.isPending}
                disabled={!agree || !consent.data || send.isPending}
              >
                Get quotes
              </Button>
            </div>
          </form>
        )}
      </Card>
      <div className="mt-4">
        <Disclosure>
          {SOLICITATION} Quotes are generated from the details you enter; the insurer decides the
          final premium after underwriting.{' '}
          <Link className="underline" to="/insurance">
            Browse insurance plans
          </Link>
          .
        </Disclosure>
      </div>
    </Container>
  );
}
