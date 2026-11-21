import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, SelectField, TextAreaField, TextField } from '@/components/ui/primitives';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { useAuth } from '@/lib/auth/AuthProvider';
import { fileAnonymous, fileMine, getMeta, ck, type ComplaintSummary } from '../api';

const PHONE = /^[6-9]\d{9}$/;

export default function FileComplaint() {
  const { principal } = useAuth();
  const customer = principal?.type === 'CUSTOMER';
  const [sp] = useSearchParams();
  const meta = useQuery({ queryKey: ck.meta, queryFn: getMeta });
  const [category, setCategory] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<ComplaintSummary | null>(null);
  const application = sp.get('application') ?? undefined;
  const productSlug = sp.get('product') ?? undefined;
  const submit = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const base = {
        category,
        subject: subject.trim(),
        body: body.trim(),
        applicationId: customer ? application : undefined,
        productSlug,
      };
      return customer
        ? fileMine(base)
        : fileAnonymous({ ...base, phone: phone.replace(/\D/g, '').slice(-10), consent: true });
    },
    onSuccess: (r) => {
      setDone(r);
      setErr('');
    },
    onError: (e) =>
      setErr(
        e instanceof Error ? e.message : 'We could not file your complaint. Please try again.',
      ),
  });
  const phoneOk = customer || PHONE.test(phone.replace(/\D/g, '').slice(-10));
  const valid =
    !!category &&
    subject.trim().length >= 5 &&
    body.trim().length >= 20 &&
    phoneOk &&
    (customer || consent);

  return (
    <Container className="max-w-2xl py-10">
      <Seo
        title="File a complaint"
        description="Tell us about a problem with Fincaploan or a provider you found through us. Every complaint gets a reference number and a response time."
        canonical="/complaints/new"
      />
      <Breadcrumbs
        items={[
          { name: 'Home', to: '/' },
          { name: 'Complaints', to: '/complaints' },
          { name: 'File a complaint' },
        ]}
      />
      <h1 className="text-3xl font-extrabold">File a complaint</h1>
      {done ? (
        <Card className="mt-6 space-y-3 p-6" role="status">
          <p className="flex items-center gap-2 text-lg font-bold text-ink">
            <CheckCircle2 className="size-5 text-success" aria-hidden />
            We have received your complaint
          </p>
          <p className="text-sm">
            Your reference number is <strong className="font-mono text-base">{done.id}</strong>.
            Please keep it.
          </p>
          <p className="text-sm text-muted">
            We aim to resolve it by{' '}
            {new Date(done.slaDueAt).toLocaleDateString('en-IN', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })}
            .
          </p>
          {customer ? (
            <Button asChild>
              <Link to={`/account/complaints/${done.id}`}>Follow your complaint</Link>
            </Button>
          ) : (
            <Button asChild>
              <Link to="/complaints/track">Track with your reference and phone number</Link>
            </Button>
          )}
        </Card>
      ) : (
        <form
          className="mt-6 space-y-5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !submit.isPending) submit.mutate();
          }}
        >
          <p className="text-sm text-muted">
            {customer
              ? 'You are signed in, so this complaint is linked to your account and you can follow it there.'
              : 'You do not need an account. We only use your phone number to look into this complaint.'}{' '}
            Please do not include card numbers, passwords, OTPs or Aadhaar numbers.
          </p>
          <SelectField
            label="What is it about?"
            required
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Choose a category"
            options={(meta.data?.categories ?? []).map((c) => ({ value: c.key, label: c.label }))}
          />
          <TextField
            label="Subject"
            required
            maxLength={160}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            hint="A short title, at least 5 characters."
          />
          <TextAreaField
            label="What happened?"
            required
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            hint="At least 20 characters. Include dates, the provider and the product if you can."
          />
          {!customer && (
            <>
              <TextField
                label="Mobile number"
                required
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                error={phone && !phoneOk ? 'Enter a 10 digit Indian mobile number' : undefined}
                hint="Used to look into your complaint and to let you track it."
              />
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 size-5 shrink-0"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                <span>
                  I ask Fincaploan to keep the details of my complaint and this phone number, and to
                  use them only to look into and answer this complaint.
                </span>
              </label>
            </>
          )}
          {application && customer && (
            <p className="text-xs text-muted">This complaint will be linked to your application.</p>
          )}
          {err && (
            <p role="alert" className="text-sm text-danger">
              {err}
            </p>
          )}
          <Button type="submit" size="lg" loading={submit.isPending} disabled={!valid}>
            Submit complaint
          </Button>
          <p className="text-xs text-muted">
            Already filed one?{' '}
            <Link className="font-semibold text-brand hover:underline" to="/complaints/track">
              Track it
            </Link>
            . See how we are doing on the{' '}
            <Link
              className="font-semibold text-brand hover:underline"
              to="/complaints/transparency"
            >
              complaints transparency page
            </Link>
            .
          </p>
        </form>
      )}
    </Container>
  );
}
