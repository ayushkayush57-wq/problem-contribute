import { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/primitives';
import { ApiError } from '@/lib/api/client';
import { withdrawConsent } from './api';

/** Withdraw the consent given when continuing to a lender or insurer. Erases the name and email we stored. */
export default function WithdrawConsent() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState('busy');
    try {
      await withdrawConsent(email.trim());
      setState('done');
    } catch (err) {
      setState('error');
      setMsg(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    }
  };
  return (
    <div className="mx-auto max-w-xl px-4 py-12">
      <Helmet>
        <title>Withdraw consent · Fincaploan</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <h1 className="font-display text-3xl font-extrabold">Withdraw consent</h1>
      <p className="mt-3 text-muted">
        Enter the email address you gave when continuing to a lender or insurer. We will stop using
        it and erase the name and email we stored. We keep a record that consent was given and when
        it ended.
      </p>
      {state === 'done' ? (
        <p role="status" className="mt-6 rounded-xl bg-surface-green p-4 font-medium text-ink">
          If that address had given consent, it has been withdrawn and the details erased.
        </p>
      ) : (
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="grid gap-1 text-sm font-medium text-ink">
            Email address
            <Input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />
          </label>
          {state === 'error' && (
            <p role="alert" className="text-sm text-danger">
              {msg}
            </p>
          )}
          <Button type="submit" loading={state === 'busy'}>
            Withdraw my consent
          </Button>
        </form>
      )}
    </div>
  );
}
