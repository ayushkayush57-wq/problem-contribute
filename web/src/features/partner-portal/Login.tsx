import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useAuth } from '@/lib/auth/AuthProvider';
import { ApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/primitives';
import { AuthShell } from '@/features/partner-portal/AuthShell';
import symbol from '@/assets/logos/fincaploan-symbol.png';

type Step =
  | { kind: 'creds' }
  | { kind: 'enroll'; mfaToken: string; secret: string; url: string }
  | { kind: 'verify'; mfaToken: string };

/** Lender / insurer sign-in: password, then an authenticator code (same TOTP mechanism as staff). */
export default function PartnerLogin() {
  const { partnerLogin, staffMfaEnroll, staffMfaVerify } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [step, setStep] = useState<Step>({ kind: 'creds' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const done = () =>
    nav((loc.state as { from?: string } | null)?.from ?? '/partner', { replace: true });
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr(
        e instanceof ApiError
          ? e.status === 401
            ? 'Invalid credentials or code.'
            : e.status === 429
              ? 'Too many attempts. Wait a minute and retry.'
              : e.message
          : 'Network error.',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell>
      <Helmet>
        <title>Partner sign in · Fincaploan</title>
        <meta name="robots" content="noindex,nofollow" />
      </Helmet>
      <img src={symbol} alt="" className="mb-6 h-12" />
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-navy">
        Lender &amp; insurer sign in
      </h1>
      <p className="mt-1.5 text-sm text-muted">
        Partner users only. Two-step verification is required.
      </p>
      {step.kind === 'creds' && (
        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await partnerLogin(email, password);
              setPassword('');
              if (r.mfa === 'ENROLL') {
                const en = await staffMfaEnroll(r.mfaToken);
                setStep({
                  kind: 'enroll',
                  mfaToken: r.mfaToken,
                  secret: en.secret,
                  url: en.otpauthUrl,
                });
              } else setStep({ kind: 'verify', mfaToken: r.mfaToken });
            });
          }}
        >
          <TextField
            label="Work email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {err && (
            <p role="alert" className="text-sm text-danger">
              {err}
            </p>
          )}
          <Button type="submit" className="glow-btn w-full" loading={busy}>
            Continue
          </Button>
          <p className="text-xs text-muted">
            First time here? Use the invitation email to set your password, then sign in.
          </p>
        </form>
      )}
      {step.kind !== 'creds' && (
        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await staffMfaVerify(step.mfaToken, code);
              done();
            });
          }}
        >
          {step.kind === 'enroll' && (
            <div className="rounded-xl border border-line bg-surface-blue p-4 text-sm">
              <p className="font-semibold text-navy">Set up your authenticator</p>
              <p className="mt-1 text-muted">
                Add this account in an authenticator app using the key below, then enter the 6-digit
                code.
              </p>
              <code className="mt-3 block break-all rounded-lg border border-line bg-surface p-2.5 font-mono text-xs select-all">
                {step.secret}
              </code>
              <a className="mt-2 inline-block text-xs text-brand underline" href={step.url}>
                Open in authenticator app
              </a>
            </div>
          )}
          <TextField
            label="Authenticator code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          {err && (
            <p role="alert" className="text-sm text-danger">
              {err}
            </p>
          )}
          <Button
            type="submit"
            className="glow-btn w-full"
            loading={busy}
            disabled={code.length !== 6}
          >
            Verify &amp; sign in
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
