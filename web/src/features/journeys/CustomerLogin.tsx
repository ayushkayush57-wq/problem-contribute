import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { BadgeCheck, Lock, ShieldCheck, Smartphone } from 'lucide-react';
import { TextField } from '@/components/ui/primitives';
import { normalizeIndianMobile } from './lead/schema';

const RESEND_COOLDOWN = 30;

export function otpRequestMessage(e: unknown): { text: string; cooldown?: number } {
  if (!(e instanceof ApiError)) return { text: 'Network error. Check your connection and try again.' };
  if (e.status === 503 || e.status === 502) return { text: 'We could not send the code right now. Please try again in a minute.' };
  if (e.status === 429) {
    const m = e.message.toLowerCase();
    if (m.includes('wait before')) return { text: 'A code was sent a moment ago. Please wait before requesting another.', cooldown: RESEND_COOLDOWN };
    if (m.includes('too many codes')) return { text: 'You have requested too many codes. Please try again in about an hour.' };
    return { text: 'Too many attempts from your network. Please wait a minute and try again.' };
  }
  if (e.status === 400) return { text: 'Enter a valid 10-digit Indian mobile number.' };
  return { text: e.message };
}

export default function CustomerLogin() {
  const { status, principal, customerOtpRequest, customerOtpVerify } = useAuth();
  const nav = useNavigate(); const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from;
  const [phase, setPhase] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState(''); const [code, setCode] = useState(''); const [name, setName] = useState('');
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0); const [expiresIn, setExpiresIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0 && expiresIn <= 0) return;
    const t = setInterval(() => { setResendIn((s) => Math.max(0, s - 1)); setExpiresIn((s) => Math.max(0, s - 1)); }, 1000);
    return () => clearInterval(t);
  }, [resendIn > 0, expiresIn > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  if (status === 'authenticated' && principal?.type === 'CUSTOMER') return <Navigate to={from ?? '/account'} replace />;

  const normalized = normalizeIndianMobile(phone.trim());
  const request = async () => {
    if (!normalized) { setErr('Enter a valid 10-digit Indian mobile number.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await customerOtpRequest(phone.trim());
      setPhase('code'); setCode(''); setResendIn(RESEND_COOLDOWN); setExpiresIn(r.expiresInSeconds);
    } catch (e) { const m = otpRequestMessage(e); setErr(m.text); if (m.cooldown) { setResendIn(m.cooldown); } } finally { setBusy(false); }
  };
  const verify = async () => {
    if (!/^\d{6}$/.test(code)) { setErr('Enter the 6-digit code.'); return; }
    if (name.trim() && (name.trim().length < 2 || name.trim().length > 100)) { setErr('Name must be 2 to 100 characters.'); return; }
    setBusy(true); setErr('');
    try { await customerOtpVerify(phone.trim(), code, name.trim() || undefined); nav(from ?? '/account', { replace: true }); }
    catch (e) {
      setErr(!(e instanceof ApiError) ? 'Network error. Check your connection and try again.'
        : e.status === 401 ? (e.message.includes('unavailable') ? 'This account is unavailable. Contact support.' : 'Invalid or expired code. Check the code or request a new one.')
        : e.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : e.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="mx-auto grid min-h-[calc(100vh-8rem)] max-w-5xl grid-cols-1 overflow-hidden px-0 sm:px-4 sm:py-10 lg:grid-cols-2 lg:gap-0 lg:rounded-[28px] lg:border lg:border-line lg:p-0 lg:shadow-pop [&>*]:min-w-0">
      <Helmet><title>Sign in · Fincaploan</title><meta name="robots" content="noindex,nofollow" /></Helmet>
      <aside aria-hidden="true" className="bg-grad-hero relative hidden flex-col justify-between overflow-hidden p-10 lg:flex">
        <span className="pointer-events-none absolute -bottom-24 -left-16 size-72 rounded-full bg-white/10 blur-3xl" />
        <div className="relative">
          <span className="grid size-14 place-items-center rounded-2xl bg-white/15 text-white"><Smartphone className="size-7" /></span>
          <p className="mt-8 font-display text-4xl font-extrabold leading-tight text-white">Your loans, offers and credit, in one secure place.</p>
        </div>
        <ul className="relative space-y-3 text-sm text-white/90">
          <li className="flex items-center gap-3"><ShieldCheck className="size-5 text-accent" />Passwordless one-time code sign in</li>
          <li className="flex items-center gap-3"><Lock className="size-5 text-accent" />Bank-grade encryption of your data</li>
          <li className="flex items-center gap-3"><BadgeCheck className="size-5 text-accent" />Never shared without your consent</li>
        </ul>
      </aside>
      <section className="flex flex-col justify-center bg-surface p-6 sm:p-10">
        <h1 className="font-display text-3xl font-extrabold">Sign in</h1>
        <p className="mt-1 text-sm text-muted">We will text a one-time code to your mobile number. No password needed. We never ask for your card number or PAN.</p>
        {phase === 'phone' ? (
          <form className="mt-6 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void request(); }}>
            <TextField label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} hint="Indian mobile number, with or without +91" />
            {err && <p role="alert" className="text-sm text-danger">{err}</p>}
            <Button type="submit" size="lg" className="glow-btn w-full rounded-full" loading={busy} disabled={resendIn > 0 && !!err}>{resendIn > 0 && err ? `Wait ${resendIn}s` : 'Send code'}</Button>
          </form>
        ) : (
          <form className="mt-6 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void verify(); }}>
            <p className="text-sm" role="status">Code sent to <span className="font-semibold">{phone.trim()}</span>. {expiresIn > 0 ? `Expires in ${Math.floor(expiresIn / 60)}:${String(expiresIn % 60).padStart(2, '0')}.` : 'It has expired; request a new one.'}</p>
            <TextField label="6-digit code" className="h-14 text-center font-display text-2xl font-bold tracking-[0.5em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            <TextField label="Your name (optional, for new accounts)" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            {err && <p role="alert" className="text-sm text-danger">{err}</p>}
            <Button type="submit" size="lg" className="glow-btn w-full rounded-full" loading={busy}>Verify and sign in</Button>
            <div className="flex items-center justify-between text-sm">
              <button type="button" className="font-semibold text-brand underline underline-offset-2" onClick={() => { setPhase('phone'); setErr(''); }}>Change number</button>
              <button type="button" className="text-brand hover:underline disabled:text-muted disabled:no-underline" disabled={resendIn > 0 || busy} onClick={() => void request()}>{resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'}</button>
            </div>
          </form>)}
      </section>
    </div>
  );
}
